"""Persistent send & delivery history log for Digital Frames.

Tracks every image delivery (immediate push, BLE wake + push, staged pull
completion, wake-window push, Meural/Samsung/Roku sends), queue events,
delivery failures, and BLE wakes across all configured frames.

Stored in HA's ``.storage/digital_frames_history`` via ``Store`` as a bounded
ring buffer (``MAX_EVENTS``) plus per-frame lifetime counters so totals remain
accurate even if older detailed events age out.
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging
import secrets
import time
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

_STORAGE_VERSION = 1
_STORAGE_KEY = f"{DOMAIN}_history"

# Keep the newest 2,000 events on disk (~300-400 KB max) while preserving
# lifetime per-frame counters in `stats`.
MAX_EVENTS = 2000

EVENT_IMAGE_SENT = "image_sent"
EVENT_IMAGE_QUEUED = "image_queued"
EVENT_SEND_FAILED = "send_failed"
EVENT_BLE_WAKE = "ble_wake"

VALID_EVENT_TYPES = frozenset(
    {
        EVENT_IMAGE_SENT,
        EVENT_IMAGE_QUEUED,
        EVENT_SEND_FAILED,
        EVENT_BLE_WAKE,
    }
)

# Home Assistant event bus name fired on confirmed image deliveries so HA's
# native Logbook and automations can react to frame updates.
HA_EVENT_IMAGE_SENT = f"{DOMAIN}_image_sent"


def parse_timestamp(value: str | int | float | None) -> float | None:
    """Parse an ISO-8601 string or numeric epoch timestamp into UTC epoch seconds."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    raw = str(value).strip()
    if not raw:
        return None
    try:
        return float(raw)
    except ValueError:
        pass
    try:
        iso = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        return None


def _battery_from_coordinator(coordinator: Any) -> float | None:
    """Extract battery percentage from a coordinator's latest telemetry, if any."""
    data = getattr(coordinator, "data", None)
    if not isinstance(data, dict):
        return None
    batt = data.get("battery")
    if isinstance(batt, dict):
        pct = batt.get("percent")
        if isinstance(pct, (int, float)):
            return float(pct)
    if isinstance(batt, (int, float)):
        return float(batt)
    return None


def _default_stats_entry(frame_name: str | None = None) -> dict[str, Any]:
    return {
        "frame_name": frame_name,
        "images_sent": 0,
        "images_queued": 0,
        "send_failed": 0,
        "ble_wakes": 0,
        "last_sent_at": None,
        "last_sent_ts": None,
        "last_image_id": None,
        "last_delivery": None,
    }


