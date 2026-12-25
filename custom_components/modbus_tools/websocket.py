"""WebSocket API of the panel. Admins only, and nothing in it writes to a device."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util.ulid import ulid_now

from .buses import BIT_TABLES, TABLES, BusError, list_buses
from .const import CONF_BUSES, DOMAIN
from .core.engine import MAX_ADDRESS, MAX_BITS, MAX_REGISTERS, RangeReader, ScanAborted
from .monitor import watch_key

MAX_READ = 2000

_INT = vol.Coerce(int)
_ADDRESS = vol.All(_INT, vol.Range(min=0, max=MAX_ADDRESS))
_UNIT = vol.All(_INT, vol.Range(min=0, max=255))
_TIMEOUT = vol.All(vol.Coerce(float), vol.Range(min=0.1, max=30))
_BLOCK = vol.All(_INT, vol.Range(min=1, max=MAX_BITS))
_PORT = vol.All(_INT, vol.Range(min=1, max=65535))
_TEXT = vol.All(str, vol.Strip, vol.Length(min=1, max=255))

_NETWORK = {
    vol.Optional("id"): str,
    vol.Required("name"): _TEXT,
    vol.Required("type"): vol.In(("tcp", "udp", "rtuovertcp")),
    vol.Required("host"): _TEXT,
    vol.Required("port"): _PORT,
}
_SERIAL = {
    vol.Optional("id"): str,
    vol.Required("name"): _TEXT,
    vol.Required("type"): "serial",
    vol.Required("device"): _TEXT,
    vol.Required("baudrate"): vol.All(_INT, vol.Range(min=300, max=1_000_000)),
    vol.Required("bytesize"): vol.All(_INT, vol.In((7, 8))),
    vol.Required("parity"): vol.In(("N", "E", "O")),
    vol.Required("stopbits"): vol.All(_INT, vol.In((1, 2))),
    vol.Required("framer"): vol.In(("rtu", "ascii")),
}
BUS_SCHEMA = vol.Any(vol.Schema(_NETWORK), vol.Schema(_SERIAL))


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    for command in (
        ws_buses,
        ws_bus_save,
        ws_bus_delete,
        ws_read,
        ws_identify,
        ws_scan_start,
        ws_scan_stop,
        ws_scan_delete,
        ws_scan_list,
        ws_scan_subscribe,
        ws_monitor,
        ws_monitor_set,
    ):
        websocket_api.async_register_command(hass, command)


def _entry(hass: HomeAssistant) -> Any:
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            return entry
    raise HomeAssistantError("ModbusTools is not loaded")


def _bus_list(hass: HomeAssistant, entry: Any) -> dict[str, Any]:
    return {"buses": [bus.as_dict() for bus in list_buses(hass, entry)]}


def _fail(connection: Any, msg: dict[str, Any], err: Exception) -> None:
    connection.send_error(msg["id"], "modbus_tools", str(err) or type(err).__name__)


def _block(table: str, wanted: int | None) -> int:
    limit = MAX_BITS if table in BIT_TABLES else MAX_REGISTERS
    return min(wanted or limit, limit)


@websocket_api.require_admin
@websocket_api.websocket_command({vol.Required("type"): "modbus_tools/buses"})
@callback
def ws_buses(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        connection.send_result(msg["id"], _bus_list(hass, _entry(hass)))
    except HomeAssistantError as err:
        _fail(connection, msg, err)


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): "modbus_tools/bus_save", vol.Required("bus"): BUS_SCHEMA}
)
@websocket_api.async_response
async def ws_bus_save(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        entry = _entry(hass)
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    bus = dict(msg["bus"])
    bus.setdefault("id", ulid_now())
    buses = [dict(b) for b in entry.options.get(CONF_BUSES, [])]
    for index, old in enumerate(buses):
        if old["id"] == bus["id"]:
            buses[index] = bus
            break
    else:
        buses.append(bus)
    await _store(hass, entry, buses, bus["id"])
    connection.send_result(msg["id"], {"id": f"saved:{bus['id']}", **_bus_list(hass, entry)})


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): "modbus_tools/bus_delete", vol.Required("bus_id"): str}
)
@websocket_api.async_response
async def ws_bus_delete(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        entry = _entry(hass)
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    bus_id = msg["bus_id"].removeprefix("saved:")
    buses = [b for b in entry.options.get(CONF_BUSES, []) if b["id"] != bus_id]
    await _store(hass, entry, buses, bus_id)
    connection.send_result(msg["id"], _bus_list(hass, entry))


async def _store(hass: HomeAssistant, entry: Any, buses: list[dict[str, Any]], bus_id: str) -> None:
    """Save the links and close the changed one, so it opens with its new settings."""
    data = entry.runtime_data
    for job in list(data.scans.jobs.values()):
        if job.config["bus"] == f"saved:{bus_id}":
            await data.scans.async_stop(job.id)
    await data.pool.async_drop(f"saved:{bus_id}")
    hass.config_entries.async_update_entry(entry, options={**entry.options, CONF_BUSES: buses})


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): "modbus_tools/read",
        vol.Required("bus"): str,
        vol.Required("unit"): _UNIT,
        vol.Required("table"): vol.In(TABLES),
        vol.Required("address"): _ADDRESS,
        vol.Required("count"): vol.All(_INT, vol.Range(min=1, max=MAX_READ)),
        vol.Optional("block"): _BLOCK,
        vol.Optional("timeout", default=3.0): _TIMEOUT,
    }
)
@websocket_api.async_response
async def ws_read(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    """Read a range now. Refused blocks are split, so holes show up as holes."""
    end = min(msg["address"] + msg["count"] - 1, MAX_ADDRESS)
    chunks: list[dict[str, Any]] = []
    aborted = None
    try:
        async with _entry(hass).runtime_data.pool.use(msg["bus"]) as session:

            async def read(address: int, count: int) -> list[int]:
                return await session.read(msg["unit"], msg["table"], address, count, msg["timeout"])

            reader = RangeReader(
                read, _block(msg["table"], msg.get("block")), silent_limit=2, log_limit=200
            )
            try:
                async for chunk in reader.walk(msg["address"], end):
                    chunks.append(chunk.as_dict())
                    if chunk.error is not None and not reader.answered:
                        break  # nobody there: do not wait for every address
            except ScanAborted as err:
                aborted = err.failure.as_dict()
    except (HomeAssistantError, BusError) as err:
        _fail(connection, msg, err)
        return
    connection.send_result(
        msg["id"], {"chunks": chunks, "requests": reader.log, "aborted": aborted}
    )


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): "modbus_tools/identify",
        vol.Required("bus"): str,
        vol.Required("unit"): _UNIT,
        vol.Optional("timeout", default=3.0): _TIMEOUT,
    }
)
@websocket_api.async_response
async def ws_identify(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        async with _entry(hass).runtime_data.pool.use(msg["bus"]) as session:
            result = await session.identify(msg["unit"], msg["timeout"])
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): "modbus_tools/scan_start",
        vol.Required("bus"): str,
        vol.Required("kind"): vol.In(("registers", "units")),
        vol.Required("table"): vol.In(TABLES),
        vol.Required("start"): _ADDRESS,
        vol.Required("end"): _ADDRESS,
        vol.Optional("unit", default=1): _UNIT,
        vol.Optional("probe", default=0): _ADDRESS,
        vol.Optional("block"): _BLOCK,
        vol.Optional("pairs", default=False): bool,
        vol.Optional("pause", default=0): vol.All(_INT, vol.Range(min=0, max=10_000)),
        vol.Optional("timeout", default=3.0): _TIMEOUT,
    }
)
@callback
def ws_scan_start(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    config = {k: v for k, v in msg.items() if k not in ("id", "type")}
    config["block"] = _block(config["table"], config.get("block"))
    try:
        if config["end"] < config["start"]:
            raise HomeAssistantError("The end lies before the start")
        if config["kind"] == "units" and config["end"] > 255:
            raise HomeAssistantError("Unit ids end at 255")
        entry = _entry(hass)
        bus = _bus(hass, entry, config["bus"])
        job = entry.runtime_data.scans.start(config, bus.title)
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    connection.send_result(msg["id"], job.summary())


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): "modbus_tools/scan_stop", vol.Required("scan"): str}
)
@websocket_api.async_response
async def ws_scan_stop(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        await _entry(hass).runtime_data.scans.async_stop(msg["scan"])
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    connection.send_result(msg["id"])


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): "modbus_tools/scan_delete", vol.Required("scan"): str}
)
@websocket_api.async_response
async def ws_scan_delete(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        await _entry(hass).runtime_data.scans.async_delete(msg["scan"])
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    connection.send_result(msg["id"])


@websocket_api.require_admin
@websocket_api.websocket_command({vol.Required("type"): "modbus_tools/scan_list"})
@callback
def ws_scan_list(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        jobs = _entry(hass).runtime_data.scans.jobs
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    connection.send_result(msg["id"], {"scans": [job.summary() for job in reversed(jobs.values())]})


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): "modbus_tools/scan_subscribe", vol.Required("scan"): str}
)
@callback
def ws_scan_subscribe(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        job = _entry(hass).runtime_data.scans.jobs.get(msg["scan"])
        if job is None:
            raise HomeAssistantError("This scan no longer exists")
    except HomeAssistantError as err:
        _fail(connection, msg, err)
        return
    connection.send_result(msg["id"])
    connection.subscriptions[msg["id"]] = job.subscribe(
        lambda event: connection.send_message(websocket_api.event_message(msg["id"], event))
    )


def _heard(hass: HomeAssistant, entry: Any, bus_id: str) -> dict[str, Any]:
    """What was heard on a bus; the panel polls this."""
    bus = _bus(hass, entry, bus_id)
    watch = entry.runtime_data.monitor.watches.get(watch_key(bus))
    if watch is None:
        return {"active": False, "heard": None}
    return {"active": watch.active, "heard": watch.recorder.snapshot()}


def _bus(hass: HomeAssistant, entry: Any, bus_id: str) -> Any:
    for bus in list_buses(hass, entry):
        if bus.id == bus_id:
            return bus
    raise BusError("This bus no longer exists")


@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): "modbus_tools/monitor", vol.Required("bus"): str}
)
@callback
def ws_monitor(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    try:
        connection.send_result(msg["id"], _heard(hass, _entry(hass), msg["bus"]))
    except HomeAssistantError as err:
        _fail(connection, msg, err)


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): "modbus_tools/monitor_set",
        vol.Required("bus"): str,
        vol.Required("action"): vol.In(("start", "stop", "clear")),
    }
)
@callback
def ws_monitor_set(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    """Start or stop listening to a bus, or forget what was heard."""
    try:
        entry = _entry(hass)
        monitor = entry.runtime_data.monitor
        bus = _bus(hass, entry, msg["bus"])
        if msg["action"] == "start":
            monitor.start(bus)
        elif msg["action"] == "stop":
            monitor.stop(watch_key(bus))
        else:
            monitor.clear(watch_key(bus))
        connection.send_result(msg["id"], _heard(hass, entry, msg["bus"]))
    except HomeAssistantError as err:
        _fail(connection, msg, err)
