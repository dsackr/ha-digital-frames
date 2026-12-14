"""Voice-to-Assist HTTP endpoints for Digital Frames.

Allows a frame with a microphone (or a test client) to send recorded 16 kHz
16-bit mono PCM/WAV audio (or a text utterance) to Home Assistant's Assist
pipeline, tagged with the originating frame's ``device_id`` and system-prompt
context so commands like:

- "turn off the kitchen lights" -> handled normally by HA Assist
- "generate an image of a cat with a cigar and a whiskey" -> defaults to the
  originating frame
- "generate an image of a cat with a cigar and a whiskey and send it to frame 3"
  -> targets Frame 3 explicitly
"""

from __future__ import annotations

import logging
import secrets
from collections.abc import AsyncIterator
from typing import Any

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import Context, HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.storage import Store

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

_VOICE_TOKEN_STORE_KEY = f"{DOMAIN}_voice_tokens"
_VOICE_TOKEN_STORE_VERSION = 1
_CHUNK_BYTES = 4096
_MAX_AUDIO_BYTES = 16000 * 2 * 30  # up to 30s of 16kHz 16-bit mono PCM


def _resolve_entry_device(
    hass: HomeAssistant, entry_id: str
) -> tuple[str | None, str]:
    """Return (device_id, display_name) for a Digital Frames config entry."""
    entry = hass.config_entries.async_get_entry(entry_id)
    fallback_name = entry.title if entry is not None else "this frame"

    dev_reg = dr.async_get(hass)
    for device in dev_reg.devices.values():
        if entry_id in device.config_entries and any(
            ident[0] == DOMAIN for ident in device.identifiers
        ):
            name = device.name_by_user or device.name or fallback_name
            return device.id, name
    return None, fallback_name


def _build_extra_system_prompt(frame_name: str) -> str:
    return (
        f"This voice command was spoken to the Digital Frame named '{frame_name}'. "
        f"If the user asks to generate an AI image, show a library photo, or send a "
        f"skill without specifying a different frame, target '{frame_name}' (or omit "
        f"the frame slot). If they explicitly name another frame (for example 'send "
        f"it to frame 3'), target that named frame instead."
    )


def _strip_wav_header(audio_bytes: bytes) -> bytes:
    """Strip a RIFF/WAVE header if present so raw PCM16 frames can be streamed."""
    if len(audio_bytes) >= 44 and audio_bytes[:4] == b"RIFF" and audio_bytes[8:12] == b"WAVE":
        pos = 12
        while pos + 8 <= len(audio_bytes):
            chunk_id = audio_bytes[pos : pos + 4]
            chunk_size = int.from_bytes(audio_bytes[pos + 4 : pos + 8], "little")
            data_start = pos + 8
            if chunk_id == b"data":
                return audio_bytes[data_start : data_start + chunk_size]
            pos = data_start + chunk_size + (chunk_size & 1)
        return audio_bytes[44:]
    return audio_bytes


async def _bytes_chunks(data: bytes) -> AsyncIterator[bytes]:
    for offset in range(0, len(data), _CHUNK_BYTES):
        yield data[offset : offset + _CHUNK_BYTES]


def _pick_pipeline_id(hass: HomeAssistant, requested: str | None) -> str | None:
    """Use requested pipeline_id, else prefer an LLM-backed Assist pipeline if
    the user's default isn't specified, falling back to HA's preferred pipeline."""
    if requested:
        return requested
    return None


