"""HTTP API views for the Fraimic shared image library.

Endpoints:
    GET  /api/digital_frames/library/list                       list images + active backend
                                                            (optional ?album=<name> filter,
                                                            ?sort=uploaded_desc|uploaded_asc|
                                                            name_asc|name_desc -- default
                                                            uploaded_desc, i.e. last uploaded first)
    POST /api/digital_frames/library/upload                      upload one or more originals (multipart
                                                            "image", repeatable) into an album
                                                            (optional "album" / "new_album" fields)
    GET  /api/digital_frames/library/image/{id}                  stream an original; ?thumb=<edge>
                                                            serves a small cached JPEG instead
                                                            (what the panel's grids use)
    POST /api/digital_frames/library/image/{id}/albums           replace an image's album tags
    POST /api/digital_frames/library/send                        send a library image to a frame
    POST /api/digital_frames/library/crop                         save a manual crop rect for one image+resolution
    DELETE /api/digital_frames/library/crop                       clear a saved crop, revert to auto framing
    GET  /api/digital_frames/library/albums                      list albums with photo counts + cover image
    POST /api/digital_frames/library/albums                      rename an album
    DELETE /api/digital_frames/library/albums                     delete an album (untags, doesn't delete photos)
    POST /api/digital_frames/library/albums/{name}/images         add a batch of images to an album (creates it
                                                            if the name isn't in use yet)
    GET  /api/digital_frames/frames                              list frames with their configured width/height
    GET  /api/digital_frames/frame/{entry_id}/thumbnail          last-sent-image preview for sends with no
                                                            Library image_id (send_image service / raw
                                                            upload) -- see DigitalFramesCoordinator.last_thumbnail
    POST /api/digital_frames/frame/poll_orientation               force an immediate accelerometer/gsensor
                                                            re-read for one frame (Frame Information
                                                            modal's Rediscover control)
    GET  /api/digital_frames/library/settings                    current backend name
    POST /api/digital_frames/library/settings                    change backend (validates first;
                                                            used directly by Local + Dropbox)
    POST /api/digital_frames/library/discover                    adopt files added outside Fraimic
                                                            (Dropbox only -- see LibraryBackend.
                                                            supports_discovery)
    GET  /api/digital_frames/library/oauth/google/redirect_uri   the URI to register in Google Cloud Console
    POST /api/digital_frames/library/oauth/google/start          begin the Google consent flow
    GET  /api/digital_frames/library/oauth/google/callback       Google's redirect target (no auth --
                                                            this is a plain browser navigation)
"""

from __future__ import annotations

import hashlib
import html
import logging
from urllib.parse import urlencode

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import (
    CONF_HEIGHT,
    CONF_HOST,
    CONF_ORIENTATION,
    CONF_SIZE,
    CONF_WIDTH,
    DOMAIN,
    ORIENTATION_AUTO,
)
from .frame_types import FRAME_TYPES
from .helpers import (
    device_rotation_for_entry,
    orientation_for_hass_entry,
    origin_for_fraimic_entry,
    render_spec_for_entry,
    render_spec_for_hass_entry,
)
from .http_api import resolve_frame_by_entity

_LOGGER = logging.getLogger(__name__)

_GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
_GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"


def _get_manager(hass):
    """Return the domain LibraryManager (raises if domain setup has not finished)."""
    domain_data = hass.data.get(DOMAIN, {})
    manager = domain_data.get("_library")
    if manager is None:
        raise RuntimeError("Library manager not initialised")
    return manager


def _pending_deck_fields(coordinator) -> dict:
    """Shape pending_send for the frames list / panel on-deck UI."""
    pending = getattr(coordinator, "pending_send", None)
    if not pending:
        return {
            "queued": False,
            "queued_image_id": None,
            "queued_at": None,
        }
    return {
        "queued": True,
        "queued_image_id": pending.get("image_id"),
        "queued_at": pending.get("queued_at"),
    }


_DEFAULT_LIBRARY_SORT = "uploaded_desc"
_LIBRARY_SORT_KEYS = {
    "uploaded_desc": lambda img: img.get("uploaded_at") or 0,
    "uploaded_asc": lambda img: img.get("uploaded_at") or 0,
    "name_asc": lambda img: (img.get("filename") or "").lower(),
    "name_desc": lambda img: (img.get("filename") or "").lower(),
}


class DigitalFramesLibraryListView(HomeAssistantView):
    """List every image currently in the library."""

    url = "/api/digital_frames/library/list"
    name = "api:digital_frames:library:list"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)
        images = await manager.async_list_images()
        album = request.query.get("album")
        if album:
            images = [img for img in images if album in (img.get("albums") or [])]
        sort = request.query.get("sort")
        if sort not in _LIBRARY_SORT_KEYS:
            sort = _DEFAULT_LIBRARY_SORT
        images = sorted(
            images, key=_LIBRARY_SORT_KEYS[sort], reverse=sort.endswith("_desc")
        )
        return self.json(
            {"images": images, "backend": manager.backend_name, "sort": sort}
        )


