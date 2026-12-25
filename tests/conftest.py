"""Shared fixtures."""

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.modbus_tools.const import DOMAIN

from .fake_device import FakeDevice, heat_pump


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Load custom_components/ in every test."""
    return


@pytest.fixture
async def device(socket_enabled):
    fake = FakeDevice({1: heat_pump(), 7: {0: 42}})
    await fake.start()
    yield fake
    await fake.stop()


@pytest.fixture
async def tools(hass):
    entry = MockConfigEntry(domain=DOMAIN, title="ModbusTools")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    yield entry
    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


@pytest.fixture
async def ws(hass, tools, hass_ws_client, socket_enabled):
    client = await hass_ws_client(hass)

    async def call(type_, **data):
        await client.send_json_auto_id({"type": f"modbus_tools/{type_}", **data})
        return await client.receive_json()

    call.client = client
    return call
