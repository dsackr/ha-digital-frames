"""Options flow: sleep/always-on, scan interval, size, orientation (KPF 2 / 4b).

If this silently breaks: battery-frame sleep settings don't stick, always-on
missing from UI schema, or orientation lock resets when saving unrelated fields.
"""

from __future__ import annotations

import voluptuous as vol
from homeassistant.data_entry_flow import FlowResultType

from custom_components.digital_frames.const import (
    CONF_COLOR_PIPELINE,
    CONF_DRIVER,
    CONF_FAST_POLL_WHEN_QUEUED,
    CONF_FRAME_ALWAYS_ON,
    CONF_INFO_BOX_ENABLED,
    CONF_INFO_BOX_POSITION,
    CONF_INFO_BOX_STYLE,
    CONF_ORIENTATION,
    CONF_ROTATE_LANDSCAPE_180,
    CONF_ROTATION_EDGE,
    CONF_SIZE,
    DRIVER_SAMSUNG,
    EDGE_RIGHT,
    ORIENTATION_PORTRAIT,
)


async def test_default_form_reflects_current_options(hass, make_frame_entry):
    entry = make_frame_entry(
        size="7.3",
        options={
            "scan_interval": 120,
            CONF_FRAME_ALWAYS_ON: True,
        },
    )
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)

    assert result["type"] == FlowResultType.FORM
    assert result["step_id"] == "init"
    schema = result["data_schema"].schema
    defaults = {
        str(k): k.default() for k in schema if getattr(k, "default", None) is not None
    }
    assert defaults["scan_interval"] == 120
    assert defaults[CONF_FRAME_ALWAYS_ON] is True
    assert defaults[CONF_FAST_POLL_WHEN_QUEUED] is False
    # Schema exposes Always on, and no longer offers retired frame_sleep_minutes.
    field_names = {str(k) for k in schema}
    assert "frame_sleep_minutes" not in field_names
    assert CONF_FRAME_ALWAYS_ON in field_names
    assert CONF_FAST_POLL_WHEN_QUEUED in field_names
    assert CONF_INFO_BOX_ENABLED in field_names
    assert CONF_INFO_BOX_POSITION in field_names
    assert CONF_INFO_BOX_STYLE in field_names
    assert defaults[CONF_INFO_BOX_ENABLED] is False
    assert defaults[CONF_INFO_BOX_POSITION] == "bottom_left"
    assert defaults[CONF_INFO_BOX_STYLE] == "museum_placard"
    # Frame Type is fixed at add time — not re-offered when size is already set
    # and no other type shares its resolution and byte layout (7.3" has none).
    assert "resolution" not in field_names


async def test_official_fraimic_sizes_default_landscape_flip_on(hass, make_frame_entry):
    """13.3"/31.5" are portrait-native; unlocked landscape images land
    upside down unless flipped, so the option defaults on without the user
    ever having saved it (options dict starts empty at add time)."""
    entry = make_frame_entry(size="13.3")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    defaults = {
        str(k): k.default() for k in schema if getattr(k, "default", None) is not None
    }
    assert defaults[CONF_ROTATE_LANDSCAPE_180] is True


async def test_clone_size_does_not_default_landscape_flip_on(hass, make_frame_entry):
    entry = make_frame_entry(size="13.3_clone")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    defaults = {
        str(k): k.default() for k in schema if getattr(k, "default", None) is not None
    }
    assert defaults[CONF_ROTATE_LANDSCAPE_180] is False


async def test_color_pipeline_field_defaults_to_vivid_for_spectra_frame(
    hass, make_frame_entry
):
    """CONF_COLOR_PIPELINE (KPF 7's Fraimic-style Atkinson pipeline) must be
    offered for a plain Spectra frame and default to "vivid" when never
    saved -- vivid is the product default for every Fraimic frame as of
    2026-08-12; a frame on weak hardware opts back to "fast" explicitly."""
    entry = make_frame_entry(size="13.3")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    field_names = {str(k) for k in schema}
    assert CONF_COLOR_PIPELINE in field_names
    defaults = {
        str(k): k.default() for k in schema if getattr(k, "default", None) is not None
    }
    assert defaults[CONF_COLOR_PIPELINE] == "vivid"


