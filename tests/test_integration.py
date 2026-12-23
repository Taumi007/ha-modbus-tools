"""The integration in Home Assistant, reading a device over a real socket."""

import asyncio

import pytest
from homeassistant.components.modbus import async_get_unit
from homeassistant.components.modbus.const import DATA_MODBUS_HUBS
from homeassistant.components.modbus.modbus import ModbusHub
from homeassistant.components.modbus.schemas import CONFIG_SCHEMA
from modbus_connection import ModbusTcpParams
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.modbus_tools import buses


@pytest.fixture
async def ws(hass, tools, hass_ws_client, socket_enabled):
    client = await hass_ws_client(hass)

    async def call(type_, **data):
        await client.send_json_auto_id({"type": f"modbus_tools/{type_}", **data})
        return await client.receive_json()

    call.client = client
    return call


@pytest.fixture
async def saved(ws, device):
    """The device as a link added in the panel."""
    bus = {"name": "WP", "type": "tcp", "host": "127.0.0.1", "port": device.port}
    return (await ws("bus_save", bus=bus))["result"]["id"]


async def finish(ws, scan):
    """Follow a scan to its end and return snapshot plus deltas."""
    sub = await ws("scan_subscribe", scan=scan)
    events = []
    while True:
        event = (await ws.client.receive_json())["event"]
        events.append(event)
        if event["state"] != "running":
            await ws.client.send_json_auto_id(
                {"type": "unsubscribe_events", "subscription": sub["id"]}
            )
            await ws.client.receive_json()
            return events


def values(chunks):
    return {c["address"] + i: v for c in chunks if "values" in c for i, v in enumerate(c["values"])}


async def test_config_flow(hass):
    result = await hass.config_entries.flow.async_init("modbus_tools", context={"source": "user"})
    assert result["type"] == "form"
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] == "create_entry"


async def test_read(ws, saved):
    r = (await ws("read", bus=saved, unit=1, table="holding", address=98, count=10))["result"]
    assert values(r["chunks"]) == {100: 485, 101: 352, 102: 65493, 103: 1, 104: 0, 105: 2150}
    assert r["chunks"][0]["error"]["code"] == 2
    assert r["requests"][0]["error"]["code"] == 2


async def test_read_coils(ws, saved):
    r = (await ws("read", bus=saved, unit=1, table="coil", address=0, count=16))["result"]
    assert r["chunks"][0]["values"] == [0, 1] * 8


async def test_read_nobody_there(ws, saved, device):
    r = await ws("read", bus=saved, unit=9, table="holding", address=0, count=50, timeout=0.1)
    assert r["result"]["aborted"]["kind"] == "timeout"
    assert not values(r["result"]["chunks"])


async def test_unreachable_host(ws):
    bus = {"name": "x", "type": "tcp", "host": "127.0.0.1", "port": 1}
    bus_id = (await ws("bus_save", bus=bus))["result"]["id"]
    r = await ws("read", bus=bus_id, unit=1, table="holding", address=0, count=1)
    assert r["result"]["chunks"][0]["error"]["kind"] == "connection"


async def test_identify(ws, saved):
    r = (await ws("identify", bus=saved, unit=1))["result"]
    assert r["objects"] == {"0": "Taumi", "1": "WP12"}
    assert r["server_id"]


async def test_scan_registers(ws, saved, device):
    r = await ws(
        "scan_start", bus=saved, kind="registers", unit=1, table="holding", start=0, end=999
    )
    events = await finish(ws, r["result"]["id"])
    assert events[-1]["state"] == "finished"
    assert events[-1]["done"] == 1000
    assert values([c for e in events for c in e["chunks"]]) == device.units[1]
    assert device.connections == 1


async def test_scan_pairs(ws, saved, device):
    device.pairs = {200, 201}
    r = await ws(
        "scan_start", bus=saved, kind="registers", table="holding", start=195, end=205, pairs=True
    )
    events = await finish(ws, r["result"]["id"])
    assert set(values([c for e in events for c in e["chunks"]])) == {200, 201, 202, 203}


async def test_scan_units(ws, saved):
    r = await ws(
        "scan_start", bus=saved, kind="units", table="holding", start=1, end=9, timeout=0.1
    )
    events = await finish(ws, r["result"]["id"])
    found = {u["unit"]: u for e in events for u in e["units"]}
    assert set(found) == {1, 7}
    assert found[1]["error"]["code"] == 2  # a refusal proves the device, too
    assert found[7]["value"] == 42


