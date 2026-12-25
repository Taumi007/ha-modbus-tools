from custom_components.modbus_tools.core import recorder
from custom_components.modbus_tools.core.recorder import READ, WRITE, Recorder

REFUSED = {"kind": "exception", "code": 2, "message": ""}


def test_values_and_unanswered_addresses_become_runs():
    rec = Recorder(0)
    rec.record(1, 5, 1, "holding", READ, 10, 3, [1, 2, 3])
    rec.record(1, 5, 1, "holding", READ, 13, 2, [4, 5])
    rec.record(1, 5, 1, "holding", READ, 14, 3, error=REFUSED)
    rec.record(1, 5, 1, "holding", READ, 2, 1, [9])
    (space,) = rec.snapshot()["spaces"]
    assert space["chunks"] == [
        {"address": 2, "count": 1, "values": [9]},
        {"address": 10, "count": 5, "values": [1, 2, 3, 4, 5]},
        {"address": 15, "count": 2, "error": REFUSED},
    ]


def test_how_often_a_request_comes():
    rec = Recorder(0)
    for now in (100, 115, 130):
        rec.record(now, 5, 1, "holding", READ, 0, 1, [now])
    (block,) = rec.snapshot()["blocks"]
    assert (block["requests"], block["every"], block["last"]) == (3, 15, 130_000)


def test_error_goes_away_with_the_next_answer():
    rec = Recorder(0)
    rec.record(1, 5, 1, "holding", READ, 0, 1, error=REFUSED)
    rec.record(2, 5, 1, "holding", READ, 0, 1, [7])
    (block,) = rec.snapshot()["blocks"]
    assert (block["failed"], block["error"]) == (1, None)


def test_a_written_value_is_not_taken_for_a_read_one():
    rec = Recorder(0)
    rec.record(1, 5, 1, "holding", WRITE, 5, 1, [77])
    snap = rec.snapshot()
    assert snap["spaces"][0]["chunks"] == []
    assert snap["blocks"][0]["written"] == [77]


def test_a_scan_by_another_integration_does_not_fill_the_memory(monkeypatch):
    monkeypatch.setattr(recorder, "MAX_BLOCKS", 3)
    rec = Recorder(0)
    for address in range(5):
        rec.record(1, 5, 1, "holding", READ, address, 1, [0])
    snap = rec.snapshot()
    assert (len(snap["blocks"]), snap["requests"], snap["dropped"]) == (3, 5, 2)