async def async_run_frame_voice_audio(
    hass: HomeAssistant,
    *,
    entry_id: str,
    audio_bytes: bytes,
    pipeline_id: str | None = None,
) -> dict[str, Any]:
    """Run raw 16 kHz 16-bit mono WAV/PCM audio through HA's Assist pipeline."""
    from homeassistant.components import stt  # noqa: PLC0415
    from homeassistant.components.assist_pipeline import (  # noqa: PLC0415
        PipelineEvent,
        PipelineEventType,
        PipelineStage,
        async_get_pipeline,
        async_pipeline_from_audio_stream,
    )

    device_id, frame_name = _resolve_entry_device(hass, entry_id)
    pcm = _strip_wav_header(audio_bytes)
    if not pcm:
        return {
            "ok": False,
            "entry_id": entry_id,
            "device_id": device_id,
            "frame": frame_name,
            "transcript": "",
            "speech": "",
            "error": "Empty audio payload",
        }

    chosen_pipeline_id = _pick_pipeline_id(hass, pipeline_id)
    pipeline = async_get_pipeline(hass, pipeline_id=chosen_pipeline_id)
    stt_lang = pipeline.stt_language or pipeline.language or hass.config.language or "en"

    result: dict[str, Any] = {
        "ok": True,
        "entry_id": entry_id,
        "device_id": device_id,
        "frame": frame_name,
        "pipeline_id": pipeline.id,
        "transcript": "",
        "speech": "",
        "error": None,
    }

    def _on_event(event: PipelineEvent) -> None:
        data = event.data or {}
        if event.type == PipelineEventType.STT_END:
            stt_out = data.get("stt_output") or {}
            result["transcript"] = stt_out.get("text", "")
        elif event.type == PipelineEventType.INTENT_END:
            intent_out = data.get("intent_output") or {}
            resp = intent_out.get("response") or {}
            speech = (resp.get("speech") or {}).get("plain") or {}
            result["speech"] = speech.get("speech", "")
            if resp.get("response_type") == "error":
                result["ok"] = False
                result["error"] = result["speech"] or "Intent failed"
        elif event.type == PipelineEventType.ERROR:
            result["ok"] = False
            result["error"] = data.get("message") or data.get("code") or "Pipeline error"

    await async_pipeline_from_audio_stream(
        hass,
        context=Context(),
        event_callback=_on_event,
        stt_metadata=stt.SpeechMetadata(
            language=stt_lang,
            format=stt.AudioFormats.WAV,
            codec=stt.AudioCodecs.PCM,
            bit_rate=stt.AudioBitRates.BITRATE_16,
            sample_rate=stt.AudioSampleRates.SAMPLERATE_16000,
            channel=stt.AudioChannels.CHANNEL_MONO,
        ),
        stt_stream=_bytes_chunks(pcm),
        pipeline_id=pipeline.id,
        device_id=device_id,
        start_stage=PipelineStage.STT,
        end_stage=PipelineStage.INTENT,
        conversation_extra_system_prompt=_build_extra_system_prompt(frame_name),
    )
    return result


async def async_run_frame_voice_text(
    hass: HomeAssistant,
    *,
    entry_id: str,
    text: str,
    pipeline_id: str | None = None,
) -> dict[str, Any]:
    """Run a text utterance through HA's conversation agent with frame context."""
    from homeassistant.components import conversation  # noqa: PLC0415
    from homeassistant.components.assist_pipeline import async_get_pipeline  # noqa: PLC0415

    device_id, frame_name = _resolve_entry_device(hass, entry_id)
    pipeline = async_get_pipeline(hass, pipeline_id=_pick_pipeline_id(hass, pipeline_id))

    conv_result = await conversation.async_converse(
        hass=hass,
        text=text,
        conversation_id=None,
        context=Context(),
        language=pipeline.conversation_language or pipeline.language,
        agent_id=pipeline.conversation_engine,
        device_id=device_id,
        extra_system_prompt=_build_extra_system_prompt(frame_name),
    )
    resp = conv_result.response
    speech_plain = (resp.speech.get("plain") or {}).get("speech", "") if resp.speech else ""
    is_error = str(resp.response_type).lower().endswith("error")
    return {
        "ok": not is_error,
        "entry_id": entry_id,
        "device_id": device_id,
        "frame": frame_name,
        "pipeline_id": pipeline.id,
        "transcript": text,
        "speech": speech_plain,
        "error": speech_plain if is_error else None,
    }


