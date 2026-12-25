import assert from "node:assert/strict";
import { test } from "node:test";
import { blocksOf, span, usage } from "../../custom_components/modbus_tools/frontend/heard.js";
import { DE, EN, errorText } from "../../custom_components/modbus_tools/frontend/i18n.js";

const heard = { blocks: [
  { unit: 1, table: "holding", address: 10, count: 3 },
  { unit: 1, table: "holding", address: 12, count: 1 },
  { unit: 2, table: "holding", address: 50, count: 1 },
  { unit: 1, table: "input", address: 60, count: 1 },
] };

test("usage covers the addresses of one register space", () => {
  const used = usage(blocksOf(heard, 1, "holding"));
  assert.deepEqual([...used.keys()], [10, 11, 12]);
  assert.equal(used.get(12).length, 2);
  assert.equal(usage(blocksOf(null, 1, "holding")).size, 0);
});

test("intervals are short to read", () => {
  assert.deepEqual([0.52, 30.2, 300, 7300].map(span), ["0.5 s", "30 s", "5 min", "2 h"]);
});

test("both languages have the same texts", () => {
  assert.deepEqual(Object.keys(DE).sort(), Object.keys(EN).sort());
  assert.deepEqual(Object.keys(DE.errors).sort(), Object.keys(EN.errors).sort());
});

test("a refusal without a code has a text", () => {
  assert.equal(errorText(DE, { kind: "exception", code: null }), "Vom Gerät abgelehnt");
});
