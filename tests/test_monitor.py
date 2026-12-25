"""Listening to the requests of other integrations, over a real socket."""

import asyncio

import pytest
from homeassistant.components.modbus import async_get_unit
from homeassistant.components.modbus.const import DATA_MODBUS_HUBS
from homeassistant.components.modbus.modbus import ModbusHub
from homeassistant.components.modbus.schemas import CONFIG_SCHEMA
from modbus_connection import ModbusExceptionError, ModbusTcpParams
from modbus_connection.tmodbus import ModbusConnection
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.modbus_tools import monitor

UNIT_CLIENT = ModbusConnection._unit_client
HUB_CALL = ModbusHub.low_level_pb_call


@pytest.fixture
async def unit(hass, tools, device):
    """A unit another integration holds since before anybody listened."""
    other = MockConfigEntry(domain="hoval_modbus", title="Hoval")
    other.add_to_hass(hass)
    unit = async_get_unit(hass, other, ModbusTcpParams(host="127.0.0.1", port=device.port), 1)
    await unit.read_holding_registers(100, 1)
    yield unit
    for release in other._on_unload:
        await release()


@pytest.fixture
async def hub(hass, tools, device):
    config = {"name": "keller", "type": "tcp", "host": "127.0.0.1", "port": device.port}
    sensors = [{"name": "x", "address": 100, "slave": 1}]
    (conf,) = CONFIG_SCHEMA({"modbus": [{**config, "sensors": sensors}]})["modbus"]
    hub = ModbusHub(hass, conf)
    hass.data[DATA_MODBUS_HUBS] = {"keller": hub}
    assert await hub.async_setup()
    async with asyncio.timeout(5):
        await hub.event_connected.wait()
    yield hub
    await hub.async_close()


async def bus_id(ws):
    return (await ws("buses"))["result"]["buses"][0]["id"]


async def test_shared_link(ws, unit, device):
    bus = await bus_id(ws)
    assert (await ws("monitor", bus=bus))["result"] == {"active": False, "heard": None}
    r = await ws("monitor_set", bus=bus, action="start")
    assert r["result"]["active"]

    assert await unit.read_holding_registers(100, 3) == [485, 352, 65493]
    with pytest.raises(ModbusExceptionError):
        await unit.read_holding_registers(50, 2)
    assert await unit.read_coils(0, 3) == [False, True, False]
    await unit.write_register(103, 5)
    await unit.write_registers(104, [6, 7])

    heard = (await ws("monitor", bus=bus))["result"]["heard"]
    assert heard["requests"] == 5
    blocks = {(b["table"], b["kind"], b["address"]): b for b in heard["blocks"]}
    assert blocks["holding", "read", 50]["error"]["code"] == 2
    assert blocks["holding", "write", 103]["written"] == [5]
    assert blocks["holding", "write", 104]["written"] == [6, 7]
    spaces = {s["table"]: s["chunks"] for s in heard["spaces"]}
    assert spaces["coil"] == [{"address": 0, "count": 3, "values": [0, 1, 0]}]
    assert spaces["holding"][-1]["values"] == [485, 352, 65493]
    assert device.units[1][105] == 7
    assert device.connections == 1


async def test_own_requests_are_left_out(ws, unit):
    bus = await bus_id(ws)
    await ws("monitor_set", bus=bus, action="start")
    r = await ws("read", bus=bus, unit=1, table="holding", address=100, count=2)
    assert r["result"]["chunks"][0]["values"] == [485, 352]
    assert (await ws("monitor", bus=bus))["result"]["heard"]["requests"] == 0


async def test_a_link_opened_again_is_still_heard(ws, unit):
    bus = await bus_id(ws)
    await ws("monitor_set", bus=bus, action="start")
    await unit.disconnect()
    await unit.read_holding_registers(100, 1)
    assert (await ws("monitor", bus=bus))["result"]["heard"]["requests"] == 1


async def test_stop_and_clear(ws, unit):
    bus = await bus_id(ws)
    await ws("monitor_set", bus=bus, action="start")
    assert ModbusConnection._unit_client is not UNIT_CLIENT
    await unit.read_holding_registers(100, 1)
    r = (await ws("monitor_set", bus=bus, action="stop"))["result"]
    assert not r["active"]
    assert ModbusConnection._unit_client is UNIT_CLIENT
    await unit.read_holding_registers(100, 1)
    assert (await ws("monitor", bus=bus))["result"]["heard"]["requests"] == 1
    r = (await ws("monitor_set", bus=bus, action="clear"))["result"]
    assert r["heard"] is None


async def test_unloading_puts_everything_back(hass, ws, unit, tools):
    await ws("monitor_set", bus=await bus_id(ws), action="start")
    await hass.config_entries.async_unload(tools.entry_id)
    assert ModbusConnection._unit_client is UNIT_CLIENT
    assert await unit.read_holding_registers(100, 1) == [485]
    await hass.config_entries.async_setup(tools.entry_id)


async def test_a_fault_here_never_reaches_the_integration(ws, unit, monkeypatch):
    def broken(*args):
        raise RuntimeError

    await ws("monitor_set", bus=await bus_id(ws), action="start")
    monkeypatch.setattr(monitor.Recorder, "record", broken)
    assert await unit.read_holding_registers(100, 1) == [485]
    monkeypatch.setattr(monitor.Monitor, "_active", broken)
    assert await unit.read_holding_registers(100, 1) == [485]


async def test_unknown_home_assistant(ws, unit, monkeypatch):
    monkeypatch.delattr(ModbusConnection, "_unit_client")
    r = await ws("monitor_set", bus=await bus_id(ws), action="start")
    assert "version" in r["error"]["message"]


async def test_yaml_hub(ws, hub):
    await ws("monitor_set", bus="yaml:keller", action="start")
    result = await hub.async_pb_call(1, 100, 2, "holding")
    assert result.registers == [485, 352]
    assert await hub.async_pb_call(1, 50, 1, "holding") is None
    await hub.async_pb_call(1, 0, 3, "coil")
    await hub.async_pb_call(1, 103, 9, "write_register")
    await ws("read", bus="yaml:keller", unit=1, table="holding", address=100, count=2)

    heard = (await ws("monitor", bus="yaml:keller"))["result"]["heard"]
    assert heard["requests"] == 4
    blocks = {(b["table"], b["kind"], b["address"]): b for b in heard["blocks"]}
    assert blocks["holding", "read", 50]["error"]["kind"] == "exception"
    assert blocks["holding", "write", 103]["written"] == [9]
    spaces = {s["table"]: s["chunks"] for s in heard["spaces"]}
    assert spaces["coil"][0]["values"] == [0, 1, 0]
    assert spaces["holding"][1]["values"] == [485, 352]
    await ws("monitor_set", bus="yaml:keller", action="stop")
    assert ModbusHub.low_level_pb_call is HUB_CALL
