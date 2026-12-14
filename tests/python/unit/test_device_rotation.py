"""Tests for firmware-owned display mounting rotation (KPF 44)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from homeassistant.data_entry_flow import FlowResultType

from custom_components.digital_frames.const import (
    CONF_DEVICE_ROTATION,
    CONF_HEIGHT,
    CONF_HOST,
    CONF_NAME,
    CONF_ORIENTATION,
    CONF_ROTATE_LANDSCAPE_180,
    CONF_ROTATE_PORTRAIT_180,
    CONF_ROTATION_EDGE,
    CONF_SIZE,
    CONF_WIDTH,
    DOMAIN,
    EDGE_RIGHT,
    ORIENTATION_AUTO,
    ORIENTATION_LANDSCAPE,
    ORIENTATION_PORTRAIT,
)
from custom_components.digital_frames.coordinator import DigitalFramesCoordinator
from custom_components.digital_frames.helpers import (
    device_rotation_for_entry,
    device_rotation_from_info,
    physical_orientation_for_rotation,
    render_spec_for_entry,
    render_spec_for_hass_entry,
)
from custom_components.digital_frames.library_http import DigitalFramesFramesView


def _entry(
    width: int,
    height: int,
    *,
    size: str | None = "13.3_das2",
    device_rotation: int | None = None,
    **options,
) -> SimpleNamespace:
    data: dict = {CONF_WIDTH: width, CONF_HEIGHT: height}
    if size is not None:
        data[CONF_SIZE] = size
    if device_rotation is not None:
        data[CONF_DEVICE_ROTATION] = device_rotation
    return SimpleNamespace(entry_id="entry_rot_test", data=data, options=options)


# ---------------------------------------------------------------------------
# Parsing /api/info display.rotation_deg
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("rot", [0, 90, 180, 270])
def test_device_rotation_from_info_valid(rot):
    info = {"display": {"width_px": 1200, "height_px": 1600, "rotation_deg": rot}}
    assert device_rotation_from_info(info) == rot


@pytest.mark.parametrize(
    "info",
    [
        None,
        {},
        {"display": {}},
        {"display": {"rotation_deg": None}},
        {"display": {"rotation_deg": 45}},
        {"display": {"rotation_deg": "180"}},
        {"display": {"rotation_deg": True}},
        {"display": {"rotation_deg": False}},
    ],
)
def test_device_rotation_from_info_missing_or_invalid(info):
    assert device_rotation_from_info(info) is None


@pytest.mark.parametrize(
    ("w", "h", "rot", "expected"),
    [
        (1200, 1600, 0, ORIENTATION_PORTRAIT),
        (1200, 1600, 180, ORIENTATION_PORTRAIT),
        (1200, 1600, 90, ORIENTATION_LANDSCAPE),
        (1200, 1600, 270, ORIENTATION_LANDSCAPE),
        (800, 480, 0, ORIENTATION_LANDSCAPE),
        (800, 480, 180, ORIENTATION_LANDSCAPE),
        (800, 480, 90, ORIENTATION_PORTRAIT),
        (800, 480, 270, ORIENTATION_PORTRAIT),
    ],
)
def test_physical_orientation_for_rotation(w, h, rot, expected):
    assert physical_orientation_for_rotation(w, h, rot) == expected


# ---------------------------------------------------------------------------
# render_spec_for_entry with firmware-owned rotation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("native", "rot", "orientation", "exp_size", "exp_rot", "exp_locked"),
    [
        # Portrait-native 13.3" (1200x1600)
        ((1200, 1600), 0, ORIENTATION_AUTO, (1200, 1600), 0, False),
        ((1200, 1600), 180, ORIENTATION_AUTO, (1200, 1600), 180, False),
        ((1200, 1600), 180, ORIENTATION_PORTRAIT, (1200, 1600), 180, True),
        ((1200, 1600), 90, ORIENTATION_AUTO, (1600, 1200), 90, False),
        ((1200, 1600), 90, ORIENTATION_LANDSCAPE, (1600, 1200), 90, True),
        ((1200, 1600), 270, ORIENTATION_LANDSCAPE, (1600, 1200), 270, True),
        # Landscape-native 7.3" (800x480)
        ((800, 480), 0, ORIENTATION_LANDSCAPE, (800, 480), 0, True),
        ((800, 480), 180, ORIENTATION_LANDSCAPE, (800, 480), 180, True),
        ((800, 480), 90, ORIENTATION_PORTRAIT, (480, 800), 90, True),
        ((800, 480), 270, ORIENTATION_PORTRAIT, (480, 800), 270, True),
    ],
)
def test_render_spec_uses_firmware_rotation(
    native, rot, orientation, exp_size, exp_rot, exp_locked
):
    # Even if legacy HA-only flip / edge options linger in entry.options,
    # firmware rotation_deg is the single source of truth (no double-flipping).
    entry = _entry(
        native[0],
        native[1],
        device_rotation=rot,
        **{
            CONF_ORIENTATION: orientation,
            CONF_ROTATE_PORTRAIT_180: True,
            CONF_ROTATE_LANDSCAPE_180: True,
            CONF_ROTATION_EDGE: EDGE_RIGHT,
        },
    )
    spec = render_spec_for_entry(entry)
    assert (spec.width, spec.height) == exp_size
    assert spec.rotation == exp_rot
    assert spec.locked is exp_locked


def test_render_spec_official_fraimic_without_device_rotation_keeps_legacy_behavior():
    entry = _entry(
        1200,
        1600,
        size="13.3",
        device_rotation=None,
        **{CONF_ORIENTATION: ORIENTATION_PORTRAIT, CONF_ROTATE_PORTRAIT_180: True},
    )
    spec = render_spec_for_entry(entry)
    assert (spec.width, spec.height) == (1200, 1600)
    assert spec.rotation == 180
    assert spec.locked is True


def test_render_spec_for_hass_entry_prefers_live_coordinator_rotation():
    entry = _entry(1200, 1600, device_rotation=0, **{CONF_ORIENTATION: ORIENTATION_PORTRAIT})
    coord = SimpleNamespace(data={"device_rotation": 180, "device_orientation": "portrait"})
    hass = SimpleNamespace(data={DOMAIN: {entry.entry_id: coord}})
    spec = render_spec_for_hass_entry(hass, entry)
    assert (spec.width, spec.height) == (1200, 1600)
    assert spec.rotation == 180
    assert device_rotation_for_entry(entry, live_data=coord.data) == 180


# ---------------------------------------------------------------------------
# Coordinator polling & persistence
# ---------------------------------------------------------------------------


async def test_coordinator_persists_device_rotation_and_derives_orientation(
    hass, make_frame_entry, aioclient_mock
):
    entry = make_frame_entry(
        host="192.168.1.192",
        size="13.3_das2",
        width=1200,
        height=1600,
    )
    entry.add_to_hass(hass)

    aioclient_mock.get(
        "http://192.168.1.192/api/info",
        json={
            "device": {"device_key": "ep133e6-aabbcc"},
            "wifi": {"ip": "192.168.1.192", "rssi": -55, "mac": "aabbccddeeff"},
            "battery": {"percent": 90, "charging": False},
            "firmware_version": "DAS2.13-3.DIY.016",
            "vendor": "DAS2",
            "display": {
                "device_type": '13.3" E-Ink',
                "width_px": 1200,
                "height_px": 1600,
                "orientation": "portrait",
                "rotation_deg": 180,
            },
        },
    )
    # No accelerometer on DIY S3 board -> 501
    aioclient_mock.post("http://192.168.1.192/test?action=accel_start", status=501)
    aioclient_mock.get("http://192.168.1.192/info", status=404)

    coord = DigitalFramesCoordinator(hass, entry)
    data = await coord._async_update_data()

    assert data["device_rotation"] == 180
    assert data["device_orientation"] == ORIENTATION_PORTRAIT
    updated = hass.config_entries.async_get_entry(entry.entry_id)
    assert updated.data[CONF_DEVICE_ROTATION] == 180


# ---------------------------------------------------------------------------
# Config flow + Options flow
# ---------------------------------------------------------------------------


async def test_options_flow_hides_ha_rotation_fields_when_firmware_owns_rotation(
    hass, make_frame_entry
):
    entry = make_frame_entry(size="13.3_das2")
    entry.add_to_hass(hass)
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_DEVICE_ROTATION: 180}
    )

    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["type"] == FlowResultType.FORM
    field_names = {str(k) for k in result["data_schema"].schema}
    assert CONF_ROTATION_EDGE not in field_names
    assert CONF_ROTATE_PORTRAIT_180 not in field_names
    assert CONF_ROTATE_LANDSCAPE_180 not in field_names


async def test_options_flow_keeps_ha_rotation_fields_for_official_fraimic(
    hass, make_frame_entry
):
    entry = make_frame_entry(size="13.3")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["type"] == FlowResultType.FORM
    field_names = {str(k) for k in result["data_schema"].schema}
    assert CONF_ROTATION_EDGE in field_names
    assert CONF_ROTATE_PORTRAIT_180 in field_names
    assert CONF_ROTATE_LANDSCAPE_180 in field_names


async def test_config_flow_stores_device_rotation_on_add(
    hass, aioclient_mock, monkeypatch
):
    monkeypatch.setattr(
        "custom_components.digital_frames.config_flow.scan_subnet",
        lambda *a, **kw: _async_val([]),
    )
    monkeypatch.setattr(
        "custom_components.digital_frames.async_setup_entry",
        lambda *a, **kw: _async_val(True),
    )
    aioclient_mock.get(
        "http://192.168.1.192/api/info",
        json={
            "device": {"device_key": "ep133e6-112233"},
            "wifi": {"ip": "192.168.1.192", "mac": "112233445566"},
            "vendor": "DAS2",
            "display": {
                "device_type": '13.3" E-Ink',
                "width_px": 1200,
                "height_px": 1600,
                "orientation": "portrait",
                "rotation_deg": 180,
            },
        },
    )
    aioclient_mock.get("http://192.168.1.192/info", status=404)

    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"next_step_id": "add_fraimic"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HOST: "192.168.1.192"}
    )
    assert result["step_id"] == "name_device"
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_NAME: "Office Frame"}
    )
    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert result["data"][CONF_DEVICE_ROTATION] == 180


async def _async_val(val):
    return val


# ---------------------------------------------------------------------------
# /api/digital_frames/frames exposes device_rotation
# ---------------------------------------------------------------------------


async def test_frames_http_view_exposes_device_rotation(hass, make_frame_entry):
    entry = make_frame_entry(
        name="Office Frame",
        size="13.3_das2",
        width=1200,
        height=1600,
    )
    entry.add_to_hass(hass)
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_DEVICE_ROTATION: 180}
    )
    coord = SimpleNamespace(
        data={"device_rotation": 180, "device_orientation": "portrait", "online": True},
        last_update_success=True,
        last_image_id=None,
        last_thumbnail=None,
        pending_send=None,
        next_wake=None,
        wake_schedule_conflict=None,
        wake_schedule_note=None,
    )
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coord

    req = MagicMock()
    req.app = {"hass": hass}
    view = DigitalFramesFramesView()
    resp = await view.get(req)
    import json

    body = json.loads(resp.text)
    frame = next(f for f in body["frames"] if f["entry_id"] == entry.entry_id)
    assert frame["device_rotation"] == 180
    assert frame["width"] == 1200
    assert frame["height"] == 1600