class DigitalFramesLibraryUploadView(HomeAssistantView):
    """Upload one or more original images into the library, into a single
    target album (new or existing; defaults to the "Images" album).

    Returns as soon as each original is stored -- .bin generation for every
    resolution currently in use across configured frames happens in the
    background (see LibraryManager.async_upload / _schedule_backfill).
    """

    url = "/api/digital_frames/library/upload"
    name = "api:digital_frames:library:upload"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            data = await request.post()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid request body: {err}", status_code=400)

        image_fields = data.getall("image", [])
        if not image_fields:
            return self.json_message("image file is required", status_code=400)

        from .library import DEFAULT_ALBUM  # noqa: PLC0415

        new_album = (data.get("new_album") or "").strip()
        existing_album = (data.get("album") or "").strip()
        target_album = new_album or existing_album
        albums = [DEFAULT_ALBUM] if not target_album or target_album == DEFAULT_ALBUM else [DEFAULT_ALBUM, target_album]

        # Each file is uploaded independently -- one bad file in a multi-file
        # batch shouldn't strand the others (or the ones already persisted
        # earlier in this same loop) in limbo with no way for the caller to
        # know they actually succeeded.
        records = []
        errors = []
        for image_field in image_fields:
            filename = getattr(image_field, "filename", None) or "image"
            try:
                # image_field.file is a spooled temp file -- .read() is
                # blocking I/O and must not run directly on the event loop.
                raw_bytes: bytes = await hass.async_add_executor_job(
                    image_field.file.read  # type: ignore[union-attr]
                )
                if not raw_bytes:
                    raise ValueError("uploaded file is empty")
                records.append(await manager.async_upload(filename, raw_bytes, albums))
            except Exception as err:  # noqa: BLE001
                _LOGGER.error("Library upload failed for '%s': %s", filename, err)
                errors.append({"filename": filename, "message": str(err)})

        return self.json({"success": bool(records), "images": records, "errors": errors})


class DigitalFramesLibraryImageView(HomeAssistantView):
    """Stream a stored original (GET; add ?thumb=<edge> for a small cached
    JPEG -- what the panel's grids use) or remove it (DELETE)."""

    url = "/api/digital_frames/library/image/{image_id}"
    name = "api:digital_frames:library:image"
    requires_auth = True

    # image_ids are immutable (fresh uuid per upload, originals never
    # rewritten), so both the original and its thumbnails can be cached
    # indefinitely -- `private` because it's authenticated content.
    _CACHE_CONTROL = "private, max-age=31536000, immutable"

    async def get(self, request: web.Request, image_id: str) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        thumb = request.query.get("thumb")
        if thumb:
            try:
                edge = max(64, min(1024, int(thumb)))
            except ValueError:
                edge = 480
            try:
                jpeg = await manager.async_get_thumbnail(image_id, edge)
            except Exception as err:  # noqa: BLE001
                # Un-decodable original or backend hiccup -- fall through to
                # streaming the original rather than failing the tile.
                _LOGGER.debug(
                    "Thumbnail for %s failed (%s); serving original", image_id, err
                )
            else:
                return web.Response(
                    body=jpeg,
                    content_type="image/jpeg",
                    headers={"Cache-Control": self._CACHE_CONTROL},
                )

        try:
            raw_bytes, content_type = await manager.async_get_original(image_id)
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Image not found: {err}", status_code=404)
        return web.Response(
            body=raw_bytes,
            content_type=content_type,
            headers={"Cache-Control": self._CACHE_CONTROL},
        )

    async def delete(self, request: web.Request, image_id: str) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)
        try:
            await manager.async_delete(image_id)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to delete library image %s: %s", image_id, err)
            return self.json_message(f"Delete failed: {err}", status_code=500)
        return self.json({"success": True})


class DigitalFramesLibraryImageAlbumsView(HomeAssistantView):
    """Replace the full set of album tags on one library image."""

    url = "/api/digital_frames/library/image/{image_id}/albums"
    name = "api:digital_frames:library:image:albums"
    requires_auth = True

    async def post(self, request: web.Request, image_id: str) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        albums = (body or {}).get("albums")
        if not isinstance(albums, list) or not all(isinstance(a, str) for a in albums):
            return self.json_message("albums must be a list of strings", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            record = await manager.async_set_image_albums(image_id, albums)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=404)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to set albums for %s: %s", image_id, err)
            return self.json_message(f"Failed to set albums: {err}", status_code=500)

        return self.json({"success": True, "image": record})


class DigitalFramesLibraryImageVoiceNameView(HomeAssistantView):
    """Update the voice name on one library image."""

    url = "/api/digital_frames/library/image/{image_id}/voice_name"
    name = "api:digital_frames:library:image:voice_name"
    requires_auth = True

    async def post(self, request: web.Request, image_id: str) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        voice_name = (body or {}).get("voice_name")
        if voice_name is not None and not isinstance(voice_name, str):
            return self.json_message("voice_name must be a string or null", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            record = await manager.async_set_image_voice_name(image_id, voice_name)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=404)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to set voice name for %s: %s", image_id, err)
            return self.json_message(f"Failed to set voice name: {err}", status_code=500)

        return self.json({"success": True, "image": record})


