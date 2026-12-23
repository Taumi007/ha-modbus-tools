"""The range reader on a fake bus."""

import asyncio

import pytest

from custom_components.modbus_tools.core import engine
from custom_components.modbus_tools.core.engine import RangeReader, ReadFailure, ScanAborted


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    async def sleep(_seconds):
        return

    monkeypatch.setattr(asyncio, "sleep", sleep)


def bus(present, fail=lambda a, n: None):
    async def read(address, count):
        if err := fail(address, count):
            raise err
        if any(a not in present for a in range(address, address + count)):
            raise ReadFailure(engine.EXCEPTION, 2)
        return [present[a] for a in range(address, address + count)]

    return read


async def collect(reader, start, end):
    out = []
    async for chunk in reader.walk(start, end):
        engine.append_merged(out, chunk.as_dict())
    return out


async def test_one_request_per_block():
    reader = RangeReader(bus(dict.fromkeys(range(500), 1)))
    out = await collect(reader, 0, 299)
    assert [(c["address"], c["count"]) for c in out] == [(0, 300)]
    assert reader.requests == 3


async def test_holes_do_not_hide_neighbours():
    present = {a: a for a in range(200) if a not in (57, 58, 130)}
    out = await collect(RangeReader(bus(present)), 0, 199)
    got = {c["address"] + i: v for c in out if "values" in c for i, v in enumerate(c["values"])}
    assert got == present
    assert [(c["address"], c["count"]) for c in out if "error" in c] == [(57, 2), (130, 1)]


async def test_every_address_is_reported_once():
    present = {a: a for a in range(0, 1000, 7)}
    out = await collect(RangeReader(bus(present), block=50), 3, 777)
    seen = [a for c in out for a in range(c["address"], c["address"] + c["count"])]
    assert seen == list(range(3, 778))


async def test_pairs():
    present = {10: 1, 11: 2}
    halves = lambda a, n: ReadFailure(engine.EXCEPTION, 2) if n == 1 else None  # noqa: E731
    without = await collect(RangeReader(bus(present, halves)), 5, 20)
    assert not [c for c in without if "values" in c]
    with_pairs = await collect(RangeReader(bus(present, halves), pairs=True), 5, 20)
    assert [(c["address"], c["values"]) for c in with_pairs if "values" in c] == [(10, [1, 2])]


async def test_illegal_function_is_not_split():
    reader = RangeReader(bus({}, lambda a, n: ReadFailure(engine.EXCEPTION, 1)))
    await collect(reader, 0, 249)
    assert reader.requests == 2


async def test_busy_is_retried():
    left = [ReadFailure(engine.EXCEPTION, 6), ReadFailure(engine.EXCEPTION, 6)]
    reader = RangeReader(bus({0: 5}, lambda a, n: left.pop() if left else None))
    assert (await collect(reader, 0, 0))[0]["values"] == [5]


async def test_silent_device_is_given_up():
    reader = RangeReader(bus({}, lambda a, n: ReadFailure(engine.TIMEOUT)))
    with pytest.raises(ScanAborted) as err:
        await collect(reader, 0, 9999)
    assert err.value.reason == "silent"
    assert reader.requests == engine.SILENT_LIMIT


async def test_silent_addresses_do_not_stop_a_device_that_answers():
    present = dict.fromkeys(range(0, 300), 1)
    quiet = lambda a, n: ReadFailure(engine.TIMEOUT) if a + n > 100 and a < 200 else None  # noqa: E731
    out = await collect(RangeReader(bus(present, quiet), block=10), 0, 299)
    assert [(c["address"], c["count"], "values" in c) for c in out] == [
        (0, 100, True),
        (100, 100, False),
        (200, 100, True),
    ]


async def test_dead_link_is_given_up():
    reader = RangeReader(bus({}, lambda a, n: ReadFailure(engine.CONNECTION)))
    with pytest.raises(ScanAborted) as err:
        await collect(reader, 0, 9999)
    assert err.value.reason == "connection"
