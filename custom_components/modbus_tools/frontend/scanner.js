// Scan an address range of a device, or a bus for devices.
import { parseAddress, toCsv } from "./decode.js";
import { baseField, busField, decimal, field, input, segment, tableField, whole } from "./form.js";
import { errorText } from "./i18n.js";
import { DataPane } from "./pane.js";
import { debounce, h, icon } from "./util.js";

export class ScannerView {
  constructor(panel) {
    this.panel = panel;
    this.pane = new DataPane(panel, { hideEmpty: true });
    this.f = panel.recall("scanner", { kind: "registers", bus: "", unit: "1", table: "holding", from: "0", to: "999", ufrom: "1", uto: "247", probe: "0", block: "125", pause: "0", timeout: "3", utimeout: "1", pairs: false });
    this.scans = [];
    this.units = [];
    this.scan = null;
    this.drawSoon = debounce(() => this.drawResult(), 100);
  }

  render() {
    this.formEl = h("div", {});
    this.recentEl = h("div", { class: "chips" });
    this.statusEl = h("div", {});
    this.resultEl = h("div", { class: "pane-box" });
    this.root = h("div", { class: "view stack" }, this.formEl, this.recentEl, this.statusEl, this.resultEl);
    this.drawForm();
    this.drawResult();
    this.load();
    return this.root;
  }

  sync() {
    this.drawForm();
    this.drawResult();
  }

  // Leaving the view keeps the scan running, only the live updates end.
  leave() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  set(key, value) {
    this.f[key] = value;
    this.panel.remember("scanner", this.f);
  }

  // Look for devices on a bus, coming from the bus list.
  findUnits(bus) {
    Object.assign(this.f, { kind: "units", bus });
    this.panel.remember("scanner", this.f);
    this.panel.setView("scanner");
  }

  async load() {
    try {
      this.scans = (await this.panel.call("scan_list")).scans;
    } catch {
      return;
    }
    this.drawRecent();
    const id = this.scan?.id ?? this.scans[0]?.id;
    if (id && this.scans.some((s) => s.id === id)) this.watch(id);
  }

  drawForm() {
    const t = this.panel.t;
    if (!this.panel.buses.length) {
      this.formEl.replaceChildren(h("div", { class: "card-box" }, h("p", {}, t.no_bus), h("button", { class: "btn", onclick: () => this.panel.addBus() }, icon("plus"), t.to_buses)));
      return;
    }
    const f = this.f;
    const units = f.kind === "units";
    const yaml = f.bus.startsWith("yaml:");
    const text = (key, label, help, cls, mode = "numeric") => field(label, input(f[key], (v) => this.set(key, v), { inputmode: mode }), { help, cls });
    const running = this.scan?.state === "running";
    const form = h("form", { class: "form", onsubmit: (e) => { e.preventDefault(); this.start(); } },
      h("div", { class: "fld full" }, segment(f.kind, [["registers", t.scan_registers], ["units", t.scan_units]], (v) => { this.set("kind", v); this.drawForm(); })),
      busField(this.panel, f.bus, (v) => { this.set("bus", v); this.drawForm(); }),
      units ? "" : text("unit", t.unit, t.unit_help, "tiny"),
      tableField(this.panel, f.table, (v) => { this.set("table", v); this.drawForm(); }),
      units ? [text("ufrom", t.from, t.unit_help, "tiny"), text("uto", t.to, t.unit_help, "tiny"), text("probe", t.probe, t.probe_help, "tiny", "text")]
        : [text("from", t.from, t.address_help, "short", "text"), text("to", t.to, t.address_help, "short", "text")],
      running ? h("button", { class: "btn danger", type: "button", onclick: () => this.stop() }, icon("stop"), t.stop)
        : h("button", { class: "btn", type: "submit" }, icon("radar"), t.start),
      h("button", { class: `chip act ${this.more ? "active" : ""}`, type: "button", onclick: () => { this.more = !this.more; this.drawForm(); } }, icon("tune-variant"), t.advanced));
    const more = this.more ? h("div", { class: "form sub" },
      baseField(this.panel),
      yaml ? h("p", { class: "hint" }, t.timeout_yaml) : text(units ? "utimeout" : "timeout", t.timeout, t.timeout_help, "tiny", "decimal"),
      units ? "" : text("block", t.block, t.block_help, "tiny"),
      text("pause", `${t.pause} (ms)`, t.pause_help, "tiny"),
      units ? "" : h("label", { class: "check full" }, h("input", { type: "checkbox", checked: f.pairs, onchange: (e) => this.set("pairs", e.target.checked) }), h("span", {}, t.pairs, h("span", { class: "hint" }, t.pairs_help))),
      h("p", { class: "hint full" }, [yaml ? null : `${t.timeout}: ${t.timeout_help}`, units ? `${t.probe}: ${t.probe_help}` : `${t.block}: ${t.block_help}`, `${t.pause}: ${t.pause_help}`].filter(Boolean).join(" "))) : "";
    this.formEl.replaceChildren(h("div", { class: "card-box" }, form, units ? h("p", { class: "hint" }, t.units_help) : "", more));
  }

