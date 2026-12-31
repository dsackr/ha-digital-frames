"""Constants for the Digital Frames integration."""

from homeassistant.const import Platform

DOMAIN = "digital_frames"

# User-facing product name (HACS, sidebar, media browser, banners).
PRODUCT_NAME = "Digital Frames"

# Local library root under HA config/. New installs use LIBRARY_DIRNAME;
# first load renames LEGACY_LIBRARY_DIRNAME → LIBRARY_DIRNAME when present
# so albums/originals survive the product rename (see library.py).
LIBRARY_DIRNAME = "digital_frames_library"
LEGACY_LIBRARY_DIRNAME = "fraimic_library"
# Local thumbnail / bin cache roots (same one-shot rename pattern).
CACHE_DIRNAME = "digital_frames_cache"
LEGACY_CACHE_DIRNAME = "fraimic_cache"
ADDONS_DIRNAME = "digital_frames_addons"
LEGACY_ADDONS_DIRNAME = "fraimic_addons"

# Pre-rename domain — used only to migrate library settings store keys.
LEGACY_DOMAIN = "fraimic"

# Polling interval in seconds (5 minutes default)
DEFAULT_SCAN_INTERVAL = 300

# Fraimic-style keep-awake: frame stays on Wi‑Fi (high battery cost).
# (Retired: CONF_FRAME_SLEEP_MINUTES / periodic wake polling — BLE wake
# wakes battery frames on demand without periodic Wi-Fi check-ins.)
CONF_FRAME_ALWAYS_ON = "frame_always_on"
DEFAULT_FRAME_ALWAYS_ON = False

# Advanced: while a send is queued, poll the frame every 30s until it
# answers (wake hunt). Off by default — prefer network device_tracker
# (UniFi / Omada / ASUSWRT / etc.) coming home to flush the queue.
CONF_FAST_POLL_WHEN_QUEUED = "fast_poll_when_queued"
DEFAULT_FAST_POLL_WHEN_QUEUED = False

# Spectra 6 color pipeline: "fast" (Floyd-Steinberg against measured
# real-world panel colors, near-instant) or "vivid" (Fraimic's own
# reference-converter approach: enhance chain + Atkinson dither against
# idealized primaries, ~1-3s/image on dev hardware, more on weaker boxes
# like HA Green -- see image_converter.py's "Vivid color pipeline" section
# and docs/KEY_PRODUCT_FLOWS.md KPF 7). Per-frame so mixed hardware setups
# can still opt a specific panel back to "fast" if it's too slow; "vivid" is
# the default for every Fraimic frame as of 2026-08-12.
CONF_COLOR_PIPELINE = "color_pipeline"
COLOR_PIPELINE_FAST = "fast"
COLOR_PIPELINE_VIVID = "vivid"
DEFAULT_COLOR_PIPELINE = COLOR_PIPELINE_VIVID

DEFAULT_PORT = 80

# API endpoints
API_INFO = "/api/info"
API_RESTART = "/api/restart"
API_SLEEP = "/api/sleep"
API_REFRESH = "/api/refresh"
# Official developer firmware (13.3" 0.2.29, 31.5" 0.2.31): one local
# wake schedule. 404 means the build does not have it.
API_WAKE_SCHEDULE = "/api/wake-schedule"
API_IMAGE = "/api/image"
# Clone / battery frames: frame GETs packed Spectra .bin from HA on each wake
# (Fraimic-cloud-style pull). Path is unauthenticated; security is the token.
API_FRAME_PULL_BIN = "/api/digital_frames/pull/{token}/image.bin"
# Endpoints on the frame firmware (ESP-IDF Fraimic clone)
FRAME_API_PULLURL = "/pullurl"
FRAME_API_SLEEPCONFIG = "/sleepconfig"

