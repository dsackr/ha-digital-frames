"""Metadata info box overlay for Image of the Day and per-frame sends.

Composes a compact, gallery-grade metadata placard (title, artist/date, source)
onto the target frame's exact effective composition canvas (after auto-rotate
and cover-crop, before panel rotation and Spectra 6 quantization). Drawing at
composition time guarantees that:

- Corner/edge placement is never clipped by cover-cropping.
- Typography stays sharp at native panel DPI on 7.3", 13.3", 31.5", Meural, and
  Samsung frames.
- For Spectra 6 frames, photo enhancement runs *before* the overlay is stamped
  so solid card backgrounds and crisp text avoid sharpening halos.
- Frame rotation (e.g. 90/180/270 deg) rotates the photo and overlay together
  so the placard always lands in the viewer's chosen corner.
"""

from __future__ import annotations

import io
import os
from typing import Any

from PIL import Image, ImageDraw, ImageFont

OVERLAY_POSITIONS: tuple[str, ...] = (
    "bottom_left",
    "bottom_center",
    "bottom_right",
    "top_left",
    "top_center",
    "top_right",
)

OVERLAY_STYLES: tuple[str, ...] = (
    "museum_placard",
    "shadow_box",
    "solid_light",
    "solid_dark",
)

DEFAULT_OVERLAY_POSITION = "bottom_left"
DEFAULT_OVERLAY_STYLE = "museum_placard"

_MODULE_DIR = os.path.dirname(os.path.abspath(__file__))

