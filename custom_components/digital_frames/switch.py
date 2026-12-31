"""Switch platform for the Digital Frames integration.

One entity per frame: an Info Box toggle. Turning it on stamps the same
metadata placard Image of the Day can show (title, date, artist) onto
every image sent to that frame. The value is persisted in the config
entry's options so send paths that work from config entries, not
entities, always see it.

Changing the switch applies to the NEXT image sent -- it does not re-push
whatever is currently on the frame.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.helpers.entity import EntityCategory
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import CONF_INFO_BOX_ENABLED, DEFAULT_INFO_BOX_ENABLED, DOMAIN
from .sensor import frame_device_info

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
    from homeassistant.core import HomeAssistant
    from homeassistant.helpers.device_registry import DeviceInfo
    from homeassistant.helpers.entity_platform import AddEntitiesCallback

    from .coordinator import DigitalFramesCoordinator


async def async_setup_entry(
    hass: "HomeAssistant",
    entry: "ConfigEntry",
    async_add_entities: "AddEntitiesCallback",
) -> None:
    """Set up the per-frame Info Box switch from a config entry."""
    coordinator = hass.data[DOMAIN][entry.entry_id]
    async_add_entities([DigitalFramesInfoBoxSwitch(coordinator, entry)])


class DigitalFramesInfoBoxSwitch(CoordinatorEntity, SwitchEntity):
    """Per-frame Info Box on/off, persisted to the config entry options."""

    _attr_has_entity_name = True
    _attr_name = "Info Box"
    _attr_icon = "mdi:card-text-outline"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(
        self, coordinator: "DigitalFramesCoordinator", entry: "ConfigEntry"
    ) -> None:
        super().__init__(coordinator)
        self._entry = entry
        self._attr_unique_id = f"{entry.entry_id}_info_box"

    @property
    def device_info(self) -> "DeviceInfo":
        return frame_device_info(self.hass, self.coordinator, self._entry)

    @property
    def is_on(self) -> bool:
        return bool(
            self._entry.options.get(CONF_INFO_BOX_ENABLED, DEFAULT_INFO_BOX_ENABLED)
        )

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._async_set_enabled(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._async_set_enabled(False)

    async def _async_set_enabled(self, enabled: bool) -> None:
        self.hass.config_entries.async_update_entry(
            self._entry,
            options={
                **self._entry.options,
                CONF_INFO_BOX_ENABLED: enabled,
            },
        )
        self.async_write_ha_state()
