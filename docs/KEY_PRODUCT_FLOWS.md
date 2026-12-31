# Key Product Flows

This is the catalog of **Digital Frames** Key Product Flows (KPFs) — the
user-facing capabilities the integration provides, kept current as the
source of truth for what "the product doing its job" means. (HA domain and
package path remain `fraimic`.) Each entry says what breaks for the end
user if the flow silently fails, and where it's tested today.

**Maintenance rule (binding for all contributors, human or AI):** any change
that adds or alters user-facing behavior must land together with (a) a new
or amended KPF entry here — including an updated test-status line — and
(b) the tests that entry claims. See [AGENTS.md](../AGENTS.md) for the full
requirement. New KPFs are appended (numbers are stable identifiers referenced
from code and test docstrings — never renumber existing entries).

See [TESTING_STRATEGY.md](../TESTING_STRATEGY.md) for the testing standard
this catalog feeds into, and [CONTRIBUTING.md](../CONTRIBUTING.md) for how
the codebase is laid out.

Test status legend:
- **Backend-tested** — `tests/python/` exercises the Python logic directly.
- **Panel-tested** — `tests/panel/` exercises the frontend against a mocked
  backend (see `tests/panel/README.md`); the Python side may still be
  untested.
- **Gap** — no automated coverage yet, backend or frontend.

---

## 1. Frame discovery & add-frame wizard
User chooses **Fraimic / e-ink clone** or **Meural Canvas (local)** from the
add-frame menu. Fraimic path scans the LAN or takes an IP and auto-detects
size/resolution; Meural path probes the local postcard API and stores a
`driver=meural` config entry.

**Background auto-discovery** (every ~20 min + on panel open) is **active
HTTP probing** of the HA host's /24 — not a shared broadcast protocol.
Each IP is asked `GET /api/info` (Fraimic family) then, if that fails,
`GET /remote/identify/` (Meural local). Hits feed HA's
`SOURCE_INTEGRATION_DISCOVERY` pipeline: Fraimic → name-device form;
Meural → `discovery_confirm_meural` form. Already-configured frames are
matched (device_key / Meural unique id / host) and IP is updated if the
frame moved; pending flows dedup via `unique_id`.
- **Entry points**: `config_flow.py` (`DigitalFramesConfigFlow.async_step_user` /
  `add_fraimic` / `add_meural` / `discovery_confirm_meural` / `pick_device` /
  `manual` / `name_device` / `dhcp` / `integration_discovery`),
  `helpers.py` (`probe_frame`, `probe_device_size`, `scan_subnet`,
  `detect_frame_type_from_info`, `origin_for_fraimic_entry`), `meural.py`
  (`probe_meural`, `meural_unique_id`), `discovery.py` (`_async_scan_once`,
  `_match_and_update_meural`).
