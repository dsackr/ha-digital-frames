"""Registry of every frame type the integration knows how to drive.

A "frame type" is identified by the same label stored in a config entry's
CONF_SIZE (e.g. "13.3") and declares everything about that physical panel
that isn't derivable from its pixel resolution alone:

- which **PanelCodec** packs pixels for the wire (see panel_codec.py /
  image_converter.py) — e.g. Spectra 6 split-half vs sequential
- transport hints such as image-upload timeout (ESP32 redraws block long)
- whether it's an official Fraimic panel or a community build

This registry exists so that adding support for a new panel is an explicit,
validated registration -- not a resolution tuple silently dropped into a
frozenset and hoped to never collide with another panel's requirements.

See docs/FRAME_PORT.md: core vs driver/transport vs codec layers. The 7.3"
panel is not "identical clone bytes" of official Fraimic — it shares a
local Spectra HTTP transport family but uses a different codec
(spectra6_sequential) and needs a long send timeout.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry

# Byte layouts a panel's .bin format can use -- see image_converter.py's
# module docstring for what these mean on the wire.
LAYOUT_SPLIT_HALF = "split_half"
LAYOUT_SEQUENTIAL = "sequential"
LAYOUT_SPLIT_TOP_BOTTOM = "split_top_bottom"
# 31.5" EL315: 8 gate bands bottom-up (two of them thin), left/right halves,
# vertical chunk transpose, 25% gate-line padding on the wire. Reverse-
# engineered on glass 2026-08-04; see image_converter._pack_split_8_bands_vchunks.
LAYOUT_SPLIT_8_BANDS_VCHUNKS = "split_8_bands_vchunks"

# Stable codec ids (cache keys / FramePort preferred_payload family).
# These name *how* pixels become wire bytes — not marketing origin.
CODEC_SPECTRA6_SPLIT_HALF = "spectra6_split_half"
CODEC_SPECTRA6_SEQUENTIAL = "spectra6_sequential"
CODEC_SPECTRA6_SPLIT_TOP_BOTTOM = "spectra6_split_top_bottom"
CODEC_SPECTRA6_SPLIT_8_BANDS_VCHUNKS = "spectra6_split_8_bands_vchunks"

_LAYOUT_TO_CODEC: dict[str, str] = {
    LAYOUT_SPLIT_HALF: CODEC_SPECTRA6_SPLIT_HALF,
    LAYOUT_SEQUENTIAL: CODEC_SPECTRA6_SEQUENTIAL,
    LAYOUT_SPLIT_TOP_BOTTOM: CODEC_SPECTRA6_SPLIT_TOP_BOTTOM,
    LAYOUT_SPLIT_8_BANDS_VCHUNKS: CODEC_SPECTRA6_SPLIT_8_BANDS_VCHUNKS,
}

ORIGIN_OFFICIAL = "official"
ORIGIN_CLONE = "clone"

# Vendor string reported by the spectra-frames firmware in /api/info.
VENDOR_DAS2 = "DAS2"

# Default image-upload HTTP timeout (seconds). Large panels (31.5" 2.3MB) and
# slow ESP32 sequential panels need ample headroom (up to 10 minutes) because
# the frame receives the body then blocks the HTTP response on the multi-stage
# e-ink redraw cycle.
DEFAULT_SEND_TIMEOUT_S = 600


@dataclass(frozen=True)
class FrameType:
    """One registered panel type (local Spectra HTTP driver family)."""

    id: str  # matches CONF_SIZE, e.g. "13.3"
    display_name: str
    resolution: tuple[int, int]
    byte_layout: str  # LAYOUT_SPLIT_HALF | LAYOUT_SEQUENTIAL
    origin: str  # ORIGIN_OFFICIAL | ORIGIN_CLONE
    platform: str | None = None  # e.g. "Raspberry Pi Zero", "ESP32-C6"
    # Firmware vendor string the frame reports in /api/info ("vendor"). DAS2
    # frames run the spectra-frames firmware; other community builds leave it unset.
    vendor: str | None = None
    send_timeout_s: int = DEFAULT_SEND_TIMEOUT_S

    @property
    def codec_id(self) -> str:
        """Stable id for the PanelCodec that packs this panel's payload."""
        try:
            return _LAYOUT_TO_CODEC[self.byte_layout]
        except KeyError as err:
            raise ValueError(
                f"Frame type '{self.id}' has unknown byte_layout "
                f"{self.byte_layout!r}"
            ) from err


