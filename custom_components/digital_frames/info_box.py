"""Per-frame metadata Info Box settings, precedence, and metadata lookup.

The Image of the Day skill already stamps a placard via
``image_overlay.compose_feed_image_with_overlay``. This module reuses that
same renderer for a per-frame on/off setting so every image sent to a
frame can carry the box.

Precedence (effective overlay = frame setting OR IOTD skill setting):

* Frame ON: every image sent to that frame gets the box, including Image
  of the Day images even when the IOTD job has the overlay OFF.
* Frame OFF and IOTD job ON: Image of the Day images get the box; all
  other images sent to that frame do not.
* Both OFF: no box.
* Both ON: Image of the Day images use the IOTD job's placement/style;
  every other image uses the frame's placement/style.

Missing metadata fields are omitted rather than printed as blanks or
"Unknown".
"""

from __future__ import annotations

import io
import os
import re
from typing import TYPE_CHECKING, Any

from .const import (
    CONF_COLOR_PIPELINE,
    CONF_INFO_BOX_ENABLED,
    CONF_INFO_BOX_POSITION,
    CONF_INFO_BOX_STYLE,
    DEFAULT_COLOR_PIPELINE,
    DEFAULT_INFO_BOX_ENABLED,
    DOMAIN,
)
from .image_overlay import (
    DEFAULT_OVERLAY_POSITION,
    DEFAULT_OVERLAY_STYLE,
    OVERLAY_POSITIONS,
    OVERLAY_STYLES,
    compose_feed_image_with_overlay,
)

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
    from homeassistant.core import HomeAssistant

    from .helpers import RenderSpec
    from .library import LibraryImage, LibraryManager

# Pillow EXIF tag ids
_EXIF_IMAGE_DESCRIPTION = 270
_EXIF_ARTIST = 315
_EXIF_COPYRIGHT = 33432
_EXIF_DATETIME = 306
_EXIF_DATETIME_ORIGINAL = 36867
_EXIF_DATETIME_DIGITIZED = 36868

_EXIF_DATE_RE = re.compile(
    r"^(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?"
)

OVERLAY_POSITION_LABELS: dict[str, str] = {
    "bottom_left": "Bottom Left",
    "bottom_center": "Bottom Center",
    "bottom_right": "Bottom Right",
    "top_left": "Top Left",
    "top_center": "Top Center",
    "top_right": "Top Right",
}

OVERLAY_STYLE_LABELS: dict[str, str] = {
    "museum_placard": "Museum Placard",
    "shadow_box": "Shadow Box (Translucent Overlay)",
    "solid_light": "Bold Text on Solid Light",
    "solid_dark": "Bold Text on Solid Dark",
}


def info_box_enabled_for_entry(entry: "ConfigEntry | None") -> bool:
    """Return whether *entry* has the per-frame Info Box turned on."""
    if entry is None:
        return False
    options = getattr(entry, "options", None)
    getter = getattr(options, "get", None)
    if not callable(getter):
        return False
    # Strict True: HA stores a real bool. A missing key, False, or a test
    # MagicMock must not accidentally turn the overlay on.
    return getter(CONF_INFO_BOX_ENABLED, DEFAULT_INFO_BOX_ENABLED) is True


def info_box_position_for_entry(entry: "ConfigEntry | None") -> str:
    if entry is None:
        return DEFAULT_OVERLAY_POSITION
    pos = str(entry.options.get(CONF_INFO_BOX_POSITION) or DEFAULT_OVERLAY_POSITION)
    return pos if pos in OVERLAY_POSITIONS else DEFAULT_OVERLAY_POSITION


def info_box_style_for_entry(entry: "ConfigEntry | None") -> str:
    if entry is None:
        return DEFAULT_OVERLAY_STYLE
    style = str(entry.options.get(CONF_INFO_BOX_STYLE) or DEFAULT_OVERLAY_STYLE)
    return style if style in OVERLAY_STYLES else DEFAULT_OVERLAY_STYLE


def effective_overlay_source(
    *, frame_enabled: bool, iotd_enabled: bool, is_iotd_image: bool
) -> str | None:
    """Return ``"iotd"``, ``"frame"``, or ``None`` for who supplies the overlay.

    Image of the Day skill overlay ON wins for IOTD images (its option set).
    Otherwise the frame setting applies to every image, including IOTD
    images when the skill overlay is off.
    """
    if is_iotd_image and iotd_enabled:
        return "iotd"
    if frame_enabled:
        return "frame"
    return None


