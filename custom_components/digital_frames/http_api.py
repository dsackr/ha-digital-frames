"""HTTP API views — image uploads to a frame, and the onboarding flag."""

from __future__ import annotations

import logging

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store

from .const import DOMAIN
from .helpers import render_spec_for_hass_entry

_LOGGER = logging.getLogger(__name__)


class DigitalFramesSamsungContentView(HomeAssistantView):
    """Unauthenticated token URL for Samsung MDC content-download pulls.

    The panel fetches PNG without HA cookies; security is the unguessable
    token (staged per send, short TTL). Protocol pattern from fayep/Joyous.
    """

    url = "/api/digital_frames/samsung/{token}/content.png"
    name = "api:digital_frames:samsung:content"
    requires_auth = False

    async def get(self, request: web.Request, token: str) -> web.Response:
        hass = request.app["hass"]
        domain_data = hass.data.get(DOMAIN, {})
        for key, coord in domain_data.items():
            if str(key).startswith("_"):
                continue
            getter = getattr(coord, "get_staged_content", None)
            if not callable(getter):
                continue
            body = getter(token)
            if body is not None:
                return web.Response(
                    body=body,
                    content_type="image/png",
                    headers={"Cache-Control": "no-store"},
                )
        return web.Response(status=404, text="Not found")


class DigitalFramesRokuContentView(HomeAssistantView):
    """Unauthenticated token URL for Roku's `media_player.play_media` fetch.

    Same stage/token pattern as Samsung: the Roku Media Player app fetches
    this URL without HA cookies, so security is the unguessable per-send
    token (short TTL) rather than auth.
    """

    url = "/api/digital_frames/roku/{token}/content.png"
    name = "api:digital_frames:roku:content"
    requires_auth = False

    async def get(self, request: web.Request, token: str) -> web.Response:
        hass = request.app["hass"]
        domain_data = hass.data.get(DOMAIN, {})
        for key, coord in domain_data.items():
            if str(key).startswith("_"):
                continue
            getter = getattr(coord, "get_staged_content", None)
            if not callable(getter):
                continue
            body = getter(token)
            if body is not None:
                return web.Response(
                    body=body,
                    content_type="image/png",
                    headers={"Cache-Control": "no-store"},
                )
        return web.Response(status=404, text="Not found")


class DigitalFramesFramePullBinView(HomeAssistantView):
    """Unauthenticated token URL for Fraimic/clone frame pull-on-wake.

    Battery frames deep-sleep and cannot rely on HA to catch them online and
    POST /api/image. Instead HA stages the packed Spectra .bin and the frame
    GETs this URL each wake (same delivery direction as Fraimic cloud, and
    the same unauthenticated-token pattern as Samsung content-download).
    """

    url = "/api/digital_frames/pull/{token}/image.bin"
    name = "api:digital_frames:pull:bin"
    requires_auth = False

    async def get(self, request: web.Request, token: str) -> web.Response:
        hass = request.app["hass"]
        domain_data = hass.data.get(DOMAIN, {})
        for key, coord in domain_data.items():
            if str(key).startswith("_"):
                continue
            getter = getattr(coord, "get_pull_bin", None)
            if not callable(getter):
                continue
            body = getter(token)
            if body is not None:
                if hasattr(coord, "async_clear_pull_bin"):
                    hass.async_create_task(coord.async_clear_pull_bin(delay=15))
                from .history import EVENT_IMAGE_SENT, async_record_history  # noqa: PLC0415

                pending = getattr(coord, "pending_send", None) or {}
                image_id = pending.get("image_id") or getattr(
                    coord, "last_image_id", None
                )
                hass.async_create_task(
                    async_record_history(
                        hass,
                        entry_id=str(key),
                        event_type=EVENT_IMAGE_SENT,
                        coordinator=coord,
                        delivery="pull",
                        status="success",
                        image_id=image_id,
                        bytes_sent=len(body),
                    )
                )
                return web.Response(
                    body=body,
                    content_type="application/octet-stream",
                    headers={
                        "Cache-Control": "no-store",
                        "Content-Length": str(len(body)),
                    },
                )
        return web.Response(status=404, text="No image staged for this token")

