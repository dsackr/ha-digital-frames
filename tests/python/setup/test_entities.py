"""HA entities: sensors + Orientation select (KPF 21).

If this silently breaks: wrong/missing sensor values for a firmware shape
not yet seen, or selecting an orientation doesn't actually change
rendering.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from homeassistant.helpers import entity_registry as er

from custom_components.digital_frames.const import CONF_ORIENTATION, DOMAIN
from custom_components.digital_frames.sensor import (
    DigitalFramesBatterySensor,
    DigitalFramesChargingSensor,
    DigitalFramesFirmwareSensor,
    DigitalFramesIpAddressSensor,
    DigitalFramesQueuedSendSensor,
    DigitalFramesWifiRssiSensor,
    frame_device_info,
)


def _fake_coordinator(data=None, pending_send=None):
    return SimpleNamespace(data=data, pending_send=pending_send)


# ---------------------------------------------------------------------------
# Battery sensor -- old (nested) vs new ("eframe") firmware shapes
# ---------------------------------------------------------------------------


def test_battery_nested_shape(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesBatterySensor(_fake_coordinator({"battery": {"percent": 87}}), entry)
    assert sensor.native_value == 87.0


def test_battery_flat_eframe_shape(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesBatterySensor(_fake_coordinator({"battery_pct": 42}), entry)
    assert sensor.native_value == 42.0


def test_battery_missing_data_returns_none(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesBatterySensor(_fake_coordinator(None), entry)
    assert sensor.native_value is None
    sensor2 = DigitalFramesBatterySensor(_fake_coordinator({}), entry)
    assert sensor2.native_value is None


def test_battery_attrs_include_online_flag(make_frame_entry):
    entry = make_frame_entry()
    online = DigitalFramesBatterySensor(
        _fake_coordinator(
            {"battery": {"percent": 50, "charging": False}, "online": True}
        ),
        entry,
    )
    assert online.extra_state_attributes["online"] is True
    assert online.extra_state_attributes["charging"] is False

    asleep = DigitalFramesBatterySensor(
        _fake_coordinator(
            {"battery": {"percent": 50, "charging": False}, "online": False}
        ),
        entry,
    )
    assert asleep.native_value == 50.0
    assert asleep.extra_state_attributes["online"] is False


# ---------------------------------------------------------------------------
# WiFi RSSI
# ---------------------------------------------------------------------------


def test_wifi_rssi_present(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesWifiRssiSensor(_fake_coordinator({"wifi": {"rssi": -55}}), entry)
    assert sensor.native_value == -55


def test_wifi_rssi_missing_returns_none(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesWifiRssiSensor(_fake_coordinator({}), entry)
    assert sensor.native_value is None


# ---------------------------------------------------------------------------
# Charging
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw,expected",
    [(True, "True"), (False, "False"), ("true", "True"), ("false", "False")],
)
def test_charging_bool_and_string_shapes(make_frame_entry, raw, expected):
    entry = make_frame_entry()
    sensor = DigitalFramesChargingSensor(
        _fake_coordinator({"battery": {"charging": raw}}), entry
    )
    assert sensor.native_value == expected


def test_charging_missing_returns_none(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesChargingSensor(_fake_coordinator({}), entry)
    assert sensor.native_value is None


# ---------------------------------------------------------------------------
# Firmware / IP address (nested vs flat "eframe" shapes)
# ---------------------------------------------------------------------------


def test_firmware_present(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesFirmwareSensor(_fake_coordinator({"firmware_version": "1.2.3"}), entry)
    assert sensor.native_value == "1.2.3"


def test_ip_address_nested_shape(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesIpAddressSensor(
        _fake_coordinator({"wifi": {"ip": "192.168.1.50"}}), entry
    )
    assert sensor.native_value == "192.168.1.50"


def test_ip_address_flat_eframe_shape(make_frame_entry):
    entry = make_frame_entry()
    sensor = DigitalFramesIpAddressSensor(
        _fake_coordinator({"ip_address": "192.168.1.60"}), entry
    )
    assert sensor.native_value == "192.168.1.60"


# ---------------------------------------------------------------------------
# Queued-send sensor
# ---------------------------------------------------------------------------


def test_queued_send_sensor_reflects_pending_state(make_frame_entry):
    entry = make_frame_entry()
    idle = DigitalFramesQueuedSendSensor(_fake_coordinator(pending_send=None), entry)
    assert idle.native_value == "idle"
    assert idle.extra_state_attributes == {}
    queued = DigitalFramesQueuedSendSensor(
        _fake_coordinator(
            pending_send={
                "token": "x",
                "image_id": "img-on-deck",
                "queued_at": 1700000000.0,
            }
        ),
        entry,
    )
    assert queued.native_value == "queued"
    assert queued.extra_state_attributes == {
        "image_id": "img-on-deck",
        "queued_at": 1700000000.0,
    }


# ---------------------------------------------------------------------------
# Device info fallback when no frame_type registered for CONF_SIZE
# ---------------------------------------------------------------------------


async def test_device_info_falls_back_for_unregistered_size(hass, make_frame_entry):
    entry = make_frame_entry(size="not-a-real-size")
    device_info = frame_device_info(hass, _fake_coordinator({}), entry)
    assert device_info["manufacturer"] == "Fraimic"
    assert device_info["model"] == "E-Ink Canvas"


async def test_device_info_uses_registered_frame_type(hass, make_frame_entry):
    entry = make_frame_entry(size="7.3")
    device_info = frame_device_info(hass, _fake_coordinator({}), entry)
    assert device_info["manufacturer"] == "Community (Fraimic-compatible)"


# ---------------------------------------------------------------------------
# Orientation select round-trip (via real entry setup)
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _no_real_network(monkeypatch):
    class _FakeResponse:
        status = 200

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        def raise_for_status(self):
            return None

        async def json(self):
            return {"battery": {"percent": 90}, "width": 1200, "height": 1600}

        async def text(self):
            return ""

    class _FakeSession:
        def get(self, *a, **kw):
            return _FakeResponse()

        def post(self, *a, **kw):
            return _FakeResponse()

    monkeypatch.setattr(
        "custom_components.digital_frames.coordinator.async_get_clientsession",
        lambda hass: _FakeSession(),
    )


async def test_orientation_select_persists_to_entry_options(hass, make_frame_entry):
    entry = make_frame_entry()
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    entity_id = ent_reg.async_get_entity_id("select", DOMAIN, f"{entry.entry_id}_orientation")
    assert entity_id is not None

    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": entity_id, "option": "Portrait"},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert entry.options.get(CONF_ORIENTATION) == "portrait"


async def test_orientation_select_default_is_auto(hass, make_frame_entry):
    entry = make_frame_entry()
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    entity_id = ent_reg.async_get_entity_id("select", DOMAIN, f"{entry.entry_id}_orientation")
    state = hass.states.get(entity_id)
    assert state.state == "Auto (any picture, Fraimic default)"


async def test_info_box_switch_defaults_off_and_persists(hass, make_frame_entry):
    from custom_components.digital_frames.const import CONF_INFO_BOX_ENABLED

    entry = make_frame_entry()
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    entity_id = ent_reg.async_get_entity_id(
        "switch", DOMAIN, f"{entry.entry_id}_info_box"
    )
    assert entity_id is not None
    # Existing orientation unique_id is unchanged.
    assert (
        ent_reg.async_get_entity_id(
            "select", DOMAIN, f"{entry.entry_id}_orientation"
        )
        is not None
    )
    state = hass.states.get(entity_id)
    assert state.state == "off"

    await hass.services.async_call(
        "switch",
        "turn_on",
        {"entity_id": entity_id},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.options.get(CONF_INFO_BOX_ENABLED) is True
    assert hass.states.get(entity_id).state == "on"


async def test_info_box_placement_and_style_selects_persist(hass, make_frame_entry):
    from custom_components.digital_frames.const import (
        CONF_INFO_BOX_POSITION,
        CONF_INFO_BOX_STYLE,
    )

    entry = make_frame_entry()
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    placement_id = ent_reg.async_get_entity_id(
        "select", DOMAIN, f"{entry.entry_id}_info_box_placement"
    )
    style_id = ent_reg.async_get_entity_id(
        "select", DOMAIN, f"{entry.entry_id}_info_box_style"
    )
    assert placement_id is not None
    assert style_id is not None
    assert hass.states.get(placement_id).state == "Bottom Left"
    assert hass.states.get(style_id).state == "Museum Placard"

    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": placement_id, "option": "Top Right"},
        blocking=True,
    )
    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": style_id, "option": "Bold Text on Solid Dark"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert entry.options.get(CONF_INFO_BOX_POSITION) == "top_right"
    assert entry.options.get(CONF_INFO_BOX_STYLE) == "solid_dark"


# ---------------------------------------------------------------------------
# Camera entity
# ---------------------------------------------------------------------------


async def test_camera_entity_setup(hass, make_frame_entry):
    entry = make_frame_entry()
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    entity_id = ent_reg.async_get_entity_id("camera", DOMAIN, f"{entry.entry_id}_camera")
    assert entity_id is not None
    state = hass.states.get(entity_id)
    assert state.state == "idle"
    assert state.name == f"{entry.data['name']} Display"


async def test_camera_image_returns_coordinator_thumbnail(hass, make_frame_entry):
    from custom_components.digital_frames.camera import DigitalFramesCamera
    entry = make_frame_entry()
    coordinator = _fake_coordinator(pending_send=None)
    coordinator.hass = hass
    coordinator.last_thumbnail = b"png-bytes"
    coordinator.last_image_id = None

    camera = DigitalFramesCamera(coordinator, entry)
    img = await camera.async_camera_image()
    assert img == b"png-bytes"


async def test_camera_image_falls_back_to_library_thumbnail(hass, make_frame_entry):
    """Regression: async_camera_image imported _get_manager from `.library`,
    which doesn't define it (it lives in `.library_http`) -- a real
    ImportError on every camera snapshot request once no in-memory
    last_thumbnail was cached (e.g. after a restart), 500ing the entity's
    camera_proxy endpoint. Only exercised when last_thumbnail is None and
    last_image_id is set, so test_camera_image_returns_coordinator_thumbnail
    above (which sets last_thumbnail) never caught it."""
    from custom_components.digital_frames.camera import DigitalFramesCamera

    entry = make_frame_entry()

    class _FakeLibraryManager:
        async def async_get_thumbnail(self, image_id, edge):
            assert image_id == "img-1"
            assert edge == 480
            return b"thumb-bytes"

    hass.data.setdefault(DOMAIN, {})["_library"] = _FakeLibraryManager()

    coordinator = _fake_coordinator(pending_send=None)
    coordinator.hass = hass
    coordinator.last_thumbnail = None
    coordinator.last_image_id = "img-1"

    camera = DigitalFramesCamera(coordinator, entry)
    camera.hass = hass
    img = await camera.async_camera_image()
    assert img == b"thumb-bytes"