class DigitalFramesLibraryImageTagsView(HomeAssistantView):
    """Update the tags on one library image."""

    url = "/api/digital_frames/library/image/{image_id}/tags"
    name = "api:digital_frames:library:image:tags"
    requires_auth = True

    async def post(self, request: web.Request, image_id: str) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        tags = (body or {}).get("tags")
        if tags is not None and not isinstance(tags, list):
            return self.json_message("tags must be a list of strings or null", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            record = await manager.async_set_image_tags(image_id, tags)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=404)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to set tags for %s: %s", image_id, err)
            return self.json_message(f"Failed to set tags: {err}", status_code=500)

        return self.json({"success": True, "image": record})



class DigitalFramesLibraryImageOrientationLockView(HomeAssistantView):
    """Update the orientation lock on one library image."""

    url = "/api/digital_frames/library/image/{image_id}/orientation_lock"
    name = "api:digital_frames:library:image:orientation_lock"
    requires_auth = True

    async def post(self, request: web.Request, image_id: str) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        lock = (body or {}).get("orientation_lock")
        if not isinstance(lock, str) or lock not in ("unlocked", "portrait", "landscape"):
            return self.json_message("orientation_lock must be one of: unlocked, portrait, landscape", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            record = await manager.async_set_image_orientation_lock(image_id, lock)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=404)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to set orientation lock for %s: %s", image_id, err)
            return self.json_message(f"Failed to set orientation lock: {err}", status_code=500)

        return self.json({"success": True, "image": record})



