"""Tests for persistent send & delivery history logs (KPF 42)."""

from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.digital_frames import history as history_mod
from custom_components.digital_frames.const import (
    CONF_DRIVER,
    CONF_HOST,
    CONF_SIZE,
    DOMAIN,
    DRIVER_FRAIMIC,
)
from custom_components.digital_frames.coordinator import DigitalFramesCoordinator
from custom_components.digital_frames.history import (
    EVENT_BLE_WAKE,
    EVENT_IMAGE_QUEUED,
    EVENT_IMAGE_SENT,
    EVENT_SEND_FAILED,
    HA_EVENT_IMAGE_SENT,
    SendHistoryManager,
    async_record_history,
    parse_timestamp,
)
from custom_components.digital_frames.history_http import DigitalFramesHistoryView
from custom_components.digital_frames.http_api import DigitalFramesFramePullBinView
from custom_components.digital_frames.sensor import DigitalFramesImagesSentSensor


def _make_request(hass, query: dict[str, str] | None = None):
    req = MagicMock()
    req.app = {"hass": hass}
    req.query = query or {}
    return req


def _json_body(resp) -> dict:
    return json.loads(resp.body.decode("utf-8"))


# ---------------------------------------------------------------------------
# Timestamp parsing
# ---------------------------------------------------------------------------


def test_parse_timestamp_formats():
    assert parse_timestamp(None) is None
    assert parse_timestamp("") is None
    assert parse_timestamp("not-a-date") is None
    assert parse_timestamp(1700000000) == 1700000000.0
    assert parse_timestamp("1700000000.5") == 1700000000.5
    ts_z = parse_timestamp("2026-12-13T01:36:00Z")
    ts_off = parse_timestamp("2026-12-12T18:36:00-07:00")
    assert ts_z is not None
    assert ts_z == pytest.approx(ts_off, abs=1e-6)


# ---------------------------------------------------------------------------
# SendHistoryManager core behavior & persistence
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_history_record_persist_query_and_summary(hass):
    fired: list[tuple[str, dict]] = []
    hass.bus.async_listen(HA_EVENT_IMAGE_SENT, lambda ev: fired.append((ev.event_type, ev.data)))

    mgr = SendHistoryManager(hass)
    await mgr.async_load()

    await mgr.async_record(
        entry_id="frame_a",
        frame_name="Frame 3",
        event_type=EVENT_IMAGE_SENT,
        delivery="ble+push",
        status="success",
        image_id="img_1",
        bytes_sent=960000,
        battery=30.0,
        timestamp=1000.0,
    )
    await mgr.async_record(
        entry_id="frame_a",
        frame_name="Frame 3",
        event_type=EVENT_BLE_WAKE,
        delivery="ble",
        status="success",
        timestamp=1001.0,
    )
    await mgr.async_record(
        entry_id="frame_a",
        frame_name="Frame 3",
        event_type=EVENT_IMAGE_SENT,
        delivery="push",
        status="success",
        image_id="img_2",
        bytes_sent=960000,
        battery=29.0,
        timestamp=2000.0,
    )
    await mgr.async_record(
        entry_id="frame_b",
        frame_name="Frame 4",
        event_type=EVENT_IMAGE_QUEUED,
        delivery="pull",
        status="queued",
        image_id="img_3",
        timestamp=2100.0,
    )
    await mgr.async_record(
        entry_id="frame_b",
        frame_name="Frame 4",
        event_type=EVENT_SEND_FAILED,
        delivery="push",
        status="failed",
        image_id="img_3",
        error="timeout",
        timestamp=2200.0,
    )
    await hass.async_block_till_done()

    # Only confirmed image_sent events fire the HA bus event.
    assert len(fired) == 2
    assert {ev[1]["image_id"] for ev in fired} == {"img_1", "img_2"}

    # Persistence round-trip across a fresh manager instance.
    reloaded = SendHistoryManager(hass)
    await reloaded.async_load()

    events, total = reloaded.query(entry_id="frame_a", limit=10)
    assert total == 3
    # Newest first
    assert [e["ts"] for e in events] == [2000.0, 1001.0, 1000.0]

    # Lifetime summary
    lifetime = reloaded.summary()
    assert lifetime["frame_a"]["images_sent"] == 2
    assert lifetime["frame_a"]["ble_wakes"] == 1
    assert lifetime["frame_a"]["last_image_id"] == "img_2"
    assert lifetime["frame_b"]["images_sent"] == 0
    assert lifetime["frame_b"]["images_queued"] == 1
    assert lifetime["frame_b"]["send_failed"] == 1

    # Windowed summary (since=1500.0 only counts img_2 on frame_a)
    window = reloaded.summary(since=1500.0)
    assert window["frame_a"]["images_sent"] == 1
    assert window["frame_a"]["ble_wakes"] == 0
    assert window["frame_b"]["images_queued"] == 1
    assert window["frame_b"]["send_failed"] == 1

    # Clear single entry
    removed = await reloaded.async_clear(entry_id="frame_b")
    assert removed == 2
    assert "frame_b" not in reloaded.summary()
    assert reloaded.get_frame_stats("frame_a")["images_sent"] == 2

    # Clear all
    removed_all = await reloaded.async_clear()
    assert removed_all == 3
    assert reloaded.summary() == {}


