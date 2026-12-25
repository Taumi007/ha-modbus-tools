"""Listening to the requests other integrations send.

Home Assistant offers no hook for this, so two internal methods are wrapped
while at least one bus is watched, and put back afterwards:

- ``modbus_connection.tmodbus.ModbusConnection._unit_client`` hands every unit
  the client for its next request. For a watched link it returns a client that
  passes each call on and notes it.
- ``ModbusHub.low_level_pb_call`` carries every request of a YAML hub.

Both are wrapped on the class, so units an integration already holds and links
opened again later are covered. Nothing is sent, delayed or changed, and an
error while noting a request never reaches the integration that sent it.
"""

from __future__ import annotations

import asyncio
import functools
import logging
import time
from collections.abc import Callable
from typing import Any

from homeassistant.core import callback

from .buses import COIL, DISCRETE, HOLDING, INPUT, OWN_REQUEST, Bus, BusError
from .core.engine import CONNECTION, EXCEPTION, PROTOCOL, TIMEOUT
from .core.recorder import MASK, READ, WRITE, Recorder

_LOGGER = logging.getLogger(__name__)

CANCELLED = "cancelled"

# Client method → (table, kind)
_CLIENT_CALLS = {
    "read_holding_registers": (HOLDING, READ),
    "read_input_registers": (INPUT, READ),
    "read_coils": (COIL, READ),
    "read_discrete_inputs": (DISCRETE, READ),
    "write_single_register": (HOLDING, WRITE),
    "write_multiple_registers": (HOLDING, WRITE),
    "write_single_coil": (COIL, WRITE),
    "write_multiple_coils": (COIL, WRITE),
    "mask_write_register": (HOLDING, MASK),
}
# Call type of a YAML hub → (table, kind)
_HUB_CALLS = {
    "holding": (HOLDING, READ),
    "input": (INPUT, READ),
    "coil": (COIL, READ),
    "discrete_input": (DISCRETE, READ),
    "write_register": (HOLDING, WRITE),
    "write_registers": (HOLDING, WRITE),
    "write_coil": (COIL, WRITE),
    "write_coils": (COIL, WRITE),
}


def watch_key(bus: Bus) -> tuple[Any, ...]:
    """A saved bus and the shared link to the same device are one thing to watch."""
    return ("yaml", bus.hub.name) if bus.hub is not None else bus.endpoint


def _kind(key: tuple[Any, ...]) -> str:
    return "yaml" if key[0] == "yaml" else "shared"


class _Hook:
    """Replaces a method of a class and puts it back."""

    def __init__(self, owner: type, name: str, wrap: Callable[[Any], Any]) -> None:
        self._owner = owner
        self._name = name
        self._original = getattr(owner, name)
        self._wrapped = functools.wraps(self._original)(wrap(self._original))
        setattr(owner, name, self._wrapped)

    def remove(self) -> None:
        # Somebody else may have wrapped ours since. Then it stays, and passes
        # everything on because nothing is watched any more.
        if getattr(self._owner, self._name) is self._wrapped:
            setattr(self._owner, self._name, self._original)


class _ClientProxy:
    """A tmodbus client that notes the requests going through it."""

    def __init__(self, client: Any, note: Callable[..., None]) -> None:
        self._client = client
        self._note = note

    def __getattr__(self, name: str) -> Any:
        method = getattr(self._client, name)
        if name == "read_write_multiple_registers":
            return self._noting(method, self._note_read_write)
        if (call := _CLIENT_CALLS.get(name)) is None:
            return method
        return self._noting(method, functools.partial(self._note_call, *call))

    @staticmethod
    def _noting(method: Any, note: Callable[..., None]) -> Any:
        @functools.wraps(method)
        async def call(*args: Any, **kwargs: Any) -> Any:
            started = time.monotonic()
            try:
                result = await method(*args, **kwargs)
            except BaseException as err:
                _safely(note, started, args, None, _error(err))
                raise
            _safely(note, started, args, result, None)
            return result

        return call

    def _note_call(
        self, table: str, kind: str, started: float, args: Any, result: Any, error: Any
    ) -> None:
        address, given = args[0], args[1]
        if kind == READ:
            self._note(started, table, kind, address, given, result, error)
        elif kind == MASK:
            self._note(started, table, kind, address, 1, list(args[1:3]), error)
        else:
            values = list(given) if isinstance(given, list | tuple) else [given]
            self._note(started, table, kind, address, len(values), values, error)

    def _note_read_write(self, started: float, args: Any, result: Any, error: Any) -> None:
        read_address, read_count, write_address, values = args
        self._note(started, HOLDING, WRITE, write_address, len(values), list(values), error)
        self._note(started, HOLDING, READ, read_address, read_count, result, error)


def _safely(note: Callable[..., None], *args: Any) -> None:
    try:
        note(*args)
    except Exception:
        _LOGGER.debug("Could not note a request", exc_info=True)