class DigitalFramesLibrarySendView(HomeAssistantView):
    """Send an existing library image to a frame.

    Reuses a cached .bin for that frame's resolution if one exists; otherwise
    converts on the fly and caches the result for next time.
    """

    url = "/api/digital_frames/library/send"
    name = "api:digital_frames:library:send"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.post()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid request body: {err}", status_code=400)

        entity_id = body.get("entity_id") or None
        entry_id = body.get("entry_id") or None
        image_id = body.get("image_id")

        if not entity_id and not entry_id:
            return self.json_message(
                "entity_id or entry_id is required", status_code=400
            )
        if not image_id:
            return self.json_message("image_id is required", status_code=400)

        # Hidden A/B test switch (open the panel as /fraimic?packer=fast or
        # ?packer=legacy): forces that packing method and bypasses the .bin
        # cache so the same image can be sent to two frames, one per method,
        # and compared on real hardware. See image_converter._process.
        packer = body.get("packer") or None
        if packer is not None and packer not in ("legacy", "fast"):
            return self.json_message(
                "packer must be 'legacy' or 'fast'", status_code=400
            )

        try:
            coordinator, entry = resolve_frame_by_entity(
                hass, entity_id, entry_id=entry_id
            )
        except ValueError as err:
            return self.json_message(str(err), status_code=404)

        spec = render_spec_for_hass_entry(hass, entry)

        if packer is not None:
            _LOGGER.info(
                "Library send with packer override '%s' (bin cache bypassed): "
                "image %s -> %s", packer, image_id, entity_id,
            )

        try:
            from .panel_codec import panel_codec_for_entry  # noqa: PLC0415

            try:
                codec_id = panel_codec_for_entry(entry).id
            except ValueError:
                codec_id = None
            bin_bytes = await manager.async_get_bin_for_send(
                image_id, spec, pack_method=packer, codec_id=codec_id, entry=entry
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Library send conversion failed: %s", err)
            return self.json_message(f"Conversion failed: {err}", status_code=500)

        try:
            send_result = await coordinator.async_send_image_or_queue(
                bin_bytes, image_id=image_id
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.error(
                "Failed to send library image to frame %s: %s", coordinator.host, err
            )
            return self.json_message(f"Failed to send to frame: {err}", status_code=502)

        if send_result["queued"]:
            _LOGGER.info(
                "Frame %s unreachable — library image %s queued for delivery on wake",
                coordinator.host,
                image_id,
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

        result: dict = {"success": True, "queued": False, "bytes_sent": len(bin_bytes)}
        if packer is not None:
            result["packer"] = packer
        return self.json(result)


class DigitalFramesLibraryCropView(HomeAssistantView):
    """Save (POST) or clear (DELETE) a manual crop rectangle for one
    library image at one resolution.

    Saving (or clearing) invalidates that resolution's cached .bin so the
    next send re-converts with the new crop (or reverts to the automatic
    centered cover-crop render).
    """

    url = "/api/digital_frames/library/crop"
    name = "api:digital_frames:library:crop"
    requires_auth = True

    @staticmethod
    def _parse_common(body: dict) -> "tuple[str, int | str, int] | None":
        image_id = (body or {}).get("image_id")
        width = (body or {}).get("width")
        height = (body or {}).get("height")
        if not image_id:
            return None
        if isinstance(width, str) and width in ("portrait", "landscape"):
            if not isinstance(height, int):
                return None
            return image_id, width, height
        if not isinstance(width, int) or not isinstance(height, int):
            return None
        return image_id, width, height

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        parsed = self._parse_common(body)
        if parsed is None:
            return self.json_message(
                "image_id, width, and height are required", status_code=400
            )
        image_id, width, height = parsed

        crop_box = (body or {}).get("crop_box")
        if (
            not isinstance(crop_box, list)
            or len(crop_box) != 4
            or not all(isinstance(v, (int, float)) for v in crop_box)
        ):
            return self.json_message(
                "crop_box must be [x0, y0, x1, y1]", status_code=400
            )

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            record = await manager.async_set_crop(image_id, width, height, crop_box)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=404)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to save crop for %s: %s", image_id, err)
            return self.json_message(f"Failed to save crop: {err}", status_code=500)

        return self.json({"success": True, "image": record})

    async def delete(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        parsed = self._parse_common(body)
        if parsed is None:
            return self.json_message(
                "image_id, width, and height are required", status_code=400
            )
        image_id, width, height = parsed

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            record = await manager.async_clear_crop(image_id, width, height)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=404)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to clear crop for %s: %s", image_id, err)
            return self.json_message(f"Failed to clear crop: {err}", status_code=500)

        return self.json({"success": True, "image": record})


class DigitalFramesLibraryAlbumsView(HomeAssistantView):
    """List, rename, or delete albums.

    Renaming/deleting an album never touches the underlying photos -- it
    only rewrites which album tags they carry.
    """

    url = "/api/digital_frames/library/albums"
    name = "api:digital_frames:library:albums"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)
        albums = await manager.async_list_albums()
        return self.json({"albums": albums})

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        old_name = (body or {}).get("old_name")
        new_name = (body or {}).get("new_name")
        if not old_name or not new_name:
            return self.json_message("old_name and new_name are required", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            count = await manager.async_rename_album(old_name, new_name)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=400)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to rename album '%s': %s", old_name, err)
            return self.json_message(f"Failed to rename album: {err}", status_code=500)

        return self.json({"success": True, "count": count})

    async def delete(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        name = (body or {}).get("name")
        if not name:
            return self.json_message("name is required", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            count = await manager.async_delete_album(name)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=400)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to delete album '%s': %s", name, err)
            return self.json_message(f"Failed to delete album: {err}", status_code=500)

        return self.json({"success": True, "count": count})


class DigitalFramesLibraryAlbumImagesView(HomeAssistantView):
    """Add a batch of existing images to an album in one call. Doubles as
    "create an album" -- a fresh (not-yet-used) name is all that takes."""

    url = "/api/digital_frames/library/albums/{name}/images"
    name = "api:digital_frames:library:albums:images"
    requires_auth = True

    async def post(self, request: web.Request, name: str) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        image_ids = body.get("image_ids") if isinstance(body, dict) else None
        if not isinstance(image_ids, list) or not all(isinstance(i, str) for i in image_ids):
            return self.json_message("image_ids must be a list of strings", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            count = await manager.async_add_images_to_album(image_ids, name)
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=400)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Failed to add images to album '%s': %s", name, err)
            return self.json_message(f"Failed to add images to album: {err}", status_code=500)

        return self.json({"success": True, "count": count})


class DigitalFramesFramesView(HomeAssistantView):
    """List every configured Fraimic frame's entry_id plus its fixed
    width/height, physical size label, origin (official/clone), and host.
    entry.data isn't exposed via the generic config_entries/get WS command
    the panel otherwise uses for discovery, so the crop editor and sidebar
    panel call this directly for data that only lives in entry.data."""

    url = "/api/digital_frames/frames"
    name = "api:digital_frames:frames"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        from homeassistant.helpers import entity_registry as er  # noqa: PLC0415

        registry = er.async_get(hass)
        frames = []
        from .const import (  # noqa: PLC0415
            CONF_DRIVER,
            DRIVER_MEURAL,
            DRIVER_ROKU,
            DRIVER_SAMSUNG,
            MEURAL_SIZE_LABEL,
            ROKU_SIZE_LABEL,
            SAMSUNG_SIZE_LABEL,
            CONF_ORIENTATION,
            CONF_ORIENTATION_FOLLOW_DEVICE,
            ORIENTATION_AUTO,
        )
        from .last_sent import frame_can_resend  # noqa: PLC0415

        for entry in hass.config_entries.async_entries(DOMAIN):
            if entry.data.get("kind") == "scenes_hub":
                continue
            width = entry.data.get(CONF_WIDTH)
            height = entry.data.get(CONF_HEIGHT)
            if isinstance(width, int) and isinstance(height, int):
                frame_type = FRAME_TYPES.get(entry.data.get(CONF_SIZE))
                is_meural = entry.data.get(CONF_DRIVER) == DRIVER_MEURAL or (
                    entry.data.get(CONF_SIZE) == MEURAL_SIZE_LABEL
                )
                is_samsung = entry.data.get(CONF_DRIVER) == DRIVER_SAMSUNG or (
                    entry.data.get(CONF_SIZE) == SAMSUNG_SIZE_LABEL
                )
                is_roku = entry.data.get(CONF_DRIVER) == DRIVER_ROKU or (
                    entry.data.get(CONF_SIZE) == ROKU_SIZE_LABEL
                )
                spec = render_spec_for_hass_entry(hass, entry)
                coordinator = hass.data.get(DOMAIN, {}).get(entry.entry_id)
                # The frame's own entity_ids, resolved server-side so
                # non-admin clients (the Lovelace card) don't need the
                # admin-only entity-registry WS commands the panel uses:
                # battery is the entity_id every send endpoint takes, and
                # the orientation select is what orientation changes target.
                # Meural has no battery sensor — fall back to IP sensor.
                battery_entity_id = None
                orientation_entity_id = None
                ip_entity_id = None
                roku_reachable_entity_id = None
                for reg_entry in er.async_entries_for_config_entry(
                    registry, entry.entry_id
                ):
                    if reg_entry.unique_id == f"{entry.entry_id}_battery":
                        battery_entity_id = reg_entry.entity_id
                    elif reg_entry.unique_id == f"{entry.entry_id}_orientation":
                        orientation_entity_id = reg_entry.entity_id
                    elif reg_entry.unique_id == f"{entry.entry_id}_ip":
                        ip_entity_id = reg_entry.entity_id
                    elif reg_entry.unique_id == f"{entry.entry_id}_roku_reachable":
                        roku_reachable_entity_id = reg_entry.entity_id
                send_entity_id = (
                    battery_entity_id or ip_entity_id or roku_reachable_entity_id
                )
                frames.append(
                    {
                        "entry_id": entry.entry_id,
                        "title": entry.title,
                        # Effective composition dimensions -- what the crop
                        # editor's aspect ratio must match and what crop
                        # rects are keyed by. Reflects the orientation lock.
                        "width": spec.width,
                        "height": spec.height,
                        # Native (frame-reported) panel dimensions.
                        "native_width": width,
                        "native_height": height,
                        "orientation": orientation_for_hass_entry(hass, entry),
                        "orientation_locked": not (
                            entry.options.get(CONF_ORIENTATION_FOLLOW_DEVICE, True)
                            or entry.options.get(CONF_ORIENTATION, ORIENTATION_AUTO) == ORIENTATION_AUTO
                        ),
                        # Live gsensor/accelerometer hang.
                        "device_orientation": (
                            (coordinator.data or {}).get("device_orientation")
                            if coordinator is not None
                            and isinstance(
                                getattr(coordinator, "data", None), dict
                            )
                            else None
                        ),
                        # Firmware-owned mounting rotation (0/90/180/270 CCW) or null.
                        "device_rotation": device_rotation_for_entry(
                            entry,
                            live_data=(
                                coordinator.data
                                if coordinator is not None
                                and isinstance(
                                    getattr(coordinator, "data", None), dict
                                )
                                else None
                            ),
                        ),
                        "size": entry.data.get(CONF_SIZE),
                        "host": entry.data.get(CONF_HOST),
                        "driver": entry.data.get(CONF_DRIVER) or "fraimic",
                        "origin": (
                            "meural"
                            if is_meural
                            else (
                                "samsung"
                                if is_samsung
                                else (
                                    "roku"
                                    if is_roku
                                    else origin_for_fraimic_entry(entry)
                                )
                            )
                        ),
                        "platform": (
                            "Meural Canvas"
                            if is_meural
                            else (
                                "Samsung EM32DX"
                                if is_samsung
                                else (
                                    "Roku TV"
                                    if is_roku
                                    else (frame_type.platform if frame_type else None)
                                )
                            )
                        ),
                        "battery_entity_id": send_entity_id,
                        "orientation_entity_id": orientation_entity_id,
                        # Whether the last poll reached the frame -- what
                        # drives entity availability, exposed here so the
                        # card can show online/offline without registry
                        # access.
                        "online": bool(
                            getattr(coordinator, "last_update_success", False)
                        ),
                        "keep_awake_actual": (
                            (coordinator.data or {}).get("keep_awake_actual")
                            if coordinator is not None
                            and isinstance(
                                getattr(coordinator, "data", None), dict
                            )
                            else None
                        ),
                        "sleep_minutes_actual": (
                            (coordinator.data or {}).get("sleep_minutes_actual")
                            if coordinator is not None
                            and isinstance(
                                getattr(coordinator, "data", None), dict
                            )
                            else None
                        ),
                        # Filled below for Meural after the loop if needed.
                        "meural_cloud_linked": False,
                        # Library image_id of the last Library/Scene send to
                        # this frame -- UI-only preview hint, not persisted
                        # (see DigitalFramesCoordinator.last_image_id). None until
                        # the first send of this HA session, or if the last
                        # send came from the raw-upload card path.
                        "last_image_id": getattr(coordinator, "last_image_id", None),
                        # True when last_image_id is unset but a same-session
                        # send still left a preview to show (send_image
                        # service / raw upload) -- see
                        # DigitalFramesCoordinator.last_thumbnail and
                        # DigitalFramesFrameThumbnailView below.
                        "has_thumbnail": getattr(coordinator, "last_thumbnail", None) is not None,
                        # Full-quality resend is possible (library id or a
                        # saved wire/source payload — not the preview alone).
                        "can_resend": frame_can_resend(hass, coordinator),
                        # On-deck send (frame asleep/unreachable) -- see
                        # DigitalFramesCoordinator.pending_send. queued_image_id
                        # / queued_at let the panel show *what* is waiting,
                        # not only that something is queued.
                        **_pending_deck_fields(coordinator),
                        # Official scheduled wake. next_wake is an ISO time
                        # with the frame's offset; null when the schedule is
                        # off or the firmware has no /api/wake-schedule.
                        # wake_schedule_conflict is set when Home Assistant
                        # schedules cannot be written without lying.
                        "next_wake": getattr(coordinator, "next_wake", None),
                        "wake_schedule_conflict": getattr(
                            coordinator, "wake_schedule_conflict", None
                        ),
                        "wake_schedule_note": getattr(
                            coordinator, "wake_schedule_note", None
                        ),
                    }
                )

        # Shared Meural cloud link status (one account for all Meural frames).
        meural_linked = False
        meural_username = None
        try:
            from .meural_cloud_store import (  # noqa: PLC0415
                async_get_meural_cloud_store,
            )

            cloud_store = await async_get_meural_cloud_store(hass)
            meural_linked = cloud_store.is_linked
            meural_username = cloud_store.username if meural_linked else None
        except Exception:  # noqa: BLE001
            pass

        from .history import get_history_manager  # noqa: PLC0415

        history_mgr = get_history_manager(hass)
        for frame in frames:
            if history_mgr is not None:
                st = history_mgr.get_frame_stats(frame["entry_id"])
                frame["images_sent"] = st.get("images_sent", 0)
                frame["last_sent_at"] = st.get("last_sent_at")
            else:
                frame["images_sent"] = 0
                frame["last_sent_at"] = None
            if frame.get("driver") == "meural" or frame.get("origin") == "meural":
                frame["meural_cloud_linked"] = meural_linked
                frame["meural_cloud_username"] = meural_username

        return self.json(
            {
                "frames": frames,
                "meural_cloud": {
                    "linked": meural_linked,
                    "username": meural_username,
                },
            }
        )


class DigitalFramesFrameThumbnailView(HomeAssistantView):
    """Serve the cached preview PNG (DigitalFramesCoordinator.last_thumbnail) for a
    frame's last-sent image, for send paths that have no Library image_id to
    reuse DigitalFramesLibraryImageView for (the generic send_image service and the
    raw-upload card path). 404 until the first such send this session, or
    whenever the last send instead came from the Library/Scene path (which
    uses last_image_id + DigitalFramesLibraryImageView instead)."""

    url = "/api/digital_frames/frame/{entry_id}/thumbnail"
    name = "api:digital_frames:frame:thumbnail"
    requires_auth = True

    async def get(self, request: web.Request, entry_id: str) -> web.Response:
        hass = request.app["hass"]
        coordinator = hass.data.get(DOMAIN, {}).get(entry_id)
        thumbnail = getattr(coordinator, "last_thumbnail", None) if coordinator else None
        if thumbnail is None:
            return self.json_message("No thumbnail available", status_code=404)
        # Unlike library image_ids this URL's content changes per send, so
        # revalidate with an ETag instead of caching blind.
        etag = f'"{hashlib.md5(thumbnail).hexdigest()}"'
        if request.headers.get("If-None-Match") == etag:
            return web.Response(status=304, headers={"ETag": etag})
        return web.Response(
            body=thumbnail,
            content_type="image/png",
            headers={"ETag": etag, "Cache-Control": "private, no-cache"},
        )


class DigitalFramesLibrarySettingsView(HomeAssistantView):
    """Get/set which storage backend the library uses and AI auto-tagging options."""

    url = "/api/digital_frames/library/settings"
    name = "api:digital_frames:library:settings"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)
        return self.json({
            "backend": manager.backend_name,
            "ai_auto_tagging": manager.ai_auto_tagging,
        })

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            settings = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        if not isinstance(settings, dict):
            return self.json_message("Invalid settings format", status_code=400)

        from .library import LibraryBackendError  # noqa: PLC0415

        # Update backend if requested
        if "backend" in settings:
            try:
                await manager.async_set_backend(settings)
            except LibraryBackendError as err:
                return self.json_message(str(err), status_code=400)
            except Exception as err:  # noqa: BLE001
                _LOGGER.error("Failed to set library backend: %s", err)
                return self.json_message(f"Failed to set backend: {err}", status_code=500)

        # Update AI auto-tagging if requested
        if "ai_auto_tagging" in settings:
            await manager.async_set_ai_auto_tagging(settings["ai_auto_tagging"])

        return self.json({
            "success": True,
            "backend": manager.backend_name,
            "ai_auto_tagging": manager.ai_auto_tagging,
        })


class DigitalFramesLibraryDiscoverView(HomeAssistantView):
    """Adopt files added to the active backend outside of Fraimic (only
    supported by the Dropbox backend today -- see
    LibraryBackend.supports_discovery)."""

    url = "/api/digital_frames/library/discover"
    name = "api:digital_frames:library:discover"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            result = await manager.async_discover()
        except LibraryBackendError as err:
            return self.json_message(str(err), status_code=400)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Library discovery failed: %s", err)
            return self.json_message(f"Discovery failed: {err}", status_code=500)

        return self.json(result)


class DigitalFramesLibraryGoogleRedirectUriView(HomeAssistantView):
    """Tell the panel which redirect URI to register in Google Cloud Console."""

    url = "/api/digital_frames/library/oauth/google/redirect_uri"
    name = "api:digital_frames:library:oauth:google:redirect_uri"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)
        return self.json({"redirect_uri": manager.google_redirect_uri()})


