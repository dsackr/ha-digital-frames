"""Custom Assist/LLM intents: generate an AI image, or send a skill (Word of
the Day, Joke of the Day, ...), to a named frame in a single voice command.

Registered once at domain setup (not per config entry) via
async_register_intents, so they're available to any LLM-backed conversation
agent (Google Generative AI, OpenAI, etc.) the moment Digital Frames is
installed -- no user-authored script or manual "expose to Assist" step
required.
"""

from __future__ import annotations

import logging
from typing import Any, Callable

import voluptuous as vol

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import intent

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

INTENT_GENERATE_AI_IMAGE = "DigitalFramesGenerateAIImage"
INTENT_SEND_SKILL = "DigitalFramesSendSkill"
INTENT_SHOW_IMAGE = "DigitalFramesShowImage"


def _normalize(name: str) -> str:
    return "".join(ch for ch in name.lower() if ch.isalnum())


def _match_by_name(
    spoken_name: str,
    candidates: list[Any],
    *,
    get_name: Callable[[Any], str],
    kind: str,
) -> Any:
    """Resolve a spoken name against a list of candidates (frame devices,
    skills, ...): exact match first, falling back to a single unambiguous
    substring match (so "office" matches "Office Frame"). Raises
    HomeAssistantError -- listing every candidate's name -- on zero or
    ambiguous (>1) matches.
    """
    if not candidates:
        raise HomeAssistantError(f"No {kind}s are configured")

    target = _normalize(spoken_name)
    named = [(candidate, _normalize(get_name(candidate) or "")) for candidate in candidates]

    exact = [candidate for candidate, name in named if name == target]
    if len(exact) == 1:
        return exact[0]

    partial = [candidate for candidate, name in named if target and target in name]
    if len(partial) == 1:
        return partial[0]

    options = ", ".join(get_name(candidate) or "?" for candidate in candidates)
    if len(partial) > 1:
        raise HomeAssistantError(
            f"'{spoken_name}' matches more than one {kind} ({options}) -- be more specific"
        )
    raise HomeAssistantError(
        f"No {kind} matches '{spoken_name}'. Configured {kind}s: {options}"
    )


