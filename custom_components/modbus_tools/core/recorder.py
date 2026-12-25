"""What was asked of the devices on one link, kept in memory.

Pure Python: requests come in through ``record``, the panel gets ``snapshot``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

MAX_BLOCKS = 5000
"""Distinct requests kept per link; an integration has dozens, a scan thousands."""

READ, WRITE, MASK = "read", "write", "mask"


@dataclass(slots=True)
class Block:
    """One distinct request and how it went."""

    unit: int
    table: str
    kind: str
    address: int
    count: int
    first: float
    last: float
    requests: int = 0
    failed: int = 0
    ms: float = 0
    error: dict[str, Any] | None = None
    """Why the latest request failed; None when it was answered."""
    written: list[int] | None = None

    def as_dict(self) -> dict[str, Any]:
        gaps = self.requests - 1
        return {
            "unit": self.unit,
            "table": self.table,
            "kind": self.kind,
            "address": self.address,
            "count": self.count,
            "requests": self.requests,
            "failed": self.failed,
            "every": round((self.last - self.first) / gaps, 1) if gaps else None,
            "last": round(self.last * 1000),
            "ms": round(self.ms, 1),
            "error": self.error,
            "written": self.written,
        }


class Recorder:
    """Collects the requests on one link."""

    def __init__(self, now: float) -> None:
        self.clear(now)

    def clear(self, now: float) -> None:
        self.since = now
        self.requests = 0
        self.dropped = 0
        self._blocks: dict[tuple[int, str, str, int, int], Block] = {}
        self._values: dict[tuple[int, str], dict[int, int]] = {}

    def record(
        self,
        now: float,
        ms: float,
        unit: int,
        table: str,
        kind: str,
        address: int,
        count: int,
        values: list[int] | None = None,
        error: dict[str, Any] | None = None,
    ) -> None:
        """Note one request. ``values`` are the read ones, or those written."""
        self.requests += 1
        key = (unit, table, kind, address, count)
        if (block := self._blocks.get(key)) is None:
            if len(self._blocks) >= MAX_BLOCKS:
                self.dropped += 1
                return
            block = self._blocks[key] = Block(unit, table, kind, address, count, now, now)
        block.requests += 1
        block.last = now
        block.ms = ms
        block.error = error
        if error is not None:
            block.failed += 1
        if values is None:
            return
        if kind == READ:
            # Coils come in whole bytes from some libraries.
            space = self._values.setdefault((unit, table), {})
            space.update(zip(range(address, address + count), map(int, values), strict=False))
        else:
            block.written = [int(v) for v in values]

    def snapshot(self) -> dict[str, Any]:
        blocks = sorted(self._blocks.values(), key=lambda b: (b.unit, b.table, b.address, b.count))
        spaces: dict[tuple[int, str], list[Block]] = {}
        for block in blocks:
            spaces.setdefault((block.unit, block.table), []).append(block)
        return {
            "since": round(self.since * 1000),
            "requests": self.requests,
            "dropped": self.dropped,
            "blocks": [block.as_dict() for block in blocks],
            "spaces": [
                {"unit": unit, "table": table, "chunks": self._chunks(unit, table, asked)}
                for (unit, table), asked in spaces.items()
            ],
        }

    def _chunks(self, unit: int, table: str, blocks: list[Block]) -> list[dict[str, Any]]:
        """Values and unanswered addresses as runs, like a read returns them."""
        values = self._values.get((unit, table), {})
        errors: dict[int, dict[str, Any]] = {}
        for block in blocks:
            if block.kind == READ and block.error is not None:
                for address in range(block.address, block.address + block.count):
                    if address not in values:
                        errors[address] = block.error
        chunks: list[dict[str, Any]] = []
        for address in sorted(values.keys() | errors.keys()):
            last = chunks[-1] if chunks else None
            joins = last is not None and last["address"] + last["count"] == address
            if address in values:
                if joins and "values" in last:
                    last["values"].append(values[address])
                    last["count"] += 1
                else:
                    chunks.append({"address": address, "count": 1, "values": [values[address]]})
            elif joins and last.get("error") == errors[address]:
                last["count"] += 1
            else:
                chunks.append({"address": address, "count": 1, "error": errors[address]})
        return chunks