- **If it silently breaks**: users can't add frames at all, or duplicate
  entries get created for the same physical frame; Meurals never appear
  under Settings → Devices & Services → Discovered. A real, lower-severity
  bug found in production (2026-07-30): `async_setup_discovery` registered
  its `EVENT_HOMEASSISTANT_STARTED`/`_STOP` hooks via `async_listen_once`
  (which self-unsubscribes the instant it fires) but then *also*
  force-unsubscribed them again from `_on_stop`'s cleanup loop -- raising
  "Unable to remove unknown job listener" on every normal start-then-stop
  cycle. Caught internally by HA core (not fatal) but real log noise during
  exactly the restart cycles this integration was already suspected of
  causing. Fixed by only force-unsubscribing the persistent interval timer.
  Another real bug (GH #22, reported 2026-08-11): `origin_for_fraimic_entry`
  treated any MAC OUI outside the small known-official set as proof of a
  community clone, silently downgrading an explicitly-selected/detected
  **official** frame type (e.g. `31.5`) to `origin=clone` in the API and
  panel — genuine Fraimic Canvas units have shipped with multiple Espressif
  OUIs, so a MAC mismatch is not clone evidence. This also skewed delivery:
  `coordinator.py`'s push-vs-pull branch keys off `is_official`. Fixed so
  origin always comes from the entry's registered frame type alone, never
  from MAC; `detect_frame_type_from_info`'s resolution-collision fallback
  (e.g. `13.3` official vs `13.3_clone`, same resolution) similarly stopped
  guessing from MAC and now returns unknown, so `config_flow` asks the user
  to pick instead of silently mislabeling origin.
  **DAS2 Frames** (the spectra-frames firmware: `7.3` on ESP32-C6, `13.3_das2`
  and `31.5_das2` on ESP32-S3) are their own vendor, not Fraimic: they report `vendor: "DAS2"`
  in `/api/info`, which `detect_frame_type_from_info` uses to settle the 13.3"
  and 31.5" collisions, and they carry `origin=clone` so the coordinator sends BLE wakes.
  The options form re-offers **Frame Type** only to relabel between types that
  share a resolution *and* byte layout (`13.3` / `13.3_clone` / `13.3_das2`,
  and `31.5` / `31.5_das2`), so a frame added under the wrong vendor can be
  corrected without removing it; the packed payload is identical, so this can
  never garble an image.
- **Test status**: Panel-tested (`flow-renderer.spec.js`,
  `frame-manage.spec.js`). **Backend-tested** —
  `tests/python/unit/test_helpers_info.py` (vendor-based detection for 13.3_das2 and 31.5_das2),
  `tests/python/unit/test_frame_types.py` (DAS2 registry entries including 31.5_das2),
  `tests/python/config_flow/test_config_flow_options.py` (relabel 13.3 -> 13.3_das2 and 31.5 -> 31.5_das2),
  `tests/python/coordinator/test_coordinator_queue_on_sleep.py` (BLE wake for
  `13.3_das2`, not for official `13.3`),
  `tests/python/config_flow/test_config_flow_user_scan.py` (menu,
  Fraimic user/manual/pick_device/DHCP steps, Meural local add, Meural
  integration_discovery + confirm, size auto-detect, dedup);
  `tests/python/unit/test_meural.py` (`meural_unique_id`, dual-probe
  `scan_subnet`); `tests/python/unit/test_discovery_meural.py`
  (background sweep starts Meural discovery flow / skips configured;
  `test_setup_discovery_start_stop_does_not_leak_listener_errors` drives a
  full not-running → started → stop cycle and asserts no listener-removal
  error is logged -- confirmed to fail with both original error variants
  when the fix is reverted); `tests/python/unit/test_helpers_info.py`
  (`test_origin_for_fraimic_entry_ignores_mac` — official size + unknown
  MAC still reports official, confirmed to fail pre-fix;
  `test_detect_frame_type_from_info_unambiguous_cases_ignore_mac`,
  `test_detect_frame_type_from_info_ambiguous_size_returns_unknown` —
  resolution/label collisions return `None` regardless of MAC).

## 2. Options flow (scan interval, orientation edge, 180° flip)
User edits power/sleep, flip, hanging edge, and advanced poll settings via HA's
Configure dialog (or the panel's embedded options flow). Labels come from
`strings.json` / `translations/en.json` under domain **digital_frames** (not
the legacy fraimic domain); the panel also has friendly fallbacks if
translations fail.

**Frame Type** (schema key `resolution` → `entry.data` size / packing profile)
is chosen at add time. Configure does **not** re-offer it when size is already
set. Legacy entries without a size still get a one-time Frame Type field.

Advanced settings (scan interval, fast poll when queued, hanging edge) and
actions (Reconnect Frame, Remove from HA) are under expandable Advanced Settings.

**Flip Landscape Image default**: official Fraimic Canvas panels (`size`
`13.3` and `31.5` — both the standard and large sizes) are portrait-native,
so an unlocked landscape image lands upside down on the physical frame
unless flipped. Since Fraimic is this project's primary, most-common
hardware, `rotate_landscape_180` now defaults **on** for those two sizes
(`helpers.default_rotate_landscape_180`) instead of requiring every user to
discover and tick the box — both in the options form's displayed default
and in `render_spec_for_entry`'s actual rotation when the option has never
been explicitly saved. Community clones (`13.3_clone`, `7.3`, `13.3_das2`, `31.5_das2`) and Meural/
Samsung are unaffected and still default off. Saving the options form with
the box unticked (an explicit `False`) always overrides the default.

**Color pipeline** (`CONF_COLOR_PIPELINE`, Spectra panels only — hidden for
Meural/Samsung, which never dither): per-frame choice between the default
**Fast** (Floyd-Steinberg) and opt-in **Vivid** (Fraimic-style Atkinson) — see
KPF 7 for what each pipeline actually does and why it's per-frame rather
than global or default-on.

**Info Box** (`CONF_INFO_BOX_ENABLED` / `_POSITION` / `_STYLE`, every driver):
per-frame on/off plus the same placement and style choices as the Image of
the Day overlay. Default off. See KPF 45.
- **Entry points**: `config_flow.py` (`DigitalFramesOptionsFlow.async_step_init`), `digital-frames-panel.js` (`_renderFlowStep`, `_flowFieldLabelFallback`), `helpers.py` (`default_rotate_landscape_180`).
- **If it silently breaks**: settings don't stick, labels show snake_case
  keys, Frame Type reappears for normal entries, the orientation lock
  resets when saving an unrelated field, or landscape images on official
  Fraimic panels are upside down again by default.
- **Test status**: Panel-tested (`flow-renderer.spec.js`, `frame-manage.spec.js`
  — generic schema-driven form rendering, re-run 2026-08-09 to confirm the new
  color-pipeline select field renders through the existing generic path with
  no dedicated panel test needed).
  **Backend-tested** — `tests/python/config_flow/test_config_flow_options.py`
  (including `test_official_fraimic_sizes_default_landscape_flip_on`,
  `test_clone_size_does_not_default_landscape_flip_on`,
  `test_color_pipeline_field_defaults_to_fast_for_spectra_frame`,
  `test_color_pipeline_field_reflects_saved_vivid_choice`,
  `test_color_pipeline_field_hidden_for_samsung`,
  `test_info_box_fields_offered_for_samsung_and_default_off`,
  `test_info_box_switch_setting_carried_through_partial_save`).

## 3. Coordinator polling & IP self-healing
Each frame is polled periodically for battery/wifi/firmware/dimensions; if
it goes silent for 3 polls, a subnet rescan finds its new IP (a DHCP-moved
frame). Status polls use permissive JSON parsing (`content_type=None`) so
frames returning `text/plain` or missing Content-Type headers do not trigger
`ContentTypeError` or drop into false "asleep" states.

**Setup soft-fail:** if the first poll fails (frame asleep / off-network),
the config entry still loads and the coordinator stays in `hass.data` so
send/queue and device_tracker wake-flush work. A hard `ConfigEntryNotReady`
would leave sleeping frames in `setup_retry` with no coordinator — panel
send then fails with "No frame coordinator found".

- **Entry points**: `coordinator.py` (`DigitalFramesCoordinator._async_update_data`,
  `_async_try_find_new_host`, `_maybe_persist_fingerprint`),
  `__init__.py` (`async_setup_entry` first_refresh soft-fail).
- **If it silently breaks**: sensors go "unavailable" forever after a router
  reassigns the frame's IP; the user thinks the frame is dead; or sleeping
  frames cannot accept a queued send because the entry never finishes setup.
- **Test status**: **Backend-tested** —
  `tests/python/coordinator/test_coordinator_polling.py`,
  `test_coordinator_concurrency.py`,
  `tests/python/setup/test_init_setup_entry.py`
  (`test_offline_fraimic_frame_keeps_coordinator_for_send`).

## 4. Send image now (pull-first + optional push) — the core send primitive
Every "send to frame" path (service, raw upload, library send, scene send,
schedule fire) funnels through one delivery mechanism so a **battery /
deep-sleeping** Fraimic-family frame still gets the image without HA having
to "catch" it awake.

**Primary delivery (clone / battery, Fraimic-cloud-style pull):**
1. HA **stages** the packed Spectra `.bin` under
   `config/digital_frames_cache/pull/<entry_id>.bin`.
2. HA exposes it unauthenticated at
   `GET /api/digital_frames/pull/{pull_token}/image.bin`
   (token is stable per config entry; security is unguessability, same idea
   as Samsung's staged content URL).
3. When the frame wakes (timer), it **GETs** that URL and paints, then deep
   sleeps again (unless always-on).
4. On setup / send / options save, HA best-effort **provisions** the frame
   with `POST /sleepconfig` first (`minutes`, `active_sec`, `always_on`)
   then `POST /pullurl`. Sleep/always-on is applied even if pullurl fails.
   Requires clone firmware that understands `always_on` (pre-always-on
   builds ignore the field and keep battery sleep).
5. Once successfully retrieved by the frame (GET pull bin) or successfully pushed (POST /api/image), HA deletes the staged `.bin` from disk and clears the pending send queue metadata.

**Secondary (immediate update if the frame is already online):**
HA still `POST /api/image` after staging so an awake panel updates without
waiting for the next sleep cycle. Official Fraimic frames (13.3" / 31.5") do not
support local pull URLs; `async_send_image_or_queue` always attempts direct
`POST /api/image` push for official frames even if `last_update_success` is False,
so an awake frame immediately receives its send. If push fails because the frame is
asleep, the staged pull payload is enough — success is reported as
`delivery: pull` / `queued: true` rather than "lost send".

**Wake / flush triggers (after a send was queued while the frame slept):**
1. **Network presence (default path for push-on-wake):** the coordinator
   finds a matching `device_tracker.*` by frame IP or MAC (UniFi Network,
   Omada, ASUSWRT, or any other HA network-presence integration — not
   UniFi-specific) and, on `not_home` → `home`, calls
   `_async_flush_pending_send`. No accelerated probing of the frame.
2. **Successful normal status poll** at the user's `scan_interval` (default
   5 minutes) while something is still pending — opportunistic only, not a
   wake hunt.
3. **Advanced option `fast_poll_when_queued` (default off):** while a send
   is queued, poll the frame every 30s until it answers. Intended for
   installs with no network device tracker. Exposed under Advanced Settings
   in the frame options UI.
4. **BLE wake on send (frame asleep):** `async_send_image_or_queue` sends a
   BLE wake write, then polls the frame for up to 40 s (wall-clock,
   `_BLE_WAKE_WIFI_WAIT_S`) for it to rejoin Wi-Fi and pushes the image as
   soon as it answers. Only if it never answers does the send fall back to
   the staged pull (queued). Before writing, `async_ble_wake` waits up to 20 s
   (`_BLE_BEACON_WAIT_S`) for the frame's beacon to be seen, because a frame
   in standby advertises every 400-500 ms and a distant adapter misses many
   of those. If no beacon is seen, the attempt is recorded as failed
   (`last_wake_success` false, `last_wake_sent` updated) instead of leaving
   the previous success on the BLE sensor.

**On deck (what is waiting):** while `pending_send` is set, the product
surfaces the queued image as "on deck" — not only a boolean:
- `GET /api/digital_frames/frames` includes `queued`, `queued_image_id`,
  `queued_at`
- `sensor.*_queued_image` is `queued`/`idle` with attributes `image_id`,
  `queued_at`
- Wall tiles badge **on deck** (orange) with the waiting thumbnail; Frame
  Information shows an **On deck** row; Lovelace card badge **ON DECK**

Image upload timeout for the push path still comes from the panel profile
(`FrameType.send_timeout_s` / `send_timeout_for_entry`) — default 240s for
slow ESP32 sequential panels (7.3").

- **Entry points**: `coordinator.py` (`async_send_image_or_queue`,
  `async_stage_pull_bin`, `async_provision_frame_pull`, `async_send_image`,
  `_async_flush_pending_send`, `async_clear_pull_bin`,
  `async_setup_tracker_watch`, `async_teardown_tracker_watch`,
  `_async_tracker_state_changed`), `http_api.DigitalFramesFramePullBinView`,
  `frame_types.send_timeout_for_entry`, options
  `const.CONF_FAST_POLL_WHEN_QUEUED`; clone firmware
  (`fraimic-clone-7.3in`) `POST /pullurl`, `POST /sleepconfig`, pull-on-wake.
- **If it silently breaks**: sleeping frames never update; pull URL not
  provisioned; always-on ignored; HA "send" claims success but nothing is
  staged under `digital_frames_cache/pull/`; the staged bin is never cleared,
  causing the frame to repeatedly download and redraw the same image on every
  wake; or push-on-wake never fires because no `device_tracker` matches and
  fast poll is off (clone pull still works; push-only frames wait for a
  successful normal poll or manual wake). A real, severe instance found in
  production (2026-07-30): `__init__.async_setup_entry`'s `_bind_tracker` --
  the `EVENT_HOMEASSISTANT_STARTED` listener that (re)binds this watch for
  entries set up before HA finished starting -- was a plain, undecorated
  function. Home Assistant's `HassJob` auto-detection runs an undecorated
  listener in the executor thread pool instead of on the event loop, so
  `_async_on_network_home`'s `self.hass.async_create_task(...)`
  (coordinator.py:293) executed from a worker thread whenever a matching
  device_tracker was already home at boot. HA's own thread-safety guard logs
  this as able to "crash or data to corrupt"; live Supervisor logs confirmed
  it correlated with repeated `Watchdog missed a Home Assistant Core API
  response` → forced Core restarts, i.e. exactly the "HA has frozen/rebooted
  multiple times" reports, and predates (so is independent of) the KPF 7
  Atkinson dither regression. Fixed by decorating `_bind_tracker` with
  `@callback` so HA schedules it on the event loop.
- **Test status**: **Backend-tested** —
  `tests/python/coordinator/test_coordinator_queue_on_sleep.py` (online
  push+pull, offline stage-for-pull, default no fast poll, optional fast
  poll, provision always_on flag, token URL shape, pull-only pending flush,
  pull view cleanup on get,
  `test_slow_panel_redraw_returns_before_reverse_proxy_timeout_and_completes_in_background`),
  `tests/python/unit/test_ble_wake.py` (BLE wake then push; waits past the
  old 8 s window; gives up after 40 s and queues; waits for a late beacon;
  records a failed wake when no beacon appears within 20 s),
  `tests/python/coordinator/test_coordinator_device_tracker.py` (IP/MAC
  match, home transition flushes, teardown),
  `tests/python/setup/test_entities.py` (queued sensor attrs image_id /
  queued_at),
  `tests/python/setup/test_init_setup_entry.py`
  (`test_late_bound_tracker_watch_does_not_violate_thread_safety` --
  reproduces the exact late-bind-before-HA-started path with a tracker
  already home, and asserts no thread-safety violation is logged; confirmed
  to fail with the original `RuntimeError` when `@callback` is reverted).
  **Panel-tested** — `tests/panel/dashboard.spec.js` (on deck
  wall badge + Frame Info row), `tests/panel/fraimic-card.spec.js` (ON DECK
  badge).

## 4b. Frame power options (always-on; sleep interval retired)
User-facing control on the frame's **Configure / options** form and the
Digital Frames panel frame-settings flow (standard field, not Advanced).

Configure shows **Always on** with longer explanation behind a **?** help
control (click to expand). Periodic `frame_sleep_minutes` polling is retired
now that battery frames wake on demand over BLE (KPF 40) instead of waking on
a fixed timer. Official Fraimic (MAC OUI + type registry — not merely size
``13.3``) cannot change power settings from HA: the control is disabled but
still shows the value detected from `/info` (`keep_awake_actual`). Community
panels stay editable. Frame Information also shows Keep Awake (Actual).

| Option key | UI label (en) | Meaning |
|---|---|---|
| `frame_always_on` | Always on | Frame stays on Wi‑Fi; no sleep. High battery cost. |

Default: always-on **off**. Saving options (or a successful send/setup while
the frame is online) POSTs `always_on` and `active_sec` (never `minutes`) to
the frame via `/sleepconfig`. If the frame is asleep at save time, the next
successful online provision applies them.

- **Entry points**: `config_flow.DigitalFramesOptionsFlow`,
  `const.CONF_FRAME_ALWAYS_ON`,
  `coordinator.async_provision_frame_pull`,
  `helpers.parse_keep_awake_from_html`,
  `digital-frames-panel.js` (standard field order, field disabling/greying),
  `strings.json` / `translations/en.json`.
- **If it silently breaks**: always-on never reaches the device; HA silently
  resets a BLE-wake frame back to periodic timer wakes; panel hides the field
  under Advanced only; official fraimics let users change options that won't
  work on the hardware.
- **Test status**: **Backend-tested** —
  `tests/python/config_flow/test_config_flow_options.py` (schema exposes
  `frame_always_on` and omits retired `frame_sleep_minutes`, defaults, save
  round-trip),
  `tests/python/coordinator/test_coordinator_queue_on_sleep.py` (`POST /sleepconfig`
  sends `always_on` without `minutes=`),
  `tests/python/unit/test_helpers_info.py` (HTML parsers for keep-awake),
  `tests/python/coordinator/test_coordinator_polling.py` (coordinator parses and updates settings).
  **Frontend-tested** —
  `tests/panel/frame-manage.spec.js` and `tests/panel/flow-renderer.spec.js` (greying out `frame_always_on` for official Fraimic, omitting retired `frame_sleep_minutes`, displaying actual status in settings popup).

## 4c. Spectra 6 color test pattern (built-in library asset)
On integration load, Digital Frames seeds a **six-box Spectra E6 color test**
into the shared library (album **Test Patterns**, voice name
**color test**, tag `spectra6_color_test`) if it is not already
present. Boxes use the same real-world RGB targets as
`image_converter.SPECTRA6_REAL_WORLD_RGB` (black / white / yellow / red /
blue / green) so each region quantizes to one hardware nibble — useful for
verifying panel wiring, orientation, and packing on clones (e.g. 7.3" ESP32).

- **Entry points**: `test_patterns.py` (`build_spectra6_color_test_png`,
  `async_seed_spectra6_color_test`), packaged
  `assets/spectra6_color_test.png`, seeded from `__init__.async_setup`.
- **If it silently breaks**: library missing Test Patterns after install;
  colours dithered wrong (RGB table drifted from converter).
- **Test status**: **Backend-tested** —
  `tests/python/unit/test_test_patterns.py`.

## 4d. Official scheduled wake (firmware with `/api/wake-schedule`)

Official 13.3" and 31.5" frames that answer `GET /api/wake-schedule`
(developer firmware 0.2.29 / 0.2.31, and whatever production build ships
it) can be told when to wake. Older official firmware 404s; that 404 is
remembered and the frame stays on today's queue / presence path. Clone and
DAS2 frames are not probed. They keep `/sleepconfig`, `/pullurl`, and BLE
wake.

While the frame is awake, Digital Frames merges **this frame's enabled
recurring schedules** into the one schedule the firmware can store:

- Daily times, and weekly schedules that share one weekday set, become up
  to four `HH:MM` times. Weekdays are always sent, because an omitted list
  is kept.
- An hourly schedule on its own becomes `interval_minutes: 60`.
- One-time and monthly schedules are not written to the frame. They still
  fire in Home Assistant, and the send lands only if the frame is already
  up. The frame info row says so.
- Hourly mixed with a clock time, weekly schedules on different days, or
  more than four distinct times are **not** written. Writing a simpler
  schedule would wake the frame at the wrong times. Frame Information and
  the battery sensor show the conflict.

A send made while the frame is asleep stays on deck. Ten seconds before
`next_wakes[0]`, Home Assistant polls `GET /api/info` by IP for up to 50
seconds (mDNS is late after a wake), pushes the staged image, and then
`POST /api/sleep` only if that push succeeded and the frame is not charging
and not in its own keep-awake. A failed push leaves the frame up and the
image on deck. The window does not sleep the frame before the scheduled
instant: the frame wakes early, syncs its clock, and naps until the real
time. There is no BLE wake on official firmware, so the first schedule
still has to be written while the frame is awake, and a spontaneous send
waits for the next programmed wake.

`POST /api/sleep` returning 409 `charging_cable_connected` means the
battery is charging now. The sleep service reports that. A full battery
that is plugged in but not charging can still sleep; this integration does
not treat "cable present" as "charging" unless the firmware says
`charging: true` or returns that 409.

The frames list and `frame_status` include `next_wake` and
`wake_schedule_conflict`. Frame Information shows a Next wake row. The
Lovelace card still shows only the ON DECK badge.

Deleting the last Home Assistant schedule turns the frame schedule off
only if this Home Assistant process is the one that wrote it. A schedule
removed while Home Assistant is stopped is left on the frame until the
next time Home Assistant writes one. **Gap.**

- **Entry points**: `wake_schedule.py` (`contributions_for_entry`,
  `plan_wake_schedule`, `frame_should_sleep_after_upload`),
  `coordinator.py` (`async_refresh_wake_schedule`,
  `async_sync_programmed_wake`, `async_run_wake_window`,
  `_async_push_pending_for_window`, `async_send_command`),
  `__init__.py` (`_handle_sleep`), `library_http.py`
  (`DigitalFramesFramesView`), `http_api.py`
  (`DigitalFramesFrameStatusView`), `sensor.py`
  (`DigitalFramesBatterySensor.extra_state_attributes`),
  `digital-frames-panel.js` (`_openFrameSettingsMenu`, `_wakeInfoText`).
- **If it silently breaks**: an official frame never wakes for a daily
  schedule; a conflicting set of schedules is written as a shorter one and
  the frame wakes on the wrong days; a queued image is pushed and the
  frame is then slept even though the push failed; a charging frame's
  sleep 409 is reported as a generic network error; or every poll probes
  `/api/wake-schedule` on a DAS2 frame.
- **Test status**: **Backend-tested** —
  `tests/python/unit/test_wake_schedule.py` (daily merge, weekly same days,
  weekly conflicting days, hourly, hourly mixed with daily, five times,
  once and monthly ignored, scene mappings, duplicate times stored once,
  charging / keep-awake sleep decision, 0.2.31 battery fields omitted when
  the firmware didn't send them),
  `tests/python/coordinator/test_wake_window.py` (404 cached, DAS2 not
  probed, daily schedule POSTed, conflict not POSTed, window pushes then
  sleeps, failed push does not sleep, 409 is `FrameChargingError`),
  `tests/python/setup/test_services.py`
  (`test_sleep_service_says_when_the_frame_is_charging`).
  **Panel-tested** — `tests/panel/dashboard.spec.js` (Frame Information
  shows the next wake, and shows the conflict text).

## 5. HA services (send_image, resend_image, send_scene, restart, sleep, refresh, generate_ai_image)
Lets automations/scripts drive a frame: send an arbitrary media item, resend
the frame's last image, send a named scene, or issue restart/sleep/refresh
commands. `resend_image` is the service form of KPF 41.
- **Entry points**: `__init__.py` (`_register_services`, `_handle_send_image`,
  `_handle_resend_image`, `_handle_send_scene`, `_handle_generate_ai_image`,
  `_resolve_media_path`).
- **If it silently breaks**: automations calling `fraimic.send_image` /
  `send_scene` fail or send the wrong image; a path-traversal bug in media
  resolution could leak files. `_resolve_media_path` only recognizes
  `media-source://` and `/media/`-prefixed content ids — anything else is
  rejected outright (a real bug, fixed in the July 2026 code review: it
  used to fall through unchanged, letting a direct service call read any
  HA-process-readable file via `send_image`).
- **Test status**: **Backend-tested** — `tests/python/setup/test_services.py`
  (command services, send_image media resolution + path-escape rejection,
  send_scene aggregation semantics, rejection of an unprefixed arbitrary
  filesystem path, sleep while charging — see KPF 4d, `resend_image` with no
  previous image and a saved full-quality payload).

## 6. Voice/AI: "generate an image of X...", "show [image name] on [frame]", and "put a picture of [tag name] on [frame]"
Custom Assist/LLM intents to generate an AI image, display a specific library image on a named frame, or randomly select and display an image matching a custom tag by voice.
- **Entry points**: `intent.py` (`DigitalFramesGenerateAIImageIntent`,
  `DigitalFramesShowImageIntent`, `_match_frame_device_id`, `_match_by_tag`).
- **If it silently breaks**: the voice command errors out, fails to find the
  image or tags, or resolves to the wrong frame.
- **Test status**: **Backend-tested** — `tests/python/setup/test_intent.py` (covers exact voice name matches and random tag-based selections).

## 7. Image conversion pipeline (Spectra 6 .bin encoding + decoding)
Converts any Pillow-readable image into the frame's proprietary packed-
nibble binary format: auto-rotate, cover-crop, manual crop, canvas
rotation, dithering, and three PanelCodecs (split-half, sequential, and
the 31.5" banded vertical-chunk layout).

**2026-08-04: 31.5" wire format reverse-engineered on glass and shipped.**
The panel is portrait-native 1440x2560 (Good Display GDEP315C01 markets it
landscape 2560x1440); earlier releases guessed 1800x2560 with row-major
packings (`split_8_rows`, `split_16_grid`) that rendered solids fine but
garbled every real photo. The true format (`split_8_bands_vchunks`,
verified with a real photo on the physical panel): fixed 2,304,000-byte
payload = eight 288,000-byte blocks, block 0 = bottom band; gate-line
heights bottom-up 400,400,400,80,400,400,400,80 (the two 80-line bands
carry 320 padding lines each on the wire — the panel discards them, which
is why the wire is 25% larger than width*height/2); each block = left half
(720 cols) then right half; each half = 360 vertical chunks of 400 bytes,
chunk q = columns (2q, 2q+1), byte p = gate line p counting up from the
band bottom. `wire_size_for_layout` is the size law; anything assuming
`(w*h)//2` for this panel is wrong. 31.5" entries auto-migrate stored
dimensions to exactly 1440x2560 at setup (`__init__.async_setup_entry`) —
the packer rejects any other canvas rather than garble the glass.
**Gap:** the in-repo text-skill renderers (xOTD / daily-agenda) only pack
split-half and sequential, so a rotation-free text send to a 31.5" frame
would produce wrong-layout bytes; the rotation-repack branch in
`panel_codec.text_skill_payload_for_codec` covers rotated sends only.

**2026-07-29/30 "cp2"/"cp3" color pipeline experiment, reverted 2026-07-30:**
two commits tried to make the packed colors match Fraimic's own reference
converter more closely (vivid/boosted saturation, then a full enhance +
RGBL-distance + Atkinson-dither rewrite matching
`Fraimic/fraimic_bin_converter`). Atkinson replaced Floyd–Steinberg as the
*default* dither for every real send; it's a pure-Python per-pixel loop
that took multiple seconds per encode at real panel resolutions (never
measured at real size before shipping — see the git history of this file
for the perf investigation and a partial fix). During the same window,
production logs showed Home Assistant itself freezing and being
force-restarted by the Supervisor watchdog repeatedly; a separate,
unrelated thread-safety bug (`__init__._bind_tracker` missing `@callback`)
turned out to be the actual root cause of *those* restarts and predated
cp2/cp3 by two days, but by that point confidence in the color-pipeline
changes was gone and every additional fix attempt was read as "another
thing broke." Both commits were reverted wholesale rather than iterated on
further. If revisiting Fraimic-parity color matching, budget real
hardware-resolution performance testing *before* changing any default, and
land it as an opt-in `dither=` value first, not a default-path change.

**2026-08-09: Fraimic enhance chain adopted by default; "Vivid" Atkinson
dither shipped as opt-in — following the cp2/cp3 lesson above.** Fraimic
published its own reference converter
(`github.com/Fraimic/fraimic_bin_converter`) publicly; comparing it against
this repo's independently reverse-engineered 31.5" wire format found the
*byte layout* already matches their spec exactly (confirmed by hand-tracing
both formulas — no packing changes needed). Where the two differ is the
color pipeline, which their own spec leaves to "tool authors": a
brightness/contrast/saturation/sharpen enhance chain, plus idealized
6-color primaries with a tuned RGB/luma distance metric and Atkinson
dither, vs. this repo's prior default of plain Floyd-Steinberg against
measured real-world panel colors with no enhance step. These two pieces
have very different costs, so — unlike cp2/cp3, which bundled everything
into one *default*-path change without measuring it first — they were
benchmarked and shipped separately:
- **Enhance chain**: ~0.1-0.15s even at 31.5" resolution. Cheap enough to
  fold straight into the default pipeline (`image_converter._enhance_for_panel`,
  called from `_process`/`_process_cropped` for both the fast and vivid
  quantizers). This changed the *default* pipeline's output bytes, so the
  library `.bin` cache path for the fast pipeline carries
  `image_converter.FAST_PIPELINE_CACHE_VERSION` (mirrors the historical
  `COLOR_PIPELINE_ID` mechanism from cp2/cp3) — existing cached "fast" bins
  from before this change simply miss and regenerate rather than serving
  stale (non-enhanced) colors indefinitely.
- **Idealized-primary Atkinson dither**: a naive per-pixel port of
  Fraimic's algorithm took ~22s (13.3") / ~42s (31.5") on dev hardware. A
  LUT-accelerated version (precomputed nearest-color lookup replacing the
  per-pixel 6-way distance calc; ~95.6% pixel agreement with the naive/exact
  version on a cross-check image, disagreement only at palette-boundary
  pixels that are visually indistinguishable after dithering) cut that to
  ~1.2s / ~2.3s — still roughly two orders of magnitude slower than
  Floyd-Steinberg's ~0.03-0.05s, and real HA hardware (HA Green-class boxes
  especially) will likely be worse. Selected via `CONF_COLOR_PIPELINE`
  (`fast` | `vivid`), **per-frame** (not global) since mixed-hardware
  setups may want a capable box on vivid and a weaker one on fast.

**2026-08-12: "vivid" made the default for every Fraimic frame**
(`const.DEFAULT_COLOR_PIPELINE`), reversing the "never on the default
path" stance above — a deliberate product decision, not a re-run of the
cp2/cp3 mistake: the enhance chain was already default-path and cheap: the
one part being flipped here is the ~1.2-2.3s/image (dev hardware) Atkinson
dither. Per-frame `CONF_COLOR_PIPELINE` is unchanged and still lets any
individual frame opt back to `fast` if vivid is too slow on its hardware —
this only changes what an unset option resolves to. `library.py`'s
no-config-entry fallback (legacy call sites with no frame to resolve an
option from) now also resolves through `DEFAULT_COLOR_PIPELINE` instead of
a hardcoded `"fast"`, so it can't silently diverge from the product
default.

Library `.bin` caching keys vivid renders under a distinct codec-id suffix
(`library._cache_codec_id`, e.g. `spectra6_split_half_vivid`) so flipping
the option per frame never serves stale bytes from the other pipeline, and
background backfill (KPF 11) reads each configured frame's own pipeline
choice via `library._all_render_targets`. The vivid dither's internal
*target* is idealized primaries (`image_converter.SPECTRA6_VIVID_TARGET_RGB`),
but packed nibbles and preview images still map through the same
`SPECTRA6_REAL_WORLD_RGB` palette as the default pipeline — that's what the
panel actually renders for a given nibble regardless of which colors the
matching math aimed for while choosing it. **Gap:** the text-skill repack
path (`panel_codec.text_skill_payload_for_codec`'s `need_repack` branch,
used for rotated/wrong-size xOTD/daily-agenda sends) intentionally does
*not* run the enhance chain or offer the vivid dither — those renderers
compose from exact palette colors on purpose, and blur/sharpen/contrast
filters would degrade crisp text and shift those exact colors; it always
quantizes with plain Floyd-Steinberg against real-world colors regardless
of a frame's `CONF_COLOR_PIPELINE`.

Call sites that produce wire payload for a send should use
`panel_codec.encode_for_panel*` (codec selection by panel geometry);
packing primitives remain in `image_converter.py`. Also the reverse
direction: unpacking a `.bin` back into an image, used to build a preview
thumbnail for sends that only ever see packed bytes (the xOTD/skill text
renderer — see KPF 28/29).
- **Entry points**: `panel_codec.py` (`encode_for_panel`,
  `encode_for_panel_with_preview`, `encode_path_for_panel_with_preview`),
  `image_converter.py` (`convert_image*`, `_process`, `_process_cropped`,
  `_pack_to_spectra6_bin` / `_pack_p_image_fast`,
  `_pack_split_8_bands_vchunks` (+ `_fast`), `wire_size_for_layout`,
  `default_cover_crop_box`, `unpack_spectra6_bin`, `preview_png_from_bin`,
  `_quantize_vivid_p`, `_build_vivid_lut`, `_enhance_for_panel`,
  `FAST_PIPELINE_CACHE_VERSION`), `__init__.async_setup_entry`
  (31.5" stored-resolution migration), `library.py`
  (`_cache_codec_id`, `_color_pipeline_for_entry`, `_all_render_targets`,
  `_known_codec_ids`, `async_get_bin_for_send`, `_backfill_one`),
  `config_flow.py` (`DigitalFramesOptionsFlow` — `CONF_COLOR_PIPELINE`
  field, Spectra frames only).
- **If it silently breaks**: this is the "garbled/duplicated image on the
  physical frame" failure the module's own docstring calls out — no
  exception, just a wrong picture on real hardware. A broken unpacker is
  the softer cousin: wrong/blank card and panel thumbnails after xOTD sends.
  A real instance of exactly this class, fixed in the July 2026 code
  review: `_resize_cover_centered` floored its scale factor via `int()`
  instead of rounding up, so floating-point error routinely left the
  resized image 1px short on the governing axis — a stray unfilled white
  row/column at the canvas edge on the default (non-manual-crop) pipeline
  every ordinary send uses. Reproduced against the real registered 13.3"
  resolution; fixed via `math.ceil` (any resulting 1px overage is trimmed
  by the existing centered crop, so this can only shrink the gap, never
  introduce one).
- **Test status**: **Backend-tested** —
  `tests/python/unit/test_image_converter.py` (including the cover-crop
  resize fully covering its canvas with no unfilled edge gap, reproduced
  against a known-affected source size and registered resolution; plus the
  31.5" banded layout: wire size, single-pixel probes cross-checked against
  an independently derived byte-index formula, thin-band padding, and a
  pack→unpack round-trip), `tests/python/unit/test_panel_codec.py`,
  including pack→unpack byte-exact round-trips against the byte layouts,
  and `tests/python/setup/test_init_setup_entry.py` for the 31.5"
  resolution migration. Flagged as the riskiest silent-failure surface in
  the codebase in the initial gap analysis; also has a standalone
  byte-identity script (`scripts/verify_packing.py`) run manually against
  real photos when touching either packer — run 2026-08-04 for the 31.5"
  layout (33 checks, 0 failures) alongside an on-glass photo verification
  on the physical panel.
  **Vivid color pipeline** (2026-08-09) — `tests/python/unit/test_image_converter.py`
  (output size/palette validity for both registered resolutions, default
  omission is byte-identical to explicit `color_pipeline="fast"`, vivid
  differs from fast on a non-uniform image, packed/preview colors stay on
  `SPECTRA6_REAL_WORLD_RGB` regardless of the internal dither target, and
  `test_vivid_pipeline_uses_bounded_rolling_row_memory` verifying the 2-row
  rolling float buffer keeps Python heap allocation bounded under 10 MB
  instead of materializing the full image via `.tolist()`, which previously
  allocated ~605 MB per 1440×2560 frame and triggered the Linux OOM-killer /
  Cloudflare HTTP 520 during multi-frame sends on Home Assistant Yellow),
  `tests/python/unit/test_panel_codec.py` (`encode_for_panel` default/opt-in
  parity, positional-arg plumbing to the packer, no-op for JPEG/PNG codecs),
  `tests/python/config_flow/test_config_flow_options.py` (field present +
  defaults to **vivid** for Spectra frames as of 2026-08-12, reflects a
  saved fast/vivid choice, hidden for Samsung),
  `tests/python/library/test_library_crop_albums_backfill.py`
  (fast/vivid cached under distinct codec-id suffixes, a second vivid call
  hits cache instead of re-encoding, pipeline resolved from the frame's own
  config-entry option vs. `DEFAULT_COLOR_PIPELINE` when no entry is
  available, backfill writes into the frame's configured pipeline's cache
  slot). Panel
  rendering of the new options-flow field verified via the existing generic
  suites (`flow-renderer.spec.js`, `frame-manage.spec.js`) — no dedicated
  panel test needed since the form renderer is schema-driven.

## 8. Shared image library: upload, list, stream original, thumbnail, voice name, tags, orientation lock
Users upload photos into one shared pool; images are listed/streamed for
the panel's grids with on-the-fly cached thumbnails, and can carry user-defined
voice names, tags, and orientation locks (for compatibility filtering). The
list endpoint (`GET /api/digital_frames/library/list`) supports `?sort=`
(`uploaded_desc` / `uploaded_asc` / `name_asc` / `name_desc`), defaulting to
`uploaded_desc` — last uploaded first — for every consumer of that endpoint
(My Gallery grid, wall/schedule/pack-test/album-create pickers). The My
Gallery grid additionally exposes a `#lib-sort-select` dropdown (in the
album breadcrumb bar) so the user can switch to any of the other orders;
picking a new one re-fetches the current album with that `sort` value.
Wire-payload (`.bin`) cache keys
include PanelCodec id (`codec_id`) under
`bin/<WxH[variant]>/<codec_id>/` so sequential vs split-half packs never
collide; pre-Phase-2 resolution-only bins still serve as a read fallback.
- **Entry points**: `library.py` (`LibraryManager.async_upload` /
  `list_images` / `get_original` / `get_thumbnail` / `async_get_bin_for_send` /
  `async_set_image_voice_name` / `async_set_image_tags` / `async_set_image_orientation_lock`,
  `LocalLibraryBackend` / Dropbox / Drive `_bin_path` + `bin_file_ids`,
  `_safe_image_id`), `library_http.py` (`DigitalFramesLibraryListView` sort
  handling, `DigitalFramesLibraryImageVoiceNameView`,
  `DigitalFramesLibraryImageTagsView`, `DigitalFramesLibraryImageOrientationLockView`),
  `digital-frames-panel.js` (`_loadLibrary`, `#lib-sort-select` wiring in
  `_wireLibraryToolbar`).
- **If it silently breaks**: uploads silently fail per-file in a batch,
  thumbnails go stale/broken, voice name/tag/orientation-lock edits fail to persist, a
  7.3" send reuses 13.3"-layout bytes (wrong codec cache), or — a real bug
  found and fixed in the July 2026 code review — an unsanitized `image_id`
  reaching `_bin_path`/`_thumb_path` directly (rather than via a manifest
  lookup) lets a crafted id read or delete a `.bin`/thumbnail file outside
  the library via path traversal. Every call site that builds a path
  straight from a caller-supplied `image_id` must go through
  `_safe_image_id` first. Also fixed in that review: `_openAlbum`/
  `_loadLibrary` had no staleness guard, so switching albums quickly could
  let an older, slower album load resolve after a newer one and leave the
  breadcrumb title naming a different album than the grid actually shows —
  both now share a token that discards a superseded load's result. An
  unrecognized `sort` value silently falls back to `uploaded_desc` rather
  than erroring, so a typo'd query param degrades gracefully instead of
  breaking the grid.
- **Test status**: Panel-tested (`dashboard.spec.js` covers grid rendering, album navigation, voice name, and tags configuration/clearing, and switching albums quickly renders the last-picked one even when its response resolves out of order; `library-sort.spec.js` covers the default last-uploaded-first order and switching the `#lib-sort-select` dropdown to each of the other three orders; `lazy-thumbs.spec.js`; `crop-aspect-ratio-lock.spec.js` covers orientation lock picker dimming and sending validation).
  **Backend-tested** (local backend) —
  `tests/python/library/test_library_local_backend.py` (single/multi
  upload, undecodable-bytes tolerance, thumbnail cache generation/reuse,
  delete purges original + thumbnails, voice name and tags updates);
  `tests/python/library/test_library_crop_albums_backfill.py` (codec-keyed
  bin cache + legacy path fallback);
  `tests/python/library/test_crop_aspect_ratio_and_lock.py` (orientation lock persistence and send compatibility blocking);
  `tests/python/library/test_library_image_id_traversal.py` (traversal/malformed
  `image_id` rejected by send/thumbnail, no-ops on delete, a real id still
  works end to end, and — closing a July 2026 code-review test-coverage gap
  (issue #12) where only the local backend's path was exercised —
  `DropboxLibraryBackend._bin_path`/`async_get_bin` reject a traversal
  `image_id` via `_safe_image_id` before any Dropbox API request goes out,
  and `GoogleDriveLibraryBackend.async_get_bin`/`async_delete_image` treat a
  traversal id as an ordinary manifest miss with no Drive request, since
  that backend never builds a path from `image_id` at all);
  `tests/python/library/test_library_http_sort.py` (default `uploaded_desc`
  order, explicit `uploaded_asc`/`name_asc`/`name_desc`, unknown `sort`
  value falls back to the default, and `album` + `sort` combine correctly).

## 9. Library storage backend switching (Local / Dropbox / Google Drive)
User can point the whole library at Dropbox or Google Drive instead of
local disk, with validation before switching and fallback to local on
failure.
- **Entry points**: `library.py` (`LibraryManager.async_set_backend` /
  `async_load`, `DropboxLibraryBackend`, `GoogleDriveLibraryBackend`),
  `library_http.py` (OAuth start/callback/redirect-uri views).
- **If it silently breaks**: switching backends fails and silently reverts
  to local without the user noticing, stranding photos on the wrong
  storage. The Google OAuth callback (`DigitalFramesLibraryGoogleOAuthCallbackView`)
  is deliberately unauthenticated (a plain browser redirect target,
  protected instead by a one-time `state` token) — its rendered
  error/status message must stay HTML-escaped, or a crafted callback URL
  becomes a pre-auth reflected-XSS vector. Two real bugs fixed in the July
  2026 code review: Dropbox's `async_delete_image` and Google Drive's
  `_delete_file` both discarded their delete response unchecked, so a
  transient failure (expired token, rate limit, 5xx) was treated as
  success and the manifest entry removed regardless — orphaning the file
  remotely with no record left to reference or retry against. Both now
  check the response status and raise `LibraryBackendError` before the
  manifest is touched (tolerating 404/409 "already gone" as success).
  That fix exposed a follow-on bug (found by the July 2026 max-effort code
  review, issues #16/#4): Google Drive's `async_delete_image` and
  `async_delete_bin` batched several real Drive deletes (primary file +
  every cached bin variant) behind a single manifest write at the end, so
  a delete that failed partway through the batch left the deletes that
  *did* succeed unpersisted — a fresh manifest read (HA restart, another
  client) would still reference files already gone from Drive, 404ing on
  next download. Both methods now persist the manifest after each
  individual successful delete, so partial progress is never lost even if
  a later delete in the same call raises.
- **Test status**: **Gap** — Dropbox/Google Drive backends' OAuth
  token exchange/refresh flows and the rest of their read/write paths are
  the remaining, highest-effort slice of Phase 5 (heavy request/response
  mocking); not yet done. **Backend-tested** (narrow) —
  `tests/python/library/test_library_http_oauth_callback.py` covers the
  one security-relevant piece of the callback view: its `_page()` renderer
  HTML-escapes the message it's given.
  `tests/python/library/test_library_cloud_backend_deletes.py` covers the
  delete-failure fix directly: both backends raise on a failed remote
  delete without touching the manifest, both correctly tolerate an
  already-deleted (404/409) response as success, and both Google Drive
  delete methods persist every already-succeeded delete when a later
  delete in the same call fails partway through.

## 10. Library discovery (adopt externally-added files)
Dropbox-only: photos dropped directly into the user's Dropbox get adopted
into the manifest and queued for `.bin` generation.
- **Entry points**: `library.py` (`DropboxLibraryBackend.async_discover_new_files`,
  `LibraryManager.async_discover`), `library_http.py`.
- **If it silently breaks**: dropped photos never appear in the panel, or
  get re-discovered forever if inbox removal fails.
- **Test status**: **Gap** — depends on the Dropbox backend above; same
  remaining slice of Phase 5.

## 11. Library `.bin` cache & background backfill
Every image gets a per-resolution `.bin` pre-generated in the background
across all configured frame resolutions/orientations; a send before
backfill finishes still works via on-demand conversion+cache.

The background worker (`_async_backfill_worker`, one `asyncio.Task` per
`LibraryManager`) is domain-level state that outlives any single frame's
config entry, so it's cancelled on `EVENT_HOMEASSISTANT_STOP`
(`async_shutdown`, wired up in `__init__.async_setup`) rather than on any
per-entry unload. Bin generation is cache-warming, not something shutdown
needs to wait for — a miss just regenerates on the next send.
- **Entry points**: `library.py` (`_schedule_backfill`,
  `_async_backfill_worker`, `LibraryManager.async_shutdown`,
  `async_get_bin_for_send`), `__init__.py` (`async_setup` wiring
  `async_shutdown` to `EVENT_HOMEASSISTANT_STOP`).
- **If it silently breaks**: sends are slow, or a send uses stale bytes
  after a crop change if cache invalidation is missed. A real instance of
  a related failure mode: before `async_shutdown` existed, the backfill
  task was never cancelled on HA stop, so a slow encode (worse once cp3's
  Atkinson dither became the default — see KPF 7) could still be running
  at shutdown. HA's own shutdown sequence waits out a budget for tracked
  tasks like this one, logs "Integrations should cancel non-critical
  tasks...", then proceeds anyway — in practice this widened a window that
  cascaded into unrelated teardown errors elsewhere. Note this only
  cancels the asyncio-level task promptly; a `.bin` encode already running
  inside `hass.async_add_executor_job` can't be preempted mid-computation
  (Python threads aren't forcibly interruptible), so an in-flight encode's
  worker thread may still finish in the background after shutdown proceeds
  — harmless (it just writes a cache file nothing reads until next start),
  but not eliminated by this fix.
- **Test status**: **Backend-tested** —
  `tests/python/library/test_library_crop_albums_backfill.py` (backfill
  generates bins for configured frame resolutions, on-the-fly generation
  + caching when uncached, cache-hit skips reconversion, `pack_method`
  override bypasses the cache without polluting it,
  `async_shutdown` cancels an in-flight backfill task rather than leaving
  it dangling for HA's shutdown sequence to wait out and give up on).

## 12. Manual crop editing per image/aspect ratio
User can save a manual crop rectangle for one image. Crops are saved by aspect ratio keys (e.g. ratio:1.7778), making them shared across all frames with matching aspect ratios, with exact resolution and orientation fallbacks, invalidating cached renders.
Reachable from three places: the Library shelf's crop editor, the wall
image picker's "✂ Adjust Crop" (hands the staged/on-frame photo to the
same editor pre-targeted at that frame), and the Lovelace card's own
crop editor (KPF 29), whose "Save & Send" persists the crop then
immediately re-sends so the physical frame updates.
- **Entry points**: `library.py` (`async_set_crop`, `async_clear_crop`),
  `library_http.py` (`DigitalFramesLibraryCropView`), `digital-frames-panel.js`
  (`_openEditor`, `_cropFromWallPicker`, `_openWallDeckCrop`), `digital-frames-card.js` (`_openCrop`,
  `_cropSaveSend`).
- **If it silently breaks**: a saved crop doesn't apply on next send, or
  clearing a crop leaves stale cached renders for the same orientation.
  Two real bugs in the panel's editor, fixed in the July 2026 code review:
  (1) `_openEditor` had no staleness guard, so closing the editor and
  reopening it for a different image while the first image's fetch was
  still in flight let that stale fetch overwrite the *current* editor's
  blob URL/dimensions after the fact — visibly swapping the picture back
  to the wrong image while the save target stayed the new one, corrupting
  which image a saved crop applied to; (2) the Save Crop/Send buttons
  weren't disabled during that same load window, so clicking either
  immediately after opening could submit `{width: 0, height: 0,
  crop_box: null}`. Both editor open/close now share a per-open state
  object identity check, and the buttons stay disabled until the image
  finishes loading.
- **Test status**: Panel-tested (`walls-crop-button.spec.js` — enable/
  disable rules and the wall-picker → editor handoff with the frame
  pre-targeted; `fraimic-card.spec.js` — the card's full crop flow
  including the save + re-send round trip against the mock server;
  `walls-image-picker.spec.js` covers the surrounding picker UI;
  `dashboard.spec.js` covers the Library shelf's editor: a stale fetch for
  a previously-open image cannot swap the picture back after closing and
  reopening for a different one, and Save Crop stays disabled until the
  image finishes loading; `crop-aspect-ratio-lock.spec.js` covers aspect-ratio target options compatibility disablement).
  **Backend-tested** — `tests/python/library/test_library_crop_albums_backfill.py`
  (exact-resolution save invalidates that bin, fallback-orientation save
  invalidates every matching resolution, clear reverts + invalidates,
  unknown image raises);
  `tests/python/library/test_crop_aspect_ratio_and_lock.py` (saves ratio keys and resolves crops by exact/epsilon aspect ratio).

## 13. Album management (tag, rename, delete, batch-add)
Photos can be tagged into any number of albums; albums are emergent from
tags, with rename/delete affecting every tagged image in one bulk write.
- **Entry points**: `library.py` (`async_list_albums`,
  `async_set_image_albums`, `async_rename_album`, `async_delete_album`),
  `library_http.py`.
- **If it silently breaks**: rename/delete misses images, or the default
  "Images" album gets renamed/deleted, breaking the "always at least one
  album" invariant.
- **Test status**: Panel-tested indirectly (`walls-addon-album-lock.spec.js`).
  **Backend-tested** — `tests/python/library/test_library_crop_albums_backfill.py`
  (create via tagging, rename/delete across multiple images, default-album
  protections, empty-name/empty-selection rejection).

## 14. Send library image to a frame
The panel's "Send to Canvas" — reuses/generates the cached `.bin` for that
frame's resolution and delivers or queues it. When the target frame's Info
Box is on (KPF 45), `async_get_bin_for_send` stamps the placard at send
time and does not write the overlayed payload into the shared `.bin` cache.
- **Entry points**: `library_http.py` (`DigitalFramesLibrarySendView`),
  `library.py` (`async_get_bin_for_send`), `info_box.py`,
  `coordinator.async_send_image_or_queue`.
- **If it silently breaks**: sends the wrong crop/orientation, or the
  packer A/B override leaks into the normal cache, or a frame with Info
  Box on still receives a clean encode.
- **Test status**: Panel-tested (`packtest.spec.js`, `dashboard.spec.js`).
  The underlying `async_get_bin_for_send` (KPF 11) and
  `async_send_image_or_queue` (KPF 4) are both backend-tested; the HTTP
  view wrapper itself (`DigitalFramesLibrarySendView`'s request/response
  marshaling) is still a **Gap**. Overlay-on library sends are covered in
  `tests/python/unit/test_info_box.py`.

## 15. Direct upload-and-send (no library)
Card/API path: upload an image directly to a specific frame via multipart,
bypassing the library entirely (the Lovelace card's and wall picker's
upload buttons). Note: because these bytes never enter the library, the
sent photo can't be re-cropped afterwards (KPF 12's crop editors are
deliberately disabled for it). The original upload bytes and the encoded
wire payload are saved per frame (`last_sent.py`) so Resend (KPF 41) can
repaint at full quality — the panel preview thumbnail is not what gets
sent again.
- **Entry points**: `http_api.py` (`DigitalFramesSendImageView`,
  `resolve_frame_by_entity`), `info_box.py`
  (`async_maybe_encode_source_with_info_box`), `digital-frames-card.js` (`_stageFile`/`_send`),
  `digital-frames-panel.js` (`_sendFromWallPicker`), `last_sent.py`
  (`async_store_last_sent`).
- **If it silently breaks**: card sends silently fail, or the wrong frame
  receives the image.
- **Test status**: Panel-tested (`fraimic-card.spec.js` — upload staging
  and the multipart `send_image` POST with the right `entity_id`;
  `walls-send-and-offwall.spec.js` for the wall picker side).   The Python
  view itself (`DigitalFramesSendImageView`'s request/response marshaling) is
  still a **Gap** along with the rest of the `*_http.py` view layer (see
  the coverage summary below), except the part that keeps the original
  upload bytes for Resend — **Backend-tested** in
  `tests/python/unit/test_resend_last_image.py`
  (`test_send_image_view_passes_original_bytes_for_resend`).

## 16. Scenes: named multi-frame image assignments (CRUD + send)
User builds a named "scene" (frame→image mapping) and sends every frame's
assigned image at once; exposed as `scene.*` entities for voice control.
- **Entry points**: `scenes.py` (`SceneManager.async_save_scene` /
  `async_delete_scene` / `async_send_scene` / `async_send_mappings`),
  `scene.py`, `scenes_http.py`.
- **If it silently breaks**: partial-failure semantics could be wrong (one
  dead frame blocking the whole scene, or a fully-failed scene reporting
  success), or an `image_crop` mapping's per-frame thumbnail regresses back
  to the shared (uncropped) background image.
  A real bug found and fixed alongside KPF 38's wallpaper editor:
  `async_send_mappings`'s `image_crop` branch always passed `thumbnail=None`
  to `coordinator.async_send_image_or_queue`, and passed the *shared*
  background `image_id` — since `async_set_last_image` sets whichever of
  `image_id`/`thumbnail` it's given (its own docstring says pass exactly
  one), the frame's tile thumbnail fell back to `image_id`'s full,
  uncropped image, identical across every frame sharing that background.
  Fixed to render each frame's own cropped preview (`panel_codec._compose_rgb`
  + `image_converter._encode_preview_png`, same technique
  `walls_http.py`'s immediate push already used) and pass that as
  `thumbnail` with `image_id` omitted — this matters whenever a saved
  wallpaper scene is activated later (the Scenes tab's Send button, or a
  schedule), not just the wallpaper editor's own immediate "Send to Frames
  Now" (see KPF 38, which hit the identical bug in `walls_http.py`
  directly). Separately, the Walls tab's own tile-preview rendering
  (`_renderWallTileContent`'s "effective mapping" branch, and the unplaced-
  frame palette) never unwrapped an `image_crop` mapping object at all --
  it stringified the whole object into `_loadThumbnail`, producing a
  literal `"[object Object]"` fetch that 404'd; fixed via a shared
  `_wallMappingImageId()` helper (previews as the full background image,
  since there's no "render me this crop" endpoint for a not-yet-sent
  preview).
- **Test status**: Panel-tested (`walls-scenes-merge.spec.js`,
  `walls-flow.spec.js` — scene CRUD outside the Walls UI isn't directly
  covered). **Backend-tested** — `tests/python/managers/test_scenes.py`
  (CRUD, duplicate-name rejection, send_mappings partial-failure fan-out,
  schedule-disarm on delete, an `image_crop` mapping generating a distinct
  per-frame cropped preview and omitting `image_id` on the coordinator
  call — proven with a source image whose cropped halves are visibly
  different, so identical preview bytes would mean the crop was ignored,
  and `test_send_mappings_image_crop_coalesces_original_fetch_across_frames`
  verifying multi-frame `image_crop` scenes coalesce `async_get_original`
  instead of downloading the shared master image repeatedly).

## 17. Gallery art packs (curated bundles, install/sync/uninstall)
**(Content platform: Gallery tab — was "Add-ons / scene packs".)** One-click
install of a public-domain image collection into the library; optionally
auto-builds an orientation-aware scene (`create_scene=true` default).
Library-only install is supported (`create_scene=false` / panel
"Library only"). Sync repairs partial installs.

**Marketplace foundations (Phase 7):** catalog `schema_version` + per-pack
`version` / `min_integration` / `featured`; packs requiring a newer
integration are hidden; per-image `sha256` verified on download when
present; Gallery UI has search + Featured strip. Community PRs are
images/JSON only (see frame-addons `docs/CATALOG_SCHEMA.md`).
- **Entry points**: `scene_packs.py` (`ScenePackManager.async_install_pack` /
  `async_sync_pack` / `async_uninstall_pack`, `_pack_compatible`, checksum
  in `_async_import_image`), `scene_packs_http.py`
  (`GET` returns `catalog` meta; `POST …/install` body `create_scene`),
  panel Gallery (`_installPack`, `_renderScenePacks`, `#gallery-search`).
- **If it silently breaks**: an interrupted install leaves orphaned images
  untracked, blocking reinstall; uninstall can leave stray images if some
  deletes fail; library-only installs unexpectedly create scenes (or vice
  versa); corrupted CDN bytes install silently (checksum bypassed/missing).
  A real bug fixed in the July 2026 code review: `async_uninstall_pack`
  fetched the pack from the remote catalog (`async_get_pack`) *after*
  already deleting the scene, purely to read a fallback name it never
  actually needed (`installed["album"]` is always recorded at install
  time) — an unreachable catalog, or one that no longer listed this
  `pack_id`, left the scene gone and the pack stuck "installed" forever,
  every retry failing identically. Uninstall no longer touches the
  network at all. Also, `_async_fetch_index` called `_integration_version()`
  (reads `manifest.json`) directly on the event loop -- caching made it a
  one-time cost per HA run, but that first hit still tripped HA's blocking-
  call detector on every fresh restart, observed repeatedly in production
  logs (2026-07-30). Fixed by running it through `hass.async_add_executor_job`.
- **Test status**: Panel-tested indirectly (`addons-categories.spec.js`;
  `addons-catalog-refresh.spec.js` covers the catalog re-fetching on tab
  activation and panel revive rather than only once at initial load).
  **Backend-tested** — `tests/python/managers/test_scene_packs.py`
  (install success/partial-failure/all-fail, **library-only create_scene=False**,
  already-installed guard, uninstall scene+image cleanup and untag-vs-delete,
  uninstall succeeds when the remote catalog is unreachable, sync recovery
  by filename, orientation-aware assignment, **checksum mismatch**,
  **min_integration filter**, version tuple helpers,
  `test_fetch_index_reads_integration_version_off_the_event_loop`).

## 18. Scene-pack "widgets" (RETIRED — use Live Agenda)
**Retired in Content Platform Phases 5–6.** Widget runtime code
(`_async_install_widget` / schedulers / frame-IP subprocess) is **deleted**.
Catalog fetch filters out `type=widget`. Daily Agenda is a Live skill
(`content_mode=agenda`) — see **KPF 28**. One-time migration
`_async_migrate_agenda_widget` still converts leftover `daily_agenda`
widget install records into the built-in Live skill + schedule; uninstall
still rmtree's leftover addon dirs.
- **Entry points (legacy remnants)**: migration in `__init__.py`;
  widget branch in `async_uninstall_pack` only.
- **If it silently breaks**: upgraded users lose their morning agenda after
  upgrade (migration fails).
- **Test status**: **Backend-tested** —
  `tests/python/setup/test_agenda_migration.py` (widget→skill migration,
  catalog filters widgets). Panel widget-form specs removed in Phase 6.

## 19. Walls: virtual multi-frame layout (panel-local state)
User arranges a subset of frames on a free-form canvas mirroring how
they're physically hung; custom walls and a default "All Frames" wall are
selected via visual picker tiles, and the default wall self-syncs with
configured frames (guaranteeing all frames stay placed on the default wall;
exclusions/tombstones are ignored). Hovering over a frame tile displays a translucent overlay
with four corner quadrants for quick actions: selecting an image, removing the tile
from the wall, viewing frame info (name, IP, orientation, battery percentage), or configuring the
frame. Pulling a frame off the default wall removes it from the canvas locally but does not save
that removal to the backend (reverting to showing all frames when switching screens or refreshing).
Save requests for the default wall preserve any omitted frame placements at their last known positions.
When the default wall is modified (moving frames or pulling them off), an inline banner offers to save the configuration as a new custom wall.
An "Align Wall to Grid" option allows users to snap all
placed frames on a wall to a clean structured layout. When aligning selected
frames, if they would overlap each other, they are automatically spaced out
along the other axis rather than producing a collision error.

**Canvas zoom and pan** (2026-08-12, view-only -- never saved with the
layout): `+`/`−`/Reset buttons and Ctrl/Cmd+scroll-wheel (zoomed centered
on the cursor) zoom the canvas 25%-250%. Panning is spacebar+left-drag,
middle-mouse-button drag, or a two-finger touch drag on tablets --
deliberately not plain left-drag on empty canvas, which already means
rubber-band multi-select. A two-finger touch drag starting mid-single-
finger-drag (one finger already down on a tile) cancels that drag/marquee
outright and takes over as a pan, rather than letting both interpretations
run at once. Implemented as a `transform: scale()` on `.wall-zoom-layer`
(the sole child of `#wall-canvas`, holding every tile/marquee/wallpaper
background) so tile/marquee/wallpaper-pan positioning code stays in the
same logical wall-canvas px it always used; only the screen-to-logical
conversion boundary (`_wallToLogical`, and `_wallSnapCandidate`'s tile-drag
delta branch) had to learn to divide by the current zoom. The floating drag
ghost (which lives outside the zoomed layer, in raw screen space, so it
tracks the cursor 1:1) is sized by zoom at creation so it still visually
matches the tile it's about to place.
A tile's on-canvas size is scaled to the frame's true physical size
(`tile_dims`/`_wallTileDims`, using `CONF_SIZE`'s diagonal-inch label plus
the resolution's aspect ratio), not just its pixel resolution — a 31.5"
panel renders visibly larger than a 13.3" one on a wall that mixes frame
types, instead of both being independently normalized to the same
longest-pixel-edge length. Meural/Samsung store a driver label in
`CONF_SIZE` instead of an inch figure (e.g. `"meural"`), but each of those
drivers only ever targets one real physical panel size today, so the label
itself maps to a known diagonal (`_KNOWN_DRIVER_DIAGONALS_IN`: Meural
Canvas/II/III are all 27", `DRIVER_SAMSUNG` only targets the 32"-class
EM32DX) — fixed after a user reported their 27" Meural Canvas II rendering
the same on-canvas size as an unrelated 13.3" Fraimic panel. Only a truly
unrecognized/missing size label falls back to the old longest-pixel-edge
formula, which is also what every frame got before this fix — so an
all-13.3"/default-resolution wall renders pixel identical to before.
- **Entry points**: `walls.py` (`WallManager.async_save_wall`,
  `async_ensure_default_wall`, `async_ensure_placement`, `async_prune_entry`, `tile_dims`), `walls_http.py`,
  `digital-frames-panel.js` (`_renderWallStrip`, `_openWall`, `_setActiveWall`, `_alignWallSelection`, `_alignWallToGrid`, `_openFrameSettingsMenu`, `_openFrameConfigureFlow`, `_onWallPointerUp`, `_checkDefaultWallModified`, `_updateWallOfferBanner`, `_saveAsCustomWall`, `_wallTileDims`, `_wallZoomLayer`, `_wallToLogical`, `_wallSetZoom`/`_wallZoomStep`/`_wallZoomReset`, `_onWallWheel`, `_wallMaybeBeginPan`/`_wallBeginPan`/`_onWallPanPointerMove`/`_onWallPanPointerUp`, `_onWallSpaceKeydown`/`_onWallSpaceKeyup`).
- **If it silently breaks**: removed/re-added frames haunt old layouts,
  the default wall stops tracking newly-added frames, mixed-frame-type
  walls render every frame at the same size regardless of physical
  diagonal, or alignment features produce layout overlaps or throw
  unexpected error banners. A real bug
  fixed in the July 2026 code review: `_append_placement`'s "is this row
  empty" check trusted `len(wall.placements) % _MAX_FRAMES_PER_ROW == 0`
  rather than scanning the row's actual occupants — removing one frame
  from a full row of 4 could drop the count back to a multiple of 4 while
  the row still held tiles, so the next auto-placed frame landed directly
  on top of a survivor instead of finding an open slot. The row-occupancy
  scan the non-zero-column case already did correctly is now unconditional.
  Also fixed in that review: `_wallBeginDrag`/`_wallBeginMarquee` had no
  guard against a pre-existing in-progress drag/marquee, so a second
  pointerdown before the first's pointerup (overlapping pointer input —
  multi-touch/stylus+mouse, common on the touchscreen tablets this
  dashboard is often wall-mounted on) overwrote the tracking field without
  removing the first drag's ghost element, leaking it permanently and
  corrupting which drag the eventual pointerup finalized. Both now cancel
  whatever's in flight before starting a new one. A follow-up bug from that
  same fix: `_wallBeginDrag` called the new cancel-in-flight guard *before*
  validating that its `entryId` resolved to a real frame, so a begin-drag
  attempt that itself failed (a stale `entryId`, e.g. its config entry was
  removed elsewhere before this client's wall view re-rendered) still tore
  down a different, legitimately in-progress drag as a side effect. Fixed
  by resolving and validating `frame` before calling
  `_wallCancelInProgressDrag()`, so a failed begin-drag is now a true no-op.
  Cleanup from the same review (issue #14): `_onWallPointerUp` had its own
  inline copy of `_wallCancelInProgressDrag`'s ghost-removal/`dragging`-class
  teardown (one drag/group-drag cleanup implemented twice) — a future
  change to what a drag/group entry needs torn down could be applied to one
  copy and missed on the other, reintroducing the exact leak class this
  review just fixed. `_onWallPointerUp` now calls
  `_wallCancelInProgressDrag()` instead of duplicating its body.
  A real bug reported 2026-08-12: since `tile_dims()`/`_wallTileDims`
  started scaling tiles to a panel's true physical size (the fix above),
  two independent row-layout paths could overlap tiles, both assuming a
  fixed row height that was only ever true when every tile's longest edge
  was independently normalized to the same 140px target:
  1. Server-side auto-placement onto the default wall (`_append_placement`'s
     `_CELL`, a fixed 160px) — a 31.5" panel renders ~2.4x that tall
     (~332-360px on canvas), so it silently overflowed into the next
     auto-placed row. Fixed by `WallManager._row_y`, which computes each
     row's start from the *actual* max tile height of every earlier row.
  2. The panel's own "Align Wall to Grid" button (`_alignWallToGrid`'s
     `CELL_HEIGHT`, the same fixed 160px, independently duplicated
     client-side) — meaning clicking it did not resolve an existing
     overlap involving a physically tall panel, the opposite of what the
     button is for. Fixed the same way: row height now comes from
     `_wallTileDims` on each row's actual occupants.
  Manual dragging was never affected by either bug (`_wallCollidesAt`/
  `_wallCollidingNeighbor` already check real `tile_dims` for both single-
  and group-tile drops) — nor was the multi-select align toolbar's own
  auto-spacing (`_alignWallSelection`, which already used `_wallTileDims`).
  A wall with rows placed by the *unfixed* `_append_placement` before this
  landed isn't retroactively repositioned by loading it — the user must
  click "Align Wall to Grid" (now itself fixed) or drag tiles apart
  manually.
- **Test status**: Extensively panel-tested (`walls-drag.spec.js` —
  including a second pointerdown before the first drag ends no longer
  leaking a ghost element, a failed begin-drag with a stale entryId no
  longer cancelling an unrelated in-progress drag, and — closing a July
  2026 code-review test-coverage gap (issue #13) where only the drag half
  of this fix had a regression test — a second marquee-select start before
  the first ends no longer leaking a `.wall-marquee` box either,
  `walls-default-and-collision.spec.js` (including temporary frame removal
  without backend save, default wall layout reversion on reopen, and the
  "Save as Custom Wall" inline offer banner),
  `walls-multiselect.spec.js` — including
  alignment auto-spacing and Align Wall to Grid logic,
  `walls-align-grid-tall-panel.spec.js` (a 31.5" panel auto-placed in row 0
  of a 5-frame default wall: Align Wall to Grid's next row lands at/below
  its real bottom edge, and no pair of tiles overlaps afterward — confirmed
  to fail pre-fix, landing row 1 inside the tall tile's bounds),
  `walls-zoom-pan.spec.js` (zoom buttons step/clamp 25%-250% and update the
  `.wall-zoom-layer` transform + label; Ctrl/Cmd+wheel zooms, plain wheel
  doesn't; spacebar+left-drag and middle-click-drag both pan `scrollLeft`/
  `scrollTop` without moving a tile, changing selection, or leaving a
  marquee box behind; a synthetic two-finger touch drag pans and tears down
  the single-finger tile-drag/ghost the first touch had already started,
  confirmed via disabling the pan-trigger condition and re-running to see
  exactly those cases fail),
  `walls-flow.spec.js`, `walls-scenes-merge.spec.js`,
  `walls-send-and-offwall.spec.js`, `walls-image-picker.spec.js`,
  `walls-addon-album-lock.spec.js`) — but these exercise the frontend
  canvas/DOM logic against a mock server, not `WallManager` itself.
  **Backend-tested** — `tests/python/managers/test_walls.py` (custom wall
  CRUD, default-wall auto-sync, clearing/ignoring exclusions, default-wall save
  preserving omitted placements, entry removal pruning, auto-layout collision math,
  no placement overlap after removing and re-adding a frame around a full row boundary,
  auto-layout row height accounts for a physically tall (31.5") panel in an
  earlier row so the next auto-placed row starts below its real bottom edge
  instead of the old fixed `_CELL` (confirmed to fail pre-fix: the next row
  landed inside the tall tile's bounds),
  `tile_dims`'s physical-scale sizing — the 13.3"/1200x1600 reference frame
  pinned to its exact pre-fix pixel size, a 31.5" panel rendering visibly
  larger than a 13.3" one, `"13.3_clone"` scaling identically to `"13.3"`,
  Meural's `"meural"` label resolving to its known 27" diagonal (and
  rendering visibly larger than a 13.3" Fraimic panel), Samsung's
  `"samsung"` label resolving to its known 32" diagonal, and a truly
  unrecognized size label falling back to the original longest-pixel-edge
  formula).

## 20. Schedules: send a scene or image at a future/recurring time
User schedules a one-shot or daily/weekly/monthly recurring send; missed
one-shots fire late on restart; a deleted scene/image target degrades a
schedule to "broken" instead of erroring at fire time.
- **Entry points**: `schedules.py` (`ScheduleManager.async_create_schedule`,
  `_arm`, `_async_fire`, `_async_fire_missed`,
  `async_handle_scene_deleted`, `next_fire_at`), `schedules_http.py`,
  `digital-frames-panel.js` (`_renderActiveSchedulesSection`,
  `_openScheduleCalendar`, `_setScheduleEnabled`, `_deleteSchedule`).
- **If it silently breaks**: missed schedules never fire after an outage,
  or a schedule keeps trying to fire against a deleted target forever.
  Official frames that support scheduled wake get that merge from KPF 4d;
  a schedule saved here does not itself push an image.
- **Test status**: Panel-tested (`schedules.spec.js` — active schedules on
  Widgets & Schedules tab, create/edit/toggle/delete, calendar launcher).
  **Backend-tested** — `tests/python/managers/test_schedules.py` (trigger/
  action validation, missed-once fires late, recurring fire re-resolves the
  scene at fire time, target-deleted → target_missing + disabled, edit repairs
  a broken schedule, `next_fire_at` math including monthly day-of-month clamping).

## 21. HA entities: sensors + Orientation select + Info Box switch/selects + Camera display
Read-only device telemetry (battery/wifi/charging/firmware/IP/queued-on-deck), a per-frame Orientation control that persists into config entry options (supporting lock/unlock and follow-device settings), a per-frame Info Box switch plus Placement and Style selects (KPF 45), and a Camera entity representing the frame's dynamic canvas (active photo display).

`sensor.*_queued_image` is `idle` or `queued`; when queued, attributes
include `image_id` (library id when known) and `queued_at` (unix time) so
dashboards and automations can see **what** is on deck.

The battery sensor also exposes firmware fields when that build sends
them (`voltage_mv`, `cable_connected`, `sleep_delta_mv`,
`charged_while_asleep`, `led_state`, `led_state_id`) plus `next_wake` and
`wake_schedule_conflict` for an official scheduled wake (KPF 4d). A 0.2.29
13.3" does not send the LED or sleep-delta fields, and those attributes
stay absent.

**Last-known battery while asleep:** a failed poll does not wipe prior
telemetry. The coordinator returns the last successful payload with
`online: false` so battery (and related sensors) keep their last values
instead of becoming HA `unavailable` (red-only status). Battery attributes
include `online` so the panel/card can show e.g. `🔋42% ●` (asleep) vs
online. The same network `device_tracker` home signal that flushes an on-deck
image also calls `async_request_refresh` so status updates on wake.

The panel's Frame Information modal (per-frame gear/info popup) surfaces the
Orientation control as Portrait/Landscape lock icons plus the live
"Discovered" (gsensor/accelerometer) reading. Icon position is fixed
(anchored to the row's right edge) regardless of label text length, so the
icons don't visibly shift as the label changes between "Auto",
"Portrait/Landscape (Locked)", and "Portrait/Landscape (Discovered)".
Clicking a lock icon only stages the change locally (icon highlight +
preview text); nothing is written until "Save Changes" is clicked, matching
the Name field's existing save-on-click behavior. A "Rediscover" button
(disabled for Samsung frames, which have no accelerometer) forces an
immediate coordinator poll via `POST /api/digital_frames/frame/poll_orientation`
instead of waiting for the next scheduled poll (up to `scan_interval`) --
since it's a device read rather than a user edit, that one action always
takes effect immediately, never staged.
The IP address display includes an external link icon opening the frame's UI
(`http://[ip]/portal` for Fraimics/clones, `http://[ip]/remote` for Meurals).
The actual keep-awake status parsed from the frame's HTML `/info` page is
displayed if available.
- **Entry points**: `sensor.py` (all `Fraimic*Sensor` classes), `select.py`
  (`DigitalFramesOrientationSelect`, `MeuralOrientationSelect`,
  `DigitalFramesInfoBoxPlacementSelect`, `DigitalFramesInfoBoxStyleSelect`),
  `switch.py` (`DigitalFramesInfoBoxSwitch`), `camera.py` (`DigitalFramesCamera`);
  `digital-frames-panel.js` (`_openFrameSettingsMenu`, `_renderFrameOrientationDisplay`,
  `_stageFrameOrientation`, `_pollFrameOrientation`, the `frame-settings-save` click handler);
  `library_http.py` (`DigitalFramesFramePollOrientationView`).
- **If it silently breaks**: wrong/missing sensor values, selecting an orientation doesn't change rendering, locking/unlocking fails, the camera entity fails to load or serve the active frame image, orientation icons jump around as the label text changes length, an orientation click auto-applies without a Save Changes step (or Save Changes silently drops a staged orientation change), Rediscover does nothing / leaves the frame's displayed orientation stale, or the external link icon or actual keep-awake status is missing or incorrect. A real bug found in production (2026-07-30): `DigitalFramesCamera.async_camera_image` imported `_get_manager` from `.library`, but that helper is defined in `.library_http` -- a hard `ImportError` on every camera snapshot request once no in-memory `last_thumbnail` was cached (e.g. right after a restart), 500ing the entity's `camera_proxy` endpoint. Fixed by importing from the correct module.
- **Test status**: **Backend-tested** — `tests/python/setup/test_entities.py` (including `test_camera_image_falls_back_to_library_thumbnail`, which exercises the `last_thumbnail is None` path that reaches the `_get_manager` import -- confirmed to fail with the original `ImportError` before the fix; `test_info_box_switch_defaults_off_and_persists`, `test_info_box_placement_and_style_selects_persist`), `tests/python/library/test_library_http_frame_poll_orientation.py` (poll_orientation endpoint forces a refresh, 404s on unknown entry, 400s on missing entry_id). **Panel-tested** — `tests/panel/frame-manage.spec.js` (orientation lock staged locally and only applied on Save Changes; icons stay in a fixed position regardless of label length; Rediscover polls immediately without staging/saving; UI link icon matches the frame's type and IP; Keep Awake actual status displayed).

## 22. Render spec resolution (orientation lock + rotation + hanging edge)
Central "how should this image be composed for this frame" resolution —
combines native dimensions, orientation lock, 180° flips, hang-edge, live gsensor/accelerometer reporting, and image natural orientation (surface area crop comparison or aspect ratio fallback) into one `RenderSpec` every send path consults.

`coordinator._async_poll_accelerometer` reads the frame's gravity axes
(`x`, `y`) and picks whichever axis is dominant to decide native-vs-rotated.
Per the real hardware reading in `ACCELEROMETER_FINDINGS.md` (frame sitting
in its normal/native position, `x ≈ -0.99, y ≈ 0.00`), X -- not Y -- is the
dominant axis in the frame's native orientation; a previous version of this
check had that backwards, which made the panel's "Discovered" orientation
report the *opposite* of every native-orientation frame's true physical
orientation (e.g. a portrait-mounted frame always showing "Landscape
(Discovered)").
- **Entry points**: `helpers.py` (`render_spec_for_entry`, `orientation_for_entry`, `RenderSpec.variant`), `library.py` (`_determine_natural_orientation`), `coordinator.py` (`_async_poll_accelerometer`).
- **If it silently breaks**: this is the single riskiest piece of logic in
  the whole integration — a wrong rotation means every image sent from
  every path lands sideways or upside-down on the physical frame, and it's
  invisible until someone looks at hardware. A wrong accelerometer axis
  mapping specifically means the "Discovered" orientation shown in the panel
  (and anything following it in Auto mode) is backwards for every
  native-orientation frame.
- **Test status**: **Backend-tested** —
  `tests/python/unit/test_helpers_render_spec.py` (including
  `test_official_fraimic_landscape_flips_by_default`,
  `test_official_fraimic_landscape_default_flip_can_be_disabled`,
  `test_non_fraimic_size_landscape_does_not_flip_by_default` — the
  `default_rotate_landscape_180` unlocked-landscape default for official
  Fraimic sizes), `tests/python/library/test_crop_aspect_ratio_and_lock.py` (`test_unlocked_frame_natural_orientation_selection`), and `tests/python/coordinator/test_coordinator_polling.py` (`test_accelerometer_polling_success` -- native/portrait reading; `test_accelerometer_polling_rotated_90_degrees` -- rotated reading).

## 23. Frame-type registry, PanelCodec ids & byte-layout dispatch
Declares every supported physical panel (resolution, **codec_id** /
byte layout, send timeout, official/community origin) and validates no
two types sharing a resolution disagree on codec. The 7.3" panel is a
second **PanelCodec** (`spectra6_sequential`) under the local Spectra
HTTP driver, not identical wire bytes to official split-half panels.
Library send/backfill and raw-upload encode go through
`panel_codec.encode_for_panel*` so codec selection is one seam.
- **Entry points**: `frame_types.py` (`FRAME_TYPES`, `codec_id`,
  `frame_type_for_resolution`, `codec_id_for_resolution`,
  `byte_layout_for_resolution`, `send_timeout_for_entry`,
  `_validate_registry`), `panel_codec.py` (`PanelCodec`, `CODECS`,
  `encode_for_panel`, `encode_for_panel_with_preview`,
  `panel_codec_for_resolution` / `_entry`).
- **If it silently breaks**: garbled image on an unregistered/misregistered
  panel size (same failure mode as image conversion, one layer up), or
  7.3" vs 13.3" packing cross-wired.
- **Test status**: **Backend-tested** — `tests/python/unit/test_frame_types.py`,
  `tests/python/unit/test_panel_codec.py`.

## 24. First-run onboarding wizard + server-side completion flag
Six-step first-run tour; "skip"/"complete" retires the wizard for every
admin, forever, via a server-side flag (not localStorage).
- **Entry points**: `http_api.py` (`DigitalFramesOnboardingView`).
- **If it silently breaks**: the wizard reappears every session for every
  admin, or one admin's skip doesn't stick for others.
- **Test status**: Panel-tested (`onboarding.spec.js`, full six-step tour
  and skip variants). **Backend-tested** — `tests/python/setup/test_onboarding.py`
  (admin-gating + Store persistence).

## 25. Domain-level setup wiring
`async_setup` / `async_setup_entry` / `async_unload_entry` /
`async_remove_entry` — bootstraps everything above: registers HTTP views,
the sidebar panel, the Lovelace card, auto-creates the device-less
scenes-hub entry, and tears down cleanly when the last frame is removed.
- **Entry points**: `__init__.py`.
- **If it silently breaks**: this is glue — a failure here means the whole
  integration fails to load, or (subtler) removing the last frame leaves
  scene-pack/schedule timers running forever, or doesn't prune wall
  layouts.
- **Test status**: **Backend-tested** — `tests/python/setup/test_init_setup_entry.py`
  (scenes-hub auto-creation, service lifecycle, wall-placement pruning on
  removal, reload on option change).

## 26. Panel init-load resilience
On open (or after an HA restart/reconnect window), the panel retries each
of its initial data loads (frames, scenes, walls, etc.) with backoff
instead of taking a single failed fetch at face value, and never infers
"nothing configured yet" from a load that errored.
- **Entry points**: `digital-frames-panel.js` (`_withInitRetry`, `_initLoadErrors`,
  `_initRetryDelays`/`_initRetriesActive`).
- **If it silently breaks**: a transient outage (HA restarting, a
  reconnect window) paints a believably-empty dashboard or wrongly opens
  the onboarding tour — Dale hit this in production before the fix (commit
  `a5b1a1b`) landed. The invariant: never make a zero-state claim from a
  load that errored; always distinguish ABSENT from UNKNOWN.
- **Test status**: Panel-tested (`tests/panel/init-retry.spec.js` — a
  transient outage recovers with no refresh needed, a persistent outage
  shows an "incomplete" note and never opens the tour, a broken
  onboarding-flag endpoint fails closed, a not-yet-ready websocket retries
  frame discovery, non-admins never see an admin-only error from an
  errored load). Backend: not applicable — this is frontend-only
  resilience against transient fetch failures.

## 27. Panel element lifecycle (listener/blob cleanup on disconnect)
The panel is a custom element HA recreates per navigation, not reused —
every `window`/`document` listener and every blob URL it creates (crop
editor previews, thumbnails) must be torn down on disconnect, or they leak
across every visit to the Frames panel for the life of the browser tab.
- **Entry points**: `digital-frames-panel.js` (`disconnectedCallback`, the
  `this._abort` AbortController every listener registration is tied to,
  blob URL tracking in `this._thumbUrls`).
- **If it silently breaks**: a slow memory/listener leak that only shows
  up after navigating to the panel repeatedly in one browser session —
  invisible in a quick manual check, which is exactly how it shipped once
  already (commit `71c1b17`, "Sever the panel's global listeners and blob
  URLs on disconnect"), and shipped again the same way in the async-fetch
  gap fixed in the July 2026 code review: `_fetchThumb`'s and
  `_openEditor`'s full-size fetches weren't tied to `this._abort.signal`
  and didn't check a disposed flag before `URL.createObjectURL`, so a
  thumbnail or crop-editor image still loading when the panel disposed
  still created a blob URL afterward — never revocable, since `_dispose()`
  had already reset the tracking dict it would have been recorded in.
  Both fetches now pass the abort signal and check `this._disposed` before
  creating or committing the blob URL.
- **Test status**: Panel-tested (`tests/panel/lifecycle.spec.js` — detach
  severs listeners and revokes blob URLs; reattach after detach revives
  correctly; a same-tick DOM move, as HA sometimes does internally, must
  NOT tear anything down; a thumbnail fetch still in flight at dispose time
  never calls `URL.createObjectURL` at all). Backend: not applicable.

## 28. Live content (skills / xOTD renderer): reusable content generators
**(Content platform: Widgets & Schedules tab — was "Daily Content / skills".)**
User creates named presets (word/quote/joke/scripture of the day, image feeds
like NASA APOD, Wikimedia POTD, Bing wallpaper, Art Institute of Chicago,
The Met Museum, Cleveland Museum of Art, Unsplash, or NASA Earth Observatory,
or random-from-album) and
sends one to any frame — ad hoc ("Send Now" on the Widgets & Schedules tab, the
Lovelace card's Daily picker), staged into a scene via the wall picker, or on a
schedule. The tab surfaces active frame schedules on top, saved widget presets
in the middle, and a `+ Create New Widget` button opening the type picker modal.
**Quick setup (Phase 3):** each Live card has frame + time + "Schedule daily"
which calls `POST /api/digital_frames/live/quick_setup` to create one daily
recurring schedule per selected frame (does not clone the skill).
Text modes render through `ai_enhancer.py` (optional AI prompt injection with E-Ink Spectra 6 palette optimization + soft local PIL fallback) or the pinned local `xotd_renderer.py` subprocess (8 visual styles: plain, ad_50s, movie_poster, neon_noir, chalkboard, gothic_gold, pop_art, nature_zen) at the target frame's composition size. The script writes Spectra `xotd.bin` **and** full RGB `xotd_preview.png` (before pack).
**Agenda mode (Phase 4):** pinned `agenda_renderer.py --render-only` writes
`agenda.bin` + `agenda_preview.png`; HA calendar events are prefetched
into `ha_events.json` before the subprocess. Both prefetching and parsing
handle both dictionary-style and string-style calendar event start/end times
to support different HA versions. Both paths use
`text_skill_payload_for_codec` for Spectra vs Meural JPEG.
Image modes resolve to a library image_id (feeds upload the fetched photo
into the library first, reusing the existing image if already downloaded for today or currently fetching in-flight; orientation-aware feeds — Art Institute of Chicago, The Met Museum, Cleveland Museum of Art, and Unsplash — match the target frame's effective portrait/landscape orientation and deduplicate per orientation per day; the three museum feeds also persist recently shown artwork IDs in SkillManager's store and skip those IDs on later days, fetching additional search pages/windows when the day's first candidate pool is exhausted and cycling to the least-recently-shown work once every candidate has been shown) and use the normal library codec path. When an `image_feed` skill enables the optional **Metadata Info Box Overlay** (`overlay_enabled`), `SkillManager._async_render_image_feed_with_overlay` composes a compact placard (title, artist/date, source) onto the frame's exact post-crop composition canvas via `image_overlay.compose_feed_image_with_overlay` — supporting 6 placements (`bottom_left`, `bottom_center`, `bottom_right`, `top_left`, `top_center`, `top_right`) and 4 styles (`museum_placard`, `shadow_box`, `solid_light`, `solid_dark`) — then encodes for Spectra 6, Meural JPEG, or Samsung PNG while keeping the stored library copy clean.
- **Entry points**: `skills.py` (`SkillManager.async_save_skill` /
  `async_render_for_entry` / `_async_render_text` / `_async_render_agenda` /
  `_async_fetch_image_feed` / `_async_fetch_image_feed_uncached` /
  `_async_render_image_feed_with_overlay` / `_async_record_feed_metadata` /
  `_async_remember_shown_artwork` / `_pick_unseen_or_lru` /
  `_target_orientation_for_entry` / `_find_existing_feed_image` /
  `_extract_nasa_eo_item` / `_extract_nasa_eo_image_url` / `_async_pick_image_album`),
  `image_overlay.py` (`render_metadata_overlay`, `compose_feed_image_with_overlay`), `ai_enhancer.py`
  (`async_generate_ai_enhanced_image`, `build_ai_prompt`, `has_ai_image_service`),
  `const.py` (`AGENDA_RENDERER_PINNED_BASE`),
  `panel_codec.py` (`text_skill_payload_for_codec`),
  `skills_http.py` (CRUD + `DigitalFramesSkillSendView` +
  `DigitalFramesLiveQuickSetupView`), fan-out via
  `scenes.py` (`async_send_mappings`), panel Widgets & Schedules tab
  (`_openWidgetTypeModal`, `_renderActiveSchedulesSection`, `_quickScheduleLive`),
  `__init__.py` (`_async_migrate_agenda_widget`).
- **If it silently breaks**: daily content stops arriving (schedules
  no-op), a skill renders blank/stale content, fan-out to several frames
  shows different content per frame, an orientation-locked Spectra frame
  (composition canvas orientation-swapped relative to its native buffer)
  gets a sideways/garbled render because the wire bytes were packed at the
  composition size instead of rotated to the native buffer first (a real
  bug fixed in the July 2026 code review — `text_skill_payload_for_codec`'s
  Spectra branch now rotates + repacks when `rotation != 0`, mirroring
  `image_converter._process`'s canvas-rotation step for ordinary photo
  sends), a Samsung (PNG) frame gets raw Spectra6 bytes mislabeled as valid
  PNG payload (same root cause — only `CODEC_JPEG_Q90` was special-cased
  before the fix; `CODEC_PNG` now gets its own compose/rotate/encode branch
  and a PNG/JPEG encode failure now raises `SkillError` instead of
  silently sending the wrong format), or Meural receives Spectra `.bin` on
  postcard (garbled/fail) instead of JPEG, quick-setup creates no/wrong
  schedules, or — the regression fixed in July 2026 — a text-skill send
  wipes the frame's last-image state so the card/panel thumbnail goes blank
  while the frame shows content. The rotate+repack step itself had a
  follow-on gap (found by the July 2026 max-effort review, issue #6): it
  had no exception handling, unlike the preview generation right below it,
  so a decode/rotate failure (malformed renderer output) propagated to
  `skills.py`'s generic handler, which treated *any* failure on a Spectra
  codec as soft and silently sent the un-rotated raw bin — reintroducing
  the exact garbled render this whole fix exists to prevent, just via a
  different trigger. Both `async_render_for_entry` and
  `async_render_message_for_entry` now treat a failure as hard (raise
  `SkillError`) whenever the frame's `RenderSpec.rotation` is nonzero, not
  only for JPEG/PNG codecs; the soft raw-bin fallback only applies when no
  rotation is needed, where the raw bin genuinely is still valid wire
  bytes. The decode+rotate step itself was also factored into one shared
  helper (`_decode_and_rotate`) reused by both the JPEG/PNG branch and the
  Spectra rotate branch, replacing two separately-written copies of the
  same "unpack bin, then conditionally rotate" sequence. Another real bug
  (GH #23, reported 2026-08-13): fetching an Image of the Day (`image_feed`
  mode) scheduled across multiple frames downloaded and saved duplicate copies
  of the daily image to the `Image of the Day` library album for every frame.
  Fixed so `_async_fetch_image_feed_uncached` checks whether today's feed image
  is already present in the `Image of the Day` album before downloading, and
  `_async_fetch_image_feed` deduplicates concurrent in-flight fetches across frames.
  Another real bug (reported 2026-12-24): the Art Institute of Chicago daily
  feed repeated Chardin's "Self-Portrait with a Visor" a couple of days after
  it had already been shown. Museum feeds (`art_institute_chicago`,
  `met_museum`, `cleveland_museum`) previously chose from a date-seeded search
  page/window with no memory of earlier days, so the same artwork could
  reappear whenever the seed landed on an overlapping candidate pool. Those
  feeds now persist shown artwork IDs per provider and orientation, skip
  recently shown IDs across days, keep same-day orientation fan-out on the
  cached library image, and wrap around to the least-recently-shown work
  when the candidate pool has been fully cycled.
- **Test status**: **Backend-tested & Panel-tested** —
  `tests/python/managers/test_skills.py` (CRUD, per-mode render dispatch,
  feed fetch/upload for NASA APOD, Art Institute of Chicago, The Met Museum v1.1,
  Cleveland Museum of Art, Unsplash, and NASA Earth Observatory RSS,
  orientation-aware daily artwork selection and per-orientation library deduplication,
  museum-feed skip of previously shown artwork IDs across days with persisted
  history and least-recently-shown wraparound when the candidate pool is exhausted,
  deduplicating image feed downloads and album uploads
  when scheduled/rendered across multiple frames, in-flight fetch deduplication,
  subprocess lifecycle + cleanup, preview-PNG generation with graceful degradation,
  Meural JPEG re-encode from text-skill bin, Samsung PNG re-encode from
  text-skill bin never falls through to raw Spectra bytes, a rotation-locked
  Spectra frame with a malformed renderer bin raises `SkillError` instead of
  silently sending the un-rotated bin),
  `tests/python/unit/test_image_overlay.py` (all 6 corner/edge placements, all
  4 visual styles — museum placard, translucent shadow box, solid light, solid
  dark — long title wrapping, empty metadata no-op, and Spectra 6 / Meural JPEG
  / Samsung PNG composition with rotation),
  `tests/python/managers/test_skills.py` also asserts Image of the Day
  feed metadata is persisted even when the skill overlay is off, so a
  frame-level Info Box (KPF 45) can stamp it on the library send),
  `tests/panel/skills.spec.js` (widget modal conditional fields for all 8
  `image_feed` providers including NASA API key, Unsplash access key/query, and
  Metadata Info Box overlay toggle, 6 placements, and 4 styles),
  `tests/python/managers/test_live_quick_setup.py` (daily schedule create,
  on_demand_only, missing skill),
  `tests/python/managers/test_scenes.py` (bin renders thread their
  preview through to the coordinator as the send thumbnail);
  `tests/python/unit/test_panel_codec.py` (`text_skill_payload_for_codec`
  rotates + repacks to the native buffer for both the rgb_png and
  bin-fallback paths, byte-exact against a reference rotate-then-pack;
  CODEC_PNG gets its own compose/rotate/encode branch and is exercised the
  same way CODEC_JPEG_Q90 already was; a malformed bin with a nonzero
  rotation raises rather than silently returning un-rotated bytes).
  `tests/python/unit/test_ai_enhancer.py` (AI prompt injection & soft fallback),
  `tests/python/unit/test_message_styles.py` (all 8 visual styles PIL render),
  Panel-tested — `skills.spec.js` (Live tab; internal id still `xotd`),
  `walls-skill-picker.spec.js` (staging into scenes + sending live skill content directly to frame),
  `fraimic-card.spec.js` (card Daily picker send).

## 29. Lovelace card: per-frame dashboard management + last-image preview
The `fraimic-card` custom card: configured by picking a frame from a list
(entry_id; legacy battery-entity configs auto-resolve), it shows the
frame's latest displayed image — library sends via `last_image_id`,
upload/xOTD renders via the coordinator's persisted `last_thumbnail` —
and manages the frame from the dashboard: upload, library picker with
album filter, daily-skill send, orientation toggle, and crop adjustment
(KPF 12). The last-image preview state itself (mutually-exclusive
`last_image_id`/`last_thumbnail`, persisted per frame, exposed through
`/api/digital_frames/frames` and `/api/digital_frames/frame/{entry_id}/thumbnail`) is
part of this flow: every send path must leave it describing what the
frame actually shows.
- **Entry points**: `digital-frames-card.js` (card + `fraimic-card-editor`),
  `coordinator.py` (`async_set_last_image`, `last_image_id` /
  `last_thumbnail` persistence), `library_http.py` (`DigitalFramesFramesView`
  incl. `battery_entity_id`/`orientation_entity_id`/`online`,
  `DigitalFramesFrameThumbnailView`), `http_api.py` (`DigitalFramesFrameStatusView`).
- **If it silently breaks**: the card shows a stale or blank image while
  the frame shows something else (exactly what text-skill sends did
  before July 2026 — see KPF 28), the card picker falls back to raw YAML,
  or sends/orientation changes target the wrong frame. Three real bugs
  fixed in the July 2026 code review: (1) `_cropSaveSend()` never called
  `_unstage()` on success (unlike `_send()`), so cropping a staged-but-
  unsent pick sent it immediately but left the Send/Cancel bar and PREVIEW
  badge stuck showing stale state indefinitely; (2) `setConfig()`/`_build()`
  unconditionally rebuild the whole shadow DOM but never reset `_staged`/
  `_crop` — HA's card-editor live preview calls `setConfig()` on every
  config change (e.g. every keystroke in the Name field, not just
  `entry_id`), so staging a photo then editing the config elsewhere left
  the freshly rebuilt DOM's default-hidden actions bar out of sync with
  `_staged` staying truthy, with nothing left to reach `_unstage()` from;
  (3) the card had no `disconnectedCallback` at all, so a staged preview's
  blob URL (or an open crop session's, or its window listeners) leaked
  until page reload — HA recreates Lovelace cards on dashboard/view
  changes, never reuses one. Fix (1) above introduced a follow-on race
  (found by the July 2026 max-effort review, issue #7): its delayed
  `_unstage()` had no staleness guard, unlike `_stageImage()`'s identity
  check. `cropClose` isn't disabled while a crop save+send is in flight
  (a slow e-ink panel send can take up to 240s), so a user could close the
  overlay, stage an unrelated new photo, and have the original crop-send's
  delayed callback silently wipe out that newer pick when it finally
  resolved. `_send()`'s identical delayed-unstage shape had the same
  latent hazard. Both now capture `_staged` before the async work starts
  and only unstage/refresh if it's still the same reference by the time
  the delayed callback runs.
- **Test status**: Panel-tested — `fraimic-card.spec.js` against the mock
  server + `card-harness.html` (editor frame list and entry_id config
  write, legacy entity resolution, both thumbnail sources incl. ETag'd
  render previews, upload/library/skill send round trips, orientation
  service call, crop flow including Save & Send on a staged pick correctly
  unstaging afterward, a pick staged after the crop overlay is closed
  mid-send surviving rather than being clobbered by the stale crop-send,
  `setConfig` clearing a staged pick instead of
  leaving stale state after rebuild, removing the card revoking a staged
  pick's blob URL, Resend of the on-frame image — see KPF 41). Coordinator preview persistence is
  backend-tested via `test_scenes.py`/`test_skills.py` (KPF 28); the
  frames/thumbnail HTTP views' own marshaling is still a **Gap** with the
  rest of the `*_http.py` layer.

## 30. Media Source integration
Exposes the Fraimic photo library to Home Assistant's native media source system (browsable under the Media browser and playable/resolvable via `media-source://digital_frames/...` URIs) without copying files.
- **Entry points**: `media_source.py` (`async_get_media_source`, `DigitalFramesMediaSource`).
- **If it silently breaks**: Fraimic albums and photos do not appear in the Home Assistant Media tab, or resolving a `media-source://` URI fails.
- **Test status**: **Backend-tested** — `tests/python/library/test_media_source_and_tagging.py`.

## 31. AI Auto-tagging on upload & discovery
Automatically analyzes uploaded or discovered images using Home Assistant's configured multi-modal `ai_task` entity and updates image tags in `manifest.json`.
- **Entry points**: `library.py` (`LibraryManager.async_upload`, `async_discover`, `async_auto_tag_image`).
- **If it silently breaks**: Photos are uploaded or discovered but no tags are generated even when an AI Task entity is active and the option is enabled.
- **Test status**: **Backend-tested** — `tests/python/library/test_media_source_and_tagging.py`.

## 32. Meural Canvas (local + optional cloud pin) as a second FramePort driver
User adds a NETGEAR Meural by LAN IP. The frame gets a `driver=meural`
config entry, JPEG codec (`jpeg_q90`), and participates in walls, scenes,
library send, raw upload, and Live skills like Fraimic frames.

**Send path (two layers):**

1. **Postcard (always):** local `POST /remote/postcard` multipart JPEG/PNG
   for immediate pixels (EXIF Artist/Title preserved; Orientation reset to 1).
2. **Cloud pin (when Netgear account linked):** upload to
   `api.meural.com/v0/items`, place alone in a stable per-frame pin gallery
   (`Digital Frames · {title} · Pin · {landscape|portrait}`), remove/delete
   the previous pin item, load that gallery on the device, set
   `imageDuration=0` / `galleryRotation=false` so the Canvas does not
   rotate. Daily skills (agenda, xOTD) reuse the same pin gallery — each
   render **replaces** the prior cloud item (no stack of stale agendas).

**Gallery reuse (`ensure_named_gallery`):** the Netgear cloud API's
orientation vocabulary on `GET user/galleries` is not guaranteed to match
what we send on create, so name+orientation matching alone was found to
under-match and spawn duplicate galleries with the same name on every push.
`ensure_named_gallery` now checks the stored `gallery_id` from the previous
push first (authoritative reuse, immune to name/orientation drift) before
falling back to a name+orientation scan. A per-gallery-name `asyncio.Lock`
serializes creation so two overlapping sends can't race into duplicate
galleries. If a name+orientation scan still turns up more than one gallery
with the same name (pre-existing duplicates from the old bug), the oldest
(lowest id) is kept and the rest are deleted (items + gallery) so affected
installs self-heal over subsequent pushes.

**Fail-closed when cloud is linked:** postcard alone is not success. If
cloud pin fails after a good postcard, `async_send_image_or_queue` returns
`success: false` (`postcard_ok: true`, `cloud_ok: false`). Unlinked frames
remain postcard-only (local-only).

**Link account:** Meural frame **Configure** options — Netgear email +
password (Cognito, with legacy `/authenticate` fallback). One shared
account for all Meural frames (`meural_cloud_store` + HA Store). Unlink
returns to postcard-only.

**HA album → Meural (rotation on):** panel album tile **Meural** button or
`POST /api/digital_frames/meural/push_album` full-mirrors an HA library
album into a multi-image cloud gallery and loads it live with a non-zero
`imageDuration`.

Sleep-queue does not apply (send resumes if suspended). Meural has no
battery sensor — dashboard/send use `_ip` as the send entity fallback
(UI shows N/A for battery).

**Local device features:**

- **Orientation (gsensor):** Device orientation sensor; follow-device default;
  Orientation select Follow / Portrait / Landscape. Hang change re-sends
  last content via `async_redisplay_last` (postcard + cloud pin when linked).
- **Backlight light entity;** lux; free space; WiFi RSSI.
- **Services:** sleep/wake mapped to suspend/resume. Restart unsupported.

Text skills re-encode to JPEG via `text_skill_payload_for_codec` (KPF 28).

**Not implemented:** next/prev media player chrome, membership gallery
browse, 2FA Netgear login.
- **Entry points**: `config_flow.py` (`async_step_add_meural`, options
  Meural cloud fields),
  `meural.py` (local probe/postcard/control),
  `meural_cloud.py` (Cognito/legacy auth, upload, galleries, device load),
  `meural_cloud_store.py` (shared credentials + pin/album ids),
  `meural_coordinator.py` (`async_send_image` pin pipeline,
  `async_push_ha_album`),
  `library_http.py` (`DigitalFramesMeuralPushAlbumView`, frames
  `meural_cloud` status),
  `light.py` / `sensor.py` / `select.py`,
  `panel_codec.py` (`CODEC_JPEG_Q90`),
  `digital-frames-panel.js` (`_pushAlbumToMeural`, album Meural button).
- **If it silently breaks**: Meural cannot be added; sends fail or send
  Spectra `.bin`; empty-album banner returns because cloud pin never ran
  (unlinked or fail not surfaced); cloud link accepted but device not
  matched to LAN host; pin galleries accumulate items because replace/
  delete failed; duplicate cloud galleries with the same name pile up
  because id-based reuse/dedup in `ensure_named_gallery` regresses; album
  push encodes wrong codec; orientation redisplay double-sends (listener vs
  select — historical fix: listener is sole trigger on real option change;
  select redisplays only when re-selecting the already-active option); or
  options form drops orientation lock when saving cloud fields.
- **Test status**: **Backend-tested** —
  `tests/python/unit/test_meural.py` (JPEG codec/EXIF, orientation,
  follow-device, system stats, command map, redisplay listener once),
  `tests/python/unit/test_meural_cloud.py` (gallery naming, legacy auth
  mock, pin replace + imageDuration 0, empty album reject, fail-closed
  cloud error, postcard-only when unlinked, gallery reuse by id despite
  orientation drift, duplicate-gallery dedup/cleanup, concurrent-create
  lock),
  `tests/python/unit/test_select_meural_orientation.py`,
  `tests/python/config_flow/test_config_flow_user_scan.py` (Meural add).
  **Frontend-tested** — `tests/panel/meural-dashboard.spec.js` (dashboard;
  album Meural button / push flow not Playwright-covered yet — **Gap**).
  Live Canvas + real Netgear cloud is manual (**Gap** for CI).

## 34. Samsung EM32DX local MDC driver (experimental)
User adds a Samsung E-Paper (EM32DX-class) panel by LAN IP, MDC PIN, and
optional Wi‑Fi MAC. Images are composed as PNG and delivered by staging a
short-lived token URL under HA’s HTTP, then sending MDC content-download
(0xC7) over TLS :1515 so the panel pulls the PNG — protocol from
[fayep/Joyous](https://github.com/fayep/Joyous). No Samsung cloud. **Not
validated on real hardware in this repo** (Gap: live panel).
- **Entry points**: `config_flow.py` (`async_step_add_samsung`),
  `samsung.py` (`mdc_content_download_packet`, `send_mdc_content_download`,
  `send_wol`), `samsung_coordinator.py` (`SamsungCoordinator`),
  `panel_codec.py` (`CODEC_PNG`), `http_api.py`
  (`DigitalFramesSamsungContentView`), `sensor.py` (IP + MDC reachable).
- **If it silently breaks**: send fails (auth/PIN, URL >255 bytes, panel
  asleep without Network Standby/WoL), or panel never fetches the token
  URL (HA not reachable from the panel LAN).
- **Test status**: **Backend-tested** — `tests/python/unit/test_samsung.py`
  (packet build, WoL, mock MDC). Live hardware is manual (**Gap**).

## 33. Check for updates from the dashboard Settings modal
Admin opens ⚙ Settings on the Fraimic panel and sees **on-disk** package
version vs latest GitHub release (and, when different, the version HA is
still **running** in memory). Can **Check for updates**, **Install**
(HACS `async_download_repository` when the repo is already installed via
HACS; else GitHub zipball into `custom_components/digital_frames` **plus** a
HACS bookkeeping sync so `installed_version` / the HA update entity match
disk), then **Restart Home Assistant**. After install, status shows disk
vs running and forces the Restart control until they match — HA's loader
cache is not the install source of truth. Opening Settings / checking for
updates also **auto-heals** a HACS `installed_version` that still lags
disk (legacy zipball-only installs) — no user re-sync step.

When a newer release is available and not dismissed for that version,
admins also see a **dashboard banner** (Install + Dismiss). Dismiss is
server-side and per-version (`POST /api/digital_frames/update/dismiss`) so a
later release re-shows the banner; GitHub checks are TTL-cached so the
banner does not hammer the API on every panel open.
- **Entry points**: `update.py` (`get_disk_version`, `get_running_version`,
  `check_for_update`, `install_update`, `dismiss_update_banner`,
  `banner_visible`, `_try_hacs_install`, `_sync_hacs_after_install`,
  `restart_home_assistant`),
  `update_http.py` (`/api/digital_frames/update*`),
  `digital-frames-panel.js` (`_refreshUpdateBanner`, `_renderUpdateBanner`,
  `_dismissUpdateBanner`, `_refreshUpdateStatus`,
  `_installIntegrationUpdate`, `_restartHomeAssistant`).
- **If it silently breaks**: settings claim "up to date" while disk is
  newer than HA's loaded module (or the reverse), install succeeds but UI
  never prompts restart, install updates files but HACS/HA still show the
  old version after restart, the banner never appears (or won't dismiss /
  reappears for the same version after dismiss), users still need HACS +
  System restart, or a botched install leaves a half-written
  `custom_components/digital_frames`. Two real bugs here, fixed in the
  July 2026 code review: (1) `_install_from_zipball`'s write loop had no
  rollback — a failure partway through (disk full, a corrupt/interrupted
  download) left the half-written directory in place with the prior good
  install already moved aside, bricking the integration until a manual
  restore from `.storage/fraimic_update_backup/`; it now restores that
  backup on any extraction failure before re-raising. That fix only
  covered the case where a prior install existed to restore — the July
  2026 max-effort review (issue #5) found a first-time install (or a retry
  after an earlier attempt that never got as far as creating the
  directory) had no backup to restore, so a partial-write failure there
  still left a half-extracted directory with no cleanup at all; the
  extraction failure handler now also removes that half-written directory
  when there was no backup to restore. (2) both
  `install_update` and `_try_hacs_install` substituted `target` for a
  falsy `get_disk_version()` result *before* checking whether disk matches
  target — masking the exact "extraction reported success but
  manifest.json is now missing/unreadable" case the mismatch check exists
  to catch; both now raise instead of reporting success in that case. That
  `_try_hacs_install` raise shipped with its own bug (issue #10, July 2026
  code review): the `raise UpdateError(...)` sat inside that same
  function's pre-existing `except Exception` fallback handler, so it was
  immediately caught, demoted to a "falling back to GitHub" warning, and
  `_try_hacs_install` returned `None` — `install_update` then silently
  proceeded to a from-scratch GitHub zipball install instead of ever
  surfacing the diagnostic, contradicting this very doc entry. Fixed with
  an `except UpdateError: raise` guard ahead of the generic
  `except Exception` handler, so this specific, already-diagnosed failure
  propagates instead of being masked as a generic HACS-API error.
- **Test status**: **Backend-tested** — `tests/python/unit/test_update.py`
  (version compare, disk vs running / needs_restart, HACS sync after
  zipball, auto-heal on check, modern HACS download path, banner_visible
  dismiss rules, zipball extraction restores the prior install on a
  partial-write failure, zipball extraction cleans up a half-written
  directory when there was no prior install to restore, `install_update`
  raises rather than masking a broken post-extract disk version, and now
  `_try_hacs_install` itself — not a stub — raises `UpdateError` rather
  than swallowing it when the on-disk manifest is unreadable after a
  reported-success HACS download).
  **Panel-tested** —
  `tests/panel/update-banner.spec.js` (show / hide / dismiss / non-admin).
  Live GitHub check/install is admin-manual (**Gap** for CI; network +
  filesystem).

## 34. Product branding + domain as Digital Frames
Product and technical identity are **Digital Frames** /
`digital_frames`: HACS name, manifest domain, package
`custom_components/digital_frames/`, sidebar panel URL `/digital_frames`,
services `digital_frames.*`, HTTP `/api/digital_frames/*`, media source
`media-source://digital_frames/…`. Official Spectra hardware still uses
manufacturer **Fraimic** and driver id `fraimic`.

**Albums / library survive the domain rename:** on first load the local
library is renamed `config/fraimic_library/` →
`config/digital_frames_library/` (manifest + originals + album tags).
Dropbox does the same for `/fraimic_library` → `/digital_frames_library`
when possible; Google Drive reuses an existing "Fraimic Library" folder
if present. Library settings migrate
`.storage/fraimic_library_settings` → `digital_frames_library_settings`.
Config entries, walls, scenes, and schedules under the old domain are
**not** migrated — re-add frames after upgrade.

**Panel URL:** primary sidebar path is `/digital_frames`. Setup also
registers a **legacy alias** at `/fraimic` (no second sidebar entry) so
old bookmarks keep working, and logs a warning if leftover
`custom_components/fraimic/` is still present (must be removed).
- **Entry points**: `const.py` (`DOMAIN`, `PRODUCT_NAME`, `LIBRARY_DIRNAME`,
  `LEGACY_DOMAIN`), `manifest.json` / `hacs.json`, `__init__.py` (panel
  path + legacy `/fraimic` alias + leftover-folder warning),
  `library.py` (`async_load` settings migrate), all `*_http.py` view URLs,
  `digital-frames-panel.js` / `digital-frames-card.js`.
- **If it silently breaks**: leftover `custom_components/fraimic/` still
  owns `/fraimic` with old code; users only installed the package under
  the old path; library path renames orphan albums.
- **Test status**: **Backend-tested** — `tests/python/unit/test_branding.py`
  (domain, product name, stable `LIBRARY_DIRNAME`). Full entry migration
  is intentionally out of scope.

## 35. Compose & send a styled text message (frame / scene / wall banner)
User types a message, picks a visual style (plain / 1950s diner ad / movie
poster), and sends it to a single frame, an existing scene, or a wall —
composed from the Live tab's "Compose Message" button, not a persisted
Skill: unlike Word/Joke/Quote/Scripture of the Day, a message never
appears in the Live tab's own card grid, has no name, and can't be
scheduled — it's an ephemeral, inline-config send, exactly like a
`fraimic.send_skill` one-off mapping. Rendering reuses the pinned
`xotd_renderer.py` subprocess (see KPF 28) with a new `"message"`
content_mode and three hardcoded layout functions, one per style.

**Wall target — one banner, cropped per frame:** v1 is scoped to a single
row or column of frames that share the exact same effective resolution
(`wall_geometry.compute_wall_canvas_geometry`) — text is seam-sensitive in
a way photos aren't, so an uneven/2D wall layout is rejected outright
rather than risking a headline silently bisecting a bezel gap. The shared
canvas renders **once**, de-duplicated across every frame's concurrent
`asyncio.gather` resolution via an in-flight `asyncio.Task` map (a plain
check-then-set cache dict would race and re-render once per frame — see
`SkillManager._wall_canvas_renders`), then each frame gets an exact `i/N`
fractional crop of it via `panel_codec.encode_for_panel`'s existing
`crop_box` param — no new compose/crop logic needed there.

**Save to library** (frame/wall targets only — a scene target has no
single canonical image, since each member frame independently re-renders
the text at its own aspect ratio) persists the composed image as a normal
library photo, tagged into a "Messages" album. Re-sending a saved wall
banner from a persisted scene uses a new `{"type": "image_crop", "image_id",
"crop_box"}` mapping rather than the library's per-resolution manual-crop
mechanism (`record.crops["WxH"]`) — that mechanism can only hold one crop
per resolution, which would silently collide when two frames of the
*same* resolution share one saved banner but need different slices of it.
`library.async_get_bin_for_send`'s new `crop_box_override` param bypasses
both the manual-crop lookup and the `.bin` cache (read and write) so this
never happens.
- **Entry points**: `frame-addons/addons/xotd/xotd_renderer.py`
  (`render_message_image`, `_layout_plain` / `_layout_ad_50s` /
  `_layout_movie_poster`), `wall_geometry.py`
  (`compute_wall_canvas_geometry`), `skills.py`
  (`_async_run_renderer_script`, `_async_render_message`,
  `async_render_message_for_entry`, `async_render_message_wall_crop_for_entry`,
  `async_render_message_canvas`, `_wall_canvas_renders`), `scenes.py`
  (`_prepare_one`'s `message` / `message_wall_crop` / `image_crop`
  branches, `_validate_mapping_value`'s `image_crop` acceptance),
  `panel_codec.py` (`encode_for_panel_with_preview`'s `crop_box` param),
  `image_converter.py` (`convert_image_bytes_cropped_with_preview`),
  `library.py` (`async_get_bin_for_send`'s `crop_box_override`),
  `messages_http.py` (`DigitalFramesMessageSendView`), `__init__.py`
  (view registration), panel `_openMessageComposeModal`.
- **If it silently breaks**: a wall banner's frames show non-adjacent or
  misaligned slices; a follow-device frame's crop drifts after it
  physically flips orientation since the wall was last laid out (guarded
  by resolving each member frame's size from the live
  `render_spec_for_hass_entry`, never the wall canvas's static preview-scale
  `tile_dims`); two frames sharing one saved banner image at the same
  resolution collide and one silently shows the other's crop (the exact
  cache-key collision `crop_box_override` exists to prevent); a wall send
  with N frames re-renders the shared canvas N times instead of once,
  defeating the entire "render once, crop many" premise (the in-flight
  `asyncio.Task` de-dup exists to prevent this under `asyncio.gather`
  concurrency); or "save to library" silently picks an arbitrary
  resolution for a scene target instead of being rejected outright.
- **Test status**: **Backend-tested** —
  `tests/python/managers/test_wall_geometry.py` (single-frame degenerate
  crop, row/column detection + sort, mismatched-resolution rejection,
  non-colinear rejection, missing placement/entry rejection, live
  follow-device orientation wins over a stale stored option),
  `tests/python/managers/test_messages.py` (message render returns bin +
  preview, script config carries text/style, nonzero-exit raises,
  canvas-only render for save-to-library, wall-crop concurrent calls
  collapse into exactly one subprocess invocation, distinct crop per
  frame, unknown wall / invalid geometry raise),
  `tests/python/managers/test_scenes.py` (`message` /
  `message_wall_crop` / `image_crop` mapping dispatch and partial-failure
  isolation, `image_crop` scene-save validation, two frames sharing one
  image with different `crop_box_override`s never read back each other's
  cached bytes),
  `tests/python/unit/test_panel_codec.py`
  (`encode_for_panel_with_preview`'s `crop_box` byte-exact against
  `encode_for_panel` for both a Spectra and a JPEG codec),
  `tests/python/unit/test_image_converter.py`
  (`convert_image_bytes_cropped_with_preview` byte-exact against
  `convert_image_bytes_cropped`),
  `tests/python/library/test_library_crop_albums_backfill.py`
  (`crop_box_override` wins over a saved manual crop and bypasses the
  `.bin` cache read and write).
  **Panel-tested** — `tests/panel/messages.spec.js` (compose modal
  defaults, all three styles selectable, target-type toggle switches the
  visible picker, save-to-library disabled + hinted for a scene target,
  frame-target and wall-target-with-save-to-library send bodies, empty
  text rejected client-side, backend failure surfaced in the feedback
  div).

## 36. Wallpaper mode: one shared background image spanning a wall's frames
Lives natively on the Walls tab (KPF 19) — not a separate tab, not a separate "wallpaper wall." A "🖼 Wallpaper" button next to Align Wall to Grid toggles wallpaper-editing view for the currently active wall; a "🖼 Choose Image…" button (visible only in that view) opens a library-image picker with an Album filter (`_loadWallWallpaperPickerImages`) and reuses the per-frame picker's own cell/thumb markup (`.image-picker-cell`/`.image-picker-thumb`), so its thumbnails crop to a clean, centered square instead of an arbitrary corner (see the bug note below).

**A wallpaper is not a separate entity — it's just a Scene.** Saving one creates/updates an ordinary Scene whose mappings are `image_crop` entries (image_id + crop_box) all sharing one background image_id, plus an optional `wallpaper` field on the Scene recording that image's rect (`{image_id, x, y, width, height}` in wall-canvas px) purely so the editor can restore the exact pan/zoom when reopened — like `Scene.album`, it's never consulted when the scene is actually sent (KPF 16). This resolves cleanly with the rest of the data model: the wall (KPF 19) only ever stores frame positions, never images, so it was never a candidate for holding this state either.

**The image's rect is completely independent of frame placement** — this is the core property the feature exists to guarantee, after an earlier version got it backwards (see the bug note below). Frames are transparent windows (`.wall-wallpaper-tile`, replacing the normal thumbnail skin the instant an image is chosen) dragged with the exact same machinery the Walls tab always used (`_wallBeginDrag`, `_onWallPointerUp`, `_scheduleWallLayoutSave`, unmodified) — moving a frame only changes which part of the image's fixed rect that frame's window reveals. Panning the image (drag its body) and zooming it (drag its blue corner handle, uniform scale anchored at the top-left, aspect ratio always locked to the image's own) are a separate pointer-drag interaction on the image layer itself (`_wallpaperImageBeginDrag`/`_onWallpaperImagePointerMove`) that never touches frame positions. A frame's crop is computed as the fractional intersection of its own wall-canvas rect with the image's rect (`wall_geometry.compute_wallpaper_crop_boxes`) — a frame with no overlap at all gets excluded from the scene rather than sent a degenerate crop.

**A frame that only partly overlaps the image shows exactly that part, and leaves the rest of the frame black** — it is never stretched to fill the frame (a real bug, see below). `compute_wallpaper_crop_boxes` returns two things per frame: `crop_box` (which pixels of the *image* are behind this frame, as a fraction of the image) and `dest_box` (where within *this frame's own canvas* that content belongs, as a fraction of the frame — `(0,0,1,1)` when the frame is fully covered, a sub-rectangle otherwise). `panel_codec.encode_for_panel`'s `dest_box` param places the crop only within that sub-rectangle of the final wire image and fills the remainder with black, for both the Spectra path (`image_converter._process_cropped`'s windowed-placement branch) and the JPEG/PNG path (`panel_codec._compose_rgb`); a `dest_box` of `None` or full coverage reproduces the exact old crop-and-fill behavior byte-for-byte, so every pre-existing crop_box caller (wall-banner messages, the per-frame Adjust Crop editor, both of which always intend full coverage) is unaffected. `dest_box` rides along in the saved scene's `image_crop` mapping (optional; a mapping saved before this field existed defaults to full coverage) so a wallpaper scene activated later (KPF 16) composites identically to an immediate "Send to Frames Now".

The Walls tab's own in-browser preview reaches this same picture for free, without any of the above: the background is one absolutely-positioned `<div>` sized to the image's rect, and every frame's window just sits on top of it at its own wall-canvas position with a transparent background — wherever a frame's window doesn't overlap the div, the canvas's own background (not the image) shows through, which already reads as "blank" without any explicit crop math on the client. Getting the physical frame's rendering to match what the browser already showed is exactly what `dest_box` is for.

"Save as Scene" and "Send to Frames Now" (the Walls tab's existing scene-save/send buttons, dispatching to wallpaper-specific logic while wallpaper mode is active) both post to `POST /api/digital_frames/walls/{wall_id}/wallpaper` with the image_id and current image_rect, differing only in `push_now` (default `true`; `false` for Save as Scene so building/previewing never touches hardware). Both first flush any in-flight debounced drag save (`_flushWallLayoutSave`) so the backend computes crops against the wall's latest frame positions, not a stale record. Editing a previously-saved wallpaper scene (selected from the Walls tab's own scene `<select>` — the same picker, since a wallpaper really is just a scene) restores its stored rect (`_loadWallWallpaperFromScene`) and threads its `scene_id` back on save so it updates in place instead of colliding with its own name as a "new" scene; picking a scene with no `wallpaper` field is an ordinary per-frame scene preview, unaffected.

Until an image is chosen, a frame's window has nothing to show through yet, so it shows what's actually on that physical frame right now (its own live thumbnail via `/api/digital_frames/frame/{entry_id}/thumbnail`) instead of an empty box — the instant an image is picked, every tile drops its thumbnail for the transparent skin. This same "transparent window over one shared background div" skin is also used to preview a loaded wallpaper scene on the *ordinary* Walls tab (`_wallActiveWallpaper`), not just inside wallpaper-editing mode — see the bug note below.

**Real bug this replaced (image resize-with-frame-drag):** an earlier version derived the image's on-screen box from the *bounding box of wherever the frames currently were*, non-uniformly stretching the image to fill it (`object-fit: fill`) — so dragging a frame grew/reshaped the bounding box, which grew/distorted the "image" as a side effect, and picking an image with a different aspect ratio than the frame layout stretched it unevenly. Reported directly by a user: *"zooming in on the wall...shouldn't change the image aspect ratio (it does today)."* Fixed by making the image's rect independent, explicit, user-controlled state (this KPF) rather than something derived from frame geometry every render.
- **Entry points**: `wall_geometry.py` (`compute_wallpaper_crop_boxes`), `walls_http.py` (`DigitalFramesWallWallpaperView`, `DigitalFramesWallSendView`), `scenes.py` (`Scene.wallpaper`, `_validate_wallpaper`, `async_send_mappings`), `panel_codec.py` (`encode_for_panel`/`encode_for_panel_with_preview`'s `dest_box`, `_compose_rgb`), `image_converter.py` (`_process_cropped`'s windowed-placement branch, `_dest_pixel_box`, `_paste_windowed`), `library.py` (`async_get_bin_for_send`'s `dest_box_override`), `__init__.py` (view registration),
  `digital-frames-panel.js` (`_toggleWallWallpaperMode`, `_loadWallWallpaperFromScene`, `_renderWallWallpaperTiles`, `_wallpaperImageBeginDrag`/`_onWallpaperImagePointerMove`/`_onWallpaperImagePointerUp`, `_selectWallWallpaperImage`, `_openWallWallpaperPicker`/`_loadWallWallpaperPickerImages`, `_saveWallWallpaper`, `_wallContentBoundingBox`, `_wallActiveWallpaper`, `_sendWallToFrames`'s `cropTargets`/`_sendCropMappingsToFrames`, `_loadFrameThumbnail`).
- **If it silently breaks**: dragging a frame moves/resizes/distorts the background image (the original bug above, regressed), a frame's crop is wrong or a frame with no overlap gets sent a degenerate crop, a partially-overlapping frame shows the covered slice stretched to fill the whole frame instead of leaving the rest black (the `dest_box` bug below, regressed), re-saving a loaded wallpaper scene creates a duplicate instead of updating it (or errors with "a scene named ... already exists"), reopening a saved wallpaper scene doesn't restore its pan/zoom, the image picker's Album filter is missing or does nothing, its thumbnails look cropped to an arbitrary corner instead of a centered square (the picker-markup bug below, regressed), the ordinary Walls-tab "Send to Frames" button silently does nothing for wallpaper-mapped frames (the sixth bug below, regressed), a frame's "on frame"/"on deck" tile shows a broken-image icon instead of its actual thumbnail (the seventh bug below, regressed), or Send to Frames Now 500s.
  A real bug fixed after a live user report on the (now-removed) prior implementation of this feature: the per-frame send loop called `coordinator.async_send_image_or_queue(wire_bytes=..., preview_png=...)`, but every real coordinator (`DigitalFramesCoordinator`/`MeuralCoordinator`/`SamsungCoordinator`) takes a positional `image_bytes` and a `thumbnail` keyword — an immediate, unconditional `TypeError` for every frame, on every wall, confirmed via direct API calls against a production instance (`push_now=false` succeeded; `push_now=true` 500'd). The test suite's own coordinator fake was mocked with the same wrong keyword names as the bug, so it never caught this; fixed to match the real signature, and the fake corrected to match reality. The send loop is also hardened so one frame's encode/send failure doesn't abort every other frame's delivery, and the response reports per-frame `results`/`frames_failed` instead of a blanket "success".
  A second, related bug reported right after the first was fixed: every frame's Walls-tab tile thumbnail showed the identical, uncropped background image. `async_send_image_or_queue` was called with *both* `image_id=<shared background>` and `thumbnail=<this frame's correct crop>` — but `coordinator.async_set_last_image`'s own contract is to pass exactly one, and the Walls tab's tile-render priority checks `image_id` before `thumbnail`, so the correct per-frame preview was silently ignored. Fixed by omitting `image_id` for crop-based sends, both here and in `scenes.py`'s `async_send_mappings` (KPF 16) — the latter also never generated a per-frame preview at all before this fix, always passing `thumbnail=None`; a follow-up fix made this omission unconditional (not just on preview-generation success), since a preview failure was silently falling back to reporting the shared `image_id` again — quietly reintroducing the same bug on that one error path.
  A third bug, reported the same day: outside of wallpaper-*editing* mode, every frame's ordinary Walls-tab tile showed the *same, full, uncropped* background image (there was "no crop-rendering endpoint" to ask for anything else) instead of its own slice — so a saved wallpaper scene was effectively impossible to visually distinguish frame-by-frame without opening the editor. Fixed by extending the editor's own "transparent window over one shared background div" trick to the ordinary tile-preview path too (`_wallActiveWallpaper`), which needed no new endpoint since the browser already has the full image and only needs the same positioning math.
  A fourth bug, reported alongside the third: a frame that only *partly* overlapped the wallpaper's image rect showed the correct black/blank area in the browser preview, but the physical frame received the partial crop stretched to fill the entire frame instead — because `_compose_rgb`/`_process_cropped` had always assumed a crop_box fully covers its target canvas (true for every prior crop_box caller — wall-banner messages, the per-frame Adjust Crop editor — but not for a wallpaper frame hanging off the image's edge). Fixed by adding the `dest_box` windowed-placement path described above.
  A fifth bug, reported after the first four fixes shipped: the "Choose Image…" picker had no Album filter (it always listed every library image, unlike every other picker in the app), and every thumbnail looked cropped to an arbitrary corner rather than a clean centered square. Root cause: its grid cells were a one-off plain `<div>` with no sizing/cropping rule for the `<img>` `_loadThumbnail` injects, unlike the per-frame picker's `.image-picker-thumb img { object-fit: cover }` rule — so the fetched (up to 480px) thumbnail rendered at its natural size and the cell's `overflow: hidden` just clipped whatever corner happened to land in the top-left, not a centered crop. Fixed by adding the same Album `<select>` the per-frame picker has and reusing its `.image-picker-cell`/`.image-picker-thumb` markup outright instead of a bespoke one.
  A sixth bug, reported after the first five fixes shipped and initially believed (wrongly) to be the root cause of a repeated "thumbnails aren't saved after a wallpaper is sent" report: the *ordinary* (non-wallpaper-editing) Walls-tab "Send to Frames" button builds its send list by filtering `_wallEffectiveMapping` down to `typeof mapping === 'string'` (a plain image_id) or `mapping.type === 'skill'` -- an `image_crop` mapping is neither, so a wallpaper-mapped frame matched *nothing* and was silently dropped from the send entirely, with the button still reporting "✓ Sent to N frames" for whichever plain-image/skill frames *did* match. This only reproduced when a saved wallpaper scene was loaded and sent from the *ordinary* Walls tab (not the wallpaper editor's own "Send to Frames Now", which always worked). Confirmed live: `POST .../wallpaper` with `push_now=true` demonstrably updates each frame's thumbnail (verified by hashing `/frame/{id}/thumbnail` before and after against a production wall), proving the compose/send pipeline itself was sound -- the bug was entirely in which frames the ordinary send button even attempted. Fixed by adding a `cropTargets` category alongside `imageTargets`/`skillTargets` in `_sendWallToFrames`, sent as one batch via the new `DigitalFramesWallSendView` (`POST /api/digital_frames/walls/{wall_id}/send`, body `{"mappings": {entry_id: mapping}}`) to `SceneManager.async_send_mappings` -- the same generic mapping-batch executor schedules, skills, and message sends already used, which already handled `image_crop` mappings correctly. A related correctness bug caught in the same pass: `DigitalFramesWallWallpaperView`'s own send loop set `sent = True` unconditionally after its coordinator-lookup block, so a frame with no coordinator registered was both silently skipped *and* reported as a success -- fixed to report `sent = False` with a message in that case.
  A seventh bug, reported immediately after the sixth fix shipped ("it's not working") -- and the *actual*, final root cause across every one of these reports, hiding underneath all six fixes above the whole time: three places rendered a frame's "on frame"/"on deck" tile -- the *only* thing left on-screen once a send actually completes, no matter which of the six previous bugs was also in play that day -- via a plain `<img src="/api/digital_frames/frame/{entry_id}/thumbnail">`. That endpoint `requires_auth = True` like every other `/api/` route, and HA's frontend authenticates with a Bearer token attached by JavaScript on each `fetch()` call -- an `<img>` tag has no way to attach a header, so the browser's request always ran unauthenticated and the endpoint 401'd, in every real Home Assistant session, for as long as this code existed. Direct `curl` calls with a manually-supplied token (used throughout this investigation to verify the backend) never touched this path and so never surfaced it; the Playwright mock server didn't reject unauthenticated requests either, so none of the extensive test coverage added for bugs one through six caught it. First caught by actually driving the real browser UI against production and reading the Network panel: every `/frame/.../thumbnail` request came back 401, and every affected tile showed a broken-image icon -- confirmed visually before and after the fix. The pattern this endpoint needed -- authenticated `fetch()` with the Bearer header, response blob turned into an object URL, `<img src>` set to *that* -- already existed for every other thumbnail in the panel (`_loadThumbnail`) and in the separate `digital-frames-card.js` Lovelace card (which was never affected, since it already fetched this same endpoint correctly); it just hadn't been applied to these three call sites. Fixed by adding `_loadFrameThumbnail(entryId, container)`, the same authenticated-fetch-to-blob-URL pattern under a dedicated cache-key prefix (`frame:{entry_id}`, distinct from `_loadThumbnail`'s library-image_id keys), and switching all three sites to it.
- **Test status**: **Backend-tested** — `tests/python/managers/test_wall_geometry.py` (`compute_wallpaper_crop_boxes`: a frame's crop depends only on its own position and the image rect, proven by moving one frame and checking another's crop is unchanged; a fully-covered frame gets `dest_box == (0,0,1,1)`; a partially-overlapping frame gets a narrower `dest_box`; partial-overlap `crop_box` clamping; no-overlap → `None`; invalid image_rect rejected);
  `tests/python/managers/test_wall_wallpaper.py` (`DigitalFramesWallWallpaperView`: a fake coordinator matching every real driver's actual `async_send_image_or_queue` signature — which reproduces the exact live `TypeError`/500 against unpatched code — omitting `image_id` while still passing a non-null `thumbnail`; moving one frame leaves another frame's saved crop_box unchanged; a frame outside the image rect excluded from the saved scene; a partially-overlapping frame's saved mapping has a non-full `dest_box`; re-saving by `scene_id` updates in place rather than duplicating; a name collision with no `scene_id` surfaces `scene_save_error` instead of crashing; one frame's send failure doesn't block another's; a frame with no coordinator registered is reported as a failure, not a false success; `test_wallpaper_push_now_sends_frames_concurrently` verifying `push_now` offloads encoding to the executor and dispatches frame sends concurrently rather than sequentially);
  `tests/python/managers/test_wall_send.py` (`DigitalFramesWallSendView`: 404 for an unknown wall, 400 for a missing/empty `mappings` body; an `image_crop` mapping actually reaches the frame's coordinator with `image_id` omitted and a non-null per-frame thumbnail -- the bug this view exists to fix; a batch mixing a plain image_id and an `image_crop` mapping both succeed in one call; a coordinator failure is reported per-frame, not masked as a blanket success);
  `tests/python/managers/test_scenes.py` (`dest_box` on an `image_crop` mapping reaches both `library_manager.async_get_bin_for_send`'s `dest_box_override` and the preview compose call; a preview-generation failure still omits `image_id` rather than falling back to the shared one);
  `tests/python/unit/test_panel_codec.py` (`dest_box=None`/full-coverage byte-identical to omitting it entirely, for both Spectra and JPEG; a partial `dest_box` leaves the uncovered half of the composed preview dark on both codec paths, not a stretched copy of the covered half).
  **Panel-tested** — `tests/panel/walls-wallpaper.spec.js` (lives on the Walls tab, no separate tab/picker; frames show their own live thumbnail until an image is chosen, then drop it for a transparent window; dragging a frame never changes the background rect; panning the image never moves any frame; the corner handle zooms uniformly with aspect ratio preserved and position anchored; Save as Scene posts `push_now:false` vs Send to Frames Now posts `push_now:true`; re-saving threads `scene_id` back; selecting an existing wallpaper scene restores its stored rect; previewing a wallpaper scene on the *ordinary* Walls tab — not the editor — shows one shared background behind transparent frame windows, each still keeping its normal footer/hover affordances, instead of a full image loaded per tile; the image picker's Album filter lists every album and narrows the grid when changed, and its cells use the same `.image-picker-cell`/`.image-picker-thumb` markup as the per-frame picker; clicking the *ordinary* Walls-tab "Send to Frames" button after loading a wallpaper scene — not the editor's own send — actually posts that scene's `image_crop` mappings to `DigitalFramesWallSendView` instead of silently dropping them; a frame's "on frame" thumbnail request — the mock server tracks this specifically, since the mock never rejects an unauthenticated request the way real HA does — carries the `Authorization` header, not a bare unauthenticated `<img src>`).

## 37. OpenAPI 3.0 specification & REST API discovery
Client applications, AI agents, and external automation systems query `GET /api/digital_frames/openapi.json` (requires Home Assistant Bearer authentication) to fetch the machine-readable OpenAPI 3.0 specification describing all endpoints, HTTP methods, parameters, and schemas exposed under `/api/digital_frames/*`.
- **Entry points**: `http_api.py` (`DigitalFramesOpenApiView`), `__init__.py` (view registration), `docs/openapi.yaml`, `docs/API.md`.
- **If it silently breaks**: API clients/agents receive a 404 or unauthenticated access error, or the returned JSON schema is missing endpoints or invalid OpenAPI 3.0 structure.

## 38. Art Factory (RETIRED — AI generation removed; wallpaper mode moved to the Walls tab)
**Retired.** The "🎨 Art Factory" tab, its standalone AI-generation feature (`art_factory_http.py`, `async_generate_ai_art_image`), and its bolted-on wall-spanning UI are **deleted**. Generation never reliably produced an image matching the prompt — every real path (HA `ai_task`, the Pollinations.ai fallback, and the last-resort PIL fallback) could bottom out at a canvas that just draws the prompt's *text* onto it, which is what a live user was actually seeing: "the image gets created but always is an image of the words in the prompt not the image those words described." Rather than ship a fix for a feature layered on top of that broken foundation, the whole tab was dropped to be revisited later.
The wallpaper-spanning half of Art Factory (arranging one image across a wall's frames) was **not** dropped — it was moved to live natively on the Walls tab, since a wallpaper is just a Scene and belongs wherever scenes are already edited. See **KPF 36** for the current implementation.
- **Entry points**: none (removed).
- **Test status**: N/A (removed). `tests/python/managers/test_art_factory.py` and `tests/panel/art-factory.spec.js` were deleted with it.

---

## 39. Roku TV as a digital frame (cast via HA core's `roku` media_player)
User targets an existing HA core `roku` media_player entity (set up through
HA's own **Roku** integration, not this one) from the add-frame menu. Roku
has no local API to receive arbitrary image bytes, so unlike Fraimic/
Meural/Samsung this driver pushes nothing over its own protocol: it stages
the composed PNG behind a short-lived HA-hosted token URL (same
stage/token pattern as Samsung's MDC content-download) and calls
`media_player.play_media` with `media_content_type: "video"` pointing at
that URL. HA core's `roku` integration has no dedicated "image" media
type — `video`/`url` both launch Roku's built-in "Roku Media Player" app,
which sniffs the fetched content itself; this is the documented community
technique for casting a still photo to a Roku, not a bug workaround unique
to this driver.

**No sleep-queue, no cloud, no battery/orientation sensors.** Reachability
is read from the linked `media_player` entity's own state (`unavailable`/
`unknown` → offline) rather than a probe of our own. `refresh`/`wake`
service calls map to `media_player.turn_on`; `sleep` maps to
`media_player.turn_off`; `restart` is unsupported (raises). Casting
interrupts whatever the Roku is currently doing (it is not a dedicated
frame) and the "Rediscover orientation" panel button is hidden, same as
Samsung. **Not validated on real hardware in this repo** (Gap: live Roku).
- **Entry points**: `const.py` (`DRIVER_ROKU`, `CONF_ROKU_ENTITY_ID`,
  `ROKU_SIZE_LABEL`), `config_flow.py` (`async_step_add_roku` — entity
  picker over `media_player.*` entities whose entity-registry `platform ==
  "roku"`; `DigitalFramesOptionsFlow`'s `is_roku` branch skips
  Fraimic-only battery/rotation-edge/frame-type fields), `roku_coordinator.py`
  (`RokuCoordinator.stage_content` / `content_url` / `async_send_image` /
  `async_send_command`), `__init__.py` (`async_setup_entry` driver
  dispatch, `DigitalFramesRokuContentView` registration), `http_api.py`
  (`DigitalFramesRokuContentView`, `_ENTITY_UNIQUE_SUFFIXES`),
  `panel_codec.py` (`panel_codec_for_entry` → `CODEC_PNG`), `helpers.py`
  (`render_spec_for_entry`'s `hang_sized` tuple), `sensor.py`
  (`RokuReachableSensor`, `frame_device_info`), `library_http.py`
  (`DigitalFramesFramesView` `is_roku`/`origin`/`platform`),
  `manifest.json` (`after_dependencies: ["roku"]`).
- **If it silently breaks**: add-frame shows no Roku option (HA core's
  `roku` integration isn't set up, or every discovered Roku entity is
  already added here); the token URL 404s because HA isn't reachable from
  the Roku's LAN (same failure mode as Samsung's MDC pull); `play_media`
  raises because the target `media_player.roku_*` entity was deleted/
  renamed after this entry was created; the cast silently shows nothing
  useful because Roku's Media Player app didn't sniff the content as an
  image (out of this driver's control — HA core's `roku` integration has
  no `t=i` image media type to ask for explicitly).
- **Test status**: **Backend-tested** — `tests/python/unit/test_roku.py`
  (`panel_codec_for_entry` → PNG, `RokuCoordinator.stage_content` /
  `get_staged_content` round-trip + expiry, `async_send_image` calls
  `media_player.play_media` with the staged content URL and
  `media_content_type: video`, `async_send_command` maps
  sleep/refresh/wake to `turn_off`/`turn_on` and rejects restart),
  `tests/python/config_flow/test_config_flow_roku.py` (menu offers
  `add_roku`, entity picker lists only `platform == "roku"` media_player
  entities and excludes already-configured ones, abort when none
  available, entry created with `DRIVER_ROKU` + chosen entity_id). Live
  Roku hardware is manual (**Gap**).

## 40. Bluetooth Low Energy (BLE) on-demand wake for battery e-paper frames
Battery-powered e-paper displays (e.g. 7.3" Spectra 6 and 13.3" Spectra 6 frames) sleep between scheduled timer intervals to conserve battery. When a user sends an image from Home Assistant (via service call, canvas send, scene apply, wall dispatch, or library send) while the frame is asleep and offline from Wi-Fi, Home Assistant leverages local Bluetooth scanners (via `homeassistant.components.bluetooth` / `bleak`) to discover the frame's advertising BLE beacon (`frame-XXXX` or service UUID `df000001-0000-1000-8000-00805f9b34fb`) and writes `0x01` to the wake GATT characteristic (`df000002-0000-1000-8000-00805f9b34fb`). The frame immediately activates its Wi-Fi radio, connects to the local network within seconds, and receives the pending image via immediate push without needing to wait for a 15-minute scheduled wake cycle or keeping battery-draining Wi-Fi polling running constantly. If no Bluetooth proxy or scanner is within range, or if BLE connection fails, the image delivery gracefully falls back to the existing staged HTTP pull queue.
- **Entry points**: `const.py` (`DIGITAL_FRAMES_BLE_SERVICE_UUID`, `DIGITAL_FRAMES_BLE_WAKE_CHAR_UUID`, `DIGITAL_FRAMES_BLE_STATUS_CHAR_UUID`), `coordinator.py` (`DigitalFramesCoordinator.async_ble_wake`, `DigitalFramesCoordinator.async_send_image_or_queue`), `__init__.py` (`_handle_wake`), `manifest.json` (`after_dependencies: ["bluetooth"]`).
- **If it silently breaks**: If Home Assistant has no active Bluetooth adapters/proxies configured, `async_scanner_count` returns 0 and the coordinator immediately falls back to staged pull delivery without delay. If the frame's BLE advertisement is out of radio range or the connection times out, `async_ble_wake` returns `False` and falls back to pull delivery.
- **Test status**: **Backend-tested** — `tests/python/unit/test_ble_wake.py` (verifies BLE constants, scanner count guard, successful BLE wake GATT write, connection exception fallback, coordinator `async_send_image_or_queue` triggering `ble+push` on successful wake, and falling back to staged pull on failure).

## 41. Resend the last image to a frame
When a physical frame misses a push (asleep, stuck in dev mode, or the
postcard didn't stick), the panel already shows that image as current.
**Resend to frame** pushes it again without finding the source file.

Library sends (`last_image_id`) are re-encoded through
`LibraryManager.async_get_bin_for_send` with the frame's current render
spec, so orientation, crop, codec, and color pipeline match a fresh send.
Direct uploads keep the original photo bytes plus the encoded wire payload
under `config/digital_frames_cache/last_sent/<entry_id>.{source,wire}` and
are re-encoded the same way the upload path encodes (current orientation
and the frame's driver codec). Skills, messages, and other non-library
sends have no original photo; Resend replays the saved full-resolution
wire bytes, never the low-res preview PNG. Every path goes through
`async_send_image_or_queue`, so an asleep Fraimic frame queues / pulls
exactly as a normal send would, and Meural / Samsung / Roku use their own
drivers. If the frame has never had an image sent, the API returns 409
and the service raises; the panel and card buttons stay disabled until
there is something to resend.
- **Entry points**: `last_sent.py` (`async_resend_last_image`,
  `async_store_last_sent`, `frame_can_resend`), `http_api.py`
  (`DigitalFramesResendImageView`), `__init__.py` (`_handle_resend_image`),
  `coordinator.py` / `meural_coordinator.py` / `samsung_coordinator.py` /
  `roku_coordinator.py` (`async_set_last_image` wire + source persistence),
  `digital-frames-panel.js` (`_resendFrameImage`, Frame Information modal),
  `digital-frames-card.js` (`_resend`).
- **If it silently breaks**: Resend does nothing, sends the blurry preview
  thumbnail, targets the wrong frame, or ignores a frame that is asleep
  (the image should queue, not fail closed). A frame with no previous
  image should show a clear error rather than a blank push.
- **Test status**: **Backend-tested** —
  `tests/python/unit/test_resend_last_image.py` (library re-encode, direct
  upload re-encode from the saved original rather than the thumbnail,
  wire-only replay, no-previous-image and preview-only errors, asleep
  frame queues the full payload, HTTP 409/400, direct-upload view keeps
  the original bytes), `tests/python/setup/test_services.py`
  (`resend_image` service). **Panel-tested** — `tests/panel/resend.spec.js`
  (Frame Information button disabled with nothing sent, posts `entry_id`,
  loading label, success and queued and error feedback),
  `tests/panel/fraimic-card.spec.js` (card Resend posts and reports errors).

## 42. Mobile-first panel shell & touch Frame Card Deck (Variant A)
On narrow/mobile viewports (`<= 720px`, such as the Home Assistant iOS/Android Companion App), the panel adapts its shell and primary flows for touch ergonomics without altering desktop behavior:
1. **Top HA Drawer Bar & Bottom-docked navigation bar**: `#mobile-app-header` renders a sticky top bar with `#ha-menu-btn` (`☰`), which dispatches `CustomEvent('hass-toggle-menu', { bubbles: true, composed: true })` so mobile users can always open the Home Assistant sidebar drawer. `.tab-bar` docks to `position: fixed; bottom: 0` as a 5-column icon+label grid so all top-level tabs remain reachable by thumb without horizontal overflow.
2. **Full-width Wall Switcher & Locked Content Mode vs. Edit Layout Mode**: On mobile, `#tab-walls > .lib-toolbar` stacks vertically so `#wall-strip` spans 100% width as a horizontal pill scroller instead of being crushed beside action buttons. By default in Content Mode (`.wall-editor:not(.wall-layout-editing)`), desktop layout instructions, grid/wallpaper/zoom controls, `.wall-palette`, and `#wall-canvas` are hidden so `#wall-frame-deck` starts immediately above the fold. Tapping `#wall-mobile-layout-btn` (`✎ Edit Layout` / `✓ Done Layout`) toggles `.wall-layout-editing`, revealing `.wall-palette`, `#wall-canvas` (at `width: 100%; touch-action: none` via `.wall-layout-row { align-items: stretch }`), and layout controls.
3. **Touch-First Frame Card Deck (`#wall-frame-deck`)**: Renders a vertical deck of `.wall-deck-card` cards on mobile. Each card shows the frame's physical aspect-ratio bezel preview (loaded eagerly via `_loadDeckThumbnail` without waiting on `IntersectionObserver`), live battery/online telemetry (`data-deck-status-entity`), an explicit 3-state status pill (`🟢 On Frame`, `⏳ On Deck`, `🎨 Staged` / `🎬 Scene` / `✨ Live Content`), and a 2×2 grid of touch buttons (`🖼 Change Art`, `✂ Crop`, `ℹ Info`, `⚙ Configure`) that replace reliance on the hover-only `.wall-tile-hover-overlay` quadrants.
4. **Slide-up Bottom Sheet & Compact Crop / Gallery / Schedule Layouts**: On mobile viewports, `.wall-picker-box` docks to the bottom edge as a full-width slide-up sheet (`max-height: 88dvh`) with a 3-column square thumbnail grid, `#editor-overlay` uses an opaque background (`#0f172a`, `z-index: 1200`), hides `#editor-cropbox` until the image finishes loading, and arranges `.editor-actions` in a compact 2-column grid with 44×44px `.crop-handle` touch hit areas, `#lib-grid` and `#tab-art_gallery #art-grid` render 2-column grids with single-line clamped tags and hidden per-card button stacks, and `.schedule-card-row` stacks vertically so schedule titles and action buttons never crush horizontally.
- **Entry points**: `digital-frames-panel.js` (`_buildShell`, `_wireNav`, `_wireWallToolbar`, `_renderWallCanvas`, `_renderWallFrameDeck`, `_loadDeckThumbnail`, `_openWallDeckCrop`, `_tickStatus`, `_buildLibraryCard`, `_openEditor`, `_editorSetFrame`).
- **If it silently breaks**: Mobile users are trapped inside the panel without a `☰` button to open the Home Assistant sidebar, `#wall-strip` gets crushed to ~45px wide beside toolbar buttons, `#wall-canvas` collapses to 2px wide or pushes the Frame Card Deck off the first screen, Frame Deck thumbnails stay blank below the fold, frame actions (`select-image`, `info`, `configure`) remain unreachable on touchscreens without hover, `.editor-overlay` bleeds underlying text or shows a 0×0 orange dot before image load, or `.tab-bar` overflows horizontally off screen.
- **Test status**: **Panel-tested** — `tests/panel/mobile-ux.spec.js` (verifies `#mobile-app-header` and `#ha-menu-btn` dispatching `hass-toggle-menu`, bottom-docked `.tab-bar`, full-width `#wall-strip`, default Content Mode positioning `#wall-frame-deck` above the fold and `#wall-mobile-layout-btn` toggling `.wall-layout-editing` with full-width `#wall-canvas`, `.wall-deck-card` 3-state badges + live telemetry + 1-tap `Change Art` bottom-sheet staging + direct `Crop` handoff to `#editor-overlay` with 2-column grid actions, and de-cluttered 2-column `#lib-grid` in `My Gallery`).

## 43. Persistent per-frame send & delivery history logs
Home Assistant persists a durable log of every image delivery, queue event, delivery failure, and BLE wake across all configured frames (Fraimic official/clone, Meural, Samsung, and Roku) in `.storage/digital_frames_history`, storing a bounded ring buffer of up to 2,000 detailed events (timestamp, `entry_id`, `frame_name`, `event_type`, `delivery`, `status`, `image_id`, `bytes_sent`, `battery`, `error`) alongside per-frame lifetime counters so cumulative totals survive event pruning and restarts. Confirmed deliveries also fire a `digital_frames_image_sent` Home Assistant bus event for native Logbook visibility and automations. Each frame exposes a diagnostic `sensor.<frame>_images_sent` (`TOTAL_INCREASING`) entity, `/api/digital_frames/frames` includes `images_sent` and `last_sent_at`, and `GET / DELETE /api/digital_frames/history` lets callers filter events and compute per-frame send summaries over any time window (`?since=...&until=...&entry_id=...&event_type=...`).
- **Entry points**: `history.py` (`SendHistoryManager`, `async_record_history`, `get_history_manager`, `parse_timestamp`), `history_http.py` (`DigitalFramesHistoryView`), `__init__.py` (`async_setup`), `coordinator.py` (`async_ble_wake`, `async_send_image_or_queue`, `_async_push_or_stage_fallback`, `_async_flush_pending_send`, `_async_push_pending_for_window`), `http_api.py` (`DigitalFramesFramePullBinView`), `meural_coordinator.py` (`async_send_image_or_queue`), `samsung_coordinator.py` (`async_send_image_or_queue`), `roku_coordinator.py` (`async_send_image_or_queue`), `library_http.py` (`DigitalFramesFramesView`), `sensor.py` (`DigitalFramesImagesSentSensor`).
- **If it silently breaks**: Image deliveries still succeed on the frame, but `sensor.<frame>_images_sent` stays stuck at `0`, `/api/digital_frames/history` returns empty results or double-counts background pushes/staged pulls, or history disappears across Home Assistant restarts.
- **Test status**: **Backend-tested** — `tests/python/unit/test_history.py` (verifies `SendHistoryManager` recording, persistence across reload, ring-buffer pruning preserving lifetime counters, `query()` and time-windowed `summary(since=...)`, `async_clear()`, `digital_frames_image_sent` HA bus events, `DigitalFramesHistoryView` GET/DELETE filtering and 400 validation, `DigitalFramesCoordinator` push vs staged-pull + `DigitalFramesFramePullBinView` completion with zero double-counting, and `DigitalFramesImagesSentSensor` state/attributes). Panel UI history viewer is not yet added (**Gap**).

## 44. Firmware-owned display mounting rotation (`display.rotation_deg`)
When frame firmware owns its physical mounting rotation (e.g. `spectra-frames` / DAS2 firmware configured on the frame's `/setup` portal or via `POST /sleepconfig` / `POST /api/orientation`), it reports `display.rotation_deg` (`0`, `90`, `180`, or `270` degrees CCW) in `GET /api/info`. Home Assistant extracts and persists that value in `entry.data["device_rotation"]`, derives physical `device_orientation` (`portrait` / `landscape`) even on frames without an accelerometer, exposes `device_rotation` on `GET /api/digital_frames/frames`, and uses it directly in `render_spec_for_entry` / `render_spec_for_hass_entry` so every send (library, direct upload, scene, wall, resend) automatically composes and rotates images upright for the physical mount. Because firmware is the single source of truth, the redundant HA-only `rotation_edge`, `rotate_portrait_180`, and `rotate_landscape_180` options are hidden in the Options flow and ignored during rendering for frames that report `device_rotation`. Official Fraimic frames and older firmware that omit `display.rotation_deg` keep their existing HA-side orientation and flip options unchanged.
- **Entry points**: `const.py` (`CONF_DEVICE_ROTATION`), `helpers.py` (`VALID_DEVICE_ROTATIONS`, `device_rotation_from_info`, `physical_orientation_for_rotation`, `device_rotation_for_entry`, `render_spec_for_entry`, `render_spec_for_hass_entry`), `coordinator.py` (`_async_update_data`), `config_flow.py` (`async_step_name_device`, `DigitalFramesOptionsFlow._async_show_options_form`), `library_http.py` (`DigitalFramesFramesView`), `digital-frames-panel.js` (`deviceRotation`).
- **If it silently breaks**: Frames physically mounted rotated 180° (or 90°/270°) receive upside-down or double-flipped images even though `/api/info` reports `display.rotation_deg`, or HA's Configure dialog continues showing conflicting HA-only flip checkboxes for firmware-managed frames, or official Fraimic frames lose their existing flip/edge options.
- **Test status**: **Backend-tested** — `tests/python/unit/test_device_rotation.py` (verifies `device_rotation_from_info` parsing/validation, `render_spec_for_entry` across all 4 rotations on portrait-native and landscape-native panels with both locked and auto orientation while ignoring HA-only flip flags, official Fraimic legacy fallback preservation, coordinator polling + `entry.data` persistence + accelerometer-less `device_orientation` derivation, config flow initial persistence, options flow hiding HA flip fields when firmware owns rotation vs keeping them for official Fraimic, and `/api/digital_frames/frames` exposing `device_rotation`).

## 45. Per-frame Info Box (metadata placard on every send)
Each frame has an **Info Box** setting, default **off**, with the same
placement (6 corners/edges) and style (museum placard, shadow box, solid
light, solid dark) options as the Image of the Day skill overlay. When on,
every photo sent to that frame — library, scene, voice, direct upload,
`send_image`, Meural album push, Resend — is composed with a placard
showing the image title/name, the date it was created (painted or photo
taken), and the artist/creator. Missing fields are omitted; the renderer
never prints blanks or "Unknown".

Settings live on the frame's Configure dialog (HA options flow, also
embedded in the Digital Frames panel) and as device entities:
`switch.<frame>_info_box`, `select.<frame>_info_box_placement`,
`select.<frame>_info_box_style`. Existing Orientation unique ids are
unchanged. Changing a setting applies to the **next** image sent.

**Precedence** (effective overlay = frame ON **or** Image of the Day
overlay ON):

| Frame Info Box | IOTD skill overlay | IOTD send | Other sends |
|---|---|---|---|
| Off | Off | no box | no box |
| Off | On | box, IOTD placement/style | no box |
| On | Off | box, frame placement/style | box, frame placement/style |
| On | On | box, **IOTD** placement/style | box, frame placement/style |

When both are on, the IOTD job's option set wins for Image of the Day
images; the frame option set is used for every other image. Wallpaper
windowed sends (`dest_box`) and generated text/agenda/message renders skip
the placard.

Metadata sources, in order: persisted Image of the Day feed metadata
(title, artist, date, source); otherwise EXIF `ImageDescription` /
`DateTimeOriginal` / `Artist` (then Copyright); otherwise the library
voice name or a humanized filename. Feed metadata is now recorded even
when the IOTD skill overlay is off, so a frame with Info Box on can still
label those images.

- **Entry points**: `info_box.py` (`effective_overlay_source`,
  `metadata_from_image_bytes`, `async_metadata_for_library_image`,
  `compose_with_frame_info_box`, `async_maybe_encode_source_with_info_box`),
  `image_overlay.py` (`compose_feed_image_with_overlay`),
  `library.py` (`async_get_bin_for_send`), `skills.py`
  (`async_render_for_entry`, `feed_metadata_for`,
  `_async_fetch_image_feed_uncached`), `config_flow.py`,
  `switch.py`, `select.py`, `http_api.py` (`DigitalFramesSendImageView`),
  `__init__.py` (`_handle_send_image`), `last_sent.py` (`_encode_source`).
- **If it silently breaks**: turning Info Box on does nothing, Image of
  the Day overlay stops appearing when the skill has it on, a frame with
  the box off starts stamping every photo, missing artist/date show as
  "Unknown", or existing Orientation / sensor entity ids change.
- **Test status**: **Backend-tested** —
  `tests/python/unit/test_info_box.py` (full precedence matrix, default
  off, EXIF / filename / voice-name / feed-metadata fallbacks, library
  send on vs off, cache isolation, direct-upload encode, wallpaper skip),
  `tests/python/unit/test_image_overlay.py` (manual crop still stamps the
  placard), `tests/python/config_flow/test_config_flow_options.py`,
  `tests/python/setup/test_entities.py`,
  `tests/python/managers/test_skills.py` (IOTD metadata persisted with
  overlay off). **Panel-tested** — `tests/panel/flow-renderer.spec.js`
  (Configure form renders Info Box, Placement, and Style).
  **Gap**: library-send panel thumbnails still use the clean library
  image (`last_image_id`); the frame itself shows the placard. Direct
  uploads and IOTD overlay sends keep an overlayed preview thumbnail.

---

## Coverage summary

| Phase | Scope | Status |
|---|---|---|
| 0 | Backend pytest infrastructure | Done |
| 1 | Image conversion, render spec, frame-type registry (KPFs 7, 22, 23) | Done |
| 2 | Coordinator: polling, IP healing, pull-first send / provision, concurrency (KPFs 3, 4, 4b) | Done |
| 3 | Config flow, setup lifecycle, services, intent, entities, onboarding backend (KPFs 1, 2, 5, 6, 21, 24, 25) | Done |
| 4 | Scenes, scene packs, walls, schedules, skills managers (KPFs 16, 17, 19, 20, 28) | Done (KPF 18's widget scheduling/subprocess execution still a gap) |
| 5 | Library: local backend, crop, albums, backfill (KPFs 8, 11, 12, 13) | Done |
| 5b | Library: Dropbox/Google Drive cloud backends + OAuth, discovery (KPFs 9, 10), and the `*_http.py` view layer (KPFs 14, 15, 29's views + the rest) | Planned |
| — | Panel init-load resilience, panel element lifecycle, Lovelace card (KPFs 26, 27, 29) | Done — frontend side; KPF 29's HTTP views fold into 5b |
| — | Media Source & AI Auto-tagging (KPFs 30, 31) | Done |
| — | Compose & send a styled text message (KPF 35) | Done |
| — | Wallpaper mode: one shared background image across a wall's frames (KPF 36) | Done |
| — | Art Factory AI image generation (KPF 38) | Retired — see KPF 38 |
| — | Roku TV cast driver (KPF 39) | Done (backend; live hardware untested) |
| — | Bluetooth Low Energy (BLE) on-demand wake for battery e-paper frames (KPF 40) | Done (backend; live firmware validated) |
| — | Resend the last image to a frame (KPF 41) | Done |
| — | Mobile-first panel shell & touch Frame Card Deck (KPF 42) | Done |
| — | Persistent per-frame send & delivery history logs (KPF 43) | Done (backend; panel viewer gap) |
| — | Firmware-owned display mounting rotation (KPF 44) | Done (backend + live firmware) |
| — | Per-frame Info Box (KPF 45) | Done (backend + panel options form) |

Phase 5b (plus KPF 18's widget scheduling) is scoped here but not yet
implemented — see [TESTING_STRATEGY.md](../TESTING_STRATEGY.md) for the
checkpoint tracker.

