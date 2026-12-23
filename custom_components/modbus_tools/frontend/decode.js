// Turning registers into values: every type, every byte order. No DOM in here.

// Byte orders by the names meters and heat pumps use in their manuals.
// words: the low word comes first; bytes: the low byte of a word comes first.
export const ORDERS = [
  { id: "ABCD", words: false, bytes: false },
  { id: "CDAB", words: true, bytes: false },
  { id: "BADC", words: false, bytes: true },
  { id: "DCBA", words: true, bytes: true },
];
const order = (id) => ORDERS.find((o) => o.id === id);

export const TYPES = {
  uint16: { regs: 1, get: (v) => v.getUint16(0) },
  int16: { regs: 1, get: (v) => v.getInt16(0) },
  uint32: { regs: 2, get: (v) => v.getUint32(0) },
  int32: { regs: 2, get: (v) => v.getInt32(0) },
  float32: { regs: 2, get: (v) => v.getFloat32(0), float: true },
  uint64: { regs: 4, get: (v) => v.getBigUint64(0) },
  int64: { regs: 4, get: (v) => v.getBigInt64(0) },
  float64: { regs: 4, get: (v) => v.getFloat64(0), float: true },
};

export function toBytes(regs, orderId = "ABCD") {
  const { words, bytes } = order(orderId);
  const list = words ? [...regs].reverse() : regs;
  const out = new Uint8Array(list.length * 2);
  list.forEach((r, i) => {
    out[2 * i] = bytes ? r & 0xff : r >> 8;
    out[2 * i + 1] = bytes ? r >> 8 : r & 0xff;
  });
  return out;
}

// A number (or BigInt), or null when a register is missing.
export function decode(regs, type, orderId = "ABCD") {
  const spec = TYPES[type];
  const part = regs.slice(0, spec.regs);
  if (part.length < spec.regs || part.some((r) => r === undefined || r === null)) return null;
  return spec.get(new DataView(toBytes(part, orderId).buffer));
}

// Registers as text; swapped: low byte first. Anything unprintable is a dot.
export function ascii(regs, swapped = false) {
  return [...toBytes(regs.map((r) => r ?? 0), swapped ? "BADC" : "ABCD")]
    .map((b) => (b >= 0x20 && b < 0x7f) || b >= 0xa1 ? String.fromCharCode(b) : "·").join("");
}

// Text as devices store it: up to the first zero byte.
export function string(regs, swapped = false) {
  const bytes = toBytes(regs.map((r) => r ?? 0), swapped ? "BADC" : "ABCD");
  const end = bytes.indexOf(0);
  const used = end < 0 ? bytes : bytes.slice(0, end);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(used);
  } catch {
    return new TextDecoder("latin1").decode(used);
  }
}

// Packed decimal: each hex digit is a decimal one; null when a digit is A–F.
export function bcd(regs) {
  if (regs.some((r) => r === undefined || r === null)) return null;
  const digits = regs.map((r) => r.toString(16).padStart(4, "0")).join("");
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

// Seconds since 1970, only when it is a plausible date (2000–2100).
export function timestamp(seconds) {
  if (seconds === null || seconds < 946684800 || seconds > 4102444800) return null;
  return new Date(seconds * 1000);
}

export function hex(n, digits = 4) {
  return n.toString(16).toUpperCase().padStart(digits, "0");
}

export function bits(n) {
  return n.toString(2).padStart(16, "0").replace(/(.{4})(?=.)/g, "$1 ");
}

// "1234", "0x4D2" or "4D2h"; null when it is no address.
export function parseAddress(text) {
  const s = String(text).trim();
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16);
  if (/^[0-9a-f]+h$/i.test(s)) return parseInt(s, 16);
  return /^\d+$/.test(s) ? parseInt(s, 10) : null;
}

export const SCALES = [1, 0.1, 0.01, 0.001];