def _error(err: BaseException) -> dict[str, Any]:
    code = getattr(err, "error_code", None)
    if code is not None:
        kind = EXCEPTION
    elif isinstance(err, asyncio.CancelledError):
        kind = CANCELLED
    elif isinstance(err, TimeoutError):
        kind = TIMEOUT
    elif isinstance(err, OSError) or "Connection" in type(err).__name__:
        kind = CONNECTION
    else:
        kind = PROTOCOL
    return {"kind": kind, "code": None if code is None else int(code), "message": str(err)}


def _hub_error(hub: Any) -> dict[str, Any]:
    """The hub answers None for any failure; its last log text tells them apart."""
    text = str(getattr(hub, "_last_log_error", ""))
    if "isError True" in text:
        return {"kind": EXCEPTION, "code": None, "message": text}
    kind = CONNECTION if "not connected" in text.lower() else TIMEOUT
    return {"kind": kind, "code": None, "message": text}


class Watch:
    """A bus being listened to, or one that was."""

    def __init__(self) -> None:
        self.active = True
        self.recorder = Recorder(time.time())

    def note(
        self,
        unit: int,
        started: float,
        table: str,
        kind: str,
        address: int,
        count: int,
        values: Any,
        error: Any,
    ) -> None:
        ms = (time.monotonic() - started) * 1000
        self.recorder.record(time.time(), ms, unit, table, kind, address, count, values, error)


class Monitor:
    """The buses being listened to. Nothing of it survives a restart."""

    def __init__(self) -> None:
        self.watches: dict[tuple[Any, ...], Watch] = {}
        self._hooks: dict[str, _Hook] = {}

    @callback
    def start(self, bus: Bus) -> None:
        key = watch_key(bus)
        kind = _kind(key)
        if kind not in self._hooks:
            try:
                self._hooks[kind] = self._hook_hub() if kind == "yaml" else self._hook_connection()
            except (ImportError, AttributeError) as err:
                _LOGGER.warning("Listening is not possible with this Home Assistant: %s", err)
                raise BusError(
                    "Listening does not work with this version of Home Assistant"
                ) from err
        if (watch := self.watches.get(key)) is None:
            self.watches[key] = Watch()
        else:
            watch.active = True

    @callback
    def stop(self, key: tuple[Any, ...]) -> None:
        """Stop listening; what was heard stays."""
        if (watch := self.watches.get(key)) is not None:
            watch.active = False
        for kind in list(self._hooks):
            if not any(
                w.active and (k[0] == "yaml") == (kind == "yaml") for k, w in self.watches.items()
            ):
                self._hooks.pop(kind).remove()

    @callback
    def clear(self, key: tuple[Any, ...]) -> None:
        """Forget what was heard, and go on listening if we were."""
        if (watch := self.watches.get(key)) is None:
            return
        if watch.active:
            watch.recorder.clear(time.time())
        else:
            del self.watches[key]

    @callback
    def stop_all(self) -> None:
        for key in list(self.watches):
            self.stop(key)

    def _active(self, key: tuple[Any, ...]) -> Watch | None:
        watch = self.watches.get(key)
        return watch if watch is not None and watch.active else None

    def _hook_connection(self) -> _Hook:
        from modbus_connection.tmodbus import ModbusConnection

        def wrap(original: Any) -> Any:
            def unit_client(conn: Any, *args: Any, **kwargs: Any) -> Any:
                client = original(conn, *args, **kwargs)
                try:
                    unit_id = args[0] if args else kwargs["unit_id"]
                    watch = None if OWN_REQUEST.get() else self._active(conn._params.endpoint)
                except Exception:
                    _LOGGER.debug("Could not listen to a request", exc_info=True)
                    return client
                if watch is None:
                    return client
                return _ClientProxy(client, functools.partial(watch.note, unit_id))

            return unit_client

        return _Hook(ModbusConnection, "_unit_client", wrap)

    def _hook_hub(self) -> _Hook:
        from homeassistant.components.modbus.modbus import ModbusHub

        def note(hub: Any, started: float, args: Any, result: Any) -> None:
            if (watch := self._active(("yaml", hub.name))) is None:
                return
            slave, address, value, use_call = args
            table, kind = _HUB_CALLS[use_call]
            error = _hub_error(hub) if result is None else None
            if kind == READ:
                count, values = value, None
                if result is not None:
                    values = result.bits if table in (COIL, DISCRETE) else result.registers
            else:
                values = list(value) if isinstance(value, list | tuple) else [value]
                count = len(values)
            unit = 1 if slave is None else slave
            watch.note(unit, started, table, kind, address, count, values, error)

        def wrap(original: Any) -> Any:
            async def low_level_pb_call(hub: Any, *args: Any, **kwargs: Any) -> Any:
                started = time.monotonic()
                result = await original(hub, *args, **kwargs)
                _safely(note, hub, started, args, result)
                return result

            return low_level_pb_call

        return _Hook(ModbusHub, "low_level_pb_call", wrap)
