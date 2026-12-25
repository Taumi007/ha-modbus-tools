"""ModbusTools: look at the raw data on the Modbus links Home Assistant uses."""

from __future__ import annotations

from dataclasses import dataclass

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .buses import SessionPool
from .const import DOMAIN
from .jobs import ScanManager
from .monitor import Monitor
from .panel import async_register_panel, async_remove_panel
from .websocket import async_register_commands

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


@dataclass
class ToolsData:
    pool: SessionPool
    scans: ScanManager
    monitor: Monitor


type ToolsConfigEntry = ConfigEntry[ToolsData]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    async_register_commands(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ToolsConfigEntry) -> bool:
    pool = SessionPool(hass, entry)
    entry.runtime_data = ToolsData(pool, ScanManager(hass, entry, pool), Monitor())
    await async_register_panel(hass)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ToolsConfigEntry) -> bool:
    entry.runtime_data.monitor.stop_all()
    await entry.runtime_data.scans.async_stop_all()
    await entry.runtime_data.pool.async_close()
    async_remove_panel(hass)
    return True