_SERIF_BOLD_PATHS = (
    os.path.join(_MODULE_DIR, "renderers", "newspaper", "fonts", "LibreBaskerville-Bold.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf",
    "/System/Library/Fonts/Supplemental/Georgia Bold.ttf",
    "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf",
)

_SERIF_REGULAR_PATHS = (
    os.path.join(_MODULE_DIR, "renderers", "newspaper", "fonts", "LibreBaskerville-Regular.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSerif.ttf",
    "/System/Library/Fonts/Supplemental/Georgia.ttf",
    "/System/Library/Fonts/Supplemental/Times New Roman.ttf",
)

_SERIF_ITALIC_PATHS = (
    os.path.join(_MODULE_DIR, "renderers", "newspaper", "fonts", "LibreBaskerville-Italic.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSerifItalic.ttf",
    "/System/Library/Fonts/Supplemental/Georgia Italic.ttf",
    "/System/Library/Fonts/Supplemental/Times New Roman Italic.ttf",
)

_SANS_BOLD_PATHS = (
    os.path.join(_MODULE_DIR, "renderers", "xotd", "fonts", "Outfit-Bold.ttf"),
    os.path.join(_MODULE_DIR, "renderers", "newspaper", "fonts", "Inter-Bold.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
)

_SANS_REGULAR_PATHS = (
    os.path.join(_MODULE_DIR, "renderers", "xotd", "fonts", "Outfit-Regular.ttf"),
    os.path.join(_MODULE_DIR, "renderers", "newspaper", "fonts", "Inter-Regular.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
)

_FONT_CACHE: dict[tuple[str, int], ImageFont.ImageFont | ImageFont.FreeTypeFont] = {}


def _load_font(
    variant: str, size: int
) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    """Load a TrueType font for *variant* at *size* px, with graceful fallback."""
    size = max(10, int(size))
    cache_key = (variant, size)
    cached = _FONT_CACHE.get(cache_key)
    if cached is not None:
        return cached

    candidates_map = {
        "serif_bold": _SERIF_BOLD_PATHS + _SANS_BOLD_PATHS,
        "serif_regular": _SERIF_REGULAR_PATHS + _SANS_REGULAR_PATHS,
        "serif_italic": _SERIF_ITALIC_PATHS + _SERIF_REGULAR_PATHS + _SANS_REGULAR_PATHS,
        "sans_bold": _SANS_BOLD_PATHS + _SERIF_BOLD_PATHS,
        "sans_regular": _SANS_REGULAR_PATHS + _SERIF_REGULAR_PATHS,
    }
    for path in candidates_map.get(variant, _SANS_REGULAR_PATHS):
        if os.path.isfile(path):
            try:
                font = ImageFont.truetype(path, size)
                _FONT_CACHE[cache_key] = font
                return font
            except OSError:
                continue

    try:
        font = ImageFont.load_default(size=size)
    except TypeError:
        font = ImageFont.load_default()
    _FONT_CACHE[cache_key] = font
    return font


def _text_size(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.ImageFont | ImageFont.FreeTypeFont,
) -> tuple[int, int]:
    bbox = draw.textbbox((0, 0), text, font=font)
    return max(0, bbox[2] - bbox[0]), max(0, bbox[3] - bbox[1])


def _wrap_text(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.ImageFont | ImageFont.FreeTypeFont,
    max_width: int,
    max_lines: int,
) -> list[str]:
    """Wrap *text* to fit *max_width*, clamping to *max_lines* with ellipsis."""
    words = text.split()
    if not words:
        return []

    lines: list[str] = []
    current = ""
    idx = 0
    while idx < len(words):
        word = words[idx]
        candidate = f"{current} {word}".strip()
        w, _ = _text_size(draw, candidate, font)
        if w <= max_width or not current:
            current = candidate
            idx += 1
        else:
            lines.append(current)
            current = ""
            if len(lines) == max_lines:
                break

    if current and len(lines) < max_lines:
        lines.append(current)

    truncated = idx < len(words)
    if lines:
        last = lines[-1]
        if truncated and not last.endswith("…"):
            last = f"{last}…"
        while _text_size(draw, last, font)[0] > max_width and len(last) > 2:
            last = last[:-2].rstrip(" ,.;:-") + "…"
        lines[-1] = last

    return lines


def _normalize_metadata(metadata: dict[str, Any] | None) -> tuple[str, str, str]:
    """Return clean (title, byline, source) strings from *metadata*."""
    if not isinstance(metadata, dict):
        return "", "", ""
    title = " ".join(str(metadata.get("title") or "").split())
    artist = " ".join(str(metadata.get("artist") or "").split())
    date = " ".join(str(metadata.get("date") or "").split())
    source = " ".join(str(metadata.get("source") or "").split())

    byline_parts: list[str] = []
    if artist:
        byline_parts.append(artist)
    if date and (not artist or date.lower() not in artist.lower()):
        byline_parts.append(date)
    byline = " · ".join(byline_parts)

    if source and artist and source.lower() == artist.lower():
        source = ""

    return title, byline, source


def render_metadata_overlay(
    image: Image.Image,
    metadata: dict[str, Any] | None,
    *,
    position: str = DEFAULT_OVERLAY_POSITION,
    style: str = DEFAULT_OVERLAY_STYLE,
) -> Image.Image:
    """Stamp a compact metadata info box onto *image* and return a new RGB image.

    *position* must be one of :data:`OVERLAY_POSITIONS` (unknown values fall
    back to ``bottom_left``); *style* must be one of :data:`OVERLAY_STYLES`
    (unknown values fall back to ``museum_placard``).
    """
    title, byline, source = _normalize_metadata(metadata)
    if not (title or byline or source):
        return image.convert("RGB") if image.mode != "RGB" else image.copy()

    pos = position if position in OVERLAY_POSITIONS else DEFAULT_OVERLAY_POSITION
    st = style if style in OVERLAY_STYLES else DEFAULT_OVERLAY_STYLE

    base = image.convert("RGBA")
    width, height = base.size
    min_dim = min(width, height)

    # Responsive metrics tuned from 7.3" (800x480) up to 31.5" (1440x2560).
    margin_x = max(16, int(min_dim * 0.03))
    margin_y = max(16, int(min_dim * 0.03))
    pad_x = max(12, int(min_dim * 0.022))
    pad_y = max(10, int(min_dim * 0.017))
    line_gap = max(4, int(min_dim * 0.006))
    section_gap = max(6, int(min_dim * 0.009))

    title_size = max(16, int(min_dim * 0.026))
    meta_size = max(14, int(min_dim * 0.021))
    source_size = max(12, int(min_dim * 0.016))

    is_museum = st == "museum_placard"
    title_font = _load_font("serif_bold" if is_museum else "sans_bold", title_size)
    # Avoid thin italic strokes on 6-color e-ink -- regular serif/sans stays solid.
    meta_font = _load_font("serif_regular" if is_museum else "sans_regular", meta_size)
    source_font = _load_font("serif_bold" if is_museum else "sans_bold", source_size)

    is_center = pos.endswith("_center")
    max_box_w = min(
        width - 2 * margin_x,
        max(220, int(width * (0.62 if is_center else 0.46))),
    )
    max_text_w = max(80, max_box_w - 2 * pad_x)

    probe = ImageDraw.Draw(base)
    title_lines = _wrap_text(probe, title, title_font, max_text_w, max_lines=2) if title else []
    byline_lines = _wrap_text(probe, byline, meta_font, max_text_w, max_lines=2) if byline else []
    source_text = source.upper() if source else ""
    source_lines = _wrap_text(probe, source_text, source_font, max_text_w, max_lines=1) if source_text else []

    # Measure tight content dimensions so short titles produce a compact placard.
    rows: list[tuple[str, ImageFont.ImageFont | ImageFont.FreeTypeFont, str, int, int]] = []
    # Each row: (text, font, role, text_w, text_h)
    max_line_w = 0
    total_text_h = 0

    def _add_section(
        lines: list[str],
        font: ImageFont.ImageFont | ImageFont.FreeTypeFont,
        role: str,
    ) -> None:
        nonlocal max_line_w, total_text_h
        if not lines:
            return
        if rows:
            total_text_h += section_gap
        for i, line in enumerate(lines):
            tw, th = _text_size(probe, line, font)
            # Use nominal glyph height floor so ascender-free strings still space evenly.
            _, nom_h = _text_size(probe, "Ag", font)
            h_eff = max(th, nom_h)
            max_line_w = max(max_line_w, tw)
            rows.append((line, font, role, tw, h_eff))
            total_text_h += h_eff
            if i < len(lines) - 1:
                total_text_h += line_gap

    _add_section(title_lines, title_font, "title")
    _add_section(byline_lines, meta_font, "byline")
    _add_section(source_lines, source_font, "source")

    if not rows:
        return image.convert("RGB") if image.mode != "RGB" else image.copy()

    box_w = min(max_box_w, max_line_w + 2 * pad_x)
    box_h = total_text_h + 2 * pad_y

    # Clamp height defensively on very small canvases.
    if box_h > height - 2 * margin_y:
        box_h = max(40, height - 2 * margin_y)

    # Compute top-left corner of the info box.
    if pos.startswith("top_"):
        box_y = margin_y
    else:
        box_y = height - margin_y - box_h

    if pos.endswith("_left"):
        box_x = margin_x
    elif pos.endswith("_right"):
        box_x = width - margin_x - box_w
    else:
        box_x = (width - box_w) // 2

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    shadow_off = max(3, int(min_dim * 0.005))
    radius = max(4, int(min_dim * 0.008))
    border_w = max(1, int(min_dim * 0.002))

    if st == "museum_placard":
        # Classic museum wall placard tuned for 6-color Spectra 6 e-ink:
        # pure white card, solid black double hairline border, and pure black
        # serif typography so every line snaps cleanly with zero gray/gold
        # dithering wash-out.
        draw.rectangle(
            [
                box_x + shadow_off,
                box_y + shadow_off,
                box_x + box_w + shadow_off,
                box_y + box_h + shadow_off,
            ],
            fill=(0, 0, 0, 120),
        )
        draw.rectangle(
            [box_x, box_y, box_x + box_w, box_y + box_h],
            fill=(255, 255, 255, 255),
            outline=(0, 0, 0, 255),
            width=max(2, border_w),
        )
        inset = max(5, int(min_dim * 0.006))
        if box_w > 2 * inset + 10 and box_h > 2 * inset + 10:
            draw.rectangle(
                [
                    box_x + inset,
                    box_y + inset,
                    box_x + box_w - inset,
                    box_y + box_h - inset,
                ],
                outline=(0, 0, 0, 255),
                width=max(1, border_w // 2),
            )
        colors = {
            "title": (0, 0, 0, 255),
            "byline": (0, 0, 0, 255),
            "source": (0, 0, 0, 255),
        }

    elif st == "shadow_box":
        # Translucent dark glass overlay with soft drop shadow and crisp white text.
        draw.rounded_rectangle(
            [
                box_x + shadow_off,
                box_y + shadow_off,
                box_x + box_w + shadow_off,
                box_y + box_h + shadow_off,
            ],
            radius=radius,
            fill=(0, 0, 0, 125),
        )
        draw.rounded_rectangle(
            [box_x, box_y, box_x + box_w, box_y + box_h],
            radius=radius,
            fill=(12, 16, 20, 215),
            outline=(255, 255, 255, 160),
            width=max(1, border_w),
        )
        colors = {
            "title": (255, 255, 255, 255),
            "byline": (255, 255, 255, 255),
            "source": (240, 240, 240, 255),
        }

    elif st == "solid_light":
        # High-contrast bold text on crisp solid white background.
        draw.rectangle(
            [
                box_x + shadow_off,
                box_y + shadow_off,
                box_x + box_w + shadow_off,
                box_y + box_h + shadow_off,
            ],
            fill=(0, 0, 0, 120),
        )
        draw.rectangle(
            [box_x, box_y, box_x + box_w, box_y + box_h],
            fill=(255, 255, 255, 255),
            outline=(0, 0, 0, 255),
            width=max(2, border_w),
        )
        colors = {
            "title": (0, 0, 0, 255),
            "byline": (0, 0, 0, 255),
            "source": (0, 0, 0, 255),
        }

    else:  # solid_dark
        # High-contrast bold text on crisp solid black background.
        draw.rectangle(
            [
                box_x + shadow_off,
                box_y + shadow_off,
                box_x + box_w + shadow_off,
                box_y + box_h + shadow_off,
            ],
            fill=(0, 0, 0, 140),
        )
        draw.rectangle(
            [box_x, box_y, box_x + box_w, box_y + box_h],
            fill=(0, 0, 0, 255),
            outline=(255, 255, 255, 255),
            width=max(2, border_w),
        )
        colors = {
            "title": (255, 255, 255, 255),
            "byline": (255, 255, 255, 255),
            "source": (255, 255, 255, 255),
        }

    # Draw text lines inside the box.
    cursor_y = box_y + pad_y
    prev_role: str | None = None
    for text, font, role, tw, h_eff in rows:
        if prev_role is not None:
            cursor_y += section_gap if role != prev_role else line_gap
        if is_center:
            text_x = box_x + (box_w - tw) // 2
        else:
            text_x = box_x + pad_x
        draw.text((text_x, cursor_y), text, font=font, fill=colors[role])
        cursor_y += h_eff
        prev_role = role

    composited = Image.alpha_composite(base, overlay)
    return composited.convert("RGB")


def compose_feed_image_with_overlay(
    source_bytes: bytes,
    width: int,
    height: int,
    rotation: int,
    locked: bool,
    metadata: dict[str, Any] | None,
    *,
    position: str = DEFAULT_OVERLAY_POSITION,
    style: str = DEFAULT_OVERLAY_STYLE,
    codec_id: str | None = None,
    color_pipeline: str = "fast",
    crop_box: tuple[float, ...] | list[float] | None = None,
    dest_box: tuple[float, ...] | list[float] | None = None,
) -> tuple[bytes, bytes]:
    """Compose *source_bytes* at *width*x*height*, stamp metadata overlay, and encode.

    Returns ``(wire_bytes, preview_png_bytes)`` matching ``panel_codec``'s
    contract for Spectra 6, Meural JPEG, and Samsung/Roku PNG panels.

    *crop_box* / *dest_box* match ``panel_codec._compose_rgb`` so a library
    send with a saved manual crop (or a windowed wallpaper slice) still
    stamps the placard on the same canvas the un-overlaid encode would use.
    """
    from .image_converter import (  # noqa: PLC0415
        COLOR_PIPELINE_VIVID,
        _auto_rotate,
        _crop_to_box,
        _dest_pixel_box,
        _encode_preview_png,
        _enhance_for_panel,
        _open_as_rgb,
        _pack_p_image_fast,
        _paste_windowed,
        _quantize_to_spectra6_p,
        _quantize_vivid_p,
        _resize_cover_centered,
    )
    from .panel_codec import CODEC_JPEG_Q90, CODEC_PNG  # noqa: PLC0415

    image = _open_as_rgb(source_bytes)
    if crop_box is not None:
        dest_px = _dest_pixel_box(dest_box, width, height)
        cropped = _crop_to_box(image, tuple(float(v) for v in crop_box))
        if dest_px is not None:
            image = _paste_windowed(cropped, dest_px, width, height)
        else:
            image = cropped.resize((width, height), Image.LANCZOS)
    else:
        if not locked:
            image = _auto_rotate(image, width, height)
        image = _resize_cover_centered(image, width, height)

    if codec_id in (CODEC_JPEG_Q90, CODEC_PNG):
        upright = render_metadata_overlay(
            image, metadata, position=position, style=style
        )
        wire_img = upright.rotate(rotation, expand=True) if rotation else upright
        buf = io.BytesIO()
        if codec_id == CODEC_JPEG_Q90:
            wire_img.save(buf, format="JPEG", quality=90, optimize=True)
        else:
            wire_img.save(buf, format="PNG", optimize=True)
        # Keep UI preview viewer-upright even when the physical frame is rotated.
        return buf.getvalue(), _encode_preview_png(upright)

    # Spectra 6: enhance the artwork *before* stamping the overlay so crisp
    # solid backgrounds and small typography stay razor-sharp without halos.
    image = _enhance_for_panel(image)
    upright = render_metadata_overlay(
        image, metadata, position=position, style=style
    )
    wire_img = upright.rotate(rotation, expand=True) if rotation else upright

    if color_pipeline == COLOR_PIPELINE_VIVID:
        p_image = _quantize_vivid_p(wire_img)
    else:
        p_image = _quantize_to_spectra6_p(wire_img)
    preview_rgb = p_image.convert("RGB")
    if rotation:
        # Un-rotate back to viewer-upright for the HA Wall Layout / Dashboard preview.
        preview_rgb = preview_rgb.rotate(-rotation, expand=True)
    return _pack_p_image_fast(p_image), _encode_preview_png(preview_rgb)
