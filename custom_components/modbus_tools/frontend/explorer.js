// Read a range by hand, once or repeatedly.
import { hexBytes, parseAddress, requestPdu, responsePdu } from "./decode.js";
import { baseField, busField, decimal, field, input, select, tableField, whole } from "./form.js";
import { errorText } from "./i18n.js";
import { DataPane } from "./pane.js";
import { h, icon } from "./util.js";

export class ExplorerView {
  constructor(panel) {
    this.panel = panel;
    this.pane = new DataPane(panel);
    this.f = panel.recall("explorer", { bus: "", unit: "1", table: "holding", address: "0", count: "16", timeout: "3", block: "125" });
    this.every = 0;
    this.log = [];
  }

  render() {
    this.formEl = h("div", {});
    this.statusEl = h("div", { class: "status" });
    this.paneBox = h("div", { class: "pane-box" });
    this.logEl = h("div", {});
    this.root = h("div", { class: "view stack" }, this.formEl, this.statusEl, this.paneBox, this.logEl);
    this.drawForm();
    this.drawResult();
    return this.root;
  }

  // The bus list or a setting outside changed.
  sync() {
    this.drawForm();
    this.drawResult();
  }

  set(key, value) {
    this.f[key] = value;
    this.panel.remember("explorer", this.f);
  }

  // Jump here from another view and read at once.
  open(values) {
    this.stop();
    Object.assign(this.f, values);
    this.panel.remember("explorer", this.f);
    this.panel.setView("explorer");
    this.read();
  }

  drawForm() {
    const t = this.panel.t;
    if (!this.panel.buses.length) {
      this.formEl.replaceChildren(h("div", { class: "card-box" }, h("p", {}, t.no_bus), h("button", { class: "btn", onclick: () => this.panel.addBus() }, icon("plus"), t.to_buses)));
      return;
    }
    const f = this.f;
    const yaml = f.bus.startsWith("yaml:");
    this.readBtn = h("button", { class: "btn", type: "submit" }, icon("download-outline"), h("span", {}, t.read));
    const form = h("form", { class: "form", onsubmit: (e) => { e.preventDefault(); this.read(); } },
      busField(this.panel, f.bus, (v) => { this.set("bus", v); this.drawForm(); }),
      field(t.unit, input(f.unit, (v) => this.set("unit", v), { inputmode: "numeric" }), { help: t.unit_help, cls: "tiny" }),
      tableField(this.panel, f.table, (v) => { this.set("table", v); this.drawForm(); }),
      field(t.address, input(f.address, (v) => this.set("address", v)), { help: t.address_help, cls: "short" }),
      field(t.count, input(f.count, (v) => this.set("count", v), { inputmode: "numeric" }), { help: t.count_help, cls: "tiny" }),
      this.readBtn,
      field(t.auto, select(this.every, [[0, t.auto_off], ...[1, 2, 5, 10, 30].map((s) => [s, t.every(s)])], (v) => this.repeat(Number(v))), { cls: "short" }),
      h("button", { class: `chip act ${this.more ? "active" : ""}`, type: "button", onclick: () => { this.more = !this.more; this.drawForm(); } }, icon("tune-variant"), t.advanced));
    const more = this.more ? h("div", { class: "form sub" },
      baseField(this.panel),
      yaml ? h("p", { class: "hint" }, t.timeout_yaml) : field(t.timeout, input(f.timeout, (v) => this.set("timeout", v), { inputmode: "decimal" }), { help: t.timeout_help, cls: "tiny" }),
      field(t.block, input(f.block, (v) => this.set("block", v), { inputmode: "numeric" }), { help: t.block_help, cls: "tiny" }),
      yaml ? "" : h("button", { class: "chip act", type: "button", onclick: () => this.identify() }, icon("card-account-details-outline"), t.identify),
      h("p", { class: "hint full" }, `${t.base}: ${t.base_help} ${yaml ? "" : `${t.timeout}: ${t.timeout_help}`} ${t.block}: ${t.block_help}`)) : "";
    this.formEl.replaceChildren(h("div", { class: "card-box" }, form, more));
  }

  // What the form asks for, or null after telling what is wrong.
  request() {
    const t = this.panel.t;
    const f = this.f;
    const typed = parseAddress(f.address);
    const address = typed === null ? null : typed - this.panel.base;
    if (address === null || address < 0 || address > 65535) return this.problem(t.bad_address);
    const unit = whole(f.unit, 0, 255);
    const count = whole(f.count, 1, 2000);
    const timeout = decimal(f.timeout, 0.1, 30);
    const block = whole(f.block, 1, 2000);
    if (!this.panel.buses.some((b) => b.id === f.bus) || [unit, count, timeout, block].includes(null)) return this.problem(t.bad_number);
    const msg = { bus: f.bus, unit, table: f.table, address, count, timeout };
    // 125 is "as much as possible"; coils allow far more per request.
    if (block !== 125) msg.block = block;
    return msg;
  }

