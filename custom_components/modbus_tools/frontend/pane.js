// The data view shared by explorer and scanner: hex grid or list on the left,
// the inspector with every format of the selected registers on the right.
import { ORDERS, SCALES, TYPES, ascii, bcd, bits, decode, findValue, hex, string, timestamp, toBytes } from "./decode.js";
import { errorText } from "./i18n.js";
import { span, usage } from "./heard.js";
import { h, icon } from "./util.js";

const PAGE = 256; // rows drawn at once
const EMPTY = new Set([0, 0xffff, 0x8000]);

export class DataPane {
  constructor(panel, { hideEmpty = false } = {}) {
    this.panel = panel;
    this.canHide = hideEmpty;
    this.hideEmpty = false;
    this.mode = "hex";
    this.order = "ABCD";
    this.scale = 1;
    this.query = "";
    this.reset("holding");
  }

  get t() {
    return this.panel.t;
  }

  get isBits() {
    return this.table === "coil" || this.table === "discrete";
  }

  reset(table) {
    this.table = table;
    this.data = new Map(); // address → value, in address order
    this.previous = new Map(); // address → value before the last change
    this.gaps = []; // {address, count, error}
    this.used = new Map(); // address → requests of integrations that cover it
    this.sel = null;
    this.rows = PAGE;
  }

  // Add chunks as the backend sends them, in address order.
  add(chunks) {
    for (const c of chunks) {
      if (c.values) c.values.forEach((v, i) => this.data.set(c.address + i, v));
      else {
        const last = this.gaps.at(-1);
        if (last && last.address + last.count === c.address && last.error.kind === c.error.kind && last.error.code === c.error.code) last.count += c.count;
        else this.gaps.push({ ...c });
      }
    }
  }

  setUsage(blocks) {
    this.used = usage(blocks);
  }

  // Replace the data by a new read of the same range and mark what changed.
  replace(chunks) {
    const old = this.data;
    this.data = new Map();
    this.gaps = [];
    this.add(chunks);
    this.previous = new Map();
    for (const [a, v] of this.data) if (old.has(a) && old.get(a) !== v) this.previous.set(a, old.get(a));
  }

  // ── Drawing ─────────────────────────────────────────────────────────────
  render() {
    this.gridEl = h("div", { class: "grid-box", tabindex: "0", onkeydown: (e) => this.key(e) });
    this.gridEl.addEventListener("pointerdown", (e) => this.down(e));
    this.gridEl.addEventListener("pointermove", (e) => this.move(e));
    this.gridEl.addEventListener("pointerup", () => (this.drag = null));
    this.gridEl.addEventListener("pointercancel", () => (this.drag = null));
    this.barEl = h("div", { class: "pane-bar" });
    this.inspEl = h("aside", { class: "insp" });
    this.root = h("div", { class: "pane" }, h("div", { class: "pane-main" }, this.barEl, this.gridEl), this.inspEl);
    this.refresh();
    return this.root;
  }

  refresh() {
    if (!this.root) return;
    this.drawBar();
    this.drawGrid();
    this.drawInspector();
  }

  setMode(mode) {
    this.mode = mode;
    this.refresh();
    if (mode === "find") this.findEl?.focus();
  }

  drawBar() {
    const t = this.t;
    // Do not take the search field away from someone typing in it.
    if (this.findEl && this.mode === "find" && this.panel.shadowRoot.activeElement === this.findEl) return;
    const modes = this.isBits ? [["hex", t.bits, "grid"]] : [["hex", t.hex, "grid"], ["list", t.list, "format-list-bulleted"], ["find", t.find, "magnify"]];
    if (!modes.some(([m]) => m === this.mode)) this.mode = "hex";
    this.findEl = null;
    this.barEl.replaceChildren(
      h("div", { class: "segment small" }, modes.map(([m, label, ic]) =>
        h("button", { class: this.mode === m ? "active" : "", onclick: () => this.setMode(m) }, icon(ic), label))),
      this.mode === "list" ? this.orderSelect() : "",
      this.canHide && this.mode !== "find" && !this.isBits
        ? h("label", { class: "check", title: t.hide_empty_help }, h("input", { type: "checkbox", checked: this.hideEmpty, onchange: (e) => { this.hideEmpty = e.target.checked; this.drawGrid(); } }), t.hide_empty) : "",
      this.mode === "find" ? (this.findEl = h("input", { class: "text", type: "text", inputmode: "decimal", placeholder: t.find_ph, "aria-label": t.find_label, title: t.find_label, value: this.query,
        oninput: (e) => { this.query = e.target.value; this.drawGrid(); } })) : "");
  }