_ONBOARDING_STORE_KEY = f"{DOMAIN}_onboarding"
_ONBOARDING_STORE_VERSION = 1


class DigitalFramesOnboardingView(HomeAssistantView):
    """GET/POST /api/digital_frames/onboarding — the first-run wizard's flag.

    Server-side (an HA Store, not localStorage) so completing or skipping
    the wizard once dismisses it for every admin on every browser, forever.
    """

    url = "/api/digital_frames/onboarding"
    name = "api:digital_frames:onboarding"
    requires_auth = True

    def _store(self, hass) -> Store:
        domain_data = hass.data.setdefault(DOMAIN, {})
        store = domain_data.get("_onboarding_store")
        if store is None:
            store = Store(hass, _ONBOARDING_STORE_VERSION, _ONBOARDING_STORE_KEY)
            domain_data["_onboarding_store"] = store
        return store

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        data = await self._store(hass).async_load() or {}
        return self.json({"complete": bool(data.get("complete"))})

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        # Only admins ever see the wizard (its actions -- config flows,
        # backend switching -- are admin capabilities), so only admins may
        # retire it for the whole install.
        if not request["hass_user"].is_admin:
            return self.json_message("Admin required", status_code=403)
        await self._store(hass).async_save({"complete": True})
        return self.json({"success": True, "complete": True})


def _is_frame_coordinator(obj) -> bool:
    """True for Fraimic / Meural / Samsung coordinators (not domain helpers)."""
    return (
        obj is not None
        and hasattr(obj, "async_send_image_or_queue")
        and hasattr(obj, "host")
    )


_ENTITY_UNIQUE_SUFFIXES = (
    "_battery",
    "_ip",
    "_orientation",
    "_camera",
    "_firmware",
    "_device_orientation",
    "_ambient_light",
    "_free_space",
    "_wifi_rssi",
    "_queued_send",
    "_backlight",
    "_mdc_reachable",
    "_charging",
    "_roku_reachable",
)


def _coordinator_for_entry_id(hass, entry_id: str | None):
    """Return (coordinator, config_entry) or None."""
    if not entry_id:
        return None
    domain_data: dict = hass.data.get(DOMAIN, {})
    coordinator = domain_data.get(entry_id)
    if not _is_frame_coordinator(coordinator):
        return None
    entry = hass.config_entries.async_get_entry(entry_id)
    if entry is None:
        return None
    return coordinator, entry


