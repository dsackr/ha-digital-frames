"""Unit tests for default-originating-frame Assist intents and voice endpoints."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from homeassistant.core import Context
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import intent

from custom_components.digital_frames.const import DOMAIN
from custom_components.digital_frames.intent import (
    DigitalFramesGenerateAIImageIntent,
    DigitalFramesSendSkillIntent,
    DigitalFramesShowImageIntent,
)
from custom_components.digital_frames.voice_http import (
    VoiceTokenStore,
    _build_extra_system_prompt,
    _strip_wav_header,
    async_run_frame_voice_audio,
    async_run_frame_voice_text,
)


def _register_frame_device(hass, entry, *, name: str) -> dr.DeviceEntry:
    entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    return dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={(DOMAIN, entry.entry_id)},
        name=name,
    )


async def test_generate_ai_image_defaults_to_originating_frame(hass, make_frame_entry):
    """Omitting 'frame' targets the frame that originated the voice command."""
    e3 = make_frame_entry(host="192.168.1.206", name="Frame 3", entry_id="entry-3")
    e4 = make_frame_entry(host="192.168.1.239", name="Frame 4", entry_id="entry-4")
    _register_frame_device(hass, e3, name="Frame 3")
    dev4 = _register_frame_device(hass, e4, name="Frame 4")

    calls: list[dict] = []

    async def _fake_gen(call):
        calls.append(dict(call.data))

    hass.services.async_register(DOMAIN, "generate_ai_image", _fake_gen)

    handler = DigitalFramesGenerateAIImageIntent()
    intent_obj = intent.Intent(
        hass=hass,
        platform="conversation",
        intent_type=handler.intent_type,
        slots={"prompt": {"value": "a cat with a cigar and a whiskey"}},
        text_input="generate an image of a cat with a cigar and a whiskey",
        context=Context(),
        language="en",
        device_id=dev4.id,
    )
    resp = await handler.async_handle(intent_obj)

    assert resp.response_type == intent.IntentResponseType.ACTION_DONE
    assert calls == [
        {"device_id": dev4.id, "prompt": "a cat with a cigar and a whiskey"}
    ]
    assert "Frame 4" in resp.speech["plain"]["speech"]


async def test_generate_ai_image_explicit_frame_overrides_origin(hass, make_frame_entry):
    """Saying '...and send it to frame 3' from Frame 4 routes to Frame 3."""
    e3 = make_frame_entry(host="192.168.1.206", name="Frame 3", entry_id="entry-3")
    e4 = make_frame_entry(host="192.168.1.239", name="Frame 4", entry_id="entry-4")
    dev3 = _register_frame_device(hass, e3, name="Frame 3")
    dev4 = _register_frame_device(hass, e4, name="Frame 4")

    calls: list[dict] = []

    async def _fake_gen(call):
        calls.append(dict(call.data))

    hass.services.async_register(DOMAIN, "generate_ai_image", _fake_gen)

    handler = DigitalFramesGenerateAIImageIntent()
    intent_obj = intent.Intent(
        hass=hass,
        platform="conversation",
        intent_type=handler.intent_type,
        slots={
            "prompt": {"value": "a cat with a cigar and a whiskey"},
            "frame": {"value": "frame 3"},
        },
        text_input="generate an image of a cat with a cigar and a whiskey and send it to frame 3",
        context=Context(),
        language="en",
        device_id=dev4.id,
    )
    resp = await handler.async_handle(intent_obj)

    assert resp.response_type == intent.IntentResponseType.ACTION_DONE
    assert calls == [
        {"device_id": dev3.id, "prompt": "a cat with a cigar and a whiskey"}
    ]
    assert "Frame 3" in resp.speech["plain"]["speech"]


async def test_generate_ai_image_ambiguous_without_origin_or_frame(hass, make_frame_entry):
    """When multiple frames exist and neither frame nor origin is given, return an error."""
    e3 = make_frame_entry(host="192.168.1.206", name="Frame 3", entry_id="entry-3")
    e4 = make_frame_entry(host="192.168.1.239", name="Frame 4", entry_id="entry-4")
    _register_frame_device(hass, e3, name="Frame 3")
    _register_frame_device(hass, e4, name="Frame 4")

    handler = DigitalFramesGenerateAIImageIntent()
    intent_obj = intent.Intent(
        hass=hass,
        platform="conversation",
        intent_type=handler.intent_type,
        slots={"prompt": {"value": "a sunset"}},
        text_input="generate an image of a sunset",
        context=Context(),
        language="en",
        device_id=None,
    )
    resp = await handler.async_handle(intent_obj)
    assert resp.response_type == intent.IntentResponseType.ERROR
    assert resp.error_code == intent.IntentResponseErrorCode.NO_VALID_TARGETS


async def test_send_skill_defaults_to_originating_frame(hass, make_frame_entry):
    e3 = make_frame_entry(host="192.168.1.206", name="Frame 3", entry_id="entry-3")
    e4 = make_frame_entry(host="192.168.1.239", name="Frame 4", entry_id="entry-4")
    _register_frame_device(hass, e3, name="Frame 3")
    dev4 = _register_frame_device(hass, e4, name="Frame 4")

    skill_mgr = SimpleNamespace(
        skills={"wotd": SimpleNamespace(skill_id="wotd", name="Word of the Day")}
    )
    hass.data.setdefault(DOMAIN, {})["_skills"] = skill_mgr

    calls: list[dict] = []

    async def _fake_skill(call):
        calls.append(dict(call.data))

    hass.services.async_register(DOMAIN, "send_skill", _fake_skill)

    handler = DigitalFramesSendSkillIntent()
    intent_obj = intent.Intent(
        hass=hass,
        platform="conversation",
        intent_type=handler.intent_type,
        slots={"skill": {"value": "word of the day"}},
        text_input="show word of the day",
        context=Context(),
        language="en",
        device_id=dev4.id,
    )
    resp = await handler.async_handle(intent_obj)
    assert resp.response_type == intent.IntentResponseType.ACTION_DONE
    assert calls == [{"device_id": dev4.id, "skill_id": "wotd"}]


async def test_show_image_defaults_to_originating_frame(hass, make_frame_entry):
    e4 = make_frame_entry(host="192.168.1.239", name="Frame 4", entry_id="entry-4")
    dev4 = _register_frame_device(hass, e4, name="Frame 4")

    coord = MagicMock()
    coord.async_send_image_or_queue = AsyncMock()
    lib = MagicMock()
    lib.async_list_images = AsyncMock(
        return_value=[{"image_id": "img1", "filename": "sunset.jpg", "voice_name": "Sunset", "tags": []}]
    )
    lib.async_get_bin_for_send = AsyncMock(return_value=b"\x11" * 16)
    hass.data.setdefault(DOMAIN, {})["_library"] = lib

    handler = DigitalFramesShowImageIntent()
    intent_obj = intent.Intent(
        hass=hass,
        platform="conversation",
        intent_type=handler.intent_type,
        slots={"image_name": {"value": "sunset"}},
        text_input="show sunset",
        context=Context(),
        language="en",
        device_id=dev4.id,
    )
    with patch(
        "custom_components.digital_frames._get_coordinator_by_device_id",
        return_value=(coord, e4.entry_id),
    ):
        resp = await handler.async_handle(intent_obj)

    assert resp.response_type == intent.IntentResponseType.ACTION_DONE
    coord.async_send_image_or_queue.assert_awaited_once_with(b"\x11" * 16, image_id="img1")
    assert "Frame 4" in resp.speech["plain"]["speech"]


def test_strip_wav_header():
    pcm = b"\x01\x02" * 10
    wav = (
        b"RIFF"
        + (36 + len(pcm)).to_bytes(4, "little")
        + b"WAVEfmt "
        + (16).to_bytes(4, "little")
        + b"\x00" * 16
        + b"data"
        + len(pcm).to_bytes(4, "little")
        + pcm
    )
    assert _strip_wav_header(wav) == pcm
    assert _strip_wav_header(pcm) == pcm


async def test_voice_token_store_roundtrip(hass):
    store = VoiceTokenStore(hass)
    tok1 = await store.async_get_or_create_token("entry-4")
    tok2 = await store.async_get_or_create_token("entry-4")
    assert tok1 == tok2
    assert len(tok1) >= 24
    assert await store.async_entry_for_token(tok1) == "entry-4"
    assert await store.async_entry_for_token("wrong-token") is None


async def test_run_frame_voice_text_passes_device_and_prompt(hass, make_frame_entry):
    import sys

    e4 = make_frame_entry(host="192.168.1.239", name="Frame 4", entry_id="entry-4")
    dev4 = _register_frame_device(hass, e4, name="Frame 4")

    fake_pipeline = SimpleNamespace(
        id="pipe-jarvis",
        language="en",
        conversation_language="en",
        conversation_engine="conversation.google_ai_conversation",
    )
    fake_resp = SimpleNamespace(
        speech={"plain": {"speech": "Sure, sending that to Frame 4 now."}},
        response_type=intent.IntentResponseType.ACTION_DONE,
    )
    fake_conv_result = SimpleNamespace(response=fake_resp)
    mock_converse = AsyncMock(return_value=fake_conv_result)

    fake_ap = SimpleNamespace(async_get_pipeline=MagicMock(return_value=fake_pipeline))
    fake_conv = SimpleNamespace(async_converse=mock_converse)

    with patch.dict(
        sys.modules,
        {
            "homeassistant.components.assist_pipeline": fake_ap,
            "homeassistant.components.conversation": fake_conv,
        },
    ):
        res = await async_run_frame_voice_text(
            hass,
            entry_id=e4.entry_id,
            text="generate an image of a cat with a cigar and a whiskey",
        )

    assert res["ok"] is True
    assert res["device_id"] == dev4.id
    assert res["frame"] == "Frame 4"
    assert "Frame 4" in res["speech"]
    kwargs = mock_converse.await_args.kwargs
    assert kwargs["device_id"] == dev4.id
    assert kwargs["extra_system_prompt"] == _build_extra_system_prompt("Frame 4")


async def test_run_frame_voice_audio_streams_pcm_and_collects_events(hass, make_frame_entry):
    import sys

    e4 = make_frame_entry(host="192.168.1.239", name="Frame 4", entry_id="entry-4")
    dev4 = _register_frame_device(hass, e4, name="Frame 4")

    fake_pipeline = SimpleNamespace(
        id="pipe-jarvis",
        language="en",
        stt_language="en-US",
        conversation_language="en",
        conversation_engine="conversation.google_ai_conversation",
    )

    class _FakeStage:
        STT = "stt"
        INTENT = "intent"

    class _FakeEventType:
        STT_END = "stt-end"
        INTENT_END = "intent-end"
        ERROR = "error"

    captured: dict = {}

    async def _fake_pipeline_run(hass, **kwargs):
        captured.update(kwargs)
        chunks = [c async for c in kwargs["stt_stream"]]
        captured["pcm"] = b"".join(chunks)
        cb = kwargs["event_callback"]
        cb(SimpleNamespace(type=_FakeEventType.STT_END, data={"stt_output": {"text": "turn off the kitchen lights"}}))
        cb(
            SimpleNamespace(
                type=_FakeEventType.INTENT_END,
                data={
                    "intent_output": {
                        "response": {
                            "response_type": "action_done",
                            "speech": {"plain": {"speech": "Turned off the kitchen lights"}},
                        }
                    }
                },
            )
        )

    fake_stt = SimpleNamespace(
        SpeechMetadata=lambda **kw: SimpleNamespace(**kw),
        AudioFormats=SimpleNamespace(WAV="wav"),
        AudioCodecs=SimpleNamespace(PCM="pcm"),
        AudioBitRates=SimpleNamespace(BITRATE_16=16),
        AudioSampleRates=SimpleNamespace(SAMPLERATE_16000=16000),
        AudioChannels=SimpleNamespace(CHANNEL_MONO=1),
    )
    fake_ap = SimpleNamespace(
        PipelineEvent=object,
        PipelineEventType=_FakeEventType,
        PipelineStage=_FakeStage,
        async_get_pipeline=MagicMock(return_value=fake_pipeline),
        async_pipeline_from_audio_stream=_fake_pipeline_run,
    )

    pcm = b"\x10\x00" * 160
    with patch.dict(
        sys.modules,
        {
            "homeassistant.components.assist_pipeline": fake_ap,
            "homeassistant.components.stt": fake_stt,
        },
    ):
        res = await async_run_frame_voice_audio(
            hass,
            entry_id=e4.entry_id,
            audio_bytes=pcm,
        )

    assert res["ok"] is True
    assert res["transcript"] == "turn off the kitchen lights"
    assert res["speech"] == "Turned off the kitchen lights"
    assert captured["device_id"] == dev4.id
    assert captured["pcm"] == pcm
    assert "Frame 4" in captured["conversation_extra_system_prompt"]