  orderSelect() {
    const t = this.t;
    return h("select", { class: "text slim", "aria-label": t.order, title: t.order, onchange: (e) => { this.order = e.target.value; this.drawGrid(); } },
      ORDERS.map(({ id }) => h("option", { value: id, selected: id === this.order }, `${id} – ${t.order_help[id]}`)));
  }

  get columns() {
    const phone = this.panel.phone;
    return this.isBits ? (phone ? 8 : 16) : phone ? 4 : 8;
  }

  // Rows with data, and what lies between them.
  layout(width) {
    const lines = [];
    let empty = 0;
    const rows = new Map();
    for (const a of this.data.keys()) {
      const start = Math.floor(a / width) * width;
      if (!rows.has(start)) rows.set(start, []);
      rows.get(start).push(a);
    }
    const gaps = [...this.gaps];
    const flush = () => {
      if (empty) lines.push({ note: this.t.hidden_rows(empty) });
      empty = 0;
    };
    // A gap gets a line of its own when it does not fit into the rows around it.
    const gapsBefore = (address) => {
      while (gaps.length && gaps[0].address < address) {
        const g = gaps.shift();
        const inside = rows.has(Math.floor(g.address / width) * width) && rows.has(Math.floor((g.address + g.count - 1) / width) * width) && g.count < width;
        if (inside) continue;
        flush();
        lines.push({ gap: g });
      }
    };
    for (const [start, addresses] of rows) {
      gapsBefore(start);
      if (this.hideEmpty && !this.isBits && addresses.every((a) => EMPTY.has(this.data.get(a)))) {
        empty++;
        continue;
      }
      flush();
      lines.push({ start, addresses });
    }
    flush();
    gapsBefore(Infinity);
    return lines;
  }

  gapLine(g) {
    const a = this.panel.addr;
    const range = g.count === 1 ? a(g.address) : `${a(g.address)}–${a(g.address + g.count - 1)}`;
    return h("div", { class: "gap" }, h("b", {}, range), ` ${errorText(this.t, g.error)}`);
  }

  drawGrid() {
    const t = this.t;
    this.cells = new Map();
    if (this.mode === "find") {
      this.gridEl.replaceChildren(...this.findRows());
      this.paint();
      return;
    }
    const width = this.mode === "list" ? 1 : this.columns;
    const lines = this.layout(width);
    const shown = lines.slice(0, this.rows);
    const draw = this.mode === "list" ? (l) => this.listRow(l) : (l) => this.hexRow(l, width);
    const scroll = [this.gridEl.scrollTop, this.gridEl.scrollLeft];
    this.gridEl.replaceChildren(
      ...(this.data.size ? [this.mode === "list" ? this.listHead() : this.hexHead(width)] : []),
      ...shown.map((l) => (l.gap ? this.gapLine(l.gap) : l.note ? h("div", { class: "gap" }, l.note) : draw(l))),
      lines.length > shown.length ? h("button", { class: "chip act more", onclick: () => { this.rows += PAGE * 2; this.drawGrid(); } }, t.more_rows(lines.length - shown.length)) : "");
    [this.gridEl.scrollTop, this.gridEl.scrollLeft] = scroll;
    this.paint();
  }

  hexHead(width) {
    return h("div", { class: "hrow head", style: { "--n": width } }, h("span", { class: "ha" }, this.t.address),
      Array.from({ length: width }, (_, i) => h("span", { class: "hc" }, `+${i}`)), this.isBits ? "" : h("span", { class: "hs" }, "ASCII"));
  }

  hexRow({ start }, width) {
    const list = Array.from({ length: width }, (_, i) => start + i);
    return h("div", { class: "hrow", style: { "--n": width } },
      h("span", { class: "ha", title: `0x${hex(start)}` }, this.panel.addr(start)),
      list.map((a) => {
        const v = this.data.get(a);
        if (v === undefined) return h("span", { class: "hc miss" }, this.isBits ? "·" : "····");
        const el = h("span", { class: `hc ${this.isBits ? (v ? "one" : "zero") : v === 0 ? "zero" : ""} ${this.previous.has(a) ? "changed" : ""} ${this.used.has(a) ? "used" : ""}`, dataset: { a } }, this.isBits ? String(v) : hex(v));
        this.cells.set(a, el);
        return el;
      }),
      this.isBits ? "" : h("span", { class: "hs" }, ascii(list.map((a) => this.data.get(a) ?? 0))));
  }

  listHead() {
    const t = this.t;
    return h("div", { class: "lrow head" }, h("span", {}, t.address), h("span", {}, "Hex"), h("span", {}, "UINT16"), h("span", {}, "INT16"),
      h("span", {}, "UINT32"), h("span", {}, "INT32"), h("span", {}, "FLOAT32"), h("span", { class: "l" }, "ASCII"));
  }