# Config entry keys
CONF_HOST = "host"
CONF_NAME = "name"
CONF_WIDTH = "width"
CONF_HEIGHT = "height"
CONF_DEVICE_KEY = "device_key"  # persistent Fraimic device identifier
CONF_MAC = "mac_address"         # WiFi MAC (normalised, no colons)
CONF_DEVICE_ROTATION = "device_rotation"  # firmware-owned mounting rotation (0/90/180/270 CCW)
CONF_MODE = "mode"
CONF_SIZE = "size"                # diagonal panel size label, e.g. "13.3"
CONF_DRIVER = "driver"            # FramePort driver id (see DRIVER_*)
CONF_PULL_TOKEN = "pull_token"    # unguessable token for HA-hosted pull URL

# FramePort driver ids (entry.data[CONF_DRIVER]). Default/absent = Fraimic
# local Spectra HTTP family (official + API-compatible clones).
DRIVER_FRAIMIC = "fraimic"
DRIVER_MEURAL = "meural"
DRIVER_SAMSUNG = "samsung"  # Samsung EM32DX e-paper (experimental; MDC)
DRIVER_ROKU = "roku"  # Cast to an existing HA core `roku` media_player entity

# Meural Canvas common native resolution (landscape). User can override
# in the Meural config flow when a panel reports differently.
MEURAL_DEFAULT_WIDTH = 1920
MEURAL_DEFAULT_HEIGHT = 1080
MEURAL_SIZE_LABEL = "meural"
# Shared Netgear/Meural cloud account (options flow on any Meural entry).
CONF_MEURAL_EMAIL = "meural_email"
CONF_MEURAL_PASSWORD = "meural_password"
CONF_MEURAL_UNLINK = "meural_unlink_cloud"

# Samsung EM32DX (Joyous / fayep protocol notes). Landscape native.
SAMSUNG_DEFAULT_WIDTH = 2560
SAMSUNG_DEFAULT_HEIGHT = 1440
SAMSUNG_SIZE_LABEL = "samsung"
SAMSUNG_MDC_PORT = 1515
CONF_MDC_PIN = "mdc_pin"
DEFAULT_MDC_PIN = "000000"

# Roku TV (cast via HA core's `roku` integration media_player, no push
# protocol of our own). Landscape native; most Roku TVs are 1080p.
ROKU_DEFAULT_WIDTH = 1920
ROKU_DEFAULT_HEIGHT = 1080
ROKU_SIZE_LABEL = "roku"
CONF_ROKU_ENTITY_ID = "roku_media_player_entity_id"

# Frame display modes
MODE_MANUAL = "manual"
MODE_AGENDA = "agenda"
MODE_ROTATION = "rotation"

# Frame types (physical size, resolution, byte layout, official-vs-clone
# origin) live in frame_types.py's FRAME_TYPES registry, not here.
# Meural is NOT a FRAME_TYPES row — it is a separate driver (DRIVER_MEURAL).

# HA platforms this integration provides
# LIGHT is Meural-only (backlight); Fraimic e-ink entries no-op in light.py.
# SWITCH is the per-frame Info Box toggle (KPF 45).
PLATFORMS = [
    Platform.SENSOR,
    Platform.SELECT,
    Platform.SWITCH,
    Platform.CAMERA,
    Platform.LIGHT,
]

# The "kind" marker (entry.data["kind"]) for the auto-created, device-less
# config entry that hosts scene entities -- see scenes.py / scene.py for why
# scenes can't just live on a frame's own config entry.
KIND_SCENES_HUB = "scenes_hub"
HUB_PLATFORMS = [Platform.SCENE]

# Dispatcher signal fired whenever a scene is created, edited, or deleted so
# the scene entity platform can add/remove/rename entities without a reload.
SIGNAL_SCENES_UPDATED = f"{DOMAIN}_scenes_updated"

# Dispatcher signal fired whenever a wall layout is created, edited, or
# deleted. No entity platform listens today -- walls are pure panel-local
# state -- but this mirrors SIGNAL_SCENES_UPDATED for consistency.
SIGNAL_WALLS_UPDATED = f"{DOMAIN}_walls_updated"

# Dispatcher signal fired whenever a scheduled event is created, edited,
# deleted, fires, or breaks (target_missing). No entity platform listens
# today -- schedules are panel-local state like walls.
SIGNAL_SCHEDULES_UPDATED = f"{DOMAIN}_schedules_updated"