@pytest.mark.asyncio
async def test_history_ring_buffer_preserves_lifetime_count(hass, monkeypatch):
    monkeypatch.setattr(history_mod, "MAX_EVENTS", 5)
    mgr = SendHistoryManager(hass)
    await mgr.async_load()

    for idx in range(8):
        await mgr.async_record(
            entry_id="frame_a",
            frame_name="Frame 3",
            event_type=EVENT_IMAGE_SENT,
            delivery="push",
            status="success",
            image_id=f"img_{idx}",
            timestamp=1000.0 + idx,
        )

    events, total = mgr.query(limit=10)
    assert total == 5
    assert [e["image_id"] for e in events] == ["img_7", "img_6", "img_5", "img_4", "img_3"]
    # Lifetime counter keeps all 8 even though only 5 events stay in the ring buffer.
    assert mgr.get_frame_stats("frame_a")["images_sent"] == 8


# ---------------------------------------------------------------------------
# HTTP API view
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_history_http_view_get_filters_validation_and_delete(hass):
    mgr = SendHistoryManager(hass)
    await mgr.async_load()
    hass.data.setdefault(DOMAIN, {})["_history"] = mgr

    await mgr.async_record(
        entry_id="f1",
        frame_name="Frame 1",
        event_type=EVENT_IMAGE_SENT,
        delivery="push",
        image_id="a1",
        timestamp=1000.0,
    )
    await mgr.async_record(
        entry_id="f3",
        frame_name="Frame 3",
        event_type=EVENT_IMAGE_SENT,
        delivery="ble+push",
        image_id="a2",
        timestamp=2000.0,
    )

    view = DigitalFramesHistoryView()

    # Unfiltered GET
    resp = await view.get(_make_request(hass))
    assert resp.status == 200
    body = _json_body(resp)
    assert body["total"] == 2
    assert body["summary"]["f1"]["images_sent"] == 1
    assert body["summary"]["f3"]["images_sent"] == 1

    # Filter by since + entry_id + event_type
    resp = await view.get(
        _make_request(
            hass,
            {"entry_id": "f3", "event_type": "image_sent", "since": "1500", "limit": "5"},
        )
    )
    assert resp.status == 200
    body = _json_body(resp)
    assert body["total"] == 1
    assert body["events"][0]["image_id"] == "a2"
    assert list(body["summary"].keys()) == ["f3"]

    # Validation errors return 400
    assert (await view.get(_make_request(hass, {"event_type": "bogus"}))).status == 400
    assert (await view.get(_make_request(hass, {"since": "nope"}))).status == 400
    assert (await view.get(_make_request(hass, {"until": "nope"}))).status == 400
    assert (await view.get(_make_request(hass, {"limit": "abc"}))).status == 400

    # DELETE single entry
    del_resp = await view.delete(_make_request(hass, {"entry_id": "f1"}))
    assert del_resp.status == 200
    assert _json_body(del_resp) == {"success": True, "removed": 1}

    resp_after = await view.get(_make_request(hass))
    assert _json_body(resp_after)["total"] == 1