  listRow({ start: a }) {
    const v = this.data.get(a);
    const two = [v, this.data.get(a + 1)];
    const wide = (type) => h("span", {}, this.show(decode(two, type, this.order), type));
    const el = h("div", { class: `lrow ${this.previous.has(a) ? "changed" : ""} ${this.used.has(a) ? "used" : ""}`, dataset: { a } },
      h("span", { class: "ha", title: `0x${hex(a)}` }, this.panel.addr(a)), h("span", {}, hex(v)), h("span", {}, v), h("span", {}, decode([v], "int16")),
      wide("uint32"), wide("int32"), wide("float32"), h("span", { class: "l" }, ascii([v])));
    this.cells.set(a, el);
    return el;
  }

  findRows() {
    const t = this.t;
    if (!this.query.trim()) return [h("p", { class: "empty" }, `${t.find_label}. ${t.find_help}`)];
    const hits = findValue(this.data, this.query);
    if (!hits?.length) return [h("p", { class: "empty" }, t.find_none)];
    return [h("div", { class: "gap" }, t.find_hits(hits.length)),
      h("div", { class: "list" }, hits.map((hit) => h("button", { class: "item", onclick: () => {
        this.scale = hit.scale;
        this.select(hit.address, TYPES[hit.type].regs);
      } }, h("span", { class: "txt" }, h("b", {}, `${t.register} ${this.panel.addr(hit.address)}`),
        h("span", { class: "sub" }, [hit.type.toUpperCase(), hit.order, hit.scale !== 1 ? `× ${this.panel.num(hit.scale)}` : null].filter(Boolean).join(" · "))),
      h("span", { class: "val" }, this.panel.num(hit.value)))))];
  }

  // ── Selection ───────────────────────────────────────────────────────────
  cellAt(e) {
    const el = this.panel.shadowRoot.elementFromPoint(e.clientX, e.clientY)?.closest("[data-a]");
    return el && this.gridEl.contains(el) ? Number(el.dataset.a) : null;
  }

  down(e) {
    if (e.button) return;
    const a = this.cellAt(e);
    if (a === null) return;
    if (e.shiftKey && this.sel) {
      const from = Math.min(this.sel.start, a);
      this.select(from, Math.max(this.sel.start + this.sel.len - 1, a) - from + 1);
      e.preventDefault();
      return;
    }
    // Fingers scroll; only a mouse or a pen drags a selection.
    if (e.pointerType !== "touch") this.drag = a;
    this.select(a, 1);
  }

  move(e) {
    if (this.drag === null || this.drag === undefined || !(e.buttons & 1)) return;
    const a = this.cellAt(e);
    if (a === null) return;
    const from = Math.min(this.drag, a);
    const len = Math.abs(this.drag - a) + 1;
    if (from !== this.sel?.start || len !== this.sel?.len) this.select(from, len);
  }

