"""Per-frame Info Box settings, precedence, and metadata fallbacks (KPF 45).

If this silently breaks: a frame with Info Box on still shows a clean
photo, Image of the Day overlay precedence is inverted, or missing
title/date/artist print as blanks or "Unknown".
"""

from __future__ import annotations

import io

from PIL import Image
import pytest

from custom_components.digital_frames.const import (
    CONF_INFO_BOX_ENABLED,
    CONF_INFO_BOX_POSITION,
    CONF_INFO_BOX_STYLE,
)
from custom_components.digital_frames.helpers import RenderSpec
from custom_components.digital_frames.info_box import (
    async_maybe_encode_source_with_info_box,
    effective_overlay_source,
    info_box_enabled_for_entry,
    info_box_position_for_entry,
    info_box_style_for_entry,
    metadata_from_feed,
    metadata_from_image_bytes,
    title_from_filename,
)
from custom_components.digital_frames.library import LibraryManager
from custom_components.digital_frames.panel_codec import encode_for_panel


def _jpeg_with_exif(
    *,
    description: str | None = None,
    artist: str | None = None,
    datetime_original: str | None = None,
    copyright_: str | None = None,
) -> bytes:
    img = Image.new("RGB", (80, 100), (30, 90, 140))
    exif = img.getexif()
    if description:
        exif[270] = description
    if artist:
        exif[315] = artist
    if copyright_:
        exif[33432] = copyright_
    if datetime_original:
        exif[36867] = datetime_original
        try:
            ifd = exif.get_ifd(0x8769)
            ifd[36867] = datetime_original
        except Exception:  # noqa: BLE001
            pass
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif)
    return buf.getvalue()


@pytest.mark.parametrize(
    ("frame_enabled", "iotd_enabled", "is_iotd_image", "expected"),
    [
        (False, False, False, None),
        (False, False, True, None),
        (True, False, False, "frame"),
        (True, False, True, "frame"),
        (False, True, False, None),
        (False, True, True, "iotd"),
        (True, True, False, "frame"),
        (True, True, True, "iotd"),
    ],
)
def test_precedence_matrix(frame_enabled, iotd_enabled, is_iotd_image, expected):
    assert (
        effective_overlay_source(
            frame_enabled=frame_enabled,
            iotd_enabled=iotd_enabled,
            is_iotd_image=is_iotd_image,
        )
        == expected
    )


def test_existing_frames_default_info_box_off(make_frame_entry):
    entry = make_frame_entry()
    assert info_box_enabled_for_entry(entry) is False
    assert info_box_position_for_entry(entry) == "bottom_left"
    assert info_box_style_for_entry(entry) == "museum_placard"


def test_invalid_saved_placement_and_style_fall_back(make_frame_entry):
    entry = make_frame_entry(
        options={
            CONF_INFO_BOX_ENABLED: True,
            CONF_INFO_BOX_POSITION: "middle_nowhere",
            CONF_INFO_BOX_STYLE: "comic_sans",
        }
    )
    assert info_box_enabled_for_entry(entry) is True
    assert info_box_position_for_entry(entry) == "bottom_left"
    assert info_box_style_for_entry(entry) == "museum_placard"


def test_metadata_from_exif_prefers_datetime_original_and_artist():
    raw = _jpeg_with_exif(
        description="Harbor at Dusk",
        artist="Claude Monet",
        datetime_original="1872:06:15 08:30:00",
    )
    meta = metadata_from_image_bytes(raw, filename="IMG_0001.jpg")
    assert meta["title"] == "Harbor at Dusk"
    assert meta["artist"] == "Claude Monet"
    assert meta["date"] == "1872-06-15"
    assert meta["source"] == ""
    assert "Unknown" not in meta.values()


def test_metadata_falls_back_to_copyright_and_filename():
    raw = _jpeg_with_exif(copyright_="Ansel Adams Trust")
    meta = metadata_from_image_bytes(raw, filename="yosemite_valley.jpg")
    assert meta["title"] == "yosemite valley"
    assert meta["artist"] == "Ansel Adams Trust"
    assert meta["date"] == ""


def test_metadata_uses_voice_name_when_no_exif_title():
    raw = _jpeg_with_exif()
    meta = metadata_from_image_bytes(
        raw, filename="scan001.jpg", voice_name="Grandma's garden"
    )
    assert meta["title"] == "Grandma's garden"
    assert meta["artist"] == ""
    assert meta["date"] == ""


def test_metadata_omits_unknown_and_blank_fields():
    meta = metadata_from_image_bytes(b"not-an-image", filename="")
    assert meta == {"title": "", "date": "", "artist": "", "source": ""}
    assert metadata_from_feed({"title": "", "artist": "", "date": "", "source": ""}) is None
    assert metadata_from_feed(None) is None
    feed = metadata_from_feed(
        {"title": "The Bedroom", "artist": "Vincent van Gogh", "date": "1889", "source": ""}
    )
    assert feed["title"] == "The Bedroom"
    assert feed["source"] == ""


def test_title_from_filename_strips_extension_and_separators():
    assert title_from_filename("Wheat_Field-with-Cypresses.png") == (
        "Wheat Field with Cypresses"
    )
    assert title_from_filename("") == ""


@pytest.fixture
async def library_manager(hass):
    manager = LibraryManager(hass)
    await manager.async_load()
    return manager


