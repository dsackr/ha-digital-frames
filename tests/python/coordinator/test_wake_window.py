"""Official wake-schedule HTTP behavior (KPF 4d).

404 is remembered. A mergeable Home Assistant schedule is POSTed. A
conflict is not. The wake window pushes a staged image and sleeps only
when that push works and the frame is not charging.
"""

from __future__ import annotations

import json
from datetime import timedelta

import aiohttp
import pytest
from homeassistant.util import dt as dt_util

from custom_components.digital_frames.const import API_SLEEP, API_WAKE_SCHEDULE, DOMAIN
from custom_components.digital_frames.wake_schedule import FrameChargingError


class _Schedules:
    def __init__(self, records):
        self.records = records

    async def async_list_schedules(self):
        return self.records


def _daily(entry_id: str, time: str = "08:00"):
    return {
        "enabled": True,
        "status": "pending",
        "action": {"type": "image", "entry_id": entry_id, "image_id": "img"},
        "trigger": {"type": "recurring", "freq": "daily", "time": time},
    }


def _posted_body(aioclient_mock, host: str) -> dict | None:
    for call in aioclient_mock.mock_calls:
        if call[0] != "POST" or API_WAKE_SCHEDULE not in str(call[1]):
            continue
        raw = call[2] if len(call) > 2 else None
        if isinstance(raw, bytes):
            return json.loads(raw)
        if isinstance(raw, str):
            return json.loads(raw)
        if isinstance(raw, dict):
            return raw
    return None


@pytest.fixture
def coordinator(hass, make_coordinator, make_frame_entry):
    coord = make_coordinator(make_frame_entry())
    yield coord
    coord.async_cancel_wake_tracking()


async def test_404_is_cached_and_not_probed_again(coordinator, aioclient_mock):
    url = f"http://{coordinator.host}{API_WAKE_SCHEDULE}"
    aioclient_mock.get(url, status=404, text="nope")

    await coordinator.async_refresh_wake_schedule()
    await coordinator.async_refresh_wake_schedule()

    assert coordinator._wake_schedule_supported is False
    gets = [c for c in aioclient_mock.mock_calls if c[0] == "GET" and API_WAKE_SCHEDULE in str(c[1])]
    assert len(gets) == 1


async def test_clone_firmware_is_not_probed(hass, make_coordinator, make_frame_entry, aioclient_mock):
    coordinator = make_coordinator(make_frame_entry(size="13.3_das2"))
    aioclient_mock.get(
        f"http://{coordinator.host}{API_WAKE_SCHEDULE}",
        status=200,
        json={"enabled": False, "times": [], "next_wakes": []},
    )
    await coordinator.async_refresh_wake_schedule()
    assert coordinator._wake_schedule_supported is None
    assert aioclient_mock.mock_calls == []
    coordinator.async_cancel_wake_tracking()


async def test_daily_schedule_is_posted_when_the_frame_is_awake(hass, coordinator, aioclient_mock):
    hass.data.setdefault(DOMAIN, {})["_schedules"] = _Schedules([_daily(coordinator.config_entry.entry_id)])
    # data is still None during the poll that discovered the endpoint.
    # The refresh itself is the proof the frame is awake.
    assert coordinator.data is None
    host = coordinator.host
    aioclient_mock.get(
        f"http://{host}{API_WAKE_SCHEDULE}",
        json={
            "enabled": False,
            "times": [],
            "interval_minutes": None,
            "weekdays": ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
            "next_wakes": [],
        },
    )
    aioclient_mock.post(
        f"http://{host}{API_WAKE_SCHEDULE}",
        json={
            "enabled": True,
            "times": ["08:00"],
            "interval_minutes": None,
            "weekdays": ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
            "next_wakes": ["2026-11-09T08:00:00-07:00"],
        },
    )

    await coordinator.async_refresh_wake_schedule()

    sent = _posted_body(aioclient_mock, host)
    assert sent is not None
    assert sent["enabled"] is True
    assert sent["times"] == ["08:00"]
    assert "interval_minutes" not in sent
    assert coordinator.wake_schedule["enabled"] is True
    assert coordinator.next_wake == "2026-11-09T08:00:00-07:00"
    assert coordinator.wake_schedule_conflict is None


async def test_conflicting_schedules_are_not_posted(hass, coordinator, aioclient_mock):
    hass.data.setdefault(DOMAIN, {})["_schedules"] = _Schedules(
        [
            _daily(coordinator.config_entry.entry_id, "08:00"),
            {
                "enabled": True,
                "status": "pending",
                "action": {
                    "type": "image",
                    "entry_id": coordinator.config_entry.entry_id,
                    "image_id": "img",
                },
                "trigger": {"type": "recurring", "freq": "hourly"},
            },
        ]
    )
    coordinator.data = {"online": True}
    aioclient_mock.get(
        f"http://{coordinator.host}{API_WAKE_SCHEDULE}",
        json={"enabled": False, "times": [], "interval_minutes": None, "weekdays": [], "next_wakes": []},
    )

    await coordinator.async_refresh_wake_schedule()

    assert _posted_body(aioclient_mock, coordinator.host) is None
    assert coordinator.wake_schedule_conflict
    assert "Hourly" in coordinator.wake_schedule_conflict


async def test_wake_window_pushes_staged_image_then_sleeps(coordinator, aioclient_mock):
    host = coordinator.host
    coordinator.pending_send = {"token": "tok", "image_id": "img", "schema": 1}
    coordinator._staged_bin = b"packed-bytes"
    coordinator.data = {"online": True, "keep_awake_actual": False}
    aioclient_mock.get(
        f"http://{host}/api/info",
        json={"battery": {"charging": False}, "settings": {"keep_awake": False}},
    )
    aioclient_mock.post(f"http://{host}/api/image", status=200, text="ok")
    aioclient_mock.post(f"http://{host}{API_SLEEP}", status=200, text="ok")

    await coordinator.async_run_wake_window(dt_util.now() - timedelta(seconds=5))

    assert coordinator.pending_send is None
    methods = [(c[0], str(c[1])) for c in aioclient_mock.mock_calls]
    assert ("POST", f"http://{host}/api/image") in methods
    assert ("POST", f"http://{host}{API_SLEEP}") in methods


async def test_wake_window_leaves_the_frame_up_when_the_push_fails(coordinator, aioclient_mock):
    host = coordinator.host
    coordinator.pending_send = {"token": "tok", "image_id": "img", "schema": 1}
    coordinator._staged_bin = b"packed-bytes"
    coordinator.data = {"online": True}
    aioclient_mock.get(
        f"http://{host}/api/info",
        json={"battery": {"charging": False}, "settings": {"keep_awake": False}},
    )
    aioclient_mock.post(f"http://{host}/api/image", exc=aiohttp.ClientConnectionError())
    aioclient_mock.post(f"http://{host}{API_SLEEP}", status=200, text="ok")

    await coordinator.async_run_wake_window(dt_util.now() - timedelta(seconds=5))

    assert coordinator.pending_send is not None
    assert not any(c[0] == "POST" and API_SLEEP in str(c[1]) for c in aioclient_mock.mock_calls)


async def test_sleep_409_is_a_charging_error(coordinator, aioclient_mock):
    aioclient_mock.post(
        f"http://{coordinator.host}{API_SLEEP}",
        status=409,
        text='{"error":"charging_cable_connected"}',
        headers={"Content-Type": "application/json"},
    )
    with pytest.raises(FrameChargingError, match="charging"):
        await coordinator.async_send_command(API_SLEEP)