def resolve_frame_by_entity(
    hass, entity_id: str | None = None, *, entry_id: str | None = None
):
    """Resolve a frame entity_id and/or config entry_id to (coordinator, entry).

    Shared by send/upload HTTP views. Tries, in order:

    1. *entry_id* (preferred — panel always knows it)
    2. *entity_id* if it is itself a config entry id
    3. entity registry ``config_entry_id``
    4. entity ``unique_id`` prefix (``{entry_id}_ip`` / ``_battery`` / …)
    5. device registry identifiers / config_entries

    Raises ValueError with a user-facing message on any resolution failure.
    """
    hit = _coordinator_for_entry_id(hass, entry_id)
    if hit is not None:
        return hit

    if entity_id:
        hit = _coordinator_for_entry_id(hass, entity_id)
        if hit is not None:
            return hit

        ent_reg = er.async_get(hass)
        entity_entry = ent_reg.async_get(entity_id)
        if entity_entry is None:
            raise ValueError(f"Entity '{entity_id}' not found")

        hit = _coordinator_for_entry_id(
            hass, getattr(entity_entry, "config_entry_id", None)
        )
        if hit is not None:
            return hit

        uid = getattr(entity_entry, "unique_id", None) or ""
        for suffix in _ENTITY_UNIQUE_SUFFIXES:
            if uid.endswith(suffix):
                hit = _coordinator_for_entry_id(hass, uid[: -len(suffix)])
                if hit is not None:
                    return hit
                break

        if entity_entry.device_id:
            dev_reg = dr.async_get(hass)
            device_entry = dev_reg.async_get(entity_entry.device_id)
            if device_entry is not None:
                for ident in getattr(device_entry, "identifiers", ()) or ():
                    if (
                        isinstance(ident, (list, tuple))
                        and len(ident) >= 2
                        and ident[0] == DOMAIN
                    ):
                        hit = _coordinator_for_entry_id(hass, ident[1])
                        if hit is not None:
                            return hit
                for eid in device_entry.config_entries:
                    hit = _coordinator_for_entry_id(hass, eid)
                    if hit is not None:
                        return hit

    loaded = sorted(
        k
        for k, v in (hass.data.get(DOMAIN) or {}).items()
        if _is_frame_coordinator(v)
    )
    raise ValueError(
        "No frame coordinator found for this device "
        f"(entity={entity_id!r}, entry_id={entry_id!r}; "
        f"loaded_frames={loaded or 'none'}). "
        "Reload the Fraimic integration if a frame was just added."
    )


class DigitalFramesFrameStatusView(HomeAssistantView):
    """GET /api/digital_frames/frame_status?entity_id=... — resolve any Fraimic
    entity to its frame's on-frame preview info, for the standalone Lovelace
    card (digital-frames-card.js). The sidebar panel resolves this itself via
    admin-only config_entries/device_registry websocket calls, which a card
    on a non-admin's dashboard can't use -- this endpoint does the same
    resolve_frame_by_entity lookup server-side so any authenticated user's
    card can show the current on-frame thumbnail.
    """

    url = "/api/digital_frames/frame_status"
    name = "api:digital_frames:frame_status"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        entity_id = request.query.get("entity_id")
        if not entity_id:
            return self.json_message("entity_id is required", status_code=400)

        try:
            coordinator, entry = resolve_frame_by_entity(hass, entity_id)
        except ValueError as err:
            return self.json_message(str(err), status_code=404)

        pending = coordinator.pending_send
        return self.json(
            {
                "entry_id": entry.entry_id,
                "last_image_id": coordinator.last_image_id,
                "has_thumbnail": coordinator.last_thumbnail is not None,
                "can_resend": _frame_can_resend(hass, coordinator),
                "queued": pending is not None,
                "queued_image_id": (pending or {}).get("image_id"),
                "queued_at": (pending or {}).get("queued_at"),
                "next_wake": getattr(coordinator, "next_wake", None),
                "wake_schedule_conflict": getattr(
                    coordinator, "wake_schedule_conflict", None
                ),
            }
        )