  key(e) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: this.mode === "list" ? -1 : -this.columns, ArrowDown: this.mode === "list" ? 1 : this.columns }[e.key];
    if (!step || !this.sel || this.mode === "find") return;
    e.preventDefault();
    if (e.shiftKey) {
      this.select(this.sel.start, Math.max(1, this.sel.len + step));
      return;
    }
    let a = this.sel.start + step;
    const min = Math.min(...[this.data.keys().next().value ?? 0]);
    while (a >= min && a <= 65535 && !this.data.has(a)) a += Math.sign(step); // jump over holes
    if (!this.data.has(a)) return;
    this.select(a, 1);
    this.cells.get(a)?.scrollIntoView({ block: "nearest" });
  }

  select(start, len) {
    this.sel = { start, len: Math.min(len, 125, 65536 - start) };
    this.paint();
    this.drawInspector();
  }

  paint() {
    const { start, len } = this.sel ?? { start: -1, len: 0 };
    for (const el of this.painted ?? []) el.classList.remove("sel");
    this.painted = [];
    for (let a = start; a < start + len; a++) {
      const el = this.cells.get(a);
      if (el) this.painted.push(el);
      el?.classList.add("sel");
    }
  }

  // ── Inspector ───────────────────────────────────────────────────────────
  // A decoded value for people; integers get the chosen factor, too.
  show(value, type, scale = 1) {
    if (value === null || value === undefined) return this.t.none;
    if (typeof value === "bigint") return scale === 1 ? String(value) : this.panel.num(Number(value) * scale);
    if (!Number.isFinite(value)) return Number.isNaN(value) ? "NaN" : value > 0 ? "∞" : "−∞";
    return this.panel.num(value * scale, TYPES[type]?.float ? (type === "float64" ? 12 : 7) : 15);
  }

  // Which requests of integrations cover the first selected address.
  usedBy(start) {
    const t = this.t;
    const blocks = this.used.get(start);
    if (!blocks) return "";
    return h("section", { class: "section" }, h("h3", {}, t.requested), blocks.map((b) =>
      h("div", { class: "kv" }, h("span", {}, `${b.kind === "read" ? t.heard_read : t.heard_write} ${this.panel.addr(b.address)}${b.count > 1 ? `–${this.panel.addr(b.address + b.count - 1)}` : ""}`),
        h("b", {}, b.every !== null ? t.about_every(span(b.every)) : t.times(b.requests)))));
  }

  drawInspector() {
    const t = this.t;
    const scroll = this.inspEl.scrollTop;
    if (!this.sel || !this.data.size) {
      this.inspEl.replaceChildren(...(this.data.size ? [h("p", { class: "empty" }, t.select_hint)] : []));
      return;
    }
    const { start, len } = this.sel;
    const regs = (n) => Array.from({ length: n }, (_, i) => this.data.get(start + i));
    const first = this.data.get(start);
    const was = this.previous.get(start);
    const head = h("div", { class: "insp-head" },
      h("div", { class: "stitle" }, h("b", {}, len > 1 ? `${this.panel.addr(start)}–${this.panel.addr(start + len - 1)}` : `${t.register} ${this.panel.addr(start)}`),
        h("span", { class: "sub" }, `0x${hex(start)} · ${this.isBits ? t.bits_n(len) : t.registers(len)}${was !== undefined ? ` · ${t.before(this.isBits ? was : hex(was))}` : ""}`)),
      h("button", { class: "icon-btn", title: t.shorter, disabled: len <= 1, onclick: () => this.select(start, len - 1) }, icon("minus")),
      h("button", { class: "icon-btn", title: t.longer, onclick: () => this.select(start, len + 1) }, icon("plus")));
    if (this.isBits) {
      this.inspEl.replaceChildren(head, h("div", { class: "kv" }, h("span", {}, t.bits), h("b", { class: "mono" }, regs(len).map((v) => v ?? "·").join(""))), h("div", { class: "insp-body" }, this.usedBy(start)));
      return;
    }
    const pick = (n) => () => this.select(start, n);
    const kv = (label, value, n = null) => h(n ? "button" : "div", { class: "kv", onclick: n ? pick(n) : null }, h("span", {}, label), h("b", { class: "mono" }, value));
    const table = (types, n) => {
      const parts = regs(n);
      return h("div", { class: `otab o${n}`, onclick: pick(n) },
        h("span", {}), types.map((ty) => h("span", { class: "oh" }, ty.toUpperCase())),
        ORDERS.map(({ id }) => [h("span", { class: "ol", title: t.order_help[id] }, id),
          types.map((ty) => h("span", { class: "mono" }, this.show(decode(parts, ty, id), ty, this.scale)))]));
    };
    const section = (title, ...body) => h("section", { class: "section" }, h("h3", {}, title), ...body);
    const stamps = ORDERS.slice(0, 2).map(({ id }) => [id, timestamp(decode(regs(2), "uint32", id))]).filter(([, d]) => d);
    const packed = bcd([first]);
    const packed2 = bcd(regs(2));
    this.inspEl.replaceChildren(head,
      h("div", { class: "insp-body" },
        h("div", { class: "row" }, h("span", { class: "muted small" }, t.factor), h("div", { class: "segment small" }, SCALES.map((s) =>
          h("button", { class: this.scale === s ? "active" : "", onclick: () => { this.scale = s; this.drawInspector(); } }, `×${this.panel.num(s)}`)))),
        section(t.bits16,
          kv("UINT16", this.show(first ?? null, "uint16", this.scale), 1), kv("INT16", this.show(decode([first], "int16"), "int16", this.scale), 1),
          kv("HEX", first === undefined ? t.none : `0x${hex(first)}`), kv(t.bytes, first === undefined ? t.none : [...toBytes([first])].join(" · ")),
          packed !== null && first > 9 ? kv("BCD", packed) : "",
          first === undefined ? "" : h("div", { class: "bitrow", title: bits(first) }, Array.from({ length: 16 }, (_, i) => 15 - i).map((i) =>
            h("span", { class: (first >> i) & 1 ? "one" : "" }, h("i", {}, i), (first >> i) & 1)))),
        section(t.bits32, table(["uint32", "int32", "float32"], 2), packed2 !== null && packed2 > 9999 ? kv("BCD", packed2, 2) : ""),
        section(t.bits64, table(["uint64", "int64", "float64"], 4)),
        section(t.text_time,
          kv(t.text, string(regs(len)) || t.none), kv(t.text_swapped, string(regs(len), true) || t.none),
          ...stamps.map(([id, d]) => kv(`${t.time} ${id}`, d.toLocaleString(this.panel.lang), 2))),
        this.usedBy(start)));
    this.inspEl.scrollTop = scroll;
  }
}