async def test_color_pipeline_field_reflects_saved_vivid_choice(hass, make_frame_entry):
    entry = make_frame_entry(size="31.5", options={CONF_COLOR_PIPELINE: "vivid"})
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    defaults = {
        str(k): k.default() for k in schema if getattr(k, "default", None) is not None
    }
    assert defaults[CONF_COLOR_PIPELINE] == "vivid"


async def test_color_pipeline_field_hidden_for_samsung(hass):
    """Samsung (PNG codec) never dithers -- the field would be meaningless
    and misleading there, so it must not appear on that driver's form."""
    from pytest_homeassistant_custom_component.common import MockConfigEntry

    from custom_components.digital_frames.const import DOMAIN, SAMSUNG_SIZE_LABEL

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_DRIVER: DRIVER_SAMSUNG,
            "host": "192.168.1.60",
            "name": "Samsung Display",
            "width": 2560,
            "height": 1440,
            "size": SAMSUNG_SIZE_LABEL,
        },
    )
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    field_names = {str(k) for k in schema}
    assert CONF_COLOR_PIPELINE not in field_names


async def test_official_form_defaults_use_detected_keep_awake(
    hass, make_frame_entry
):
    """Official panels: form defaults show scraped actuals, not stale options."""
    from types import SimpleNamespace

    from custom_components.digital_frames.const import DOMAIN

    entry = make_frame_entry(
        size="13.3",  # official profile
        mac="3cdc75737330",  # official OUI
        options={
            CONF_FRAME_ALWAYS_ON: False,  # option says off…
        },
    )
    entry.add_to_hass(hass)
    # …but the device reports always-on (as scraped from /info).
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = SimpleNamespace(
        data={"keep_awake_actual": True}
    )

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    defaults = {
        str(k): k.default() for k in schema if getattr(k, "default", None) is not None
    }
    assert defaults[CONF_FRAME_ALWAYS_ON] is True
    assert "frame_sleep_minutes" not in defaults


async def test_size_unset_leaves_unset_option_available(hass, make_frame_entry):
    entry = make_frame_entry(size="")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    # Legacy entries without a type still get a Frame Type (resolution) field.
    resolution_key = next(k for k in schema if str(k) == "resolution")
    assert "" in schema[resolution_key].container


async def test_save_backfills_size_into_entry_data(hass, make_frame_entry):
    entry = make_frame_entry(size="")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            "scan_interval": 300,
            CONF_FAST_POLL_WHEN_QUEUED: False,
            CONF_FRAME_ALWAYS_ON: False,
            "resolution": "13.3",
            CONF_ROTATION_EDGE: "left",
            "rotate_portrait_180": False,
            "rotate_landscape_180": False,
        },
    )

    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert entry.data[CONF_SIZE] == "13.3"
    assert result["data"][CONF_FRAME_ALWAYS_ON] is False
    assert result["data"][CONF_FAST_POLL_WHEN_QUEUED] is False


async def test_orientation_lock_carried_through_unrelated_save(hass, make_frame_entry):
    entry = make_frame_entry(options={CONF_ORIENTATION: ORIENTATION_PORTRAIT})
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            "scan_interval": 600,
            CONF_FAST_POLL_WHEN_QUEUED: True,
            CONF_FRAME_ALWAYS_ON: True,
            CONF_ROTATION_EDGE: EDGE_RIGHT,
            "rotate_portrait_180": False,
            "rotate_landscape_180": True,
        },
    )

    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert result["data"][CONF_ORIENTATION] == ORIENTATION_PORTRAIT
    assert result["data"][CONF_ROTATION_EDGE] == EDGE_RIGHT
    assert result["data"][CONF_ROTATE_LANDSCAPE_180] is True
    assert result["data"][CONF_FRAME_ALWAYS_ON] is True
    assert result["data"][CONF_FAST_POLL_WHEN_QUEUED] is True