def _clean(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        try:
            value = value.decode("utf-8", errors="replace")
        except Exception:  # noqa: BLE001
            return ""
    return " ".join(str(value).split())


def _format_exif_date(raw: str) -> str:
    text = _clean(raw)
    if not text:
        return ""
    match = _EXIF_DATE_RE.match(text)
    if not match:
        return text
    year, month, day = match.group(1), match.group(2), match.group(3)
    if month == "00" or day == "00":
        return year
    return f"{year}-{month}-{day}"


def title_from_filename(filename: str | None) -> str:
    """Humanize a stored filename into a display title."""
    name = os.path.basename(str(filename or "")).strip()
    if not name:
        return ""
    stem, _ext = os.path.splitext(name)
    stem = stem.replace("_", " ").replace("-", " ")
    return " ".join(stem.split())


def metadata_from_image_bytes(
    raw_bytes: bytes | None,
    *,
    filename: str | None = None,
    voice_name: str | None = None,
) -> dict[str, str]:
    """Build overlay metadata from EXIF plus filename / voice name fallbacks.

    Title preference: EXIF ImageDescription, then *voice_name*, then a
    humanized filename. Date prefers DateTimeOriginal (photo taken), then
    DateTimeDigitized, then DateTime. Artist prefers EXIF Artist, then
    Copyright. Empty fields stay empty.
    """
    title = ""
    artist = ""
    date = ""
    if raw_bytes:
        try:
            from PIL import Image  # noqa: PLC0415

            with Image.open(io.BytesIO(raw_bytes)) as img:
                exif = img.getexif()
                ifd: dict[Any, Any] = {}
                if exif:
                    title = _clean(exif.get(_EXIF_IMAGE_DESCRIPTION))
                    artist = _clean(exif.get(_EXIF_ARTIST)) or _clean(
                        exif.get(_EXIF_COPYRIGHT)
                    )
                    try:
                        ifd = dict(exif.get_ifd(0x8769) or {})
                    except Exception:  # noqa: BLE001
                        ifd = {}
                    date = _format_exif_date(
                        _clean(ifd.get(_EXIF_DATETIME_ORIGINAL))
                        or _clean(exif.get(_EXIF_DATETIME_ORIGINAL))
                        or _clean(ifd.get(_EXIF_DATETIME_DIGITIZED))
                        or _clean(exif.get(_EXIF_DATETIME_DIGITIZED))
                        or _clean(exif.get(_EXIF_DATETIME))
                    )
                    if not artist:
                        artist = _clean(ifd.get(_EXIF_ARTIST))
        except Exception:  # noqa: BLE001
            pass

    if not title:
        title = _clean(voice_name) or title_from_filename(filename)
    return {"title": title, "date": date, "artist": artist, "source": ""}


def metadata_from_feed(feed_metadata: dict[str, Any] | None) -> dict[str, str] | None:
    """Return cleaned IOTD feed metadata when any field is present."""
    if not isinstance(feed_metadata, dict):
        return None
    cleaned = {
        "title": _clean(feed_metadata.get("title")),
        "date": _clean(feed_metadata.get("date")),
        "artist": _clean(feed_metadata.get("artist")),
        "source": _clean(feed_metadata.get("source")),
    }
    if not any(cleaned.values()):
        return None
    return cleaned


def feed_metadata_for_hass(hass: "HomeAssistant | None", image_id: str) -> dict[str, str] | None:
    """Look up persisted Image of the Day metadata for *image_id*, if any."""
    if hass is None:
        return None
    skills = (hass.data.get(DOMAIN) or {}).get("_skills")
    getter = getattr(skills, "feed_metadata_for", None)
    if not callable(getter):
        return None
    return metadata_from_feed(getter(image_id))


async def async_metadata_for_library_image(
    hass: "HomeAssistant",
    library: "LibraryManager",
    image_id: str,
    raw_bytes: bytes,
    record: "LibraryImage | None" = None,
) -> dict[str, str]:
    """Resolve overlay metadata for a library image.

    Image of the Day feed metadata wins when present; otherwise EXIF,
    voice name, and filename are used.
    """
    feed = feed_metadata_for_hass(hass, image_id)
    if feed is not None:
        return feed
    if record is None:
        record = await library._find_image(image_id)  # noqa: SLF001
    filename = getattr(record, "filename", None) if record is not None else None
    voice_name = getattr(record, "voice_name", None) if record is not None else None
    return metadata_from_image_bytes(
        raw_bytes, filename=filename, voice_name=voice_name
    )


def compose_with_frame_info_box(
    source_bytes: bytes,
    spec: "RenderSpec",
    entry: "ConfigEntry",
    metadata: dict[str, Any] | None,
    *,
    codec_id: str | None = None,
    crop_box: tuple[float, ...] | list[float] | None = None,
    dest_box: tuple[float, ...] | list[float] | None = None,
) -> tuple[bytes, bytes]:
    """Stamp the frame's Info Box onto *source_bytes* and encode for *entry*."""
    color_pipeline = entry.options.get(CONF_COLOR_PIPELINE, DEFAULT_COLOR_PIPELINE)
    return compose_feed_image_with_overlay(
        source_bytes,
        spec.width,
        spec.height,
        spec.rotation,
        spec.locked,
        metadata,
        position=info_box_position_for_entry(entry),
        style=info_box_style_for_entry(entry),
        codec_id=codec_id,
        color_pipeline=color_pipeline,
        crop_box=crop_box,
        dest_box=dest_box,
    )


async def async_maybe_encode_source_with_info_box(
    hass: "HomeAssistant",
    entry: "ConfigEntry",
    source_bytes: bytes,
    spec: "RenderSpec",
    codec_id: str | None,
    *,
    filename: str | None = None,
    crop_box: tuple[float, ...] | list[float] | None = None,
    dest_box: tuple[float, ...] | list[float] | None = None,
) -> tuple[bytes, bytes] | None:
    """Encode *source_bytes* with the frame Info Box, or return None to keep
    the caller's existing encode path.

    Wallpaper / windowed sends (*dest_box* set) skip the overlay so a
    spanning image is not placarded on every tile. Returning None when the
    frame setting is off preserves the previous encode behavior exactly
    (including each caller's color-pipeline default).
    """
    if dest_box is not None or not info_box_enabled_for_entry(entry):
        return None
    metadata = metadata_from_image_bytes(source_bytes, filename=filename)
    return await hass.async_add_executor_job(
        lambda: compose_with_frame_info_box(
            source_bytes,
            spec,
            entry,
            metadata,
            codec_id=codec_id,
            crop_box=crop_box,
            dest_box=dest_box,
        )
    )