// Where a known value (from the device's display) hides in the data.
// `text` decides the precision: 48.5 finds everything that rounds to 48.5.
export function findValue(data, text, limit = 200) {
  const clean = String(text).trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(clean)) return null;
  const wanted = Number(clean);
  const half = 0.5 * 10 ** -(clean.split(".")[1]?.length ?? 0) + 1e-9;
  const near = (v) => Math.abs(v - wanted) < half;
  const hits = [];
  const seen = new Set();
  const add = (address, type, orderId, scale, value) => {
    const key = `${address}/${scale}/${value}`;
    if (seen.has(key)) return; // the same value read another way, e.g. int and uint
    seen.add(key);
    hits.push({ address, type, order: orderId, scale, value });
  };
  for (const [address, reg] of data) {
    if (wanted !== 0 || reg === 0) {
      for (const type of ["int16", "uint16"]) {
        const raw = decode([reg], type);
        for (const scale of SCALES) if (near(raw * scale) && (raw !== 0 || scale === 1)) add(address, type, null, scale, raw * scale);
      }
    }
    if (wanted === 0) continue; // zeros are everywhere; one register is enough
    const regs = [reg, data.get(address + 1)];
    for (const { id } of ORDERS) {
      const f = decode(regs, "float32", id);
      if (f !== null && Number.isFinite(f) && Math.abs(f) > 1e-6 && near(f)) add(address, "float32", id, 1, f);
      for (const type of ["int32", "uint32"]) {
        const raw = decode(regs, type, id);
        // What fits one register is found there already.
        if (raw === null || (raw >= -32768 && raw <= 65535)) continue;
        for (const scale of SCALES) if (near(raw * scale)) add(address, type, id, scale, raw * scale);
      }
    }
    const regs4 = [0, 1, 2, 3].map((i) => data.get(address + i));
    for (const { id } of ORDERS) {
      const d = decode(regs4, "float64", id);
      if (d !== null && Number.isFinite(d) && Math.abs(d) > 1e-6 && near(d)) add(address, "float64", id, 1, d);
    }
  }
  const rank = (hit) => TYPES[hit.type].regs * 10 + (hit.scale === 1 ? 0 : 1) + ORDERS.findIndex((o) => o.id === (hit.order ?? "ABCD"));
  return hits.sort((a, b) => rank(a) - rank(b) || a.address - b.address).slice(0, limit);
}

// The frames of a read, from what was asked and what came back.
const FC = { coil: 1, discrete: 2, holding: 3, input: 4 };
export const functionCode = (table) => FC[table];

export function requestPdu(table, address, count) {
  return [FC[table], address >> 8, address & 0xff, count >> 8, count & 0xff];
}

export function responsePdu(table, values, error) {
  const fc = FC[table];
  if (error) return error.kind === "exception" && error.code ? [fc | 0x80, error.code] : null;
  if (!values || values.some((v) => v === undefined)) return null;
  if (table === "coil" || table === "discrete") {
    const bytes = new Array(Math.ceil(values.length / 8)).fill(0);
    values.forEach((v, i) => (bytes[i >> 3] |= v << (i & 7)));
    return [fc, bytes.length, ...bytes];
  }
  return [fc, values.length * 2, ...values.flatMap((v) => [v >> 8, v & 0xff])];
}

export const hexBytes = (bytes) => bytes.map((b) => hex(b, 2)).join(" ");

// Rows of a scan as CSV, one line per address that answered.
export function toCsv(data, isBits) {
  if (isBits) return ["address;value", ...[...data].map(([a, v]) => `${a};${v}`)].join("\r\n");
  const cell = (v) => (v === null ? "" : String(v));
  const head = "address;address_hex;hex;uint16;int16;uint32_ABCD;uint32_CDAB;int32_ABCD;int32_CDAB;float32_ABCD;float32_CDAB;ascii";
  const lines = [...data].map(([a, v]) => {
    const two = [v, data.get(a + 1)];
    const wide = ["uint32", "int32", "float32"].flatMap((t) => ["ABCD", "CDAB"].map((o) => cell(decode(two, t, o))));
    // Text is quoted and never starts a formula in a spreadsheet.
    const txt = ascii([v]).replace(/"/g, '""').replace(/^[=+\-@]/, "'$&");
    return [a, `0x${hex(a)}`, `0x${hex(v)}`, v, decode([v], "int16"), ...wide, `"${txt}"`].join(";");
  });
  return [head, ...lines].join("\r\n");
}