async def test_scan_interval_below_minimum_rejected(hass, make_frame_entry):
    entry = make_frame_entry()
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"]

    import pytest

    with pytest.raises(vol.Invalid):
        schema({"scan_interval": 10})


async def test_frame_sleep_minutes_is_retired_from_schema(hass, make_frame_entry):
    entry = make_frame_entry(options={"frame_sleep_minutes": 15})
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    field_names = {str(k) for k in result["data_schema"].schema}
    assert "frame_sleep_minutes" not in field_names


async def test_frame_type_can_be_relabelled_between_same_layout_types(
    hass, make_frame_entry
):
    """A 13.3" added as official can be corrected to DAS2 Frames without removing
    it: the types share resolution and byte layout, so nothing about the packed
    payload changes. Types with a different layout are not offered."""
    entry = make_frame_entry(size="13.3")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    key = next(k for k in schema if str(k) == "resolution")
    offered = set(schema[key].container)
    assert {"13.3", "13.3_clone", "13.3_das2"} <= offered
    assert "7.3" not in offered and "31.5" not in offered

    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {"resolution": "13.3_das2", "scan_interval": 300},
    )
    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert entry.data[CONF_SIZE] == "13.3_das2"


async def test_31_5_frame_type_can_be_relabelled_to_das2(hass, make_frame_entry):
    """A 31.5" added as official can be relabelled to 31.5_das2 in Options
    because both share 1440x2560 and split_8_bands_vchunks."""
    entry = make_frame_entry(size="31.5")
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    key = next(k for k in schema if str(k) == "resolution")
    offered = set(schema[key].container)
    assert offered == {"31.5", "31.5_das2"}

    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {"resolution": "31.5_das2", "scan_interval": 300},
    )
    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert entry.data[CONF_SIZE] == "31.5_das2"


async def test_info_box_fields_offered_for_samsung_and_default_off(hass):
    """Info Box is a composition setting, not Spectra-only -- every driver
    gets the same on/off + placement + style fields, defaulting off."""
    from pytest_homeassistant_custom_component.common import MockConfigEntry

    from custom_components.digital_frames.const import DOMAIN, SAMSUNG_SIZE_LABEL

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_DRIVER: DRIVER_SAMSUNG,
            "host": "192.168.1.60",
            "name": "Samsung Display",
            "width": 2560,
            "height": 1440,
            "size": SAMSUNG_SIZE_LABEL,
        },
    )
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    schema = result["data_schema"].schema
    field_names = {str(k) for k in schema}
    assert CONF_INFO_BOX_ENABLED in field_names
    defaults = {
        str(k): k.default() for k in schema if getattr(k, "default", None) is not None
    }
    assert defaults[CONF_INFO_BOX_ENABLED] is False


async def test_info_box_switch_setting_carried_through_partial_save(
    hass, make_frame_entry
):
    entry = make_frame_entry(
        options={
            CONF_INFO_BOX_ENABLED: True,
            CONF_INFO_BOX_POSITION: "top_right",
            CONF_INFO_BOX_STYLE: "solid_dark",
        }
    )
    entry.add_to_hass(hass)

    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            "scan_interval": 300,
            CONF_FAST_POLL_WHEN_QUEUED: False,
            CONF_FRAME_ALWAYS_ON: False,
            CONF_ROTATION_EDGE: "left",
            "rotate_portrait_180": False,
            "rotate_landscape_180": True,
        },
    )
    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert result["data"][CONF_INFO_BOX_ENABLED] is True
    assert result["data"][CONF_INFO_BOX_POSITION] == "top_right"
    assert result["data"][CONF_INFO_BOX_STYLE] == "solid_dark"