async def test_scan_stop(ws, saved, device):
    device.silent = set(range(0, 5000))
    r = await ws("scan_start", bus=saved, kind="registers", table="holding", start=0, end=4999)
    scan = r["result"]["id"]
    again = await ws("scan_start", bus=saved, kind="registers", table="holding", start=0, end=9)
    assert not again["success"]
    assert (await ws("scan_stop", scan=scan))["success"]
    assert (await ws("scan_list"))["result"]["scans"][0]["state"] == "stopped"


async def test_shares_the_link_of_another_integration(hass, ws, device):
    """A live link is listed with its users; reading opens no second connection."""
    other = MockConfigEntry(domain="hoval_modbus", title="Hoval")
    other.add_to_hass(hass)
    unit = async_get_unit(hass, other, ModbusTcpParams(host="127.0.0.1", port=device.port), 1)
    assert await unit.read_holding_registers(100, 1) == [485]

    (bus,) = (await ws("buses"))["result"]["buses"]
    assert bus["kind"] == "shared"
    assert bus["users"] == [{"title": "Hoval", "domain": "hoval_modbus", "units": [1]}]

    r = await ws("read", bus=bus["id"], unit=1, table="holding", address=100, count=2)
    assert r["result"]["chunks"][0]["values"] == [485, 352]
    assert device.connections == 1

    # Our timeout must not become the timeout of the integration on the link.
    await ws("read", bus=bus["id"], unit=9, table="holding", address=0, count=1, timeout=0.1)
    assert await unit.read_holding_registers(101, 1) == [352]
    assert unit._conn._timeout == 10
    assert device.connections == 1
    for release in other._on_unload:
        await release()


async def test_yaml_hub(hass, ws, device):
    sensors = [{"name": "x", "address": 100, "slave": 1}]
    config = {"name": "keller", "type": "tcp", "host": "127.0.0.1", "port": device.port}
    (conf,) = CONFIG_SCHEMA({"modbus": [{**config, "sensors": sensors}]})["modbus"]
    # The hub alone: its sensor platform would leave polling timers behind.
    hub = ModbusHub(hass, conf)
    hass.data[DATA_MODBUS_HUBS] = {"keller": hub}
    assert await hub.async_setup()
    async with asyncio.timeout(5):
        await hub.event_connected.wait()

    (bus,) = (await ws("buses"))["result"]["buses"]
    assert (bus["id"], bus["users"][0]["units"]) == ("yaml:keller", [1])
    r = await ws("read", bus=bus["id"], unit=1, table="holding", address=98, count=10)
    assert values(r["result"]["chunks"])[102] == 65493
    assert r["result"]["chunks"][0]["error"]["code"] == 2
    r = await ws("read", bus=bus["id"], unit=1, table="coil", address=0, count=3)
    assert r["result"]["chunks"][0]["values"] == [0, 1, 0]
    await hub.async_close()


async def test_link_is_given_back_when_idle(hass, ws, saved, device, monkeypatch):
    monkeypatch.setattr(buses, "IDLE_SECONDS", 0.05)
    await ws("read", bus=saved, unit=1, table="holding", address=100, count=1)
    assert buses._live_connections(hass)
    await asyncio.sleep(0.2)
    await hass.async_block_till_done()
    assert not buses._live_connections(hass)


async def test_bus_save_and_delete(ws):
    serial = {
        "name": "RS485",
        "type": "serial",
        "device": "/dev/ttyUSB0",
        "baudrate": 19200,
        "bytesize": 8,
        "parity": "E",
        "stopbits": 1,
        "framer": "rtu",
    }
    r = (await ws("bus_save", bus=serial))["result"]
    assert r["buses"][0]["endpoint"] == "/dev/ttyUSB0"
    changed = {**r["buses"][0]["saved"], "name": "Heizraum"}
    r = (await ws("bus_save", bus=changed))["result"]
    assert [b["title"] for b in r["buses"]] == ["Heizraum"]
    r = (await ws("bus_delete", bus_id=r["buses"][0]["id"]))["result"]
    assert r["buses"] == []


async def test_only_reading_functions_reach_the_device(ws, saved, device):
    await ws("read", bus=saved, unit=1, table="input", address=0, count=5)
    r = await ws("scan_start", bus=saved, kind="registers", table="holding", start=0, end=400)
    await finish(ws, r["result"]["id"])
    assert {function for _unit, function, _a, _n in device.requests} <= {1, 2, 3, 4}


async def test_admins_only(ws, hass_admin_user):
    hass_admin_user.groups = []
    assert (await ws("buses"))["error"]["code"] == "unauthorized"
