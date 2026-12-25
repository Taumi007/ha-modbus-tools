// What was heard on a bus, without DOM: which addresses get requested and how.

// The requests to one register space of a device, reads and writes.
export function blocksOf(heard, unit, table) {
  return (heard?.blocks ?? []).filter((b) => b.unit === unit && b.table === table);
}

// Address → the requests that cover it. Written addresses count as used, too.
export function usage(blocks) {
  const out = new Map();
  for (const b of blocks) {
    for (let a = b.address; a < b.address + b.count; a++) {
      if (!out.has(a)) out.set(a, []);
      out.get(a).push(b);
    }
  }
  return out;
}

// Seconds as "30 s", "5 min" or "2 h".
export function span(seconds) {
  if (seconds < 120) return `${seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)} s`;
  return seconds < 7200 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} h`;
}