# Verified against E Ink's EL133UF1 (13.3", portrait-native) for the 13.3"
# panels, and against on-glass reverse engineering (2026-08-04) for the
# 31.5": that panel is portrait-native 1440x2560 as mounted (Good Display
# GDEP315C01 markets it landscape 2560x1440) and uses the banded
# vertical-chunk wire format with a fixed 2,304,000-byte payload -- 25%
# larger than width*height/2 because two of its eight gate bands carry 320
# padding lines each. Community entries include API-compatible builds; the
# 7.3" uses sequential packing (Waveshare E6 / epd7in3e-style), not Fraimic
# split-half — same transport family, different codec (see
# docs/FRAME_PORT.md §1.1).
FRAME_TYPES: dict[str, FrameType] = {
    "13.3": FrameType(
        id="13.3",
        display_name='Fraimic Canvas 13.3"',
        resolution=(1200, 1600),
        byte_layout=LAYOUT_SPLIT_HALF,
        origin=ORIGIN_OFFICIAL,
        send_timeout_s=600,
    ),
    "31.5": FrameType(
        id="31.5",
        display_name='Fraimic Canvas 31.5"',
        resolution=(1440, 2560),
        byte_layout=LAYOUT_SPLIT_8_BANDS_VCHUNKS,
        origin=ORIGIN_OFFICIAL,
        send_timeout_s=600,
    ),
    "13.3_clone": FrameType(
        id="13.3_clone",
        display_name='13.3" Community Clone',
        resolution=(1200, 1600),
        byte_layout=LAYOUT_SPLIT_HALF,
        origin=ORIGIN_CLONE,
        platform="Raspberry Pi Zero",
        send_timeout_s=600,
    ),
    "13.3_das2": FrameType(
        id="13.3_das2",
        display_name='DAS2 Frames 13.3" (ESP32-S3)',
        resolution=(1200, 1600),
        byte_layout=LAYOUT_SPLIT_HALF,
        origin=ORIGIN_CLONE,
        platform="ESP32-S3",
        vendor=VENDOR_DAS2,
        send_timeout_s=600,
    ),
    "31.5_das2": FrameType(
        id="31.5_das2",
        display_name='DAS2 Frames 31.5" (ESP32-S3)',
        resolution=(1440, 2560),
        byte_layout=LAYOUT_SPLIT_8_BANDS_VCHUNKS,
        origin=ORIGIN_CLONE,
        platform="ESP32-S3",
        vendor=VENDOR_DAS2,
        send_timeout_s=600,
    ),
    "7.3": FrameType(
        id="7.3",
        display_name='DAS2 Frames 7.3" (ESP32-C6)',
        resolution=(800, 480),
        byte_layout=LAYOUT_SEQUENTIAL,
        origin=ORIGIN_CLONE,
        platform="ESP32-C6",
        vendor=VENDOR_DAS2,
        # Redraw blocks the HTTP response; see coordinator.async_send_image.
        send_timeout_s=600,
    ),
}


def _validate_registry() -> None:
    """Two frame types sharing a resolution must agree on codec (byte layout)
    -- the .bin cache is keyed by resolution, not frame type id / codec_id,
    so a mismatch here would silently serve the wrong bytes to one of them.
    Fail loudly at import time instead. Phase 2 may key the cache on
    codec_id; until then this invariant stays hard."""
    seen: dict[tuple[int, int], FrameType] = {}
    for frame_type in FRAME_TYPES.values():
        # Force codec_id validation at import.
        _ = frame_type.codec_id
        prior = seen.get(frame_type.resolution)
        if prior is not None and prior.byte_layout != frame_type.byte_layout:
            raise ValueError(
                f"Frame types '{prior.id}' and '{frame_type.id}' share "
                f"resolution {frame_type.resolution} but declare different "
                f"codecs ('{prior.codec_id}' vs '{frame_type.codec_id}'). "
                f"The .bin cache can't distinguish them at that resolution "
                f"-- give one of them a distinct resolution, or extend the "
                f"cache key to include codec_id."
            )
        seen[frame_type.resolution] = frame_type


_validate_registry()


def frame_type_for_resolution(width: int, height: int) -> FrameType:
    """Return the registered FrameType for (width, height).

    Orientation-agnostic: (height, width) matches too. Some frames report
    swapped dimensions from /api/info after being physically rotated, and the
    coordinator persists whatever the frame reports -- the physical panel
    (and its codec) is the same either way.

    When two types share a resolution they agree on codec (see
    _validate_registry); the first match is returned.
    """
    for frame_type in FRAME_TYPES.values():
        if frame_type.resolution in ((width, height), (height, width)):
            return frame_type
    raise ValueError(
        f"No registered frame type has resolution {width}x{height}"
    )


def frame_types_for_vendor(vendor: str) -> list[FrameType]:
    """Registered frame types whose firmware reports this /api/info vendor."""
    return [ft for ft in FRAME_TYPES.values() if ft.vendor == vendor]


def byte_layout_for_resolution(width: int, height: int) -> str:
    """Return the .bin byte layout registered for (width, height).

    Prefer codec_id_for_resolution / panel_codec when adding new call sites;
    this remains for packers and external scripts that speak layout names.
    """
    return frame_type_for_resolution(width, height).byte_layout


def codec_id_for_resolution(width: int, height: int) -> str:
    """Return the PanelCodec id for a panel at this resolution."""
    return frame_type_for_resolution(width, height).codec_id


def send_timeout_for_entry(entry: "ConfigEntry") -> int:
    """Image-upload timeout (seconds) for a config entry's panel profile.

    Prefers CONF_SIZE when present; falls back to stored width/height; then
    DEFAULT_SEND_TIMEOUT_S.
    """
    # Local import avoids a hard dependency cycle with const at module load
    # in odd import orders; CONF_SIZE is a plain string key.
    size = entry.data.get("size")
    if isinstance(size, str) and size in FRAME_TYPES:
        return FRAME_TYPES[size].send_timeout_s

    width = entry.data.get("width")
    height = entry.data.get("height")
    if isinstance(width, int) and isinstance(height, int) and width > 0 and height > 0:
        try:
            return frame_type_for_resolution(width, height).send_timeout_s
        except ValueError:
            pass
    return DEFAULT_SEND_TIMEOUT_S
