"""HTTP API views for Digital Frames send & delivery history logs.

Endpoints:
    GET    /api/digital_frames/history
        Query params:
            entry_id    (optional) filter to a single frame config entry
            event_type  (optional) image_sent | image_queued | send_failed | ble_wake
            since       (optional) ISO-8601 timestamp or Unix epoch seconds
            until       (optional) ISO-8601 timestamp or Unix epoch seconds
            limit       (optional) max events returned (default 100, max 2000)
        Returns: {events, total, summary}

    DELETE /api/digital_frames/history
        Query params:
            entry_id    (optional) clear only one frame; omit to clear all
        Returns: {success, removed}
"""

from __future__ import annotations

import logging

from aiohttp import web

from homeassistant.components.http import HomeAssistantView

from .history import (
    MAX_EVENTS,
    VALID_EVENT_TYPES,
    get_history_manager,
    parse_timestamp,
)

_LOGGER = logging.getLogger(__name__)


class DigitalFramesHistoryView(HomeAssistantView):
    """Query (GET) or clear (DELETE) frame send/delivery history."""

    url = "/api/digital_frames/history"
    name = "api:digital_frames:history"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = get_history_manager(hass)
        if manager is None:
            return self.json({"events": [], "total": 0, "summary": {}})

        entry_id = request.query.get("entry_id") or None
        event_type = request.query.get("event_type") or None
        if event_type and event_type not in VALID_EVENT_TYPES:
            return self.json_message(
                f"Invalid event_type '{event_type}'; expected one of {sorted(VALID_EVENT_TYPES)}",
                status_code=400,
            )

        since_raw = request.query.get("since")
        since = parse_timestamp(since_raw) if since_raw else None
        if since_raw and since is None:
            return self.json_message(
                f"Invalid 'since' timestamp: {since_raw!r}", status_code=400
            )

        until_raw = request.query.get("until")
        until = parse_timestamp(until_raw) if until_raw else None
        if until_raw and until is None:
            return self.json_message(
                f"Invalid 'until' timestamp: {until_raw!r}", status_code=400
            )

        limit_raw = request.query.get("limit")
        limit = 100
        if limit_raw is not None:
            try:
                limit = int(limit_raw)
            except ValueError:
                return self.json_message(
                    f"Invalid 'limit': {limit_raw!r}", status_code=400
                )
            limit = max(1, min(limit, MAX_EVENTS))

        events, total = manager.query(
            entry_id=entry_id,
            event_type=event_type,
            since=since,
            until=until,
            limit=limit,
        )
        summary = manager.summary(entry_id=entry_id, since=since, until=until)

        return self.json(
            {
                "events": events,
                "total": total,
                "summary": summary,
            }
        )

    async def delete(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = get_history_manager(hass)
        if manager is None:
            return self.json({"success": True, "removed": 0})

        entry_id = request.query.get("entry_id") or None
        try:
            removed = await manager.async_clear(entry_id=entry_id)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to clear history: %s", err)
            return self.json_message(f"Clear failed: {err}", status_code=500)
        return self.json({"success": True, "removed": removed})
