"""DataUpdateCoordinator for Fraimic frames."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import secrets
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Any
from urllib.parse import urlencode

import aiohttp

from homeassistant.const import STATE_HOME
from homeassistant.core import Event, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import (
    async_track_point_in_time,
    async_track_state_change_event,
)
from homeassistant.helpers.network import get_url
from homeassistant.util import dt as dt_util
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .const import (
    API_FRAME_PULL_BIN,
    API_IMAGE,
    API_INFO,
    API_SLEEP,
    API_WAKE_SCHEDULE,
    CACHE_DIRNAME,
    CONF_DEVICE_KEY,
    CONF_DEVICE_ROTATION,
    CONF_FAST_POLL_WHEN_QUEUED,
    CONF_FRAME_ALWAYS_ON,
    CONF_HOST,
    CONF_MAC,
    CONF_PULL_TOKEN,
    DEFAULT_FAST_POLL_WHEN_QUEUED,
    DEFAULT_FRAME_ALWAYS_ON,
    DEFAULT_SCAN_INTERVAL,
    DIGITAL_FRAMES_BLE_SERVICE_UUID,
    DIGITAL_FRAMES_BLE_WAKE_CHAR_UUID,
    DOMAIN,
    FRAME_API_PULLURL,
    SIGNAL_SCHEDULES_UPDATED,
    FRAME_API_SLEEPCONFIG,
    CONF_WIDTH,
    CONF_HEIGHT,
)
from .helpers import (
    device_key_from_info,
    device_rotation_from_info,
    dimensions_from_info,
    find_frame_by_device_key,
    get_local_ip,
    mac_from_info,
    physical_orientation_for_rotation,
)

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
    from homeassistant.core import HomeAssistant

_LOGGER = logging.getLogger(__name__)

_REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=15)
# How long to wait for a BLE-woken frame to come back on Wi-Fi before falling
# back to the staged pull. Wall-clock, not iterations: each probe can itself block.
_BLE_WAKE_WIFI_WAIT_S = 40.0
# Official scheduled wake: start polling 10s before next_wakes[0], give the
# frame 50s to answer, then keep waiting through a 31.5" upload (~35-45s).
_WAKE_LEAD = timedelta(seconds=10)
_WAKE_SEE = timedelta(seconds=50)
_WAKE_WORK = timedelta(seconds=110)
# How long a send waits for the frame's BLE beacon to be seen before giving up.
_BLE_BEACON_WAIT_S = 20.0
# After this many consecutive poll failures, trigger a subnet rescan to find
# the frame at its new IP.
_FAILURES_BEFORE_RESCAN = 3

# Storage.Store (writes to .storage/, not entry.options) for the Frames panel
# thumbnail hint. One file per config entry, keyed on entry_id, so concurrent
# sends to different frames never race on the same file. Deliberately not
# entry.options -- that would trigger a full entry reload on every single
# send (see DigitalFramesOrientationSelect for why that reload is fine there but
# not here).
_PREVIEW_STORE_VERSION = 1

# Same one-file-per-entry shape as the preview store above, but for a queued
# send awaiting delivery -- see async_send_image_or_queue.
_PENDING_STORE_VERSION = 1

# Schema stamp inside the pending payload itself (not the Store version, whose
# mismatch handling raises during load). Payloads written by v0.12.39/0.12.40
# have no stamp and are discarded on load: those versions could persist a
# stale-packed bin (see library.py's _migrate_stale_cache) and then redeliver
# it forever.
_PENDING_SCHEMA = 2

# Optional "wake hunt" while a send is queued (advanced option
# CONF_FAST_POLL_WHEN_QUEUED). Default path is network device_tracker
# presence (UniFi / other router integrations) plus normal scan_interval —
# not accelerated frame probing.
_FAST_POLL_INTERVAL = timedelta(seconds=30)

# Maximum foreground wait for a live HTTP `/api/image` push before letting
# the LAN transfer + multi-stage e-ink redraw finish in the background.
# Physical Spectra 6 panels block the `/api/image` response for ~45s (13.3")
# to ~120s (31.5" 2.3MB), which exceeds Cloudflare / reverse-proxy 60s HTTP
# read timeouts (causing HTTP 520 and cancelling the in-flight request task).
# Because `async_send_image` uses a 10s TCP connect timeout, any genuinely
# unreachable/offline frame fails well within 15s and queues synchronously;
# a frame still in flight after 15s has accepted the connection and is
# actively receiving/redrawing the image on LAN.
_PUSH_FOREGROUND_WAIT_S = 15.0


def _normalize_mac(mac: str | None) -> str:
    """Return lowercase MAC with separators stripped, or empty if unusable."""
    if not mac:
        return ""
    return "".join(c for c in str(mac).lower() if c.isalnum())


class DigitalFramesCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Coordinator that polls a single Fraimic frame for status data."""

    def __init__(self, hass: HomeAssistant, config_entry: ConfigEntry) -> None:
        """Initialise the coordinator."""
        self.config_entry = config_entry
        self.host: str = config_entry.data[CONF_HOST]
        self.device_key: str = config_entry.data.get(CONF_DEVICE_KEY, "")

        scan_seconds: int = config_entry.options.get(
            "scan_interval", DEFAULT_SCAN_INTERVAL
        )
        self._normal_update_interval = timedelta(seconds=scan_seconds)

        super().__init__(
            hass,
            _LOGGER,
            name=f"{DOMAIN} {self.host}",
            update_interval=self._normal_update_interval,
        )
        self.config_entry = config_entry
        self.mac: str = config_entry.data.get(CONF_MAC, "")

        self._consecutive_failures: int = 0
        self._rescan_in_progress: bool = False

        # Library image_id of the last successful send (Library "Send to
        # Canvas" or a Scene push -- both know the image_id up front). UI-only
        # preview hint for the Frames dashboard card; persisted via
        # _preview_store (see async_load_last_image/async_set_last_image)
        # rather than entry.options so it survives a restart without
        # triggering an entry reload on every send. Not set by the raw-upload
        # HTTP view or the send_image service, since those resolve a
        # media_content_id rather than a library image_id -- see
        # last_thumbnail below for how those paths still populate a preview.
        self.last_image_id: str | None = None

        # Small PNG preview of the last-sent image, for callers that have no
        # Library image_id to hand -- currently the generic send_image
        # service and the raw-upload card path, both of which resolve
        # something other than a Library-managed image (see
        # _handle_send_image in __init__.py and DigitalFramesSendImageView in
        # http_api.py). Mutually exclusive with last_image_id: whichever send
        # path ran most recently clears the other, so the Frames panel never
        # shows a stale thumbnail from a different source. Also persisted via
        # _preview_store. This preview is NOT what Resend pushes — the
        # full-resolution wire (and, for direct uploads, the original photo)
        # live in last_sent.py.
        self.last_thumbnail: bytes | None = None

        self._preview_store: Store = Store(
            hass, _PREVIEW_STORE_VERSION, f"{DOMAIN}_last_image_{config_entry.entry_id}"
        )

        # Stable pull-token for HA-hosted Spectra .bin (frame GETs this on wake).
        # Created once and stored on the config entry; see ensure_pull_token().
        self.pull_token: str = str(config_entry.data.get(CONF_PULL_TOKEN) or "")
        self._staged_bin: bytes | None = None
        self._pull_bin_path = Path(
            hass.config.path(CACHE_DIRNAME, "pull", f"{config_entry.entry_id}.bin")
        )

        # The newest image this frame hasn't confirmed receiving yet -- set
        # by async_send_image_or_queue when a send hits an unreachable
        # (sleeping) frame, and flushed by the poll loop once the frame
        # answers again. Exactly one entry, never a list: a later send always
        # overwrites an earlier still-pending one ("latest wins" -- confirmed
        # with the user, since a frame that slept through several sends
        # should end up showing the newest one, not flash through stale
        # intermediates). "token" lets _clear_pending_if_current tell a
        # slow in-flight send apart from a newer one that has since replaced
        # it, so a race can never wipe out the fresher entry.
        self.pending_send: dict[str, Any] | None = None
        self._pending_store: Store = Store(
            hass, _PENDING_STORE_VERSION, f"{DOMAIN}_pending_send_{config_entry.entry_id}"
        )
        self._flushing: bool = False
        self._active_push_task: asyncio.Task[dict[str, Any]] | None = None

        # Bluetooth Low Energy (BLE) on-demand wake state
        self.last_ble_wake_time: float | None = None
        self.last_ble_wake_success: bool | None = None

        # Official /api/wake-schedule. None until the first probe; False when
        # the firmware 404s (cached so DAS2 and older official builds are not
        # probed on every poll). The owned flag is true only after this
        # process successfully wrote a schedule, so deleting the last Home
        # Assistant schedule can turn the frame's schedule back off.
        self.wake_schedule: dict[str, Any] | None = None
        self.wake_schedule_conflict: str | None = None
        self.wake_schedule_note: str | None = None
        self._wake_schedule_supported: bool | None = None
        self._wake_schedule_owned: bool = False
        self._wake_window_unsub: Any = None
        self._wake_window_at: datetime | None = None
        self._wake_window_key: str | None = None
        self._wake_window_handled: str | None = None
        self._window_info: dict[str, Any] | None = None
        self._schedule_unsub = async_dispatcher_connect(
            hass, SIGNAL_SCHEDULES_UPDATED, self._on_schedules_updated
        )

        # Cached telemetry to keep sensors available across HA restarts
        self._cached_telemetry: dict[str, Any] | None = None

        # Network presence (any device_tracker that matches this frame's IP
        # or MAC — UniFi, Omada, ASUSWRT, etc.). Coming home flushes a
        # queued send without accelerated frame polling.
        self._tracker_entity_id: str | None = None
        self._unsub_tracker = None

    def fast_poll_when_queued(self) -> bool:
        """True when the advanced wake-hunt poll is enabled in options."""
        return bool(
            self.config_entry.options.get(
                CONF_FAST_POLL_WHEN_QUEUED, DEFAULT_FAST_POLL_WHEN_QUEUED
            )
        )

    def _apply_pending_poll_interval(self) -> None:
        """Set coordinator interval for current pending + options state.

        Default: never accelerate. Advanced option only: 30s while queued.
        """
        if self.pending_send is not None and self.fast_poll_when_queued():
            self.update_interval = _FAST_POLL_INTERVAL
        else:
            self.update_interval = self._normal_update_interval

    # ------------------------------------------------------------------
    # Network device_tracker wake signal (vendor-agnostic)
    # ------------------------------------------------------------------

    def _find_matching_device_tracker(self) -> str | None:
        """Return entity_id of a device_tracker matching this frame's IP/MAC.

        Prefer IP (host) match; fall back to normalised MAC. Returns None
        when no network-presence integration tracks this client.
        """
        host = (self.host or "").strip()
        entry_mac = _normalize_mac(self.config_entry.data.get(CONF_MAC))

        for state in self.hass.states.async_all("device_tracker"):
            attrs = state.attributes or {}
            ip = (
                attrs.get("ip")
                or attrs.get("ip_address")
                or attrs.get("host")
                or ""
            )
            if host and str(ip).strip() == host:
                return state.entity_id

            mac = _normalize_mac(attrs.get("mac") or attrs.get("mac_address"))
            # Some integrations only expose the MAC in the entity object_id
            # (e.g. device_tracker.aa_bb_cc_dd_ee_ff).
            if not mac:
                mac = _normalize_mac(
                    state.entity_id.removeprefix("device_tracker.").replace("_", "")
                )
            if entry_mac and mac and mac == entry_mac:
                return state.entity_id
        return None

    def async_setup_tracker_watch(self) -> None:
        """Subscribe to a matching device_tracker coming home.

        Safe to call repeatedly: re-resolves the entity if IP/MAC changed or
        the tracker appeared after startup (UniFi loading late).
        """
        entity_id = self._find_matching_device_tracker()
        if entity_id == self._tracker_entity_id and self._unsub_tracker is not None:
            return

        if self._unsub_tracker is not None:
            self._unsub_tracker()
            self._unsub_tracker = None
            self._tracker_entity_id = None

        if not entity_id:
            _LOGGER.debug(
                "No device_tracker match for frame %s (host=%s mac=%s); "
                "wake push relies on pull delivery, normal status poll, or "
                "advanced fast_poll_when_queued",
                self.config_entry.entry_id,
                self.host,
                self.config_entry.data.get(CONF_MAC) or "",
            )
            return

        self._tracker_entity_id = entity_id
        self._unsub_tracker = async_track_state_change_event(
            self.hass, [entity_id], self._async_tracker_state_changed
        )
        _LOGGER.info(
            "Watching %s for frame %s wake (flush pending send on home)",
            entity_id,
            self.host,
        )

        # Already home (restart, late bind): flush queue and refresh status.
        state = self.hass.states.get(entity_id)
        if state is not None and state.state == STATE_HOME:
            self._async_on_network_home()

    def async_teardown_tracker_watch(self) -> None:
        """Cancel device_tracker subscription."""
        if self._unsub_tracker is not None:
            self._unsub_tracker()
            self._unsub_tracker = None
        self._tracker_entity_id = None
        if self._active_push_task is not None and not self._active_push_task.done():
            self._active_push_task.cancel()
            self._active_push_task = None

    @callback
    def _async_on_network_home(self) -> None:
        """Frame rejoined Wi‑Fi: flush pending push and refresh telemetry."""
        if self.pending_send is not None and not self._flushing:
            _LOGGER.info(
                "Frame %s network presence home (%s); flushing pending send",
                self.host,
                self._tracker_entity_id,
            )
            self.hass.async_create_task(self._async_flush_pending_send())
        # Same wake signal as push-on-wake — refresh battery/wifi/etc.
        self.hass.async_create_task(self.async_request_refresh())

    @callback
    def _async_tracker_state_changed(self, event: Event) -> None:
        """On not_home → home, push any staged image and refresh status."""
        new_state = event.data.get("new_state")
        old_state = event.data.get("old_state")
        if new_state is None or new_state.state != STATE_HOME:
            return
        if old_state is not None and old_state.state == STATE_HOME:
            return
        self._async_on_network_home()

    async def async_load_last_image(self) -> None:
        """Hydrate last_image_id/last_thumbnail from disk. Call this once
        during setup, before the Frames panel can query /api/digital_frames/frames,
        so the thumbnail survives a Home Assistant restart instead of
        dropping back to the generic icon until the next send."""
        try:
            data = await self._preview_store.async_load()
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Failed to load cached frame preview for %s: %s", self.host, err)
            return
        if not data:
            return
        self.last_image_id = data.get("last_image_id")
        self._cached_telemetry = data.get("last_telemetry")
        thumb_b64 = data.get("last_thumbnail_b64")
        if thumb_b64:
            try:
                self.last_thumbnail = base64.b64decode(thumb_b64)
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning(
                    "Failed to decode cached frame preview for %s: %s", self.host, err
                )

    async def _async_persist_cached_telemetry(self) -> None:
        """Persist current preview and telemetry to disk so sensors survive HA restarts."""
        try:
            payload: dict[str, Any] = {
                "last_image_id": self.last_image_id,
                "last_thumbnail_b64": (
                    base64.b64encode(self.last_thumbnail).decode("ascii")
                    if self.last_thumbnail
                    else None
                ),
            }
            if self._cached_telemetry:
                payload["last_telemetry"] = self._cached_telemetry
            await self._preview_store.async_save(payload)
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Failed to persist cached frame telemetry for %s: %s", self.host, err)

    async def async_set_last_image(
        self,
        *,
        image_id: str | None = None,
        thumbnail: bytes | None = None,
        wire_bytes: bytes | None = None,
        source_bytes: bytes | None = None,
        clear_source: bool = True,
    ) -> None:
        """Record which image was last sent to this frame, for the Frames
        panel thumbnail, and persist it to disk so it survives a restart.
        Callers should pass exactly one of *image_id* / *thumbnail* -- the
        other is cleared, keeping last_image_id/last_thumbnail mutually
        exclusive (see their docstrings above).

        *wire_bytes* is the full-resolution payload just accepted for
        delivery (not the preview PNG). *source_bytes*, when the send started
        from an original photo, is kept so Resend can re-encode for the
        current orientation. ``clear_source=False`` is for the wake flush,
        which must not drop an original saved when the send was queued.
        """
        self.last_image_id = image_id
        self.last_thumbnail = thumbnail
        await self._async_persist_cached_telemetry()
        if wire_bytes:
            from .last_sent import async_store_last_sent  # noqa: PLC0415

            await async_store_last_sent(
                self.hass,
                self.config_entry.entry_id,
                wire_bytes=wire_bytes,
                source_bytes=source_bytes,
                clear_source=clear_source,
            )

    # ------------------------------------------------------------------
    # Pull delivery (frame wakes and GETs packed .bin from HA)
    # ------------------------------------------------------------------

    async def async_ensure_pull_token(self) -> str:
        """Ensure this entry has a stable pull token; persist if new."""
        if self.pull_token:
            return self.pull_token
        token = secrets.token_urlsafe(18)
        self.pull_token = token
        new_data = {**self.config_entry.data, CONF_PULL_TOKEN: token}
        self.hass.config_entries.async_update_entry(self.config_entry, data=new_data)
        return token

    def pull_bin_url(self) -> str:
        """Absolute URL the frame should GET for its current Spectra image."""
        token = self.pull_token
        if not token:
            raise HomeAssistantError("pull token not provisioned")
        try:
            base = get_url(
                self.hass,
                prefer_external=False,
                allow_cloud=False,
                allow_external=True,
            ).rstrip("/")
        except Exception:  # noqa: BLE001
            # Tests / misconfigured HA: fall back so staging never hard-fails.
            base = (
                str(getattr(self.hass.config, "internal_url", None) or "")
                or str(getattr(self.hass.config, "external_url", None) or "")
                or "http://homeassistant.local:8123"
            ).rstrip("/")
        path = API_FRAME_PULL_BIN.format(token=token)
        return f"{base}{path}"

    def get_pull_bin(self, token: str) -> bytes | None:
        """Return staged .bin for *token*, or None."""
        if not token or token != self.pull_token:
            return None
        if self._staged_bin is not None:
            return self._staged_bin
        # Cold path: disk (after restart, before first stage this session)
        try:
            if self._pull_bin_path.is_file():
                data = self._pull_bin_path.read_bytes()
                if data:
                    self._staged_bin = data
                    return data
        except OSError as err:
            _LOGGER.warning("Failed reading pull bin for %s: %s", self.host, err)
        return None

    async def async_load_pull_bin(self) -> None:
        """Hydrate in-memory staged bin from disk (if any)."""
        def _read() -> bytes | None:
            try:
                if self._pull_bin_path.is_file():
                    data = self._pull_bin_path.read_bytes()
                    return data or None
            except OSError:
                return None
            return None

        self._staged_bin = await self.hass.async_add_executor_job(_read)

    async def async_stage_pull_bin(self, image_bytes: bytes) -> str:
        """Persist *image_bytes* as the frame's current pull payload.

        Returns the absolute pull URL the frame should use.
        """
        await self.async_ensure_pull_token()
        self._staged_bin = image_bytes

        def _write() -> None:
            self._pull_bin_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._pull_bin_path.with_suffix(".tmp")
            tmp.write_bytes(image_bytes)
            os.replace(tmp, self._pull_bin_path)

        await self.hass.async_add_executor_job(_write)
        url = self.pull_bin_url()
        _LOGGER.info(
            "Staged %d-byte pull image for %s at %s",
            len(image_bytes),
            self.host,
            url,
        )
        return url

    def frame_always_on(self) -> bool:
        """True when keep-awake / always-on is enabled in options."""
        return bool(
            self.config_entry.options.get(
                CONF_FRAME_ALWAYS_ON, DEFAULT_FRAME_ALWAYS_ON
            )
        )

    async def async_provision_frame_pull(
        self,
        *,
        active_sec: int | None = None,
        always_on: bool | None = None,
        timeout: aiohttp.ClientTimeout | None = None,
    ) -> bool:
        """Tell the frame its HA pull URL and power mode.

        Best-effort: fails quietly if the frame is asleep / unreachable.
        Returns True if the pull URL POST succeeded.
        """
        if active_sec is None:
            raw_active = None
            if isinstance(self.data, dict):
                raw_active = self.data.get("active_window_sec")
                if raw_active is None and isinstance(self.data.get("power"), dict):
                    raw_active = self.data["power"].get("active_window_sec")
            if raw_active is not None:
                try:
                    active_sec = int(raw_active)
                except (TypeError, ValueError):
                    active_sec = 120
            else:
                active_sec = 120

        if always_on is None:
            always_on = self.frame_always_on()

        if self.supports_ble_wake():
            url = ""
        else:
            try:
                url = self.pull_bin_url()
            except HomeAssistantError:
                await self.async_ensure_pull_token()
                url = self.pull_bin_url()

        req_timeout = timeout or _REQUEST_TIMEOUT
        session = async_get_clientsession(self.hass)
        # Power mode first so always_on sticks even if pullurl fails.
        # Periodic sleep_minutes is retired: BLE wake handles on-demand wake
        # without periodic Wi-Fi polling.
        sleep_body = urlencode(
            {
                "active_sec": str(active_sec),
                "always_on": "1" if always_on else "0",
            }
        )
        sleep_ok = False
        try:
            async with session.post(
                self._base_url(FRAME_API_SLEEPCONFIG),
                data=sleep_body,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                timeout=req_timeout,
            ) as resp:
                sleep_text = await resp.text()
                sleep_ok = resp.status < 400
                if not sleep_ok:
                    _LOGGER.warning(
                        "Frame %s rejected sleepconfig (%s): %s",
                        self.host,
                        resp.status,
                        sleep_text[:200],
                    )
                elif always_on and "always_on=true" not in sleep_text.lower():
                    # Old firmware ignores always_on — surface that clearly.
                    _LOGGER.warning(
                        "Frame %s sleepconfig OK but always_on not confirmed "
                        "(response=%r). Flash fraimic-clone firmware that "
                        "supports always_on.",
                        self.host,
                        sleep_text[:120],
                    )
        except (aiohttp.ClientError, TimeoutError) as err:
            _LOGGER.debug(
                "Could not provision sleepconfig on %s (likely asleep): %s",
                self.host,
                err,
            )
            return False

        pull_ok = False
        try:
            async with session.post(
                self._base_url(FRAME_API_PULLURL),
                data=urlencode({"url": url}),
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                timeout=req_timeout,
            ) as resp:
                pull_ok = resp.status < 400
                if not pull_ok:
                    body = await resp.text()
                    _LOGGER.warning(
                        "Frame %s rejected pull URL provision (%s): %s",
                        self.host,
                        resp.status,
                        body[:200],
                    )
        except (aiohttp.ClientError, TimeoutError) as err:
            _LOGGER.warning(
                "Frame %s sleepconfig applied but pullurl failed: %s",
                self.host,
                err,
            )
            # Still count as provisioned enough to try push if sleep stuck.
            return sleep_ok

        if sleep_ok or pull_ok:
            _LOGGER.info(
                "Provisioned frame %s: pull=%s always_on=%s "
                "(sleepconfig=%s pullurl=%s)",
                self.host,
                url,
                always_on,
                sleep_ok,
                pull_ok,
            )
        return sleep_ok or pull_ok

    # ------------------------------------------------------------------
    # Queued sends -- delivered once a sleeping frame answers again
    # ------------------------------------------------------------------

    async def async_load_pending_send(self) -> None:
        """Hydrate a queued-but-undelivered send from disk. Call this once
        during setup, before the first refresh, so a queued send survives a
        Home Assistant restart instead of being silently dropped."""
        try:
            data = await self._pending_store.async_load()
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Failed to load pending send for %s: %s", self.host, err)
            return
        if not data:
            return
        if data.get("schema") != _PENDING_SCHEMA:
            # Written by a version without the schema stamp --
            # possibly a stale-packed bin caught in a redelivery loop. Drop it
            # rather than resume delivering a payload we can't trust.
            _LOGGER.warning(
                "Discarding queued send for %s persisted by an older version "
                "-- re-send the image if it's still wanted",
                self.host,
            )
            await self._pending_store.async_save(None)
            return
        self.pending_send = data
        self._apply_pending_poll_interval()
        # Late-bound trackers (UniFi after HA start): re-resolve on hydrate.
        self.async_setup_tracker_watch()

    async def _set_pending(self, payload: dict[str, Any]) -> None:
        self.pending_send = payload
        self._apply_pending_poll_interval()
        # Tracker may have appeared since setup (or host/MAC changed).
        self.async_setup_tracker_watch()
        await self._pending_store.async_save(payload)
        self.async_update_listeners()

    async def _clear_pending_if_current(self, token: str) -> None:
        """Clear pending_send, but only if it's still the entry identified by
        *token* -- a newer send may have already replaced it while this one
        was in flight, and that newer entry must not be wiped out."""
        if self.pending_send is None or self.pending_send.get("token") != token:
            return
        self.pending_send = None
        self._apply_pending_poll_interval()
        await self._pending_store.async_save(None)
        self.async_update_listeners()

    async def async_clear_pull_bin(self, delay: int = 0) -> None:
        """Clear staged bin and pending send queue once successfully delivered."""
        if delay > 0:
            import asyncio  # noqa: PLC0415

            await asyncio.sleep(delay)
        self._staged_bin = None
        try:
            if self._pull_bin_path.is_file():
                await self.hass.async_add_executor_job(self._pull_bin_path.unlink)
        except OSError as err:
            _LOGGER.warning("Failed deleting pull bin for %s: %s", self.host, err)

        if self.pending_send is not None:
            self.pending_send = None
            self._apply_pending_poll_interval()
            await self._pending_store.async_save(None)
            self.async_update_listeners()

    def _find_ble_device(self) -> tuple[Any, dict[str, Any] | None]:
        """Discover connectable BLE device matching this frame's MAC, service, or name."""
        try:
            from homeassistant.components import bluetooth  # noqa: PLC0415
        except (ImportError, Exception):
            return None, None

        target_mac = ""
        if self.config_entry:
            target_mac = str(
                self.config_entry.data.get(CONF_MAC)
                or self.config_entry.data.get("mac")
                or ""
            ).upper()
        if not target_mac and self.data and isinstance(self.data, dict):
            target_mac = self.data.get("wifi", {}).get("mac", "").upper()
        if not target_mac and hasattr(self, "mac") and getattr(self, "mac"):
            target_mac = str(getattr(self, "mac")).upper()

        clean_mac = target_mac.replace(":", "").replace("-", "")
        formatted_mac = (
            ":".join(clean_mac[i:i+2] for i in range(0, 12, 2))
            if len(clean_mac) == 12
            else target_mac
        )

        ble_device = None
        if formatted_mac:
            ble_device = bluetooth.async_ble_device_from_address(
                self.hass, formatted_mac, connectable=True
            )
        if not ble_device and target_mac and target_mac != formatted_mac:
            ble_device = bluetooth.async_ble_device_from_address(
                self.hass, target_mac, connectable=True
            )

        if ble_device:
            return ble_device, {
                "address": getattr(ble_device, "address", formatted_mac),
                "name": getattr(ble_device, "name", "") or "",
                "rssi": getattr(ble_device, "rssi", None),
            }

        service_uuid_lower = DIGITAL_FRAMES_BLE_SERVICE_UUID.lower()
        device_key = str(self.device_key or "").upper()

        for service_info in bluetooth.async_discovered_service_info(
            self.hass, connectable=True
        ):
            addr_clean = service_info.address.replace(":", "").replace("-", "").upper()
            matched = False

            # Check 1: exact MAC match
            if clean_mac and (addr_clean == clean_mac or service_info.address.upper() == formatted_mac):
                matched = True

            # Check 2: ESP32 BLE MAC offset (BLE MAC is typically Base MAC + 2)
            elif clean_mac and len(clean_mac) == 12 and len(addr_clean) == 12:
                try:
                    if abs(int(addr_clean, 16) - int(clean_mac, 16)) <= 4:
                        matched = True
                except ValueError:
                    pass

            # Check 3: Unique Digital Frames service UUID match
            if not matched and any(service_uuid_lower in s.lower() for s in service_info.service_uuids):
                if not clean_mac:
                    matched = True
                elif clean_mac and len(clean_mac) >= 4 and clean_mac[-4:] in (service_info.name or "").upper():
                    matched = True
                elif device_key and len(device_key) >= 4 and device_key[-4:] in (service_info.name or "").upper():
                    matched = True

            # Check 4: Advertised device name prefix
            if not matched and service_info.name and (
                service_info.name.startswith(("frame-", "DF-", "fraimic-"))
            ):
                if not clean_mac:
                    matched = True
                else:
                    suffix = service_info.name.split("-")[-1].upper()
                    if clean_mac.endswith(suffix) or (device_key and suffix in device_key):
                        matched = True

            if matched:
                return service_info.device, {
                    "address": service_info.address,
                    "name": service_info.name or "",
                    "rssi": service_info.rssi,
                }

        return None, None

    async def async_ble_wake(self, timeout: float = 10.0) -> bool:
        """Attempt to wake a sleeping frame via Bluetooth Low Energy."""
        try:
            from homeassistant.components import bluetooth  # noqa: PLC0415
            from bleak import BleakClient  # noqa: PLC0415
        except (ImportError, Exception):
            _LOGGER.debug("BLE components not available on this system")
            return False

        if bluetooth.async_scanner_count(self.hass) == 0:
            _LOGGER.debug("No active Bluetooth scanners available for BLE wake")
            return False

        # A standby frame advertises every 400-500 ms, and a distant adapter misses
        # many of those, so the cache can be empty at the instant of the send. Wait
        # for the next sighting before giving up.
        ble_device, _ = self._find_ble_device()
        beacon_deadline = time.monotonic() + _BLE_BEACON_WAIT_S
        while not ble_device and time.monotonic() < beacon_deadline:
            await asyncio.sleep(0.5)
            ble_device, _ = self._find_ble_device()
        if not ble_device:
            _LOGGER.warning(
                "No matching BLE beacon discovered for frame %s within %.0f s",
                self.host,
                _BLE_BEACON_WAIT_S,
            )
            # Record the failed attempt so the BLE sensor does not keep showing an
            # old success.
            self.last_ble_wake_time = time.time()
            self.last_ble_wake_success = False
            self.async_update_listeners()
            return False

        wake_uuid = DIGITAL_FRAMES_BLE_WAKE_CHAR_UUID
        _LOGGER.info(
            "Waking frame %s over BLE (device %s)...", self.host, getattr(ble_device, "address", "unknown")
        )
        self.last_ble_wake_time = time.time()
        try:
            connected = False
            try:
                from bleak_retry_connector import (  # noqa: PLC0415
                    BleakClientWithServiceCache,
                    establish_connection,
                )
                client = await establish_connection(
                    BleakClientWithServiceCache,
                    ble_device,
                    self.host,
                    max_attempts=2,
                )
                try:
                    await client.write_gatt_char(wake_uuid, b"\x01")
                    connected = True
                finally:
                    await client.disconnect()
            except (ImportError, Exception) as err:
                _LOGGER.debug("establish_connection fallback: %s", err)

            if not connected:
                async with BleakClient(ble_device, timeout=timeout) as client:
                    await client.write_gatt_char(wake_uuid, b"\x01")

            _LOGGER.info("BLE wake signal successfully sent to frame %s", self.host)
            self.last_ble_wake_success = True
            self.async_update_listeners()
            from .history import EVENT_BLE_WAKE, async_record_history  # noqa: PLC0415

            await async_record_history(
                self.hass,
                entry_id=self.config_entry.entry_id,
                event_type=EVENT_BLE_WAKE,
                coordinator=self,
                delivery="ble",
                status="success",
            )
            return True
        except Exception as err:
            _LOGGER.warning("BLE wake connection to %s failed: %s", self.host, err)
            self.last_ble_wake_success = False
            self.async_update_listeners()
            from .history import EVENT_BLE_WAKE, async_record_history  # noqa: PLC0415

            await async_record_history(
                self.hass,
                entry_id=self.config_entry.entry_id,
                event_type=EVENT_BLE_WAKE,
                coordinator=self,
                delivery="ble",
                status="failed",
                error=str(err),
            )
            return False

    def get_ble_status(self) -> dict[str, Any]:
        """Return the current BLE discovery and wake readiness status."""
        try:
            from homeassistant.components import bluetooth  # noqa: PLC0415
        except (ImportError, Exception):
            return {
                "state": "no_adapter",
                "detected": False,
                "scanner_count": 0,
            }

        scanners = bluetooth.async_scanner_count(self.hass)
        if scanners == 0:
            return {
                "state": "no_adapter",
                "detected": False,
                "scanner_count": 0,
            }

        ble_device, info = self._find_ble_device()
        if ble_device:
            addr = (info.get("address") if info else None) or getattr(ble_device, "address", "") or ""
            name = (info.get("name") if info else None) or getattr(ble_device, "name", "") or ""
            rssi = (info.get("rssi") if info else None) or getattr(ble_device, "rssi", None)
            return {
                "state": "ready",
                "detected": True,
                "scanner_count": scanners,
                "address": addr,
                "name": name,
                "rssi": rssi,
                "last_wake_sent": self.last_ble_wake_time,
                "last_wake_success": self.last_ble_wake_success,
            }

        return {
            "state": "standby",
            "detected": False,
            "scanner_count": scanners,
            "last_wake_sent": self.last_ble_wake_time,
            "last_wake_success": self.last_ble_wake_success,
        }

    def supports_ble_wake(self) -> bool:
        """Return True if this frame and system support BLE wake."""
        try:
            from .frame_types import ORIGIN_OFFICIAL  # noqa: PLC0415
            from .helpers import origin_for_fraimic_entry  # noqa: PLC0415

            if self.config_entry and origin_for_fraimic_entry(self.config_entry) == ORIGIN_OFFICIAL:
                return False
            status = self.get_ble_status()
            return bool(status.get("state") in ("ready", "standby"))
        except Exception:  # noqa: BLE001
            return False


    async def async_send_image_or_queue(
        self,
        image_bytes: bytes,
        *,
        image_id: str | None = None,
        thumbnail: bytes | None = None,
        source_bytes: bytes | None = None,
    ) -> dict[str, Any]:
        """Stage *image_bytes* for frame pull, optionally push if online.

        Primary delivery for battery / clone frames is **pull**: HA stages a
        packed Spectra ``.bin`` at a stable token URL; the frame GETs it on
        each timer wake (same idea as official Fraimic cloud pull, and as
        Samsung's staged content-download URL).

        Secondary: if the frame is reachable, we still POST ``/api/image``
        so an already-awake panel updates immediately without waiting for
        the next sleep cycle. If push fails because the frame is asleep,
        the staged pull payload is enough — no duplicate push-queue required.

        Returns a dict with ``success``, ``queued`` (True when only staged
        for later pull), and optional ``delivery`` (``push`` / ``pull`` /
        ``push+pull``).
        """
        token = uuid.uuid4().hex
        from .frame_types import ORIGIN_OFFICIAL  # noqa: PLC0415
        from .helpers import origin_for_fraimic_entry  # noqa: PLC0415

        async def _remember() -> None:
            """Preview hint plus the full-quality bytes Resend replays."""
            await self.async_set_last_image(
                image_id=image_id,
                thumbnail=thumbnail,
                wire_bytes=image_bytes,
                source_bytes=source_bytes,
            )

        is_official = (
            origin_for_fraimic_entry(self.config_entry) == ORIGIN_OFFICIAL
        )

        is_known_online = bool(self.data and self.data.get("online", False))
        provisioned = False

        if is_known_online:
            # Fast probe / provision if known online
            probe_timeout = aiohttp.ClientTimeout(total=3.0, connect=1.5)
            provisioned = await self.async_provision_frame_pull(timeout=probe_timeout)
        elif is_official:
            # Official frames don't support BLE wake; probe standard provision
            provisioned = await self.async_provision_frame_pull()

        if not provisioned and not is_official:
            # Frame is asleep on Wi-Fi: attempt on-demand BLE wake!
            _LOGGER.info(
                "Frame %s is asleep on Wi-Fi; triggering on-demand BLE wake...",
                self.host,
            )
            ble_woken = await self.async_ble_wake(timeout=10.0)
            if ble_woken:
                wifi_ready = False
                deadline = time.monotonic() + _BLE_WAKE_WIFI_WAIT_S
                while time.monotonic() < deadline:
                    await asyncio.sleep(0.5)
                    await self.async_refresh()
                    if self.data and self.data.get("online"):
                        wifi_ready = True
                        break
                    if self.last_update_success and (not self.data or self.data.get("online") is not False):
                        wifi_ready = True
                        break

                if wifi_ready:
                    try:
                        await self.async_send_image(image_bytes)
                        await _remember()
                        await self.async_clear_pull_bin()
                        from .history import EVENT_IMAGE_SENT, async_record_history  # noqa: PLC0415

                        await async_record_history(
                            self.hass,
                            entry_id=self.config_entry.entry_id,
                            event_type=EVENT_IMAGE_SENT,
                            coordinator=self,
                            delivery="ble+push",
                            status="success",
                            image_id=image_id,
                            bytes_sent=len(image_bytes),
                        )
                        self.hass.async_create_task(self.async_request_refresh())
                        return {
                            "success": True,
                            "queued": False,
                            "delivery": "ble+push",
                            "message": "Woke frame via BLE and pushed image over Wi-Fi",
                        }
                    except Exception as err:
                        _LOGGER.warning("Push after BLE wake failed: %s", err)
                        from .history import EVENT_SEND_FAILED, async_record_history  # noqa: PLC0415

                        await async_record_history(
                            self.hass,
                            entry_id=self.config_entry.entry_id,
                            event_type=EVENT_SEND_FAILED,
                            coordinator=self,
                            delivery="ble+push",
                            status="failed",
                            image_id=image_id,
                            bytes_sent=len(image_bytes),
                            error=str(err),
                        )

            # Frame definitely asleep/unreachable: staged bin is the delivery mechanism.
            await self.async_stage_pull_bin(image_bytes)
            await _remember()
            payload: dict[str, Any] = {
                "schema": _PENDING_SCHEMA,
                "token": token,
                "bin_b64": "",  # pull path; do not re-store multi-MB payload
                "pull_only": True,
                "image_id": image_id,
                "thumbnail_b64": (
                    base64.b64encode(thumbnail).decode("ascii") if thumbnail else None
                ),
                "queued_at": time.time(),
            }
            await self._set_pending(payload)
            from .history import EVENT_IMAGE_QUEUED, async_record_history  # noqa: PLC0415

            await async_record_history(
                self.hass,
                entry_id=self.config_entry.entry_id,
                event_type=EVENT_IMAGE_QUEUED,
                coordinator=self,
                delivery="pull",
                status="queued",
                image_id=image_id,
                bytes_sent=len(image_bytes),
            )
            return {
                "success": True,
                "queued": True,
                "delivery": "pull",
                "message": "Image staged for frame pull on next wake",
            }

        # Either provisioned or frame is known-online (e.g. official Fraimic
        # which rejects /sleepconfig but still accepts /api/image push).
        # Fall through to the push attempt.
        if self._active_push_task is not None and not self._active_push_task.done():
            self._active_push_task.cancel()
            try:
                await self._active_push_task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass

        self._flushing = True
        push_task = self.hass.async_create_task(
            self._async_push_or_stage_fallback(
                image_bytes,
                image_id=image_id,
                thumbnail=thumbnail,
                source_bytes=source_bytes,
                token=token,
            )
        )
        self._active_push_task = push_task
        done, _pending = await asyncio.wait(
            {push_task}, timeout=_PUSH_FOREGROUND_WAIT_S
        )
        if done:
            return await push_task

        # The frame connected within connect=10s and is actively receiving the
        # payload / performing its multi-stage e-ink redraw (~45s on 13.3" and
        # ~120s on 31.5" panels). Update last_image now and return success so
        # reverse proxies (Cloudflare's 60s timeout -> HTTP 520) don't close
        # the client connection and cancel `push_task` mid-redraw.
        await _remember()
        return {"success": True, "queued": False, "delivery": "push+pull"}

    async def _async_push_or_stage_fallback(
        self,
        image_bytes: bytes,
        *,
        image_id: str | None,
        thumbnail: bytes | None,
        source_bytes: bytes | None = None,
        token: str,
    ) -> dict[str, Any]:
        async def _remember() -> None:
            await self.async_set_last_image(
                image_id=image_id,
                thumbnail=thumbnail,
                wire_bytes=image_bytes,
                source_bytes=source_bytes,
            )

        try:
            await self.async_send_image(image_bytes)
            await _remember()
            await self.async_clear_pull_bin()
            from .history import EVENT_IMAGE_SENT, async_record_history  # noqa: PLC0415

            await async_record_history(
                self.hass,
                entry_id=self.config_entry.entry_id,
                event_type=EVENT_IMAGE_SENT,
                coordinator=self,
                delivery="push",
                status="success",
                image_id=image_id,
                bytes_sent=len(image_bytes),
            )
            return {"success": True, "queued": False, "delivery": "push+pull"}
        except (aiohttp.ClientConnectionError, TimeoutError):
            await self.async_refresh()
            if self.last_update_success:
                _LOGGER.info(
                    "Push to %s timed out but frame is online — image staged "
                    "for pull; treating push as unconfirmed",
                    self.host,
                )
                await _remember()
                from .history import EVENT_IMAGE_SENT, async_record_history  # noqa: PLC0415

                await async_record_history(
                    self.hass,
                    entry_id=self.config_entry.entry_id,
                    event_type=EVENT_IMAGE_SENT,
                    coordinator=self,
                    delivery="push",
                    status="success",
                    image_id=image_id,
                    bytes_sent=len(image_bytes),
                )
                return {
                    "success": True,
                    "queued": False,
                    "unconfirmed": True,
                    "delivery": "pull",
                }
            # Asleep mid-call: staged pull is authoritative.
            await self.async_stage_pull_bin(image_bytes)
            await _remember()
            payload = {
                "schema": _PENDING_SCHEMA,
                "token": token,
                "bin_b64": "",
                "pull_only": True,
                "image_id": image_id,
                "thumbnail_b64": (
                    base64.b64encode(thumbnail).decode("ascii") if thumbnail else None
                ),
                "queued_at": time.time(),
            }
            await self._set_pending(payload)
            from .history import EVENT_IMAGE_QUEUED, async_record_history  # noqa: PLC0415

            await async_record_history(
                self.hass,
                entry_id=self.config_entry.entry_id,
                event_type=EVENT_IMAGE_QUEUED,
                coordinator=self,
                delivery="pull",
                status="queued",
                image_id=image_id,
                bytes_sent=len(image_bytes),
            )
            return {
                "success": True,
                "queued": True,
                "delivery": "pull",
                "message": "Image staged for frame pull on next wake",
            }
        except aiohttp.ClientError as err:
            # Frame rejected push, but pull stage still valid.
            _LOGGER.warning(
                "Push to %s failed (%s); image remains staged for pull",
                self.host,
                err,
            )
            await self.async_stage_pull_bin(image_bytes)
            await _remember()
            payload = {
                "schema": _PENDING_SCHEMA,
                "token": token,
                "bin_b64": "",
                "pull_only": True,
                "image_id": image_id,
                "thumbnail_b64": (
                    base64.b64encode(thumbnail).decode("ascii") if thumbnail else None
                ),
                "queued_at": time.time(),
            }
            await self._set_pending(payload)
            from .history import EVENT_SEND_FAILED, async_record_history  # noqa: PLC0415

            await async_record_history(
                self.hass,
                entry_id=self.config_entry.entry_id,
                event_type=EVENT_SEND_FAILED,
                coordinator=self,
                delivery="push",
                status="failed",
                image_id=image_id,
                bytes_sent=len(image_bytes),
                error=str(err),
            )
            return {
                "success": True,
                "queued": True,
                "delivery": "pull",
                "message": f"Push failed ({err}); staged for pull",
            }
        finally:
            self._flushing = False

    async def _async_flush_pending_send(self) -> None:
        """When a poll succeeds, push any staged image to the frame.

        All queued entries are stored as pull_only (no bin_b64) — the image
        bytes live on disk at _pull_bin_path. On wake we always try a direct
        push from the staged bin so push-only frames (official Fraimic) get
        their image. For clone frames that support /pullurl, we also re-POST
        the pull URL first so the clone can pull autonomously if the push fails.
        """
        if self._flushing or self.pending_send is None:
            return
        self._flushing = True
        try:
            pending = self.pending_send

            # Best-effort: re-point clone frames at the pull URL so they can
            # fetch autonomously even if the push below fails.
            await self.async_provision_frame_pull()

            # Load staged bin from memory or disk.
            bin_bytes: bytes | None = self._staged_bin
            if bin_bytes is None and self._pull_bin_path.is_file():
                try:
                    bin_bytes = await self.hass.async_add_executor_job(
                        self._pull_bin_path.read_bytes
                    )
                except OSError as err:
                    _LOGGER.warning(
                        "Could not read staged bin for %s: %s", self.host, err
                    )

            if bin_bytes is not None:
                try:
                    await self.async_send_image(bin_bytes)
                    await self.async_clear_pull_bin(delay=0)
                    thumb_b64 = pending.get("thumbnail_b64")
                    await self.async_set_last_image(
                        image_id=pending.get("image_id"),
                        thumbnail=base64.b64decode(thumb_b64) if thumb_b64 else None,
                        wire_bytes=bin_bytes,
                        # The original (if any) was stored when the send was
                        # queued. Don't drop it just because the frame woke.
                        clear_source=False,
                    )
                    from .history import EVENT_IMAGE_SENT, async_record_history  # noqa: PLC0415

                    await async_record_history(
                        self.hass,
                        entry_id=self.config_entry.entry_id,
                        event_type=EVENT_IMAGE_SENT,
                        coordinator=self,
                        delivery="wake_flush",
                        status="success",
                        image_id=pending.get("image_id"),
                        bytes_sent=len(bin_bytes),
                    )
                    _LOGGER.info("Pushed staged image to frame %s on wake", self.host)
                except Exception as err:  # noqa: BLE001
                    _LOGGER.error(
                        "Failed to push staged image to %s on wake: %s — "
                        "image remains staged for clone pull.",
                        self.host,
                        err,
                    )
                    from .history import EVENT_SEND_FAILED, async_record_history  # noqa: PLC0415

                    await async_record_history(
                        self.hass,
                        entry_id=self.config_entry.entry_id,
                        event_type=EVENT_SEND_FAILED,
                        coordinator=self,
                        delivery="wake_flush",
                        status="failed",
                        image_id=pending.get("image_id"),
                        bytes_sent=len(bin_bytes),
                        error=str(err),
                    )
            else:
                _LOGGER.debug(
                    "Frame %s is online but no staged bin found; clearing pending.",
                    self.host,
                )

            await self._clear_pending_if_current(pending["token"])
        finally:
            self._flushing = False


    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _base_url(self, endpoint: str) -> str:
        return f"http://{self.host}{endpoint}"

    def _maybe_persist_fingerprint(self, data: dict[str, Any]) -> None:
        """Lazy-migrate: store device_key and mac if missing from entry data.

        Entries set up before v0.4.1 won't have these keys. The first
        successful poll after upgrading populates them so DHCP discovery
        can identify the frame on subsequent IP changes.
        """
        needs_update = False
        updates: dict[str, Any] = dict(self.config_entry.data)

        key = device_key_from_info(data)
        if key and not updates.get(CONF_DEVICE_KEY):
            updates[CONF_DEVICE_KEY] = key
            self.device_key = key
            needs_update = True

        mac = mac_from_info(data)
        if mac and not updates.get(CONF_MAC):
            updates[CONF_MAC] = mac
            needs_update = True

        if needs_update:
            self.hass.config_entries.async_update_entry(
                self.config_entry, data=updates
            )
            _LOGGER.debug(
                "Stored fingerprint for %s: device_key=%s mac=%s",
                self.host,
                key,
                mac,
            )

    # ------------------------------------------------------------------
    # DataUpdateCoordinator protocol
    # ------------------------------------------------------------------

    async def _async_poll_accelerometer(self, session: aiohttp.ClientSession) -> str | None:
        """Opportunistically read physical orientation from accelerometer."""
        from .const import CONF_WIDTH, CONF_HEIGHT  # noqa: PLC0415
        host = self.host
        # 1. Start sensor
        try:
            async with session.post(
                f"http://{host}/test?action=accel_start",
                timeout=aiohttp.ClientTimeout(total=2),
            ) as resp:
                if resp.status != 200:
                    return None
                res = await resp.json(content_type=None)
                if res.get("status") != "ok":
                    return None
        except Exception:
            return None

        x, y = None, None
        try:
            # 2. Read sensor
            async with session.get(
                f"http://{host}/test?action=accel",
                timeout=aiohttp.ClientTimeout(total=2),
            ) as resp:
                if resp.status != 200:
                    return None
                res = await resp.json(content_type=None)
                if "error" not in res:
                    x = res.get("x")
                    y = res.get("y")
        except Exception:
            pass
        finally:
            # 3. Stop sensor
            try:
                async with session.post(
                    f"http://{host}/test?action=accel_stop",
                    timeout=aiohttp.ClientTimeout(total=2),
                ):
                    pass
            except Exception:
                pass

        if x is None or y is None:
            return None

        # On Fraimic frame PCBs, gravity is dominant on X (|x| >= |y|) when
        # the frame is positioned vertically (portrait, long edge up).
        # Gravity is dominant on Y (|y| > |x|) when the frame is positioned
        # horizontally (landscape, short edge up).
        if abs(x) >= abs(y):
            return "portrait"
        return "landscape"

    async def _async_update_data(self) -> dict[str, Any]:
        """Fetch latest data from the frame's /api/info endpoint."""
        session = async_get_clientsession(self.hass)

        try:
            async with session.get(
                self._base_url(API_INFO), timeout=_REQUEST_TIMEOUT
            ) as response:
                response.raise_for_status()
                try:
                    data_raw = await response.json(content_type=None)
                except Exception:  # noqa: BLE001
                    data_raw = {}
                data = data_raw if isinstance(data_raw, dict) else {}

            # Firmware-owned display mounting rotation (spectra-frames / DAS2).
            device_rotation = device_rotation_from_info(data)
            data["device_rotation"] = device_rotation

            # Opportunistic accelerometer poll
            device_orientation = await self._async_poll_accelerometer(session)
            if device_orientation is None and device_rotation is not None:
                dims_for_orient = dimensions_from_info(data)
                if dims_for_orient is not None:
                    w_o, h_o = dims_for_orient
                else:
                    w_o = self.config_entry.data.get(CONF_WIDTH, 1200)
                    h_o = self.config_entry.data.get(CONF_HEIGHT, 1600)
                device_orientation = physical_orientation_for_rotation(
                    w_o, h_o, device_rotation
                )
            data["device_orientation"] = device_orientation

            # Get driver
            driver = self.config_entry.data.get("driver") or "fraimic"

            # Fetch /info admin page for fraimic family to reflect keep awake
            keep_awake_actual = None
            sleep_minutes_actual = None
            if driver == "fraimic":
                try:
                    async with session.get(
                        self._base_url("/info"),
                        timeout=aiohttp.ClientTimeout(total=5),
                    ) as resp:
                        if resp.status == 200:
                            html = await resp.text()
                            from .helpers import (  # noqa: PLC0415
                                parse_keep_awake_from_html,
                                parse_sleep_minutes_from_html,
                            )

                            keep_awake_actual = parse_keep_awake_from_html(html)
                            sleep_minutes_actual = parse_sleep_minutes_from_html(html)
                except (aiohttp.ClientError, TimeoutError, Exception) as err:  # noqa: BLE001
                    _LOGGER.debug(
                        "Could not fetch /info for actual sleep settings on %s: %s",
                        self.host,
                        err,
                    )

            data["keep_awake_actual"] = keep_awake_actual
            data["sleep_minutes_actual"] = sleep_minutes_actual

            # If follow device or auto is enabled, update config options
            from .const import CONF_ORIENTATION, CONF_ORIENTATION_FOLLOW_DEVICE, ORIENTATION_AUTO, ORIENTATION_PORTRAIT, ORIENTATION_LANDSCAPE  # noqa: PLC0415
            follow = self.config_entry.options.get(CONF_ORIENTATION_FOLLOW_DEVICE, True)
            if self.config_entry.options.get(CONF_ORIENTATION, ORIENTATION_AUTO) == ORIENTATION_AUTO:
                follow = True

            if follow and device_orientation in (ORIENTATION_PORTRAIT, ORIENTATION_LANDSCAPE) and self.config_entry.options.get(CONF_ORIENTATION) != device_orientation:
                self.hass.config_entries.async_update_entry(
                    self.config_entry,
                    options={
                        **self.config_entry.options,
                        CONF_ORIENTATION: device_orientation,
                        CONF_ORIENTATION_FOLLOW_DEVICE: True,
                    },
                )

            # Successful poll — reset failure counter and migrate fingerprint.
            self._consecutive_failures = 0
            self._maybe_persist_fingerprint(data)
            data["online"] = True

            # The frame answered -- if something's queued, try to deliver it.
            # Checking "pending_send is not None" here (rather than tracking
            # a failure→success transition) is sufficient and idempotent: a
            # flush clears pending_send on success, so later successful
            # polls just no-op immediately, and it also covers the case
            # where the frame is already awake on the very first poll after
            # a Home Assistant restart with a queued send loaded from disk.
            if self.pending_send is not None and not self._flushing:
                self.hass.async_create_task(self._async_flush_pending_send())

            # Track the frame's reported native dimensions and firmware-owned
            # mounting rotation. entry.data width/height/device_rotation are
            # always the panel's own report -- the orientation lock
            # (entry.options, see helpers.render_spec_for_entry) is applied at
            # render time and never written back here, so the two can't fight.
            entry_updates: dict[str, Any] = {}
            dims = dimensions_from_info(data)
            if dims is not None:
                width, height = dims
                curr_w = self.config_entry.data.get(CONF_WIDTH)
                curr_h = self.config_entry.data.get(CONF_HEIGHT)
                if width != curr_w or height != curr_h:
                    entry_updates[CONF_WIDTH] = width
                    entry_updates[CONF_HEIGHT] = height
                    _LOGGER.info(
                        "Frame %s reported new dimensions: %dx%d",
                        self.host,
                        width,
                        height,
                    )
            if device_rotation is not None:
                curr_rot = self.config_entry.data.get(CONF_DEVICE_ROTATION)
                if device_rotation != curr_rot:
                    entry_updates[CONF_DEVICE_ROTATION] = device_rotation
                    _LOGGER.info(
                        "Frame %s reported firmware mounting rotation: %d°",
                        self.host,
                        device_rotation,
                    )
            if entry_updates:
                self.hass.config_entries.async_update_entry(
                    self.config_entry,
                    data={**self.config_entry.data, **entry_updates},
                )

            data["online"] = True
            if self._is_official_fraimic():
                await self.async_refresh_wake_schedule()
            self._cached_telemetry = dict(data)
            self.hass.async_create_task(self._async_persist_cached_telemetry())
            return data

        except (aiohttp.ClientConnectionError, TimeoutError) as err:
            self._consecutive_failures += 1
            if (
                self._consecutive_failures >= _FAILURES_BEFORE_RESCAN
                and self.device_key
                and not self._rescan_in_progress
            ):
                self.hass.async_create_task(self._async_try_find_new_host())
            # Prefer last-known telemetry over clearing sensors to "unavailable"
            # while the frame sleeps (battery still shows last %, panel shows
            # asleep + last charge instead of a bare red dot).
            if self.data:
                stale = dict(self.data)
                stale["online"] = False
                _LOGGER.debug(
                    "Frame %s unreachable; retaining last-known telemetry "
                    "(failures=%s): %s",
                    self.host,
                    self._consecutive_failures,
                    err,
                )
                return stale
            if self._cached_telemetry:
                stale = dict(self._cached_telemetry)
                stale["online"] = False
                _LOGGER.debug(
                    "Frame %s unreachable on startup; using cached telemetry from disk: %s",
                    self.host,
                    err,
                )
                return stale
            raise UpdateFailed(
                "Frame is unreachable — it may be sleeping or off-network"
            ) from err
        except aiohttp.ClientResponseError as err:
            self._consecutive_failures += 1
            if self.data:
                stale = dict(self.data)
                stale["online"] = False
                return stale
            if self._cached_telemetry:
                stale = dict(self._cached_telemetry)
                stale["online"] = False
                return stale
            raise UpdateFailed(
                f"Frame returned unexpected HTTP {err.status}"
            ) from err
        except Exception as err:  # noqa: BLE001
            self._consecutive_failures += 1
            if self.data:
                stale = dict(self.data)
                stale["online"] = False
                return stale
            if self._cached_telemetry:
                stale = dict(self._cached_telemetry)
                stale["online"] = False
                return stale
            raise UpdateFailed(f"Unexpected error fetching frame data: {err}") from err

    async def _async_try_find_new_host(self) -> None:
        """Scan the local /24 subnet for the frame's device_key and update host."""
        if self._rescan_in_progress:
            return
        self._rescan_in_progress = True
        try:
            _LOGGER.info(
                "Scanning subnet for Fraimic frame %s (device_key=%s)…",
                self.host,
                self.device_key,
            )
            local_ip = await self.hass.async_add_executor_job(get_local_ip)

            new_ip = await find_frame_by_device_key(
                local_ip, self.device_key, async_get_clientsession(self.hass)
            )
            if new_ip and new_ip != self.host:
                _LOGGER.info(
                    "Fraimic frame %s found at new IP %s (was %s)",
                    self.device_key,
                    new_ip,
                    self.host,
                )
                self.host = new_ip
                self._consecutive_failures = 0
                self.hass.config_entries.async_update_entry(
                    self.config_entry,
                    data={**self.config_entry.data, CONF_HOST: new_ip},
                )
                await self.async_request_refresh()
            elif new_ip is None:
                _LOGGER.warning(
                    "Fraimic frame %s not found anywhere on subnet",
                    self.device_key,
                )
        finally:
            self._rescan_in_progress = False

    # ------------------------------------------------------------------
    # Config-entry update listener — called when entry data changes
    # (e.g. host updated by the DHCP discovery flow).
    # ------------------------------------------------------------------

    async def async_config_entry_updated(
        self,
        hass: HomeAssistant,  # noqa: ARG002
        entry: ConfigEntry,
    ) -> None:
        """Pick up host / options changes without a full integration reload."""
        self.config_entry = entry
        new_host = entry.data.get(CONF_HOST, self.host)
        if new_host != self.host:
            _LOGGER.info(
                "Fraimic coordinator %s: host updated to %s", self.device_key, new_host
            )
            self.host = new_host
            self._consecutive_failures = 0
            await self.async_request_refresh()

        # Scan interval (HA poll while online) + optional fast-poll-when-queued.
        scan_seconds: int = entry.options.get(
            "scan_interval", DEFAULT_SCAN_INTERVAL
        )
        self._normal_update_interval = timedelta(seconds=scan_seconds)
        self._apply_pending_poll_interval()

        # Host/MAC may have changed (DHCP); rebind network presence watch.
        self.async_setup_tracker_watch()

        # Push new sleep period + pull URL to the frame if it happens to be up.
        # If asleep, the next successful poll/flush will re-provision.
        self.hass.async_create_task(self.async_provision_frame_pull())

    # ------------------------------------------------------------------
    # Official scheduled wake (/api/wake-schedule)
    # ------------------------------------------------------------------

    @property
    def next_wake(self) -> str | None:
        """ISO time of the frame's next programmed wake, if the schedule is on."""
        from .wake_schedule import next_wake_iso  # noqa: PLC0415

        return next_wake_iso(self.wake_schedule)

    def _is_official_fraimic(self) -> bool:
        try:
            from .frame_types import ORIGIN_OFFICIAL  # noqa: PLC0415
            from .helpers import origin_for_fraimic_entry  # noqa: PLC0415

            return (
                self.config_entry is not None
                and origin_for_fraimic_entry(self.config_entry) == ORIGIN_OFFICIAL
            )
        except Exception:  # noqa: BLE001
            return False

    def _scene_frames(self) -> dict[str, set[str]]:
        scenes = self.hass.data.get(DOMAIN, {}).get("_scenes")
        if scenes is None:
            return {}
        out: dict[str, set[str]] = {}
        for scene in getattr(scenes, "scenes", {}).values():
            mappings = getattr(scene, "mappings", None) or {}
            scene_id = getattr(scene, "scene_id", None)
            if scene_id:
                out[scene_id] = set(mappings)
        return out

    @callback
    def _on_schedules_updated(self) -> None:
        """A Home Assistant schedule changed. Push the merge if we can."""
        if self._wake_schedule_supported is True:
            self.hass.async_create_task(self.async_sync_programmed_wake())

    def async_cancel_wake_tracking(self) -> None:
        """Drop the schedule listener and the armed wake-window timer."""
        if self._schedule_unsub is not None:
            self._schedule_unsub()
            self._schedule_unsub = None
        if self._wake_window_unsub is not None:
            self._wake_window_unsub()
            self._wake_window_unsub = None

    def _arm_wake_window(self, document: dict[str, Any]) -> None:
        """Arm a poll 10 seconds before the frame's next programmed wake."""
        if self._wake_window_unsub is not None:
            self._wake_window_unsub()
            self._wake_window_unsub = None
        self._wake_window_at = None
        if not document.get("enabled"):
            return
        wakes = document.get("next_wakes") or []
        if not wakes or not isinstance(wakes[0], str):
            return
        if wakes[0] == self._wake_window_handled:
            return
        self._wake_window_key = wakes[0]
        when = dt_util.parse_datetime(wakes[0])
        if when is None:
            return
        when = dt_util.as_local(when)
        now = dt_util.now()
        fire_at = when - _WAKE_LEAD
        if fire_at <= now:
            if now >= when + _WAKE_SEE:
                return
            fire_at = now + timedelta(seconds=1)
        self._wake_window_at = when
        self._wake_window_unsub = async_track_point_in_time(
            self.hass, self._async_on_wake_window, fire_at
        )

    async def _async_on_wake_window(self, _now: datetime) -> None:
        self._wake_window_unsub = None
        scheduled = self._wake_window_at
        if scheduled is None:
            return
        await self.async_run_wake_window(scheduled)
        await self.async_refresh_wake_schedule()

    async def async_refresh_wake_schedule(self) -> None:
        """GET the wake schedule. A 404 is remembered so we stop asking.

        Connection errors are not a 404: a sleeping frame must not be
        recorded as "firmware too old".
        """
        if not self._is_official_fraimic() or self._wake_schedule_supported is False:
            return
        session = async_get_clientsession(self.hass)
        try:
            async with session.get(
                self._base_url(API_WAKE_SCHEDULE),
                timeout=_REQUEST_TIMEOUT,
            ) as response:
                if response.status == 404:
                    self._wake_schedule_supported = False
                    self.wake_schedule = None
                    return
                if response.status != 200:
                    return
                document = await response.json(content_type=None)
        except (aiohttp.ClientError, TimeoutError, asyncio.TimeoutError):
            return
        except Exception:  # noqa: BLE001
            # Test mocks raise when the URL was not registered. A poll of
            # /api/info must still succeed on firmware we have not probed.
            return
        if not isinstance(document, dict):
            return
        self._wake_schedule_supported = True
        self.wake_schedule = document
        self._arm_wake_window(document)
        # This GET only runs after /api/info just succeeded. self.data is still
        # the previous poll until _async_update_data returns, so the caller
        # passes frame_is_awake explicitly.
        await self.async_sync_programmed_wake(frame_is_awake=True)

    async def async_sync_programmed_wake(self, *, frame_is_awake: bool | None = None) -> None:
        """POST this frame's merged Home Assistant schedules, when that is honest.

        No Home Assistant schedule manager yet, or the frame is offline:
        leave whatever the frame already stored. A conflict is surfaced and
        not written. An empty set disables the schedule only if this process
        is the one that turned it on.
        """
        from .wake_schedule import (  # noqa: PLC0415
            contributions_for_entry,
            plan_wake_schedule,
            schedule_matches,
        )

        if self._wake_schedule_supported is not True:
            return
        awake = (
            frame_is_awake
            if frame_is_awake is not None
            else bool(self.data and self.data.get("online"))
        )
        if not awake:
            return
        manager = self.hass.data.get(DOMAIN, {}).get("_schedules")
        if manager is None:
            return
        records = await manager.async_list_schedules()
        claims, note = contributions_for_entry(
            records, self.config_entry.entry_id, self._scene_frames()
        )
        plan = plan_wake_schedule(claims, note=note)
        self.wake_schedule_note = plan.note
        if plan.action == "conflict":
            self.wake_schedule_conflict = plan.conflict
            return
        self.wake_schedule_conflict = None
        if plan.action == "push" and plan.body is not None:
            if schedule_matches(self.wake_schedule, plan.body):
                return
            posted = await self._async_post_wake_schedule(plan.body)
            if posted is not None:
                self._wake_schedule_owned = True
                self.wake_schedule = posted
                self._arm_wake_window(posted)
            return
        if plan.action == "empty" and self._wake_schedule_owned:
            disable = {"enabled": False}
            if schedule_matches(self.wake_schedule, disable):
                self._wake_schedule_owned = False
                return
            posted = await self._async_post_wake_schedule(disable)
            if posted is not None:
                self._wake_schedule_owned = False
                self.wake_schedule = posted
                self._arm_wake_window(posted)

    async def _async_post_wake_schedule(self, body: dict[str, Any]) -> dict[str, Any] | None:
        session = async_get_clientsession(self.hass)
        try:
            async with session.post(
                self._base_url(API_WAKE_SCHEDULE),
                json=body,
                timeout=_REQUEST_TIMEOUT,
            ) as response:
                try:
                    payload = await response.json(content_type=None)
                except Exception:  # noqa: BLE001
                    payload = None
                if response.status != 200 or not isinstance(payload, dict):
                    _LOGGER.warning(
                        "Wake schedule POST to %s returned %s: %s",
                        self.host,
                        response.status,
                        payload,
                    )
                    return None
                return payload
        except (aiohttp.ClientError, TimeoutError, asyncio.TimeoutError) as err:
            _LOGGER.warning("Wake schedule POST to %s failed: %s", self.host, err)
            return None

    def _push_in_flight(self) -> bool:
        task = self._active_push_task
        return self._flushing or (task is not None and not task.done())

    async def _async_probe_frame_online(self) -> bool:
        """GET /api/info by IP. mDNS is late after a scheduled wake."""
        session = async_get_clientsession(self.hass)
        try:
            async with session.get(
                self._base_url(API_INFO),
                timeout=aiohttp.ClientTimeout(total=5),
            ) as response:
                if response.status != 200:
                    return False
                try:
                    payload = await response.json(content_type=None)
                except Exception:  # noqa: BLE001
                    payload = None
                if isinstance(payload, dict):
                    self._window_info = payload
                return True
        except (aiohttp.ClientError, TimeoutError, asyncio.TimeoutError):
            return False

    async def _async_push_pending_for_window(self) -> bool:
        """Push the staged image. Leave it staged when the push fails."""
        pending = self.pending_send
        if pending is None:
            return True
        bin_bytes: bytes | None = self._staged_bin
        if bin_bytes is None and self._pull_bin_path.is_file():
            try:
                bin_bytes = await self.hass.async_add_executor_job(
                    self._pull_bin_path.read_bytes
                )
            except OSError as err:
                _LOGGER.warning("Could not read staged bin for %s: %s", self.host, err)
                bin_bytes = None
        if not bin_bytes:
            _LOGGER.warning(
                "Wake window for %s has a queued send but no staged image", self.host
            )
            return False
        try:
            await self.async_send_image(bin_bytes)
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning(
                "Push during wake window failed for %s: %s — image stays on deck",
                self.host,
                err,
            )
            from .history import EVENT_SEND_FAILED, async_record_history  # noqa: PLC0415

            await async_record_history(
                self.hass,
                entry_id=self.config_entry.entry_id,
                event_type=EVENT_SEND_FAILED,
                coordinator=self,
                delivery="wake_window",
                status="failed",
                image_id=pending.get("image_id"),
                bytes_sent=len(bin_bytes),
                error=str(err),
            )
            return False
        await self.async_clear_pull_bin(delay=0)
        thumb_b64 = pending.get("thumbnail_b64")
        await self.async_set_last_image(
            image_id=pending.get("image_id"),
            thumbnail=base64.b64decode(thumb_b64) if thumb_b64 else None,
        )
        from .history import EVENT_IMAGE_SENT, async_record_history  # noqa: PLC0415

        await async_record_history(
            self.hass,
            entry_id=self.config_entry.entry_id,
            event_type=EVENT_IMAGE_SENT,
            coordinator=self,
            delivery="wake_window",
            status="success",
            image_id=pending.get("image_id"),
            bytes_sent=len(bin_bytes),
        )
        await self._clear_pending_if_current(pending["token"])
        return True

    async def _async_sleep_after_window(self) -> None:
        from .wake_schedule import (  # noqa: PLC0415
            FrameChargingError,
            frame_should_sleep_after_upload,
        )

        keep = None
        if isinstance(self.data, dict):
            keep = self.data.get("keep_awake_actual")
        if not frame_should_sleep_after_upload(self._window_info, keep_awake_actual=keep):
            _LOGGER.info(
                "Leaving %s awake after the wake window (charging or keep-awake)",
                self.host,
            )
            return
        try:
            await self.async_send_command(API_SLEEP)
        except FrameChargingError:
            _LOGGER.info("Frame %s is charging; left awake after the wake window", self.host)
        except aiohttp.ClientError as err:
            _LOGGER.warning("Sleep after wake window failed for %s: %s", self.host, err)

    async def async_run_wake_window(self, scheduled_at: datetime) -> None:
        """Poll until the frame answers, push a staged image, then sleep.

        Nothing is slept before ``scheduled_at``. The frame wakes early to
        sync its clock and then naps until the real time; sleeping during
        that early wake would skip the upload. A failed push leaves the
        frame up and the image on deck.
        """
        if self._wake_window_key:
            self._wake_window_handled = self._wake_window_key
        see_deadline = scheduled_at + _WAKE_SEE
        work_deadline = scheduled_at + _WAKE_WORK
        saw_online = False
        while dt_util.now() < work_deadline:
            if await self._async_probe_frame_online():
                saw_online = True
            now = dt_util.now()
            if saw_online and now >= scheduled_at and not self._push_in_flight():
                if not await self._async_push_pending_for_window():
                    return
                await self._async_sleep_after_window()
                return
            if not saw_online and now >= see_deadline:
                _LOGGER.warning(
                    "Missed the wake window for %s; the image stays on deck",
                    self.host,
                )
                return
            await asyncio.sleep(2)

    # ------------------------------------------------------------------
    # Command helpers called from services / buttons
    # ------------------------------------------------------------------

    async def async_send_command(self, endpoint: str) -> int:
        """POST to the given endpoint and return the HTTP status code.

        A 409 ``charging_cable_connected`` on ``/api/sleep`` is raised as
        ``FrameChargingError``. On the developer firmware that name means
        the battery is charging now, not merely that a cable is plugged in.
        """
        from .wake_schedule import FrameChargingError  # noqa: PLC0415

        session = async_get_clientsession(self.hass)
        try:
            async with session.post(
                self._base_url(endpoint), timeout=_REQUEST_TIMEOUT
            ) as response:
                if response.status == 409 and endpoint == API_SLEEP:
                    try:
                        body = await response.json(content_type=None)
                    except Exception:  # noqa: BLE001
                        body = None
                    if (
                        isinstance(body, dict)
                        and body.get("error") == "charging_cable_connected"
                    ):
                        raise FrameChargingError(
                            "The frame is charging, so it refused to sleep."
                        )
                response.raise_for_status()
                status: int = response.status
                _LOGGER.debug("POST %s → %s", self._base_url(endpoint), status)
                return status
        except aiohttp.ClientError as err:
            _LOGGER.error("Error sending command to %s: %s", self._base_url(endpoint), err)
            raise

    async def async_send_image(self, image_bytes: bytes) -> int:
        """Upload a binary image to the frame."""
        from .frame_types import send_timeout_for_entry  # noqa: PLC0415

        session = async_get_clientsession(self.hass)
        url = self._base_url(API_IMAGE)
        headers = {"Content-Type": "application/octet-stream"}
        # Timeout comes from the panel profile (FrameType.send_timeout_s).
        # ESP32 sequential panels (7.3") write the body then block on the
        # ~30s e-ink redraw BEFORE answering; a short budget expires after
        # the frame already displayed the image and used to requeue a
        # duplicate. See docs/FRAME_PORT.md transport policy.
        send_timeout = aiohttp.ClientTimeout(
            total=send_timeout_for_entry(self.config_entry),
            connect=10.0,
        )
        try:
            async with session.post(
                url,
                data=image_bytes,
                headers=headers,
                timeout=send_timeout,
            ) as response:
                response.raise_for_status()
                status: int = response.status
                _LOGGER.debug(
                    "Uploaded %d bytes to %s → %s", len(image_bytes), url, status
                )
                return status
        except aiohttp.ClientError as err:
            _LOGGER.error("Error uploading image to %s: %s", url, err)
            raise
