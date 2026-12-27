"""Unit tests for custom_components.digital_frames.image_overlay (KPF 28)."""

from __future__ import annotations

import io

from PIL import Image
import pytest

from custom_components.digital_frames.image_overlay import (
    OVERLAY_POSITIONS,
    OVERLAY_STYLES,
    compose_feed_image_with_overlay,
    render_metadata_overlay,
)
from custom_components.digital_frames.panel_codec import CODEC_JPEG_Q90, CODEC_PNG


def _solid_image_bytes(
    width: int = 800, height: int = 1000, color: tuple[int, int, int] = (40, 120, 180)
) -> bytes:
    img = Image.new("RGB", (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


SAMPLE_META = {
    "title": "Wheat Field with Cypresses",
    "artist": "Vincent van Gogh",
    "date": "1889",
    "source": "The Met Museum",
}


def _region_changed(
    before: Image.Image,
    after: Image.Image,
    box: tuple[int, int, int, int],
) -> int:
    b_crop = before.crop(box).tobytes()
    a_crop = after.crop(box).tobytes()
    return sum(1 for x, y in zip(b_crop, a_crop) if x != y)


@pytest.mark.parametrize(
    ("position", "expected_region", "opposite_region"),
    [
        ("bottom_left", (0, 600, 400, 1000), (400, 0, 800, 400)),
        ("bottom_center", (200, 600, 600, 1000), (0, 0, 200, 300)),
        ("bottom_right", (400, 600, 800, 1000), (0, 0, 400, 400)),
        ("top_left", (0, 0, 400, 400), (400, 600, 800, 1000)),
        ("top_center", (200, 0, 600, 400), (0, 700, 200, 1000)),
        ("top_right", (400, 0, 800, 400), (0, 600, 400, 1000)),
    ],
)
def test_render_metadata_overlay_all_six_placements(
    position, expected_region, opposite_region
):
    base = Image.new("RGB", (800, 1000), (30, 110, 170))
    out = render_metadata_overlay(
        base, SAMPLE_META, position=position, style="museum_placard"
    )
    assert out.size == base.size
    assert _region_changed(base, out, expected_region) > 500
    assert _region_changed(base, out, opposite_region) == 0


@pytest.mark.parametrize("style", OVERLAY_STYLES)
def test_render_metadata_overlay_all_four_styles_distinct(style):
    # Bright green background makes light, dark, ivory, and translucent styles easy to verify.
    base = Image.new("RGB", (1200, 1600), (20, 180, 60))
    out = render_metadata_overlay(
        base, SAMPLE_META, position="bottom_left", style=style
    )
    assert out.size == (1200, 1600)
    corner = out.crop((0, 1200, 600, 1600))
    assert _region_changed(base, out, (0, 1200, 600, 1600)) > 2000

    pixels = list(corner.getdata())
    if style == "solid_light":
        # Solid white background present
        assert any(r > 245 and g > 245 and b > 245 for r, g, b in pixels)
    elif style == "solid_dark":
        # Solid near-black background present
        assert any(r < 25 and g < 25 and b < 25 for r, g, b in pixels)
    elif style == "museum_placard":
        # Pure white placard + crisp black double hairline border & text (Spectra 6 safe)
        assert any(r > 245 and g > 245 and b > 245 for r, g, b in pixels)
        assert any(r < 15 and g < 15 and b < 15 for r, g, b in pixels)
    elif style == "shadow_box":
        # Translucent dark tint over bright green keeps a subtle green component
        assert any(r < 40 and 40 <= g <= 80 and b < 55 for r, g, b in pixels)


def test_render_metadata_overlay_empty_metadata_is_noop():
    base = Image.new("RGB", (400, 600), (100, 100, 100))
    out = render_metadata_overlay(base, {"title": "", "date": "", "artist": "", "source": ""})
    assert out.tobytes() == base.tobytes()


def test_render_metadata_overlay_handles_long_title_wrapping():
    base = Image.new("RGB", (800, 480), (50, 70, 90))
    long_meta = {
        "title": "An Extremely Long Historical Museum Artwork Title That Must Wrap Cleanly Without Overflowing The Frame Edge",
        "artist": "Master of the Remarkably Verbose Guild of Painters",
        "date": "c. 1642",
        "source": "Art Institute of Chicago",
    }
    out = render_metadata_overlay(
        base, long_meta, position="top_right", style="solid_dark"
    )
    assert out.size == (800, 480)
    assert _region_changed(base, out, (350, 0, 800, 240)) > 500
    assert _region_changed(base, out, (0, 300, 300, 480)) == 0


def test_compose_feed_image_with_overlay_spectra_and_rgb_codecs():
    raw = _solid_image_bytes(1000, 1400, (40, 120, 200))

    # 13.3" Spectra 6 (1200x1600 -> 960,000 bytes) with 180 deg rotation:
    # wire bytes are rotated 180 deg for the inverted frame, while the UI
    # preview stays viewer-upright (placard remains in bottom-left, not top-right).
    bin_13, prev_13 = compose_feed_image_with_overlay(
        raw,
        1200,
        1600,
        rotation=180,
        locked=False,
        metadata=SAMPLE_META,
        position="bottom_left",
        style="museum_placard",
        codec_id="spectra6_split_half",
        color_pipeline="fast",
    )
    assert len(bin_13) == 960_000
    assert prev_13.startswith(b"\x89PNG")
    prev_img = Image.open(io.BytesIO(prev_13)).convert("RGB")
    pw, ph = prev_img.size
    # Bottom-left corner of upright preview has the white museum placard;
    # top-right corner remains the blue background.
    bl_pixels = list(prev_img.crop((0, int(ph * 0.75), int(pw * 0.45), ph)).getdata())
    tr_pixels = list(prev_img.crop((int(pw * 0.55), 0, pw, int(ph * 0.25))).getdata())
    assert any(r > 200 and g > 200 and b > 200 for r, g, b in bl_pixels)
    assert not any(r > 200 and g > 200 and b > 200 for r, g, b in tr_pixels)

    # 31.5" Spectra 6 split-8-bands (1440x2560 -> 2,304,000 bytes)
    bin_31, prev_31 = compose_feed_image_with_overlay(
        raw,
        1440,
        2560,
        rotation=0,
        locked=False,
        metadata=SAMPLE_META,
        position="bottom_right",
        style="solid_dark",
        codec_id="spectra6_split_8_bands_vchunks",
        color_pipeline="fast",
    )
    assert len(bin_31) == 2_304_000
    assert prev_31.startswith(b"\x89PNG")

    # Meural JPEG
    jpg_bytes, prev_jpg = compose_feed_image_with_overlay(
        raw,
        1080,
        1920,
        rotation=0,
        locked=False,
        metadata=SAMPLE_META,
        position="top_center",
        style="shadow_box",
        codec_id=CODEC_JPEG_Q90,
    )
    assert jpg_bytes.startswith(b"\xff\xd8")
    assert prev_jpg.startswith(b"\x89PNG")

    # Samsung PNG
    png_bytes, prev_png = compose_feed_image_with_overlay(
        raw,
        1080,
        1920,
        rotation=0,
        locked=False,
        metadata=SAMPLE_META,
        position="top_left",
        style="solid_light",
        codec_id=CODEC_PNG,
    )
    assert png_bytes.startswith(b"\x89PNG")
    assert prev_png.startswith(b"\x89PNG")


def test_overlay_constants_cover_all_options():
    assert len(OVERLAY_POSITIONS) == 6
    assert len(OVERLAY_STYLES) == 4


def test_compose_feed_image_with_overlay_honors_manual_crop():
    raw = _solid_image_bytes(1000, 1000, (40, 120, 200))
    jpg_bytes, prev = compose_feed_image_with_overlay(
        raw,
        800,
        480,
        rotation=0,
        locked=True,
        metadata=SAMPLE_META,
        position="bottom_left",
        style="museum_placard",
        codec_id=CODEC_JPEG_Q90,
        crop_box=(0.1, 0.1, 0.9, 0.9),
    )
    assert jpg_bytes.startswith(b"\xff\xd8")
    prev_img = Image.open(io.BytesIO(prev)).convert("RGB")
    pw, ph = prev_img.size
    bl_pixels = list(prev_img.crop((0, int(ph * 0.7), int(pw * 0.45), ph)).getdata())
    assert any(r > 200 and g > 200 and b > 200 for r, g, b in bl_pixels)