async def test_library_send_without_entry_or_with_box_off_matches_clean_encode(
    hass, library_manager, sample_image_bytes, make_frame_entry
):
    record = await library_manager.async_upload(
        "photo.jpg", sample_image_bytes(400, 500)
    )
    spec = RenderSpec(width=1200, height=1600, rotation=0, locked=True)
    clean = await library_manager.async_get_bin_for_send(
        record["image_id"], spec, codec_id="jpeg_q90"
    )
    entry = make_frame_entry(options={CONF_INFO_BOX_ENABLED: False})
    entry.add_to_hass(hass)
    off = await library_manager.async_get_bin_for_send(
        record["image_id"], spec, codec_id="jpeg_q90", entry=entry
    )
    assert off == clean


async def test_library_send_with_frame_info_box_on_differs_from_clean_encode(
    hass, library_manager, make_frame_entry
):
    raw = _jpeg_with_exif(
        description="The Bedroom",
        artist="Vincent van Gogh",
        datetime_original="1888:10:01 00:00:00",
    )
    record = await library_manager.async_upload("bedroom.jpg", raw)
    spec = RenderSpec(width=1200, height=1600, rotation=0, locked=True)
    entry_off = make_frame_entry(
        entry_id="frame_off", options={CONF_INFO_BOX_ENABLED: False}
    )
    entry_on = make_frame_entry(
        entry_id="frame_on",
        options={
            CONF_INFO_BOX_ENABLED: True,
            CONF_INFO_BOX_POSITION: "bottom_left",
            CONF_INFO_BOX_STYLE: "museum_placard",
        },
    )
    entry_off.add_to_hass(hass)
    entry_on.add_to_hass(hass)

    clean = await library_manager.async_get_bin_for_send(
        record["image_id"], spec, codec_id="jpeg_q90", entry=entry_off
    )
    stamped = await library_manager.async_get_bin_for_send(
        record["image_id"], spec, codec_id="jpeg_q90", entry=entry_on
    )
    assert stamped != clean
    assert stamped.startswith(b"\xff\xd8")

    # Overlayed payloads must not pollute the shared clean cache.
    cached_again = await library_manager.async_get_bin_for_send(
        record["image_id"], spec, codec_id="jpeg_q90", entry=entry_off
    )
    assert cached_again == clean


async def test_library_send_uses_iotd_feed_metadata_when_present(
    hass, library_manager, make_frame_entry
):
    from custom_components.digital_frames.skills import SkillManager

    raw = _jpeg_with_exif()  # no EXIF title/artist
    record = await library_manager.async_upload("aic_today.jpg", raw)
    skills = SkillManager(hass, library_manager, scene_packs=object())
    await skills.async_load()
    await skills._async_record_feed_metadata(
        record["image_id"],
        {
            "title": "The Bedroom",
            "artist": "Vincent van Gogh",
            "date": "1888",
            "source": "Art Institute of Chicago",
        },
    )
    from custom_components.digital_frames.const import DOMAIN

    hass.data.setdefault(DOMAIN, {})["_skills"] = skills

    spec = RenderSpec(width=800, height=480, rotation=0, locked=True)
    entry = make_frame_entry(
        width=800,
        height=480,
        size="7.3",
        options={CONF_INFO_BOX_ENABLED: True},
    )
    entry.add_to_hass(hass)
    stamped = await library_manager.async_get_bin_for_send(
        record["image_id"], spec, codec_id="jpeg_q90", entry=entry
    )
    # Decode and confirm the placard landed (white museum card in a corner).
    preview = Image.open(io.BytesIO(stamped)).convert("RGB")
    pw, ph = preview.size
    corner = list(preview.crop((0, int(ph * 0.7), int(pw * 0.45), ph)).getdata())
    assert any(r > 200 and g > 200 and b > 200 for r, g, b in corner)


async def test_direct_upload_encode_applies_frame_info_box(
    hass, make_frame_entry
):
    raw = _jpeg_with_exif(description="Cafe Terrace", artist="Vincent van Gogh")
    spec = RenderSpec(width=800, height=480, rotation=0, locked=True)
    entry_off = make_frame_entry(
        width=800, height=480, size="7.3", options={CONF_INFO_BOX_ENABLED: False}
    )
    entry_on = make_frame_entry(
        entry_id="on",
        width=800,
        height=480,
        size="7.3",
        options={CONF_INFO_BOX_ENABLED: True},
    )
    assert (
        await async_maybe_encode_source_with_info_box(
            hass, entry_off, raw, spec, "jpeg_q90", filename="cafe.jpg"
        )
        is None
    )
    overlaid = await async_maybe_encode_source_with_info_box(
        hass, entry_on, raw, spec, "jpeg_q90", filename="cafe.jpg"
    )
    assert overlaid is not None
    wire, preview = overlaid
    clean = encode_for_panel(raw, 800, 480, 0, True, codec_id="jpeg_q90")
    assert wire != clean
    assert preview.startswith(b"\x89PNG")


async def test_wallpaper_dest_box_skips_frame_info_box(hass, make_frame_entry):
    raw = _jpeg_with_exif(description="Span")
    spec = RenderSpec(width=800, height=480, rotation=0, locked=True)
    entry = make_frame_entry(
        width=800,
        height=480,
        size="7.3",
        options={CONF_INFO_BOX_ENABLED: True},
    )
    skipped = await async_maybe_encode_source_with_info_box(
        hass,
        entry,
        raw,
        spec,
        "jpeg_q90",
        crop_box=(0.0, 0.0, 1.0, 1.0),
        dest_box=(0.0, 0.0, 0.5, 1.0),
    )
    assert skipped is None
