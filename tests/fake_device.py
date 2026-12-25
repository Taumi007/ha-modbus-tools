"""A small Modbus TCP device on localhost: real frames, no mocks.

Run it directly to have something to scan:  python -m tests.fake_device 5020
"""

from __future__ import annotations

import asyncio
import struct
import sys


def f32(value: float) -> list[int]:
    return list(struct.unpack(">HH", struct.pack(">f", value)))


def text(value: str, registers: int) -> list[int]:
    raw = value.encode().ljust(registers * 2, b"\0")
    return list(struct.unpack(f">{registers}H", raw))


def heat_pump() -> dict[int, int]:
    """Registers as heat pumps have them: islands of values with holes between."""
    out: dict[int, int] = {}

    def put(address: int, values: list[int]) -> None:
        out.update({address + i: v for i, v in enumerate(values)})

    put(100, [485, 352, 65493, 1, 0, 2150])  # flow, return, outdoor -4.3, on, -, power
    put(200, f32(48.5) + f32(35.25)[::-1])  # ABCD, then CDAB
    put(210, [0x0001, 0xE240])  # 123456
    put(300, text("Demo WP 12", 8))
    return out


class FakeDevice:
    """Holding registers per unit; other units stay silent."""

    def __init__(self, units: dict[int, dict[int, int]]) -> None:
        self.units = units
        self.coils: dict[int, int] = {i: i % 2 for i in range(16)}
        self.silent: set[int] = set()
        """Addresses that get no answer at all, not even a refusal."""
        self.pairs: set[int] = set()
        """Addresses only served two at a time."""
        self.requests: list[tuple[int, int, int, int]] = []
        self.connections = 0
        self.port = 0
        self._server: asyncio.Server | None = None
        self._writers: set[asyncio.StreamWriter] = set()

    async def start(self, port: int = 0) -> None:
        self._server = await asyncio.start_server(self._serve, "127.0.0.1", port)
        self.port = self._server.sockets[0].getsockname()[1]

    async def stop(self) -> None:
        for writer in self._writers:
            writer.close()
        self._server.close()
        await self._server.wait_closed()

    async def _serve(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.connections += 1
        self._writers.add(writer)
        try:
            while True:
                tid, _proto, length, unit = struct.unpack(">HHHB", await reader.readexactly(7))
                pdu = await reader.readexactly(length - 1)
                answer = self._answer(unit, pdu)
                if answer is not None:
                    writer.write(struct.pack(">HHHB", tid, 0, len(answer) + 1, unit) + answer)
        except asyncio.IncompleteReadError, ConnectionError:
            pass
        finally:
            self._writers.discard(writer)
            writer.close()

    def _answer(self, unit: int, pdu: bytes) -> bytes | None:
        function = pdu[0]
        if unit not in self.units:
            return None
        if function == 0x11:
            return bytes((0x11, 3, 0x42, 0xFF, 0x01))
        if function == 0x2B:
            vendor, code = b"Taumi", b"WP12"
            objects = bytes((0, len(vendor))) + vendor + bytes((1, len(code))) + code
            return bytes((0x2B, 0x0E, 1, 1, 0, 0, 2)) + objects
        if function in (6, 16):
            address, value = struct.unpack(">HH", pdu[1:5])
            self.requests.append((unit, function, address, 1 if function == 6 else value))
            written = [value] if function == 6 else struct.unpack(f">{value}H", pdu[6:])
            self.units[unit].update({address + i: v for i, v in enumerate(written)})
            return pdu[:5]
        if function not in (1, 3):
            self.requests.append((unit, function, 0, 0))
            return bytes((function | 0x80, 1))
        address, count = struct.unpack(">HH", pdu[1:5])
        self.requests.append((unit, function, address, count))
        wanted = range(address, address + count)
        if self.silent.intersection(wanted):
            return None
        space = self.coils if function == 1 else self.units[unit]
        halved = count == 1 and address in self.pairs
        if halved or any(a not in space for a in wanted):
            return bytes((function | 0x80, 2))
        if function == 1:
            data = bytearray((count + 7) // 8)
            for i, a in enumerate(wanted):
                data[i // 8] |= space[a] << (i % 8)
        else:
            data = struct.pack(f">{count}H", *(space[a] for a in wanted))
        return bytes((function, len(data))) + bytes(data)


async def main(port: int) -> None:
    device = FakeDevice({1: heat_pump(), 7: {0: 42}})
    await device.start(port)
    print(f"Listening on 127.0.0.1:{device.port}, units 1 and 7")
    await asyncio.Event().wait()


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 5020))
