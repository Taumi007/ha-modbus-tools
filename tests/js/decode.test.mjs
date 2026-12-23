import assert from "node:assert/strict";
import { test } from "node:test";
import * as d from "../../custom_components/modbus_tools/frontend/decode.js";

test("32 bit in every order", () => {
  // 48.5 = 0x42420000, 1.5 = 0x3FC00000, 0x12345678
  assert.equal(d.decode([0x4242, 0x0000], "float32", "ABCD"), 48.5);
  assert.equal(d.decode([0x0000, 0x4242], "float32", "CDAB"), 48.5);
  assert.equal(d.decode([0x1234, 0x5678], "uint32", "ABCD"), 0x12345678);
  assert.equal(d.decode([0x5678, 0x1234], "uint32", "CDAB"), 0x12345678);
  assert.equal(d.decode([0x3412, 0x7856], "uint32", "BADC"), 0x12345678);
  assert.equal(d.decode([0x7856, 0x3412], "uint32", "DCBA"), 0x12345678);
  assert.equal(d.decode([0xffff, 0xfffe], "int32"), -2);
});

test("64 bit and missing registers", () => {
  assert.equal(d.decode([0, 0, 1, 0], "uint64"), 65536n);
  assert.equal(d.decode([0, 1, 0, 0], "uint64", "CDAB"), 65536n);
  assert.equal(d.decode([0xffff, 0xffff, 0xffff, 0xffff], "int64"), -1n);
  assert.equal(d.decode([0x4048, 0x4000, 0, 0], "float64"), 48.5);
  assert.equal(d.decode([1], "uint32"), null);
  assert.equal(d.decode([1, undefined], "uint32"), null);
});

test("text, bcd, time, bits", () => {
  assert.equal(d.string([0x4465, 0x6d6f, 0x0000, 0x4141]), "Demo");
  assert.equal(d.string([0x6544, 0x6f6d], true), "Demo");
  assert.equal(d.ascii([0x4100]), "A·");
  assert.equal(d.bcd([0x1234, 0x5678]), 12345678);
  assert.equal(d.bcd([0x12a4]), null);
  assert.equal(d.timestamp(5), null);
  assert.equal(d.timestamp(1766500000).getUTCFullYear(), 2025);
  assert.equal(d.bits(5), "0000 0000 0000 0101");
});

test("addresses", () => {
  assert.equal(d.parseAddress("0x9C40"), 40000);
  assert.equal(d.parseAddress("9C40h"), 40000);
  assert.equal(d.parseAddress(" 123 "), 123);
  assert.equal(d.parseAddress("12a"), null);
  assert.equal(d.parseAddress(""), null);
});

test("find a value from the display", () => {
  const data = new Map([[100, 485], [101, 65493], [200, 0x4242], [201, 0], [210, 1], [211, 0xe240], [300, 4853]]);
  const at = (text) => d.findValue(data, text).map((h) => `${h.address} ${h.type} ${h.order ?? "-"} ${h.scale}`);
  assert.deepEqual(at("48,5"), ["100 int16 - 0.1", "300 int16 - 0.01", "200 float32 ABCD 1"]);
  assert.deepEqual(at("-4.3"), ["101 int16 - 0.1"]);
  assert.deepEqual(at("123456"), ["210 int32 ABCD 1"]);
  assert.equal(d.findValue(data, "abc"), null);
});

test("frames", () => {
  assert.equal(d.hexBytes(d.requestPdu("holding", 40000, 2)), "03 9C 40 00 02");
  assert.equal(d.hexBytes(d.responsePdu("holding", [485, 1])), "03 04 01 E5 00 01");
  assert.equal(d.hexBytes(d.responsePdu("coil", [0, 1, 0, 1, 0, 0, 0, 0, 1])), "01 02 0A 01");
  assert.equal(d.hexBytes(d.responsePdu("input", null, { kind: "exception", code: 2 })), "84 02");
  assert.equal(d.responsePdu("input", null, { kind: "timeout" }), null);
});

test("csv", () => {
  const csv = d.toCsv(new Map([[100, 0x3d41], [101, 2]])).split("\r\n");
  assert.equal(csv.length, 3);
  assert.ok(csv[1].startsWith("100;0x0064;0x3D41;15681;15681;"));
  assert.ok(csv[1].endsWith(`;"'=A"`));
});