class VoiceTokenStore:
    """Persists per-frame secret voice tokens (entry_id <-> token)."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, str]] = Store(
            hass, _VOICE_TOKEN_STORE_VERSION, _VOICE_TOKEN_STORE_KEY
        )
        self._tokens: dict[str, str] = {}
        self._loaded = False

    async def async_load(self) -> None:
        if self._loaded:
            return
        data = await self._store.async_load()
        if isinstance(data, dict):
            self._tokens = {str(k): str(v) for k, v in data.items()}
        self._loaded = True

    async def async_get_or_create_token(self, entry_id: str) -> str:
        await self.async_load()
        tok = self._tokens.get(entry_id)
        if not tok:
            tok = secrets.token_urlsafe(24)
            self._tokens[entry_id] = tok
            await self._store.async_save(self._tokens)
        return tok

    async def async_entry_for_token(self, token: str) -> str | None:
        await self.async_load()
        for entry_id, tok in self._tokens.items():
            if secrets.compare_digest(tok, token):
                return entry_id
        return None


async def _handle_voice_request(
    request: web.Request, entry_id: str
) -> web.Response:
    hass: HomeAssistant = request.app["hass"]
    entry = hass.config_entries.async_get_entry(entry_id)
    if entry is None or entry.domain != DOMAIN:
        return web.json_response({"ok": False, "error": "Unknown frame entry"}, status=404)

    pipeline_id = request.query.get("pipeline_id") or None
    ctype = (request.content_type or "").lower()

    try:
        if "json" in ctype:
            payload = await request.json()
            text = str(payload.get("text") or "").strip()
            if not text:
                return web.json_response({"ok": False, "error": "Missing text"}, status=400)
            pipeline_id = payload.get("pipeline_id") or pipeline_id
            res = await async_run_frame_voice_text(
                hass, entry_id=entry_id, text=text, pipeline_id=pipeline_id
            )
            return web.json_response(res)

        body = await request.read()
        if not body:
            return web.json_response({"ok": False, "error": "Empty audio body"}, status=400)
        if len(body) > _MAX_AUDIO_BYTES:
            return web.json_response({"ok": False, "error": "Audio exceeds 30s limit"}, status=413)

        res = await async_run_frame_voice_audio(
            hass, entry_id=entry_id, audio_bytes=body, pipeline_id=pipeline_id
        )
        return web.json_response(res)
    except Exception as err:  # noqa: BLE001
        _LOGGER.exception("Digital Frames voice pipeline error for %s: %s", entry_id, err)
        return web.json_response({"ok": False, "error": str(err)}, status=500)


class DigitalFramesVoiceView(HomeAssistantView):
    """Authenticated POST /api/digital_frames/voice?entry_id=..."""

    url = "/api/digital_frames/voice"
    name = "api:digital_frames:voice"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        entry_id = request.query.get("entry_id")
        if not entry_id and "json" in (request.content_type or "").lower():
            try:
                body = await request.json()
                entry_id = body.get("entry_id")
                # Re-dispatch using parsed JSON directly
                hass: HomeAssistant = request.app["hass"]
                if not entry_id:
                    return web.json_response(
                        {"ok": False, "error": "entry_id is required"}, status=400
                    )
                text = str(body.get("text") or "").strip()
                if not text:
                    return web.json_response(
                        {"ok": False, "error": "Missing text"}, status=400
                    )
                res = await async_run_frame_voice_text(
                    hass,
                    entry_id=entry_id,
                    text=text,
                    pipeline_id=body.get("pipeline_id") or request.query.get("pipeline_id"),
                )
                return web.json_response(res)
            except Exception as err:  # noqa: BLE001
                return web.json_response({"ok": False, "error": str(err)}, status=500)

        if not entry_id:
            return web.json_response(
                {"ok": False, "error": "entry_id query parameter is required"}, status=400
            )
        return await _handle_voice_request(request, entry_id)


class DigitalFramesVoiceTokenView(HomeAssistantView):
    """Authenticated GET /api/digital_frames/voice/token?entry_id=..."""

    url = "/api/digital_frames/voice/token"
    name = "api:digital_frames:voice:token"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        entry_id = request.query.get("entry_id")
        if not entry_id:
            return web.json_response({"error": "entry_id is required"}, status=400)
        entry = hass.config_entries.async_get_entry(entry_id)
        if entry is None or entry.domain != DOMAIN:
            return web.json_response({"error": "Unknown frame entry"}, status=404)
        store: VoiceTokenStore = hass.data[DOMAIN]["_voice_tokens"]
        token = await store.async_get_or_create_token(entry_id)
        return web.json_response(
            {
                "entry_id": entry_id,
                "token": token,
                "path": f"/api/digital_frames/voice/{token}",
            }
        )


class DigitalFramesFrameVoiceTokenView(HomeAssistantView):
    """Unauthenticated per-frame token endpoint POST /api/digital_frames/voice/{token}."""

    url = "/api/digital_frames/voice/{token}"
    name = "api:digital_frames:voice:frame_token"
    requires_auth = False

    async def post(self, request: web.Request, token: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        store: VoiceTokenStore = hass.data[DOMAIN]["_voice_tokens"]
        entry_id = await store.async_entry_for_token(token)
        if not entry_id:
            return web.json_response({"ok": False, "error": "Invalid voice token"}, status=404)
        return await _handle_voice_request(request, entry_id)


def async_register_voice_views(hass: HomeAssistant) -> None:
    """Register Digital Frames voice-to-Assist HTTP endpoints."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    if "_voice_tokens" not in domain_data:
        domain_data["_voice_tokens"] = VoiceTokenStore(hass)
    hass.http.register_view(DigitalFramesVoiceView())
    hass.http.register_view(DigitalFramesVoiceTokenView())
    hass.http.register_view(DigitalFramesFrameVoiceTokenView())