# ---------------------------------------------------------------------------
# Coordinator, Pull view, and Images Sent sensor integration
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_coordinator_push_and_sensor_record_once_with_battery(hass):
    mgr = SendHistoryManager(hass)
    await mgr.async_load()
    hass.data.setdefault(DOMAIN, {})["_history"] = mgr

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Frame 4",
        data={CONF_HOST: "192.168.1.239", CONF_SIZE: "13.3_das2", CONF_DRIVER: DRIVER_FRAIMIC},
    )
    entry.add_to_hass(hass)
    coord = DigitalFramesCoordinator(hass, entry)
    coord.data = {"online": True, "battery": {"percent": 69}}
    coord.last_update_success = True

    sensor = DigitalFramesImagesSentSensor(coord, entry)
    assert sensor.available is True
    assert sensor.native_value == 0

    with (
        patch.object(coord, "async_provision_frame_pull", AsyncMock(return_value=True)),
        patch.object(coord, "async_send_image", AsyncMock(return_value=200)),
        patch.object(coord, "async_clear_pull_bin", AsyncMock()),
    ):
        res = await coord.async_send_image_or_queue(b"\x11" * 1024, image_id="cat_1")

    assert res["success"] is True
    assert res["queued"] is False
    assert sensor.native_value == 1
    assert sensor.extra_state_attributes["last_image_id"] == "cat_1"
    assert sensor.extra_state_attributes["last_delivery"] == "push"

    events, total = mgr.query(entry_id=entry.entry_id)
    assert total == 1
    assert events[0]["event_type"] == EVENT_IMAGE_SENT
    assert events[0]["battery"] == 69.0
    assert events[0]["bytes_sent"] == 1024


@pytest.mark.asyncio
async def test_queued_pull_only_counts_sent_when_frame_pulls(hass):
    mgr = SendHistoryManager(hass)
    await mgr.async_load()
    hass.data.setdefault(DOMAIN, {})["_history"] = mgr

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Frame 3",
        data={CONF_HOST: "192.168.1.206", CONF_SIZE: "13.3_das2", CONF_DRIVER: DRIVER_FRAIMIC},
    )
    entry.add_to_hass(hass)
    coord = DigitalFramesCoordinator(hass, entry)
    coord.data = {"online": False, "battery": {"percent": 29}}
    hass.data[DOMAIN][entry.entry_id] = coord

    with (
        patch.object(coord, "async_ble_wake", AsyncMock(return_value=False)),
        patch.object(coord, "async_stage_pull_bin", AsyncMock()),
    ):
        res = await coord.async_send_image_or_queue(b"\x22" * 512, image_id="dog_1")

    assert res["queued"] is True
    # Staging for pull must NOT increment images_sent yet.
    assert mgr.get_frame_stats(entry.entry_id)["images_sent"] == 0
    assert mgr.get_frame_stats(entry.entry_id)["images_queued"] == 1

    # Simulate the sleeping frame waking up and pulling /api/digital_frames/pull/{token}/image.bin.
    token = coord.pull_token or "tok123"
    coord.pull_token = token
    coord._staged_bin = b"\x22" * 512

    pull_view = DigitalFramesFramePullBinView()
    with patch.object(coord, "async_clear_pull_bin", AsyncMock()):
        resp = await pull_view.get(_make_request(hass), token)
    await hass.async_block_till_done()

    assert resp.status == 200
    assert mgr.get_frame_stats(entry.entry_id)["images_sent"] == 1
    assert mgr.get_frame_stats(entry.entry_id)["last_delivery"] == "pull"
    assert mgr.get_frame_stats(entry.entry_id)["last_image_id"] == "dog_1"


@pytest.mark.asyncio
async def test_async_record_history_noop_when_uninitialized(hass):
    # Must never raise when a test doesn't initialize _history.
    res = await async_record_history(
        hass,
        entry_id="missing",
        event_type=EVENT_IMAGE_SENT,
    )
    assert res is None