  request() {
    const t = this.panel.t;
    const f = this.f;
    const address = (text) => {
      const n = parseAddress(text);
      return n === null || n - this.panel.base < 0 || n - this.panel.base > 65535 ? null : n - this.panel.base;
    };
    const units = f.kind === "units";
    const start = units ? whole(f.ufrom, 0, 255) : address(f.from);
    const end = units ? whole(f.uto, 0, 255) : address(f.to);
    if (start === null || end === null || end < start) return this.problem(t.bad_range);
    const msg = { kind: f.kind, bus: f.bus, table: f.table, start, end, timeout: decimal(units ? f.utimeout : f.timeout, 0.1, 30), pause: whole(f.pause, 0, 10000) };
    if (units) msg.probe = address(f.probe);
    else {
      msg.unit = whole(f.unit, 0, 255);
      msg.pairs = f.pairs;
      const block = whole(f.block, 1, 2000);
      if (block !== 125) msg.block = block;
    }
    if (!this.panel.buses.some((b) => b.id === f.bus) || Object.values(msg).includes(null)) return this.problem(t.bad_number);
    return msg;
  }

  problem(message) {
    this.panel.toast(message);
    return null;
  }

  async start() {
    const msg = this.request();
    if (!msg) return;
    try {
      const scan = await this.panel.call("scan_start", msg);
      this.scans = [scan, ...this.scans].slice(0, 10);
      await this.watch(scan.id);
    } catch (err) {
      this.problem(err?.message ?? String(err));
    }
  }

  async stop() {
    await this.panel.call("scan_stop", { scan: this.scan.id }).catch(() => {});
  }

  async watch(id) {
    this.leave();
    const token = (this.token = {});
    const unsub = await this.panel.hass.connection.subscribeMessage((e) => this.token === token && this.event(e), { type: "modbus_tools/scan_subscribe", scan: id }).catch(() => null);
    // Another scan was chosen, or the view left, while this was on its way.
    if (this.token !== token || !this.root?.isConnected) unsub?.();
    else this.unsubscribe = unsub;
  }

  event(e) {
    const before = this.scan?.state;
    if (e.event === "snapshot") {
      const same = this.scan?.id === e.id;
      const sel = same ? this.pane.sel : null;
      this.pane.reset(e.config.table);
      this.pane.sel = sel;
      this.units = [];
      this.scan = {};
    }
    const { chunks, units, event, ...rest } = e;
    Object.assign(this.scan, rest);
    this.pane.add(chunks);
    this.units.push(...units);
    this.scans = this.scans.map((s) => (s.id === this.scan.id ? { ...s, ...rest } : s));
    if (before !== this.scan.state || event === "snapshot") {
      this.drawForm();
      this.drawRecent();
      if (this.scan.config.kind === "registers") this.mark();
    }
    this.drawStatus();
    // Drawing at most every now and then; the last event always gets drawn.
    const now = performance.now();
    if (this.scan.state !== "running" || now - (this.drawn ?? 0) > 1000) {
      this.drawn = now;
      this.drawResult();
    } else this.drawSoon();
  }

  // Show which of the found addresses integrations request already.
  async mark() {
    const { config, id } = this.scan;
    await this.panel.markUsage(this.pane, config);
    if (this.scan.id === id && this.root?.isConnected) this.drawResult();
  }