  problem(message) {
    this.stop();
    this.error = message;
    this.drawStatus();
    return null;
  }

  async read() {
    if (this.busy) return;
    const msg = this.request();
    if (!msg) return;
    const key = JSON.stringify([msg.bus, msg.unit, msg.table, msg.address, msg.count]);
    this.busy = true;
    this.error = null;
    this.readBtn?.classList.add("busy");
    const started = performance.now();
    try {
      const r = await this.panel.call("read", msg);
      if (key !== this.key) {
        this.pane.reset(msg.table);
        this.pane.add(r.chunks);
        const first = this.pane.data.keys().next().value;
        if (first !== undefined) this.pane.sel = { start: first, len: 1 };
      } else this.pane.replace(r.chunks);
      this.key = key;
      await this.panel.markUsage(this.pane, msg);
      this.table = msg.table;
      this.log = r.requests;
      this.took = Math.round(performance.now() - started);
      this.at = new Date();
      const failed = r.aborted ?? (this.pane.data.size ? null : r.chunks.at(-1)?.error);
      if (failed) this.error = errorText(this.panel.t, failed);
    } catch (err) {
      this.error = err?.message ?? String(err);
    }
    this.busy = false;
    this.readBtn?.classList.remove("busy");
    this.drawResult();
    this.schedule();
  }

  repeat(seconds) {
    this.every = seconds;
    clearTimeout(this.timer);
    if (seconds) this.read();
  }

  // The next read starts after the last answer, so a slow bus never piles up.
  schedule() {
    clearTimeout(this.timer);
    if (this.every && this.root?.isConnected && document.visibilityState === "visible") this.timer = setTimeout(() => this.read(), this.every * 1000);
  }

  stop() {
    clearTimeout(this.timer);
    if (!this.every) return;
    this.every = 0;
    if (this.formEl) this.drawForm();
  }

  async identify() {
    const t = this.panel.t;
    const msg = this.request();
    if (!msg) return;
    try {
      const r = await this.panel.call("identify", { bus: msg.bus, unit: msg.unit, timeout: msg.timeout });
      const lines = Object.entries(r.objects ?? {}).map(([k, v]) => [t.id_objects[k] ?? `#${k}`, v]);
      if (r.server_id) lines.push([t.server_id, r.server_id]);
      this.panel.dialog(`${t.identify} – ${t.unit_n(msg.unit)}`, lines.length ? lines.map(([k, v]) => h("div", { class: "kv" }, h("span", {}, k), h("b", {}, v))) : h("p", {}, t.identify_none));
    } catch (err) {
      this.panel.dialog(t.identify, h("p", {}, err?.message ?? String(err)));
    }
  }

  drawStatus() {
    const t = this.panel.t;
    const size = this.pane.data.size;
    const missing = this.pane.gaps.reduce((n, g) => n + g.count, 0);
    this.statusEl.replaceChildren(...[
      this.error ? h("span", { class: "pill bad" }, this.error) : null,
      size ? h("span", { class: "pill ok" }, t.answered(size)) : null,
      size && missing ? h("span", { class: "pill warn" }, t.refused(missing)) : null,
      this.at ? h("span", { class: "muted small" }, t.last_read(this.at.toLocaleTimeString(this.panel.lang), this.took)) : null,
    ].filter(Boolean));
  }

  drawResult() {
    const t = this.panel.t;
    this.drawStatus();
    if (!this.pane.data.size) {
      this.paneBox.replaceChildren(...(this.key || this.error ? this.pane.gaps.slice(0, 20).map((g) => this.pane.gapLine(g)) : this.panel.buses.length ? [h("p", { class: "empty" }, t.start_hint)] : []));
    } else if (!this.pane.root?.isConnected) this.paneBox.replaceChildren(this.pane.render());
    else this.pane.refresh();
    this.drawLog();
  }

  drawLog() {
    const t = this.panel.t;
    if (!this.log.length) return this.logEl.replaceChildren();
    const row = (r) => {
      const values = r.error ? null : Array.from({ length: r.count }, (_, i) => this.pane.data.get(r.address + i));
      const answer = responsePdu(this.table, values, r.error);
      return h("div", { class: "logrow" }, h("span", { class: "muted" }, `${r.ms} ms`),
        h("div", {}, h("div", {}, h("i", {}, "→"), hexBytes(requestPdu(this.table, r.address, r.count))),
          h("div", { class: r.error ? "bad" : "" }, h("i", {}, "←"), [answer ? hexBytes(answer) : null, r.error ? errorText(t, r.error) : null].filter(Boolean).join("  "))));
    };
    this.logEl.replaceChildren(h("details", { class: "card-box log", open: this.logOpen, ontoggle: (e) => (this.logOpen = e.target.open) },
      h("summary", {}, `${t.log} (${this.log.length})`), h("p", { class: "hint" }, t.log_help), h("div", { class: "logrows mono" }, this.log.map(row))));
  }
}
