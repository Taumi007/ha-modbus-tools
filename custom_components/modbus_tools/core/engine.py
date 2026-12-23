"""Read an address range and find out which addresses a device answers for.

Pure Python: the bus is a coroutine ``read(address, count) -> list[int]`` that
raises `ReadFailure`. A block the device refuses is read again in smaller
pieces, so one missing register does not hide its neighbours.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

MAX_ADDRESS = 0xFFFF
MAX_REGISTERS = 125
MAX_BITS = 2000
SMALL_BLOCK = 10

TIMEOUT = "timeout"
CONNECTION = "connection"
PROTOCOL = "protocol"
EXCEPTION = "exception"

ILLEGAL_FUNCTION = 0x01
_BUSY = (0x05, 0x06)
_GATEWAY = (0x0A, 0x0B)

SILENT_LIMIT = 20
"""Unanswered requests in a row before a device that never answered is given up."""
CONNECTION_LIMIT = 6
"""Connection failures in a row before a scan is given up."""


class ReadFailure(Exception):
    """A request that brought no values."""

    def __init__(self, kind: str, code: int | None = None, message: str = "") -> None:
        super().__init__(message or kind)
        self.kind = kind
        self.code = code

    @property
    def answered(self) -> bool:
        """Whether the device itself replied, if only to refuse."""
        return self.kind == EXCEPTION and self.code not in _GATEWAY

    def as_dict(self) -> dict[str, Any]:
        return {"kind": self.kind, "code": self.code, "message": str(self)}


class ScanAborted(Exception):
    """The scan cannot go on; ``reason`` is ``silent`` or ``connection``."""

    def __init__(self, reason: str, failure: ReadFailure) -> None:
        super().__init__(str(failure))
        self.reason = reason
        self.failure = failure


@dataclass(slots=True)
class Chunk:
    """Consecutive addresses that share a fate: values, or one failure."""

    address: int
    count: int
    values: list[int] | None = None
    error: ReadFailure | None = None

    def as_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"address": self.address, "count": self.count}
        if self.values is not None:
            out["values"] = self.values
        if self.error is not None:
            out["error"] = self.error.as_dict()
        return out


@dataclass(slots=True)
class RangeReader:
    """Walks a range and yields what the device answers, in address order."""

    read: Callable[[int, int], Awaitable[list[int]]]
    block: int = MAX_REGISTERS
    pairs: bool = False
    """Also try two registers at once where a single one is refused."""
    pause: float = 0.0
    silent_limit: int = SILENT_LIMIT
    log_limit: int = 0
    log: list[dict[str, Any]] = field(default_factory=list)
    requests: int = 0
    answered: bool = False
    _silent: int = 0
    _broken: int = 0

    async def walk(self, start: int, end: int) -> AsyncIterator[Chunk]:
        sizes = [self.block, *(s for s in (SMALL_BLOCK, 1) if s < self.block)]
        async for chunk in self._walk(start, end, sizes):
            yield chunk

    async def _walk(self, start: int, end: int, sizes: list[int]) -> AsyncIterator[Chunk]:
        address = start
        while address <= end:
            count = min(sizes[0], end - address + 1)
            try:
                yield Chunk(address, count, values=await self._request(address, count))
            except ReadFailure as err:
                finer = [s for s in sizes[1:] if s < count]
                if finer and _worth_splitting(err):
                    async for chunk in self._walk(address, address + count - 1, finer):
                        yield chunk
                elif (
                    self.pairs
                    and count == 1
                    and address < end
                    and err.answered
                    and (both := await self._try_pair(address)) is not None
                ):
                    count = 2
                    yield Chunk(address, count, values=both)
                else:
                    yield Chunk(address, count, error=err)
            address += count

    async def _try_pair(self, address: int) -> list[int] | None:
        try:
            return await self._request(address, 2)
        except ReadFailure:
            return None

    async def _request(self, address: int, count: int) -> list[int]:
        """One read; busy answers and transport hiccups get another try."""
        attempt = 0
        while True:
            try:
                return await self._once(address, count)
            except ReadFailure as err:
                attempt += 1
                busy = err.kind == EXCEPTION and err.code in _BUSY
                again = 3 if busy else 1 if err.kind in (CONNECTION, PROTOCOL) else 0
                if attempt > again:
                    raise
                await asyncio.sleep(0.5 * attempt)

    async def _once(self, address: int, count: int) -> list[int]:
        if self.pause and self.requests:
            await asyncio.sleep(self.pause)
        self.requests += 1
        started = time.monotonic()
        failure: ReadFailure | None = None
        try:
            values = await self.read(address, count)
            if len(values) < count:
                raise ReadFailure(PROTOCOL, message=f"{len(values)} of {count} values returned")
            values = values[:count]
        except ReadFailure as err:
            failure = err
        if len(self.log) < self.log_limit:
            self.log.append(
                {
                    "address": address,
                    "count": count,
                    "ms": round((time.monotonic() - started) * 1000, 1),
                    "error": failure.as_dict() if failure else None,
                }
            )
        self._judge(failure)
        if failure is not None:
            raise failure
        return values

    def _judge(self, failure: ReadFailure | None) -> None:
        """Give up on a device that never answers and on a dead link."""
        if failure is None or failure.answered:
            self.answered = True
            self._silent = self._broken = 0
            return
        if failure.kind == CONNECTION:
            self._broken += 1
            if self._broken >= CONNECTION_LIMIT:
                raise ScanAborted("connection", failure)
            return
        self._broken = 0
        self._silent += 1
        if not self.answered and self._silent >= self.silent_limit:
            raise ScanAborted("silent", failure)


def _worth_splitting(err: ReadFailure) -> bool:
    # "Illegal function" is about the whole table, not about an address in it.
    return not (err.kind == EXCEPTION and err.code == ILLEGAL_FUNCTION)


def append_merged(chunks: list[dict[str, Any]], chunk: dict[str, Any]) -> None:
    """Append a chunk, joining it to the last one when it continues it."""
    last = chunks[-1] if chunks else None
    if last is not None and last["address"] + last["count"] == chunk["address"]:
        if "values" in last and "values" in chunk:
            last["values"].extend(chunk["values"])
            last["count"] += chunk["count"]
            return
        if "error" in last and "error" in chunk:
            a, b = last["error"], chunk["error"]
            if (a["kind"], a["code"]) == (b["kind"], b["code"]):
                last["count"] += chunk["count"]
                return
    chunk = dict(chunk)
    if "values" in chunk:
        chunk["values"] = list(chunk["values"])
    chunks.append(chunk)