class SendHistoryManager:
    """Persistent log of frame image deliveries, queues, failures, and wakes."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(
            hass, _STORAGE_VERSION, _STORAGE_KEY
        )
        self._events: list[dict[str, Any]] = []
        self._stats: dict[str, dict[str, Any]] = {}
        self._loaded = False

    async def async_load(self) -> None:
        """Load persisted history events and per-frame lifetime counters."""
        if self._loaded:
            return
        try:
            raw = await self._store.async_load()
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Failed to load digital_frames history store: %s", err)
            raw = None

        if isinstance(raw, dict):
            events = raw.get("events")
            if isinstance(events, list):
                self._events = [e for e in events if isinstance(e, dict)][-MAX_EVENTS:]
            stats = raw.get("stats")
            if isinstance(stats, dict):
                self._stats = {
                    str(k): {**_default_stats_entry(), **v}
                    for k, v in stats.items()
                    if isinstance(v, dict)
                }
        self._loaded = True

    async def _async_save(self) -> None:
        try:
            await self._store.async_save(
                {"events": self._events, "stats": self._stats}
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Failed to save digital_frames history store: %s", err)

    async def async_record(
        self,
        *,
        entry_id: str,
        event_type: str,
        frame_name: str | None = None,
        delivery: str | None = None,
        status: str = "success",
        image_id: str | None = None,
        bytes_sent: int | None = None,
        battery: float | None = None,
        error: str | None = None,
        timestamp: float | None = None,
    ) -> dict[str, Any]:
        """Append one event, update lifetime stats, persist, and emit HA event."""
        if not self._loaded:
            await self.async_load()

        ts = float(timestamp) if timestamp is not None else time.time()
        iso = datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()

        record: dict[str, Any] = {
            "event_id": secrets.token_hex(6),
            "timestamp": iso,
            "ts": ts,
            "entry_id": entry_id,
            "frame_name": frame_name,
            "event_type": event_type,
            "delivery": delivery,
            "status": status,
            "image_id": image_id,
            "bytes_sent": bytes_sent,
            "battery": battery,
            "error": error,
        }

        self._events.append(record)
        if len(self._events) > MAX_EVENTS:
            self._events = self._events[-MAX_EVENTS:]

        st = self._stats.setdefault(entry_id, _default_stats_entry(frame_name))
        if frame_name:
            st["frame_name"] = frame_name

        if event_type == EVENT_IMAGE_SENT and status == "success":
            st["images_sent"] = int(st.get("images_sent", 0)) + 1
            st["last_sent_at"] = iso
            st["last_sent_ts"] = ts
            if image_id is not None:
                st["last_image_id"] = image_id
            if delivery is not None:
                st["last_delivery"] = delivery
        elif event_type == EVENT_IMAGE_QUEUED:
            st["images_queued"] = int(st.get("images_queued", 0)) + 1
        elif event_type == EVENT_SEND_FAILED:
            st["send_failed"] = int(st.get("send_failed", 0)) + 1
        elif event_type == EVENT_BLE_WAKE:
            st["ble_wakes"] = int(st.get("ble_wakes", 0)) + 1

        await self._async_save()

        # Notify HA event bus on confirmed deliveries so Logbook / automations see it.
        if event_type == EVENT_IMAGE_SENT and status == "success":
            try:
                bus = getattr(self.hass, "bus", None)
                if bus is not None:
                    bus.async_fire(
                        HA_EVENT_IMAGE_SENT,
                        {
                            "entry_id": entry_id,
                            "frame_name": frame_name,
                            "image_id": image_id,
                            "delivery": delivery,
                            "bytes_sent": bytes_sent,
                            "battery": battery,
                            "timestamp": iso,
                        },
                    )
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Failed to fire %s bus event: %s", HA_EVENT_IMAGE_SENT, err)

        return record

    def get_frame_stats(self, entry_id: str) -> dict[str, Any]:
        """Return lifetime stats dict for a single frame entry_id."""
        st = self._stats.get(entry_id)
        if st is None:
            return _default_stats_entry()
        return dict(st)

    def query(
        self,
        *,
        entry_id: str | None = None,
        event_type: str | None = None,
        since: float | None = None,
        until: float | None = None,
        limit: int = 100,
    ) -> tuple[list[dict[str, Any]], int]:
        """Return ``(events_newest_first, total_matching)`` matching filters."""
        matched: list[dict[str, Any]] = []
        for ev in self._events:
            if entry_id and ev.get("entry_id") != entry_id:
                continue
            if event_type and ev.get("event_type") != event_type:
                continue
            ev_ts = ev.get("ts")
            if since is not None and (ev_ts is None or ev_ts < since):
                continue
            if until is not None and (ev_ts is None or ev_ts > until):
                continue
            matched.append(ev)

        total = len(matched)
        clamped_limit = max(1, min(int(limit), MAX_EVENTS))
        # Newest first for UI / API consumers.
        newest_first = list(reversed(matched[-clamped_limit:]))
        return newest_first, total

    def summary(
        self,
        *,
        entry_id: str | None = None,
        since: float | None = None,
        until: float | None = None,
    ) -> dict[str, dict[str, Any]]:
        """Return per-frame summary counts.

        When neither ``since`` nor ``until`` is provided, returns lifetime
        counters (which survive event ring-buffer pruning). When a time window
        is supplied, aggregates directly over the matching events.
        """
        if since is None and until is None:
            if entry_id:
                return (
                    {entry_id: dict(self._stats[entry_id])}
                    if entry_id in self._stats
                    else {}
                )
            return {k: dict(v) for k, v in self._stats.items()}

        agg: dict[str, dict[str, Any]] = {}
        for ev in self._events:
            eid = ev.get("entry_id")
            if not eid:
                continue
            if entry_id and eid != entry_id:
                continue
            ev_ts = ev.get("ts")
            if since is not None and (ev_ts is None or ev_ts < since):
                continue
            if until is not None and (ev_ts is None or ev_ts > until):
                continue

            row = agg.setdefault(eid, _default_stats_entry(ev.get("frame_name")))
            if ev.get("frame_name"):
                row["frame_name"] = ev["frame_name"]

            etype = ev.get("event_type")
            if etype == EVENT_IMAGE_SENT and ev.get("status") == "success":
                row["images_sent"] += 1
                row["last_sent_at"] = ev.get("timestamp")
                row["last_sent_ts"] = ev_ts
                if ev.get("image_id") is not None:
                    row["last_image_id"] = ev.get("image_id")
                if ev.get("delivery") is not None:
                    row["last_delivery"] = ev.get("delivery")
            elif etype == EVENT_IMAGE_QUEUED:
                row["images_queued"] += 1
            elif etype == EVENT_SEND_FAILED:
                row["send_failed"] += 1
            elif etype == EVENT_BLE_WAKE:
                row["ble_wakes"] += 1

        return agg

    async def async_clear(self, *, entry_id: str | None = None) -> int:
        """Clear history events and counters (all frames or a single entry_id).

        Returns the number of events removed.
        """
        if not self._loaded:
            await self.async_load()

        if entry_id is None:
            removed = len(self._events)
            self._events = []
            self._stats = {}
        else:
            before = len(self._events)
            self._events = [e for e in self._events if e.get("entry_id") != entry_id]
            removed = before - len(self._events)
            self._stats.pop(entry_id, None)

        await self._async_save()
        return removed


def get_history_manager(hass: HomeAssistant) -> SendHistoryManager | None:
    """Return the active SendHistoryManager, or None if not initialised."""
    domain_data = hass.data.get(DOMAIN)
    if not isinstance(domain_data, dict):
        return None
    mgr = domain_data.get("_history")
    return mgr if isinstance(mgr, SendHistoryManager) else None


async def async_record_history(
    hass: HomeAssistant,
    *,
    entry_id: str,
    event_type: str,
    coordinator: Any = None,
    frame_name: str | None = None,
    delivery: str | None = None,
    status: str = "success",
    image_id: str | None = None,
    bytes_sent: int | None = None,
    battery: float | None = None,
    error: str | None = None,
) -> dict[str, Any] | None:
    """Safe wrapper to record a history event if SendHistoryManager is loaded.

    Never raises into callers — logging telemetry must never break an image
    send or unit test that doesn't initialise the history manager.
    """
    mgr = get_history_manager(hass)
    if mgr is None:
        return None

    if frame_name is None and coordinator is not None:
        cfg_entry = getattr(coordinator, "config_entry", None)
        if cfg_entry is not None:
            frame_name = getattr(cfg_entry, "title", None)
    if battery is None and coordinator is not None:
        battery = _battery_from_coordinator(coordinator)

    try:
        record = await mgr.async_record(
            entry_id=entry_id,
            event_type=event_type,
            frame_name=frame_name,
            delivery=delivery,
            status=status,
            image_id=image_id,
            bytes_sent=bytes_sent,
            battery=battery,
            error=error,
        )
        # Push updated state to coordinator listeners (e.g. Images Sent sensor)
        # without triggering a network poll to a sleeping frame.
        if coordinator is not None and hasattr(coordinator, "async_update_listeners"):
            try:
                coordinator.async_update_listeners()
            except Exception:  # noqa: BLE001
                pass
        return record
    except Exception as err:  # noqa: BLE001
        _LOGGER.debug("Failed to record history event for %s: %s", entry_id, err)
        return None