def _match_by_tag(spoken_name: str, images: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Find all library images that carry a tag matching the spoken name.
    Matches exact tag first, falling back to substring match."""
    target = _normalize(spoken_name)
    if not target:
        return []

    # Exact tag match
    exact = [img for img in images if any(_normalize(t) == target for t in img.get("tags", []))]
    if exact:
        return exact

    # Substring tag match
    return [img for img in images if any(target in _normalize(t) for t in img.get("tags", []))]


def _get_frame_devices(hass: HomeAssistant) -> list[dr.DeviceEntry]:
    """Return all registered Digital Frames devices."""
    dev_reg = dr.async_get(hass)
    return [
        device
        for device in dev_reg.devices.values()
        if any(identifier[0] == DOMAIN for identifier in device.identifiers)
    ]


def _frame_display_name(device: dr.DeviceEntry) -> str:
    return device.name_by_user or device.name or ""


def _match_frame_device_id(hass: HomeAssistant, frame_name: str) -> str:
    """Resolve a spoken frame name to a Digital Frames device_id.

    Matches against the same device names shown in the "Frame" selector on
    fraimic.generate_ai_image -- exact match first, falling back to a single
    unambiguous substring match (so "office" matches "Office Frame").
    """
    frames = _get_frame_devices(hass)
    device = _match_by_name(
        frame_name,
        frames,
        get_name=_frame_display_name,
        kind="frame",
    )
    return device.id


def _resolve_frame_target(
    hass: HomeAssistant,
    frame_name: str | None,
    origin_device_id: str | None,
) -> tuple[str, str]:
    """Resolve the target frame (device_id, display_name).

    If *frame_name* was spoken (e.g. "and send it to frame 3"), match that
    frame explicitly. Otherwise default to *origin_device_id* (the frame the
    voice command came from), or the sole configured frame if only one exists.
    """
    frames = _get_frame_devices(hass)
    if frame_name and frame_name.strip():
        device = _match_by_name(
            frame_name,
            frames,
            get_name=_frame_display_name,
            kind="frame",
        )
        return device.id, (_frame_display_name(device) or frame_name)

    if origin_device_id:
        for device in frames:
            if device.id == origin_device_id:
                return device.id, (_frame_display_name(device) or "this frame")

    if len(frames) == 1:
        only = frames[0]
        return only.id, (_frame_display_name(only) or "your frame")

    if not frames:
        raise HomeAssistantError("No frames are configured")

    options = ", ".join(_frame_display_name(d) or "?" for d in frames)
    raise HomeAssistantError(
        f"Which frame should I send that to? Configured frames: {options}"
    )


def _match_skill_id(hass: HomeAssistant, skill_name: str) -> str:
    """Resolve a spoken skill name (e.g. "word of the day") to a skill_id."""
    skill_manager = hass.data.get(DOMAIN, {}).get("_skills")
    skills = list(skill_manager.skills.values()) if skill_manager is not None else []
    skill = _match_by_name(skill_name, skills, get_name=lambda s: s.name, kind="skill")
    return skill.skill_id


class DigitalFramesGenerateAIImageIntent(intent.IntentHandler):
    """Generate an image from a text prompt and send it to a named frame."""

    intent_type = INTENT_GENERATE_AI_IMAGE
    description = (
        "Generate an image from a text description and send it to a named "
        "photo frame (Digital Frames)."
    )

    @property
    def slot_schema(self) -> dict:
        return {
            vol.Required(
                "prompt", description="What image to generate"
            ): intent.non_empty_string,
            vol.Optional(
                "frame",
                description=(
                    "Name of the frame to send it to. Omit if the user did not "
                    "specify a frame so it defaults to the originating frame."
                ),
            ): intent.non_empty_string,
        }

    async def async_handle(self, intent_obj: intent.Intent) -> intent.IntentResponse:
        hass = intent_obj.hass
        slots = self.async_validate_slots(intent_obj.slots)
        prompt: str = slots["prompt"]["value"]
        frame_name: str | None = slots.get("frame", {}).get("value")

        response = intent_obj.create_response()

        try:
            device_id, target_name = _resolve_frame_target(
                hass, frame_name, intent_obj.device_id
            )
        except HomeAssistantError as err:
            response.async_set_error(
                intent.IntentResponseErrorCode.NO_VALID_TARGETS, str(err)
            )
            return response

        try:
            await hass.services.async_call(
                DOMAIN,
                "generate_ai_image",
                {"device_id": device_id, "prompt": prompt},
                blocking=True,
            )
        except HomeAssistantError as err:
            _LOGGER.error("generate_ai_image intent failed: %s", err)
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                f"Couldn't generate that image: {err}",
            )
            return response

        response.async_set_speech(f"Sure, sending that to {target_name} now.")
        return response


class DigitalFramesSendSkillIntent(intent.IntentHandler):
    """Send a skill (Word of the Day, Joke of the Day, ...) to a named
    frame -- works even if that skill has never been mapped to that frame
    before, since the skill is rendered fresh at send time."""

    intent_type = INTENT_SEND_SKILL
    description = (
        "Send a Digital Frames skill (like Word of the Day or Joke of the Day) "
        "to a named photo frame."
    )

    @property
    def slot_schema(self) -> dict:
        return {
            vol.Required(
                "skill", description="Name of the skill to send"
            ): intent.non_empty_string,
            vol.Optional(
                "frame",
                description=(
                    "Name of the frame to send it to. Omit if the user did not "
                    "specify a frame so it defaults to the originating frame."
                ),
            ): intent.non_empty_string,
        }

    async def async_handle(self, intent_obj: intent.Intent) -> intent.IntentResponse:
        hass = intent_obj.hass
        slots = self.async_validate_slots(intent_obj.slots)
        skill_name: str = slots["skill"]["value"]
        frame_name: str | None = slots.get("frame", {}).get("value")

        response = intent_obj.create_response()

        try:
            device_id, target_name = _resolve_frame_target(
                hass, frame_name, intent_obj.device_id
            )
            skill_id = _match_skill_id(hass, skill_name)
        except HomeAssistantError as err:
            response.async_set_error(
                intent.IntentResponseErrorCode.NO_VALID_TARGETS, str(err)
            )
            return response

        try:
            await hass.services.async_call(
                DOMAIN,
                "send_skill",
                {"device_id": device_id, "skill_id": skill_id},
                blocking=True,
            )
        except HomeAssistantError as err:
            _LOGGER.error("send_skill intent failed: %s", err)
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                f"Couldn't send {skill_name}: {err}",
            )
            return response

        response.async_set_speech(f"Sure, sending {skill_name} to {target_name} now.")
        return response


class DigitalFramesShowImageIntent(intent.IntentHandler):
    """Show an existing image from the library on a named frame."""

    intent_type = INTENT_SHOW_IMAGE
    description = (
        "Show or display an existing image from the shared image library "
        "by its name or filename on a named photo frame (Digital Frames)."
    )

    @property
    def slot_schema(self) -> dict:
        return {
            vol.Required(
                "image_name", description="Name or filename of the image in the library"
            ): intent.non_empty_string,
            vol.Optional(
                "frame",
                description=(
                    "Name of the frame to send it to. Omit if the user did not "
                    "specify a frame so it defaults to the originating frame."
                ),
            ): intent.non_empty_string,
        }

    async def async_handle(self, intent_obj: intent.Intent) -> intent.IntentResponse:
        hass = intent_obj.hass
        slots = self.async_validate_slots(intent_obj.slots)
        image_name: str = slots["image_name"]["value"]
        frame_name: str | None = slots.get("frame", {}).get("value")

        response = intent_obj.create_response()

        try:
            device_id, target_name = _resolve_frame_target(
                hass, frame_name, intent_obj.device_id
            )
        except HomeAssistantError as err:
            response.async_set_error(
                intent.IntentResponseErrorCode.NO_VALID_TARGETS, str(err)
            )
            return response

        library_manager = hass.data.get(DOMAIN, {}).get("_library")
        if library_manager is None:
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                "Library manager not initialised"
            )
            return response

        images = await library_manager.async_list_images()
        tagged_images = _match_by_tag(image_name, images)
        if tagged_images:
            import random  # noqa: PLC0415
            matched_image = random.choice(tagged_images)
        else:
            try:
                matched_image = _match_by_name(
                    image_name,
                    images,
                    get_name=lambda img: img.get("voice_name") or img["filename"],
                    kind="library image",
                )
            except HomeAssistantError as err:
                response.async_set_error(
                    intent.IntentResponseErrorCode.NO_VALID_TARGETS, str(err)
                )
                return response

        try:
            from . import _get_coordinator_by_device_id  # noqa: PLC0415
            from .helpers import render_spec_for_hass_entry  # noqa: PLC0415

            coordinator, entry_id = _get_coordinator_by_device_id(hass, device_id)
            entry = hass.config_entries.async_get_entry(entry_id)
            if entry is None:
                raise HomeAssistantError(f"Config entry '{entry_id}' not found")

            spec = render_spec_for_hass_entry(hass, entry)
            from .panel_codec import panel_codec_for_entry  # noqa: PLC0415

            try:
                codec_id = panel_codec_for_entry(entry).id
            except ValueError:
                codec_id = None
            bin_bytes = await library_manager.async_get_bin_for_send(
                matched_image["image_id"], spec, codec_id=codec_id, entry=entry
            )
            await coordinator.async_send_image_or_queue(
                bin_bytes, image_id=matched_image["image_id"]
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.error("show_image intent failed: %s", err)
            response.async_set_error(
                intent.IntentResponseErrorCode.FAILED_TO_HANDLE,
                f"Couldn't send image: {err}",
            )
            return response

        response.async_set_speech(
            f"Sure, putting {matched_image.get('voice_name') or matched_image['filename']} on {target_name} now."
        )
        return response


async def async_setup_intents(hass: HomeAssistant) -> None:
    """Register Fraimic's custom Assist intents."""
    intent.async_register(hass, DigitalFramesGenerateAIImageIntent())
    intent.async_register(hass, DigitalFramesSendSkillIntent())
    intent.async_register(hass, DigitalFramesShowImageIntent())
