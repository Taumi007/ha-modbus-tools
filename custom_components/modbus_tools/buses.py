"""The Modbus links Home Assistant has, and reading over them.

Three kinds of bus end up in one list:

- ``shared``: connections integrations hold through ``modbus.async_get_unit``.
  Requests queue behind the lock of that connection.
- ``yaml``: hubs from ``configuration.yaml``. They own a client of their own,
  so requests go through that client and its lock.
- ``saved``: links the user added in the panel. They use the shared
  connections too, so an integration on the same device shares the link.

Only read functions are used anywhere in here.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any

from homeassistant.components.modbus import async_get_temporary_unit
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from modbus_connection import (
    ModbusConnectionError,
    ModbusError,
    ModbusExceptionError,
    ModbusSerialParams,
    ModbusTcpParams,
    ModbusTimeoutError,
    ModbusUdpParams,
)

from .const import CONF_BUSES
from .core.engine import CONNECTION, EXCEPTION, PROTOCOL, TIMEOUT, ReadFailure

_LOGGER = logging.getLogger(__name__)

HOLDING, INPUT, COIL, DISCRETE = "holding", "input", "coil", "discrete"
TABLES = (HOLDING, INPUT, COIL, DISCRETE)
BIT_TABLES = (COIL, DISCRETE)

_UNIT_READS = {
    HOLDING: "read_holding_registers",
    INPUT: "read_input_registers",
    COIL: "read_coils",
    DISCRETE: "read_discrete_inputs",
}
# Call types of the YAML hub, as in homeassistant.components.modbus.const
_HUB_CALLS = {HOLDING: "holding", INPUT: "input", COIL: "coil", DISCRETE: "discrete_input"}

IDLE_SECONDS = 15
"""How long a link stays open after the last request, for the next one."""


OWN_REQUEST: ContextVar[bool] = ContextVar("modbus_tools_own_request", default=False)
"""Set around our own requests, so that listening leaves them out."""


class BusError(HomeAssistantError):
    """The bus cannot be used; the message is shown in the panel."""


@dataclass
class Bus:
    """One link in the list."""

    id: str
    kind: str
    title: str
    endpoint: tuple[Any, ...]
    connected: bool = False
    users: list[dict[str, Any]] = field(default_factory=list)
    saved: dict[str, Any] | None = None
    params: Any = None
    hub: Any = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "title": self.title,
            "endpoint": endpoint_text(self.endpoint),
            "connected": self.connected,
            "users": self.users,
            "saved": self.saved,
        }


def endpoint_text(endpoint: tuple[Any, ...]) -> str:
    if endpoint[0] == "serial":
        return str(endpoint[1])
    return f"{endpoint[0]}://{endpoint[1]}:{endpoint[2]}"


def params_from_saved(bus: dict[str, Any]) -> Any:
    """Connection parameters of a link added in the panel."""
    kind = bus["type"]
    if kind == "tcp":
        return ModbusTcpParams(host=bus["host"], port=bus["port"])
    if kind == "udp":
        return ModbusUdpParams(host=bus["host"], port=bus["port"])
    if kind == "rtuovertcp":
        # Same form as the modbus integration builds, so the link is shared.
        host = f"[{bus['host']}]" if ":" in bus["host"] else bus["host"]
        return ModbusSerialParams(
            device=f"socket://{host.lower()}:{bus['port']}", framer="rtu", baudrate=115200
        )
    return ModbusSerialParams(
        device=bus["device"],
        baudrate=bus.get("baudrate", 9600),
        bytesize=bus.get("bytesize", 8),
        parity=bus.get("parity", "N"),
        stopbits=bus.get("stopbits", 1),
        framer=bus.get("framer", "rtu"),
    )


@callback
def _live_connections(hass: HomeAssistant) -> dict[tuple[Any, ...], Any]:
    """The shared connections with their parameters.

    The modbus integration publishes endpoints and users only. Joining a link
    needs its exact parameters (a serial port's line settings), so they are
    read from its registry.
    """
    from homeassistant.components.modbus import connection

    return hass.data.get(getattr(connection, "DATA_MODBUS_CONNECTIONS", None), {})


@callback
def _yaml_hubs(hass: HomeAssistant) -> dict[str, Any]:
    from homeassistant.components.modbus import const

    return hass.data.get(getattr(const, "DATA_MODBUS_HUBS", None), {})


@callback
def list_buses(hass: HomeAssistant, entry: ConfigEntry) -> list[Bus]:
    """Every link that can be read, live ones first."""
    buses: dict[tuple[Any, ...], Bus] = {}
    for endpoint, shared in _live_connections(hass).items():
        users = []
        for entry_id, units in shared.units.items():
            user = hass.config_entries.async_get_entry(entry_id)
            users.append(
                {
                    "title": user.title if user else entry_id,
                    "domain": user.domain if user else None,
                    "units": sorted(units),
                }
            )
        if not users:
            continue  # held only by us, or by a config flow for a moment
        buses[endpoint] = Bus(
            id=f"shared:{endpoint_text(endpoint)}",
            kind="shared",
            title=", ".join(u["title"] for u in users),
            endpoint=endpoint,
            connected=shared.connection.connected,
            users=users,
            params=shared.params,
        )
    out = list(buses.values())
    for name, hub in _yaml_hubs(hass).items():
        out.append(
            Bus(
                id=f"yaml:{name}",
                kind="yaml",
                title=name,
                endpoint=hub.endpoint,
                connected=hub.connected,
                users=[{"title": "configuration.yaml", "domain": "modbus", "units": hub.units}],
                hub=hub,
            )
        )
    live = _live_connections(hass)
    for saved in entry.options.get(CONF_BUSES, []):
        params = params_from_saved(saved)
        endpoint = params.endpoint
        shared = live.get(endpoint)
        twin = buses.get(endpoint)
        out.append(
            Bus(
                id=f"saved:{saved['id']}",
                kind="saved",
                title=saved["name"],
                endpoint=endpoint,
                connected=bool(shared and shared.connection.connected),
                users=twin.users if twin else [],
                saved=saved,
                params=twin.params if twin else params,
            )
        )
    return out


class Session:
    """An open bus that can be read. Subclasses do one request at a time."""

    async def read(
        self, unit_id: int, table: str, address: int, count: int, timeout: float
    ) -> list[int]:
        raise NotImplementedError

    async def identify(self, unit_id: int, timeout: float) -> dict[str, Any]:
        raise BusError("Not available for hubs from configuration.yaml")

    async def close(self) -> None:
        return


class SharedSession(Session):
    """Units on a connection of the modbus integration, held until closed."""

    def __init__(self, hass: HomeAssistant, params: Any) -> None:
        self._hass = hass
        self._params = params
        self._held: dict[int, tuple[Any, Any]] = {}

    async def _unit(self, unit_id: int) -> Any:
        if (held := self._held.get(unit_id)) is None:
            hold = async_get_temporary_unit(self._hass, self._params, unit_id)
            held = self._held[unit_id] = (hold, await hold.__aenter__())
        return held[1]

    async def _call(self, unit_id: int, timeout: float, method: str, *args: Any) -> Any:
        unit = await self._unit(unit_id)
        own = OWN_REQUEST.set(True)
        try:
            # The connection's own timeout belongs to everyone on it, so ours
            # is applied around the request instead of being set there.
            async with asyncio.timeout(timeout):
                return await getattr(unit, method)(*args)
        except ModbusExceptionError as err:
            code = None if err.exception_code is None else int(err.exception_code)
            raise ReadFailure(EXCEPTION, code, str(err)) from err
        except (ModbusTimeoutError, TimeoutError) as err:
            raise ReadFailure(TIMEOUT, message=f"No answer within {timeout:g} s") from err
        except ModbusConnectionError as err:
            raise ReadFailure(CONNECTION, message=str(err)) from err
        except ModbusError as err:
            raise ReadFailure(PROTOCOL, message=str(err)) from err
        finally:
            OWN_REQUEST.reset(own)

    async def read(
        self, unit_id: int, table: str, address: int, count: int, timeout: float
    ) -> list[int]:
        values = await self._call(unit_id, timeout, _UNIT_READS[table], address, count)
        return [int(v) for v in values]

    async def identify(self, unit_id: int, timeout: float) -> dict[str, Any]:
        """Device identification (FC 43/14) and server id (FC 17)."""
        out: dict[str, Any] = {"objects": None, "server_id": None}
        try:
            objects = await self._call(unit_id, timeout, "read_device_identification")
            out["objects"] = {
                str(key): value.decode("latin-1") if isinstance(value, bytes) else str(value)
                for key, value in objects.items()
            }
        except ReadFailure as err:
            out["objects_error"] = err.as_dict()
        try:
            out["server_id"] = (await self._call(unit_id, timeout, "report_server_id")).hex(" ")
        except ReadFailure as err:
            out["server_id_error"] = err.as_dict()
        return out

    async def close(self) -> None:
        held, self._held = self._held, {}
        for hold, _unit in held.values():
            await hold.__aexit__(None, None, None)


class HubSession(Session):
    """A hub from configuration.yaml, read through its own client and lock.

    ``async_pb_call`` drops the reason of a failure and logs each one as an
    error, which a scan would do thousands of times. The hub's own response
    timeout applies: cutting a request short could leave a late answer on the
    line for the hub's next one.
    """

    def __init__(self, hub: Any) -> None:
        self._hub = hub

    async def read(
        self, unit_id: int, table: str, address: int, count: int, timeout: float
    ) -> list[int]:
        from pymodbus.exceptions import ConnectionException, ModbusException

        hub = self._hub
        if hub._client is None or not hub.connected:
            raise ReadFailure(CONNECTION, message=f"Hub {hub.name} is not connected")
        request = hub._pb_request[_HUB_CALLS[table]]
        async with hub._lock:
            try:
                result = await request.func(address, count=count, device_id=unit_id)
            except ConnectionException as err:
                raise ReadFailure(CONNECTION, message=str(err)) from err
            except ModbusException as err:
                raise ReadFailure(TIMEOUT, message=str(err)) from err
            finally:
                if hub._msg_wait:
                    await asyncio.sleep(hub._msg_wait)
        if result.isError():
            code = getattr(result, "exception_code", None)
            raise ReadFailure(EXCEPTION if code else PROTOCOL, code, str(result))
        return [int(v) for v in getattr(result, request.attr)[:count]]


@dataclass
class _Pooled:
    session: Session
    users: int = 0
    timer: asyncio.TimerHandle | None = None


class SessionPool:
    """Keeps a link open between requests and gives it back when idle."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self._hass = hass
        self._entry = entry
        self._pool: dict[str, _Pooled] = {}

    @asynccontextmanager
    async def use(self, bus_id: str) -> AsyncIterator[Session]:
        pooled = self._pool.get(bus_id)
        if pooled is None:
            pooled = self._pool[bus_id] = _Pooled(self._open(bus_id))
        if pooled.timer:
            pooled.timer.cancel()
            pooled.timer = None
        pooled.users += 1
        try:
            yield pooled.session
        finally:
            pooled.users -= 1
            if not pooled.users and self._pool.get(bus_id) is pooled:
                pooled.timer = self._hass.loop.call_later(IDLE_SECONDS, self._expire, bus_id)

    def _open(self, bus_id: str) -> Session:
        for bus in list_buses(self._hass, self._entry):
            if bus.id == bus_id:
                return HubSession(bus.hub) if bus.hub else SharedSession(self._hass, bus.params)
        raise BusError("This bus no longer exists")

    @callback
    def _expire(self, bus_id: str) -> None:
        if (pooled := self._pool.pop(bus_id, None)) is not None:
            self._hass.async_create_task(pooled.session.close(), "modbus_tools close bus")

    async def async_drop(self, bus_id: str) -> None:
        """Give a link back now, e.g. because its settings changed."""
        if (pooled := self._pool.pop(bus_id, None)) is not None:
            if pooled.timer:
                pooled.timer.cancel()
            await pooled.session.close()

    async def async_close(self) -> None:
        for bus_id in list(self._pool):
            await self.async_drop(bus_id)
