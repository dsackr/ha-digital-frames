# Installation & Setup

## Install via HACS (recommended)

1. In Home Assistant, go to **Settings → Integrations → HACS**
2. Click the three-dot menu → **Custom repositories**
3. Paste `https://github.com/dsackr/ha-digital-frames` and set category to **Integration**
4. Click **Add**, then find **Digital Frames** in HACS and install it
   (package: `custom_components/digital_frames/`)
5. If upgrading from the old **Fraimic** integration, remove
   `custom_components/fraimic/` so only Digital Frames loads. Library and
   albums move to `config/digital_frames_library/` on first load (legacy
   `config/fraimic_library/` is renamed automatically). Re-add frames —
   old-domain config entries are not auto-migrated.
6. Restart Home Assistant

## Install manually

Copy the `custom_components/digital_frames/` directory into your Home Assistant config folder under `custom_components/`.

```
config/
└── custom_components/
    └── digital_frames/
```

Restart Home Assistant.

## Add your frames

Frames must be awake to be discovered — tap the frame to wake it if needed.

1. Go to **Settings → Integrations → Add Integration**
2. Search for **Digital Frames**
3. Follow the prompts; discovered frames will appear automatically

If auto-discovery doesn't find a frame, you can enter its IP address manually from the same dialog.

## Info Box

Each frame's **Configure** dialog (Settings → Devices & Services → Digital Frames → Configure, or the panel's frame Configure action) has **Info Box**, **Info Box Placement**, and **Info Box Style**. The same controls appear on the frame device as `switch.<name>_info_box`, `select.<name>_info_box_placement`, and `select.<name>_info_box_style`. Default is off. When on, photos sent to that frame get a placard with the image name, created/taken date, and artist when those are known. Image of the Day can still enable its own Info Box independently; if both are on, Image of the Day images use that job's placement and style.

## Requirements

- Supported frames on the same WiFi network as Home Assistant (see below)
- Home Assistant 2024.1 or newer
- [Pillow](https://pillow.readthedocs.io/) Python library (installed automatically)

## Supported hardware

Official Fraimic panels (manufacturer **Fraimic** in the device registry):

- Fraimic Canvas 13.3"
- Fraimic Canvas 31.5"

Community clone builds:

- 13.1" (Raspberry Pi Zero)
- 7.3" (ESP32-C6)

## Image format notes

Images are converted to Spectra 6 raw `.bin` format before being sent to frames. The conversion pipeline is based on the [Fraimic bin converter](https://github.com/Fraimic/fraimic_bin_converter) reference implementation. See also the [REST API guide](https://github.com/Fraimic/Fraimic_eink_canvas_home_assistant_restAPI_guide) for documentation on the endpoints this integration uses. E-ink panels can vary — test with your frame and [open an issue](https://github.com/dsackr/ha-digital-frames/issues) if the display looks wrong.

## Issues & support

[https://github.com/dsackr/ha-digital-frames/issues](https://github.com/dsackr/ha-digital-frames/issues)