# Dispatcher signal fired whenever a skill (frame-agnostic generated
# content preset, e.g. Word of the Day) is created, edited, or deleted.
SIGNAL_SKILLS_UPDATED = f"{DOMAIN}_skills_updated"

# Where scene pack content (manifest + source images) is fetched from at
# install time. Content lives in a separate repository (dsackr/ha-digital-frames-expansion-packs)
# under scene_packs/ so the integration stays lightweight. Deliberately
# tracks `main` (not pinned) -- new art packs and image fixes should show up without a
# ha-digital-frames release.
SCENE_PACK_RAW_BASE = (
    "https://raw.githubusercontent.com/dsackr/ha-digital-frames-expansion-packs/main"
)
SCENE_PACK_INDEX_URL = f"{SCENE_PACK_RAW_BASE}/scene_packs/index.json"

# Gallery catalog schema_version supported by this integration build
# (Content Platform Phase 7). Higher catalog schema_versions are ignored
# with a log warning until we add a new decoder.
GALLERY_CATALOG_SCHEMA_VERSION = 1

# The local relative paths of the renderers inside this integration
XOTD_RENDERER_RELATIVE_PATH = "renderers/xotd/xotd_renderer.py"
AGENDA_RENDERER_RELATIVE_PATH = "renderers/daily_agenda/agenda_renderer.py"
NEWSPAPER_RENDERER_RELATIVE_PATH = "renderers/newspaper/newspaper_renderer.py"

# Orientation config options.
#
# CONF_ORIENTATION is a render-time preference stored in entry.options (the
# per-frame Orientation select entity writes it; see select.py). It never
# touches entry.data's width/height -- those always stay the panel's native
# (frame-reported) dimensions. "auto" is the Fraimic way: any picture goes to
# any frame, mismatched-orientation images are displayed sideways at full
# size. "portrait"/"landscape" lock the frame: mismatched images are
# auto-cropped (centered cover) to stay upright instead.
CONF_ORIENTATION = "orientation"
ORIENTATION_AUTO = "auto"
ORIENTATION_PORTRAIT = "portrait"
ORIENTATION_LANDSCAPE = "landscape"
# Meural: when True (default), coordinator copies gsensor portrait/landscape
# into CONF_ORIENTATION so crop/send match the physical hang. Manual lock
# via the Orientation select clears this flag.
CONF_ORIENTATION_FOLLOW_DEVICE = "orientation_follow_device"
CONF_ROTATE_PORTRAIT_180 = "rotate_portrait_180"
CONF_ROTATE_LANDSCAPE_180 = "rotate_landscape_180"

# Per-frame metadata Info Box (KPF 45). Same option set as the Image of the
# Day skill overlay (overlay_enabled / overlay_position / overlay_style).
# Default OFF so existing frames keep their current look. Effective overlay
# for an Image of the Day send is frame ON OR skill ON; when both are on,
# the skill's placement/style win for that IOTD image.
CONF_INFO_BOX_ENABLED = "info_box_enabled"
CONF_INFO_BOX_POSITION = "info_box_position"
CONF_INFO_BOX_STYLE = "info_box_style"
DEFAULT_INFO_BOX_ENABLED = False

# Which edge of the panel points up when the frame is physically hung in its
# non-native orientation (e.g. a portrait-native 13.3" hung landscape).
# Official Fraimic frames are built to hang one specific way ("left edge
# up"); clones can be mounted either way, so this is configurable per frame
# (integration options) with the Fraimic behaviour as the default.
CONF_ROTATION_EDGE = "rotation_edge"
EDGE_LEFT = "left"    # Fraimic default
EDGE_RIGHT = "right"

# Bluetooth Low Energy (BLE) on-demand wake
DIGITAL_FRAMES_BLE_SERVICE_UUID = "df000001-0000-1000-8000-00805f9b34fb"
DIGITAL_FRAMES_BLE_WAKE_CHAR_UUID = "df000002-0000-1000-8000-00805f9b34fb"
DIGITAL_FRAMES_BLE_STATUS_CHAR_UUID = "df000003-0000-1000-8000-00805f9b34fb"