class DigitalFramesLibraryGoogleOAuthStartView(HomeAssistantView):
    """Begin the Google consent flow: stash the client id/secret the user
    just entered, return the URL to open so they can sign in."""

    url = "/api/digital_frames/library/oauth/google/start"
    name = "api:digital_frames:library:oauth:google:start"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON body: {err}", status_code=400)

        client_id = (body or {}).get("client_id", "").strip()
        client_secret = (body or {}).get("client_secret", "").strip()
        if not client_id or not client_secret:
            return self.json_message("client_id and client_secret are required", status_code=400)

        redirect_uri = manager.google_redirect_uri()
        if redirect_uri is None:
            return self.json_message(
                "Set an External URL under Settings > System > Network in "
                "Home Assistant first -- Google needs a stable redirect URL.",
                status_code=400,
            )

        state = manager.create_pending_google_oauth(client_id, client_secret)
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": _GOOGLE_DRIVE_SCOPE,
            "access_type": "offline",
            "prompt": "consent",
            "state": state,
        }
        auth_url = f"{_GOOGLE_AUTH_URL}?{urlencode(params)}"
        return self.json({"auth_url": auth_url, "redirect_uri": redirect_uri})


class DigitalFramesLibraryGoogleOAuthCallbackView(HomeAssistantView):
    """Google redirects the user's browser here after they grant (or deny)
    consent. This is a plain top-level navigation -- no Authorization header
    -- so it must stay unauthenticated. It's protected instead by the
    one-time `state` token minted in the start step above."""

    url = "/api/digital_frames/library/oauth/google/callback"
    name = "api:digital_frames:library:oauth:google:callback"
    requires_auth = False

    async def get(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        manager = _get_manager(hass)

        error = request.query.get("error")
        if error:
            return self._page(f"Google declined: {error}", ok=False)

        code = request.query.get("code")
        state = request.query.get("state")
        if not code or not state:
            return self._page("Missing code or state in Google's response.", ok=False)

        pending = manager.pop_pending_google_oauth(state)
        if pending is None:
            return self._page(
                "This authorization link expired or was already used. Go back to "
                "Home Assistant and click 'Connect Google Drive' again.",
                ok=False,
            )

        redirect_uri = manager.google_redirect_uri()
        session = async_get_clientsession(hass)
        try:
            resp = await session.post(
                _GOOGLE_TOKEN_URL,
                data={
                    "client_id": pending["client_id"],
                    "client_secret": pending["client_secret"],
                    "code": code,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
        except Exception as err:  # noqa: BLE001
            return self._page(f"Couldn't reach Google: {err}", ok=False)

        if resp.status >= 400:
            text = await resp.text()
            return self._page(f"Google token exchange failed: {text[:300]}", ok=False)

        token_data = await resp.json()
        refresh_token = token_data.get("refresh_token")
        if not refresh_token:
            return self._page(
                "Google didn't return a refresh token. This usually means this "
                "Google account already authorized this app before -- remove "
                "Fraimic's access at myaccount.google.com/permissions and try again.",
                ok=False,
            )

        settings = {
            "backend": "google_drive",
            "client_id": pending["client_id"],
            "client_secret": pending["client_secret"],
            "refresh_token": refresh_token,
        }

        from .library import LibraryBackendError  # noqa: PLC0415

        try:
            await manager.async_set_backend(settings)
        except LibraryBackendError as err:
            return self._page(f"Connected to Google, but setup failed: {err}", ok=False)
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("Google Drive setup failed after OAuth: %s", err)
            return self._page(f"Connected to Google, but setup failed: {err}", ok=False)

        return self._page(
            "Google Drive connected! You can close this tab and go back to Home Assistant.",
            ok=True,
        )

    @staticmethod
    def _page(message: str, ok: bool) -> web.Response:
        color = "#15803d" if ok else "#b91c1c"
        page = (
            "<!DOCTYPE html><html><body style=\"font-family:sans-serif;"
            "text-align:center;padding:60px 20px\">"
            f"<h2 style=\"color:{color}\">{html.escape(message)}</h2>"
            "</body></html>"
        )
        return web.Response(text=page, content_type="text/html", status=200 if ok else 400)


class DigitalFramesFrameReloadView(HomeAssistantView):
    """Reload the config entry for a specific frame."""

    url = "/api/digital_frames/frame/reload"
    name = "api:digital_frames:frame:reload"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        try:
            data = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON: {err}", status_code=400)

        entry_id = data.get("entry_id")
        if not entry_id:
            return self.json_message("entry_id is required", status_code=400)

        entry = hass.config_entries.async_get_entry(entry_id)
        if not entry:
            return self.json_message("Frame entry not found", status_code=404)

        result = await hass.config_entries.async_reload(entry_id)
        return self.json({"success": result})


class DigitalFramesFramePollOrientationView(HomeAssistantView):
    """Force an immediate accelerometer/gsensor re-read for one frame.

    Used by the Frame Information modal's "Rediscover" control so a user
    doesn't have to wait for the next scheduled coordinator poll (up to
    scan_interval, default 300s) to see a fresh "Discovered" orientation
    after physically rotating a frame.
    """

    url = "/api/digital_frames/frame/poll_orientation"
    name = "api:digital_frames:frame:poll_orientation"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        try:
            data = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON: {err}", status_code=400)

        entry_id = data.get("entry_id")
        if not entry_id:
            return self.json_message("entry_id is required", status_code=400)

        coordinator = hass.data.get(DOMAIN, {}).get(entry_id)
        if coordinator is None:
            return self.json_message("Frame not found", status_code=404)

        await coordinator.async_request_refresh()
        device_orientation = (
            (coordinator.data or {}).get("device_orientation")
            if isinstance(getattr(coordinator, "data", None), dict)
            else None
        )
        return self.json({"success": True, "device_orientation": device_orientation})


class DigitalFramesMeuralPushAlbumView(HomeAssistantView):
    """Push an HA library album to a Meural as a multi-image cloud gallery.

    POST /api/digital_frames/meural/push_album
    body: { entry_id, album, image_duration_s? }

    Requires a linked Meural cloud account. Full-mirrors the album (upload
    all images, delete previous items tracked for this album on this frame)
    and makes the gallery live so Canvas rotation advances between images.
    """

    url = "/api/digital_frames/meural/push_album"
    name = "api:digital_frames:meural:push_album"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass = request.app["hass"]
        try:
            body = await request.json()
        except Exception as err:  # noqa: BLE001
            return self.json_message(f"Invalid JSON: {err}", status_code=400)

        entry_id = (body.get("entry_id") or "").strip()
        album = (body.get("album") or "").strip()
        if not entry_id or not album:
            return self.json_message(
                "entry_id and album are required", status_code=400
            )

        duration = body.get("image_duration_s", 1800)
        try:
            duration = int(duration)
        except (TypeError, ValueError):
            duration = 1800

        from .const import CONF_DRIVER, DRIVER_MEURAL  # noqa: PLC0415
        from .meural_cloud import MeuralCloudError  # noqa: PLC0415
        from .panel_codec import panel_codec_for_entry  # noqa: PLC0415

        entry = hass.config_entries.async_get_entry(entry_id)
        if entry is None or entry.domain != DOMAIN:
            return self.json_message("Frame not found", status_code=404)
        if entry.data.get(CONF_DRIVER) != DRIVER_MEURAL:
            return self.json_message(
                "Push album is only supported on Meural frames", status_code=400
            )

        coordinator = hass.data.get(DOMAIN, {}).get(entry_id)
        if coordinator is None or not hasattr(coordinator, "async_push_ha_album"):
            return self.json_message(
                "Meural coordinator not loaded for this frame", status_code=404
            )

        manager = _get_manager(hass)
        images = await manager.async_list_images()

        def _img_id(img) -> str | None:
            if isinstance(img, dict):
                return img.get("id") or img.get("image_id")
            return getattr(img, "id", None) or getattr(img, "image_id", None)

        def _img_albums(img) -> list:
            if isinstance(img, dict):
                return img.get("albums") or []
            return list(getattr(img, "albums", None) or [])

        album_ids = [
            _img_id(img)
            for img in images
            if album in _img_albums(img) and _img_id(img)
        ]
        if not album_ids:
            return self.json_message(
                f"Album '{album}' has no images", status_code=400
            )

        try:
            codec_id = panel_codec_for_entry(entry).id
        except ValueError:
            codec_id = "jpeg_q90"
        spec = render_spec_for_hass_entry(hass, entry)

        payloads: list[tuple[bytes, str]] = []
        for image_id in album_ids:
            try:
                wire = await manager.async_get_bin_for_send(
                    image_id, spec, codec_id=codec_id, entry=entry
                )
            except Exception as err:  # noqa: BLE001
                _LOGGER.error(
                    "Meural album push encode failed for %s: %s", image_id, err
                )
                return self.json_message(
                    f"Failed to encode image {image_id}: {err}", status_code=500
                )
            ctype = "image/png" if wire[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg"
            payloads.append((wire, ctype))

        try:
            result = await coordinator.async_push_ha_album(
                album,
                payloads,
                image_duration_s=duration,
            )
        except MeuralCloudError as err:
            return self.json_message(str(err), status_code=502)
        except Exception as err:  # noqa: BLE001
            _LOGGER.exception("Meural push album failed")
            return self.json_message(str(err), status_code=502)

        return self.json(
            {
                "success": True,
                "gallery_id": result.get("gallery_id"),
                "gallery_name": result.get("gallery_name"),
                "item_count": len(result.get("item_ids") or []),
            }
        )