class DigitalFramesSendImageView(HomeAssistantView):
    """Handle POST /api/digital_frames/send_image.

    Accepts a multipart form with:
        entity_id   — any sensor entity belonging to the target Fraimic device
        image       — the image file to convert and send
    """

    url = "/api/digital_frames/send_image"
    name = "api:digital_frames:send_image"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        """Receive an image upload and forward it to the target frame."""
        hass = request.app["hass"]

        try:
            data = await request.post()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid request body: {err}", status_code=400)

        entity_id: str | None = data.get("entity_id")  # type: ignore[assignment]
        entry_id: str | None = data.get("entry_id")  # type: ignore[assignment]
        image_field = data.get("image")

        if not entity_id and not entry_id:
            return self.json_message(
                "entity_id or entry_id is required", status_code=400
            )
        if image_field is None:
            return self.json_message("image file is required", status_code=400)

        # Read raw image bytes from the uploaded file field.
        # image_field.file is a spooled temp file -- .read() is blocking I/O
        # and must not run directly on the event loop (it would stall every
        # other request for the duration of a multi-MB read).
        try:
            raw_bytes: bytes = await hass.async_add_executor_job(
                image_field.file.read  # type: ignore[union-attr]
            )
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Could not read image data: {err}", status_code=400)

        if not raw_bytes:
            return self.json_message("Uploaded file is empty", status_code=400)

        # Resolve entry_id / entity_id → config entry → coordinator.
        try:
            coordinator, entry = resolve_frame_by_entity(
                hass, entity_id, entry_id=entry_id
            )
        except ValueError as err:
            return self.json_message(str(err), status_code=404)

        spec = render_spec_for_hass_entry(hass, entry)

        # PanelCodec seam — Spectra layout or Meural JPEG from entry driver.
        from .panel_codec import (  # noqa: PLC0415
            encode_for_panel_with_preview,
            panel_codec_for_entry,
        )

        try:
            codec_id = panel_codec_for_entry(entry).id
        except ValueError:
            codec_id = None

        try:
            from .info_box import async_maybe_encode_source_with_info_box  # noqa: PLC0415

            filename = getattr(image_field, "filename", None)
            overlaid = await async_maybe_encode_source_with_info_box(
                hass,
                entry,
                raw_bytes,
                spec,
                codec_id,
                filename=filename,
            )
            if overlaid is not None:
                bin_bytes, preview_bytes = overlaid
            else:
                bin_bytes, preview_bytes = await hass.async_add_executor_job(
                    encode_for_panel_with_preview,
                    raw_bytes,
                    spec.width,
                    spec.height,
                    spec.rotation,
                    spec.locked,
                    codec_id,
                )
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Image conversion failed for %s: %s", coordinator.host, err)
            return self.json_message(
                f"Image conversion failed: {err}", status_code=500
            )

        # Upload to the frame, or queue it if the frame is asleep.
        # async_send_image_or_queue already updates the Frames panel's
        # thumbnail hint (last_thumbnail -- this upload has no Library
        # image_id) on success.
        try:
            result = await coordinator.async_send_image_or_queue(
                bin_bytes, thumbnail=preview_bytes, source_bytes=raw_bytes
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.error(
                "Failed to send image to frame %s: %s", coordinator.host, err
            )
            return self.json_message(
                f"Failed to send to frame: {err}", status_code=502
            )

        if result["queued"]:
            _LOGGER.info(
                "Frame %s unreachable — image queued for delivery on wake",
                coordinator.host,
            )
            return self.json(
                {
                    "success": False,
                    "queued": True,
                    "message": (
                        "Frame is asleep — the image is queued and will be "
                        "sent when it wakes up."
                    ),
                }
            )

        _LOGGER.info(
            "Image sent to frame %s (%d raw bytes → %d bin bytes)",
            coordinator.host,
            len(raw_bytes),
            len(bin_bytes),
        )
        return self.json({"success": True, "queued": False, "bytes_sent": len(bin_bytes)})


def _frame_can_resend(hass, coordinator) -> bool:
    from .last_sent import frame_can_resend  # noqa: PLC0415

    return frame_can_resend(hass, coordinator)


class DigitalFramesResendImageView(HomeAssistantView):
    """POST /api/digital_frames/frame/resend — push the frame's last image again.

    Body JSON: ``entry_id`` and/or ``entity_id`` (same resolution as send).
    Library images are re-encoded for the current orientation; direct uploads
    are re-encoded from the saved original. Asleep frames queue like any
    other send. 409 when the frame has nothing full-quality to resend.
    """

    url = "/api/digital_frames/frame/resend"
    name = "api:digital_frames:frame:resend"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001
            body = None
        if not isinstance(body, dict):
            body = {}

        entity_id = body.get("entity_id") or None
        entry_id = body.get("entry_id") or None
        if not entity_id and not entry_id:
            return self.json_message(
                "entity_id or entry_id is required", status_code=400
            )

        try:
            coordinator, _entry = resolve_frame_by_entity(
                hass, entity_id, entry_id=entry_id
            )
        except ValueError as err:
            return self.json_message(str(err), status_code=404)

        from homeassistant.exceptions import HomeAssistantError  # noqa: PLC0415

        from .last_sent import async_resend_last_image  # noqa: PLC0415

        try:
            result = await async_resend_last_image(hass, coordinator)
        except HomeAssistantError as err:
            return self.json_message(str(err), status_code=409)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error(
                "Failed to resend image to frame %s: %s",
                getattr(coordinator, "host", entry_id),
                err,
            )
            return self.json_message(
                f"Failed to resend to frame: {err}", status_code=502
            )

        if result.get("queued"):
            return self.json(
                {
                    "success": False,
                    "queued": True,
                    "message": result.get("message")
                    or (
                        "Frame is asleep — the image is queued and will be "
                        "sent when it wakes up."
                    ),
                    "bytes_sent": result.get("bytes_sent"),
                }
            )
        if result.get("success") is False:
            return self.json_message(
                result.get("message") or "Failed to resend to frame",
                status_code=502,
            )
        return self.json(
            {
                "success": True,
                "queued": False,
                "bytes_sent": result.get("bytes_sent"),
            }
        )


class DigitalFramesOpenApiView(HomeAssistantView):
    """Serve the OpenAPI 3.0 specification for automated API discovery."""

    url = "/api/digital_frames/openapi.json"
    name = "api:digital_frames:openapi"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        """Return the OpenAPI JSON specification."""
        hass = request.app["hass"]
        import os

        pkg_dir = os.path.dirname(__file__)
        candidate_paths = [
            os.path.join(pkg_dir, "..", "..", "docs", "openapi.yaml"),
            os.path.join(hass.config.config_dir, "docs", "openapi.yaml"),
        ]

        spec_data = None
        for path in candidate_paths:
            norm_path = os.path.normpath(path)
            if os.path.exists(norm_path):
                try:
                    import yaml

                    def _load_yaml(p: str):
                        with open(p, "r", encoding="utf-8") as f:
                            return yaml.safe_load(f)

                    spec_data = await hass.async_add_executor_job(_load_yaml, norm_path)
                    if spec_data:
                        break
                except Exception as err:  # noqa: BLE001
                    _LOGGER.warning("Could not parse openapi.yaml at %s: %s", norm_path, err)

        if not spec_data:
            spec_data = {
                "openapi": "3.0.3",
                "info": {
                    "title": "Digital Frames for Home Assistant REST API",
                    "description": "REST HTTP API exposed by Digital Frames custom component under /api/digital_frames/*",
                    "version": "1.0.0",
                },
                "paths": {
                    "/api/digital_frames/frames": {"get": {"summary": "List all configured frames"}},
                    "/api/digital_frames/send_image": {"post": {"summary": "Send raw image directly to a frame"}},
                    "/api/digital_frames/frame/resend": {"post": {"summary": "Resend a frame's last image"}},
                    "/api/digital_frames/library/list": {"get": {"summary": "List library images"}},
                    "/api/digital_frames/library/upload": {"post": {"summary": "Upload image to library"}},
                    "/api/digital_frames/library/send": {"post": {"summary": "Send library image to frame"}},
                    "/api/digital_frames/messages/send": {"post": {"summary": "Render text message and send to frame"}},
                    "/api/digital_frames/scenes": {"get": {"summary": "List wall scenes"}},
                    "/api/digital_frames/skills": {"get": {"summary": "List dynamic skills"}},
                    "/api/digital_frames/schedules": {"get": {"summary": "List display schedules"}},
                    "/api/digital_frames/walls": {"get": {"summary": "List virtual wall layouts"}},
                    "/api/digital_frames/openapi.json": {"get": {"summary": "Get OpenAPI JSON specification"}},
                },
            }

        return self.json(spec_data)

