"""Scans run in the background, so they survive a closed panel or a locked phone."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util
from homeassistant.util.ulid import ulid_now

from .buses import SessionPool
from .core.engine import (
    CONNECTION,
    CONNECTION_LIMIT,
    RangeReader,
    ReadFailure,
    ScanAborted,
    append_merged,
)

_LOGGER = logging.getLogger(__name__)

KEEP_JOBS = 10
FLUSH_SECONDS = 0.25

type Listener = Callable[[dict[str, Any]], None]


class ScanJob:
    """One scan: its settings, what it found so far, and who is watching."""

    def __init__(self, config: dict[str, Any], bus_title: str) -> None:
        self.id = ulid_now()
        self.config = config
        self.bus_title = bus_title
        self.started = dt_util.utcnow().isoformat()
        self.state = "running"
        self.reason: str | None = None
        self.message: str | None = None
        self.done = 0
        self.total = config["end"] - config["start"] + 1
        self.requests = 0
        self.chunks: list[dict[str, Any]] = []
        self.units: list[dict[str, Any]] = []
        self.task: asyncio.Task[None] | None = None
        self._listeners: list[Listener] = []
        self._fresh: dict[str, list[dict[str, Any]]] = {"chunks": [], "units": []}
        self._flushed = 0.0

    def summary(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "config": self.config,
            "bus_title": self.bus_title,
            "started": self.started,
            **self._status(),
        }

    def _status(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "reason": self.reason,
            "message": self.message,
            "done": self.done,
            "total": self.total,
            "requests": self.requests,
        }

    @callback
    def subscribe(self, listener: Listener) -> Callable[[], None]:
        """Send everything found so far, then what is added."""
        self.flush(force=True)
        listener(
            {"event": "snapshot", **self.summary(), "chunks": self.chunks, "units": self.units}
        )
        self._listeners.append(listener)

        def unsubscribe() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return unsubscribe

    @callback
    def add_chunk(self, chunk: dict[str, Any]) -> None:
        append_merged(self.chunks, chunk)
        append_merged(self._fresh["chunks"], chunk)

    @callback
    def add_unit(self, unit: dict[str, Any]) -> None:
        self.units.append(unit)
        self._fresh["units"].append(unit)

    @callback
    def flush(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and now - self._flushed < FLUSH_SECONDS:
            return
        self._flushed = now
        fresh, self._fresh = self._fresh, {"chunks": [], "units": []}
        for listener in list(self._listeners):
            listener({"event": "delta", **self._status(), **fresh})


class ScanManager:
    """Starts scans, one per bus at a time, and keeps the last results."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, pool: SessionPool) -> None:
        self._hass = hass
        self._entry = entry
        self._pool = pool
        self.jobs: dict[str, ScanJob] = {}

    @callback
    def start(self, config: dict[str, Any], bus_title: str) -> ScanJob:
        for job in self.jobs.values():
            if job.state == "running" and job.config["bus"] == config["bus"]:
                raise HomeAssistantError("A scan is already running on this bus")
        job = ScanJob(config, bus_title)
        self.jobs[job.id] = job
        finished = [j for j in self.jobs.values() if j.state != "running"]
        for old in finished[: max(0, len(self.jobs) - KEEP_JOBS)]:
            del self.jobs[old.id]
        job.task = self._entry.async_create_background_task(
            self._hass, self._run(job), f"modbus_tools scan {job.id}"
        )
        return job

    async def _run(self, job: ScanJob) -> None:
        try:
            async with self._pool.use(job.config["bus"]) as session:
                if job.config["kind"] == "units":
                    await self._scan_units(job, session)
                else:
                    await self._scan_registers(job, session)
            job.state = "finished"
        except asyncio.CancelledError:
            job.state = "stopped"
            raise
        except ScanAborted as err:
            job.state, job.reason, job.message = "failed", err.reason, str(err)
        except HomeAssistantError as err:
            job.state, job.message = "failed", str(err)
        except Exception as err:
            _LOGGER.exception("Scan failed")
            job.state, job.message = "failed", str(err) or type(err).__name__
        finally:
            job.flush(force=True)

    async def _scan_registers(self, job: ScanJob, session: Any) -> None:
        conf = job.config

        async def read(address: int, count: int) -> list[int]:
            job.requests += 1
            return await session.read(conf["unit"], conf["table"], address, count, conf["timeout"])

        reader = RangeReader(read, conf["block"], conf["pairs"], conf["pause"] / 1000)
        async for chunk in reader.walk(conf["start"], conf["end"]):
            job.add_chunk(chunk.as_dict())
            job.done = chunk.address + chunk.count - conf["start"]
            job.flush()

    async def _scan_units(self, job: ScanJob, session: Any) -> None:
        """Ask every unit id for one register; any answer proves a device."""
        conf = job.config
        broken = 0
        for unit in range(conf["start"], conf["end"] + 1):
            if conf["pause"] and job.requests:
                await asyncio.sleep(conf["pause"] / 1000)
            job.requests += 1
            started = time.monotonic()
            found: dict[str, Any] | None = None
            try:
                values = await session.read(unit, conf["table"], conf["probe"], 1, conf["timeout"])
                found = {"unit": unit, "value": values[0] if values else None}
                broken = 0
            except ReadFailure as err:
                if err.answered:
                    found = {"unit": unit, "error": err.as_dict()}
                broken = broken + 1 if err.kind == CONNECTION else 0
                if broken >= CONNECTION_LIMIT:
                    raise ScanAborted("connection", err) from err
            if found:
                found["ms"] = round((time.monotonic() - started) * 1000, 1)
                job.add_unit(found)
            job.done += 1
            job.flush()

    async def async_stop(self, job_id: str) -> None:
        job = self.jobs.get(job_id)
        if job and job.task and not job.task.done():
            job.task.cancel()
            await asyncio.wait([job.task])

    async def async_stop_all(self) -> None:
        for job_id in list(self.jobs):
            await self.async_stop(job_id)

    async def async_delete(self, job_id: str) -> None:
        await self.async_stop(job_id)
        self.jobs.pop(job_id, None)