  label(s) {
    const c = s.config;
    if (c.kind === "units") return `ID ${c.start}–${c.end}`;
    return `ID ${c.unit} · ${this.panel.addr(c.start)}–${this.panel.addr(c.end)}`;
  }

  drawRecent() {
    const t = this.panel.t;
    this.recentEl.hidden = this.scans.length < 2;
    this.recentEl.replaceChildren(h("span", { class: "muted small" }, t.recent), ...this.scans.map((s) =>
      h("button", { class: `chip ${s.id === this.scan?.id ? "active" : ""}`, title: `${s.bus_title} · ${new Date(s.started).toLocaleString(this.panel.lang)}`, onclick: () => this.watch(s.id) },
        s.state === "running" ? icon("progress-clock") : "", this.label(s))));
  }

  drawStatus() {
    const t = this.panel.t;
    const s = this.scan;
    if (!s?.config) return this.statusEl.replaceChildren();
    const units = s.config.kind === "units";
    const found = units ? this.units.length : this.pane.data.size;
    const used = units ? 0 : [...this.pane.data.keys()].filter((a) => this.pane.used.has(a)).length;
    const tone = { running: "busy", finished: "ok", stopped: "warn", failed: "bad" }[s.state];
    this.statusEl.replaceChildren(h("div", { class: "card-box" },
      h("div", { class: "status" }, h("b", {}, `${s.bus_title} · ${this.label(s)}`), h("span", { class: `pill ${tone}` }, t.scan_state[s.state]),
        found ? h("span", { class: "pill ok" }, t.answered(found)) : "",
        used ? h("span", { class: "pill used", title: t.used_help }, t.used_n(used)) : "",
        h("span", { class: "muted small" }, units ? t.unit_progress(s.done, s.total) : t.scan_progress(s.done, s.total, s.requests)),
        h("span", { class: "grow" }),
        !units && found ? h("button", { class: "chip act", onclick: () => this.export() }, icon("download"), t.csv) : ""),
      s.state === "running" ? [h("div", { class: "track" }, h("i", { style: { width: `${(100 * s.done) / s.total}%` } })), h("p", { class: "hint" }, t.scan_background)] : "",
      s.state === "failed" ? h("p", { class: "bad" }, t.scan_reason[s.reason] ?? s.message) : ""));
  }

  drawResult() {
    if (!this.resultEl) return;
    const t = this.panel.t;
    this.drawStatus();
    const s = this.scan;
    if (!s?.config) return this.resultEl.replaceChildren(...(this.panel.buses.length ? [h("p", { class: "empty" }, t.scan_hint)] : []));
    const waiting = s.state === "running";
    if (s.config.kind === "units") {
      if (!this.units.length) return this.resultEl.replaceChildren(h("p", { class: "empty" }, waiting ? t.nothing_yet : t.no_units));
      return this.resultEl.replaceChildren(h("div", { class: "list" }, this.units.map((u) => h("button", { class: "item", onclick: () => this.panel.explorer.open({ bus: s.config.bus, unit: String(u.unit), table: s.config.table, address: String(this.panel.addr(s.config.probe)) }) },
        icon("chip"), h("span", { class: "txt" }, h("b", {}, t.unit_n(u.unit)),
          h("span", { class: "sub" }, u.error ? t.answered_refusal(errorText(t, u.error)) : t.answered_value(this.panel.addr(s.config.probe), u.value))),
        h("span", { class: "val muted" }, `${u.ms} ms`), icon("chevron-right")))));
    }
    if (!this.pane.data.size) {
      return this.resultEl.replaceChildren(waiting ? h("p", { class: "empty" }, t.nothing_yet) : h("div", {}, h("p", { class: "empty" }, t.nothing_found), ...this.pane.gaps.slice(0, 20).map((g) => this.pane.gapLine(g))));
    }
    if (this.pane.root?.isConnected) this.pane.refresh();
    else this.resultEl.replaceChildren(this.pane.render());
  }

  export() {
    const { config } = this.scan;
    const blob = new Blob([`\ufeff${toCsv(this.pane.data, this.pane.isBits)}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    h("a", { href: url, download: `modbus-${config.table}-id${config.unit}-${config.start}-${config.end}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
