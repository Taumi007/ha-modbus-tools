// Listen to what integrations request on a bus, without sending anything.
import { busField, segment } from "./form.js";
import { blocksOf, span, usage } from "./heard.js";
import { errorText } from "./i18n.js";
import { DataPane } from "./pane.js";
import { h, icon } from "./util.js";

const POLL = 3000;
const ROWS = 200;

export class MonitorView {
  constructor(panel) {
    this.panel = panel;
    this.pane = new DataPane(panel, { hideEmpty: true });
    this.f = panel.recall("monitor", { bus: "", show: "values" });
    this.state = null;
  }

  render() {
    this.formEl = h("div", {});
    this.spacesEl = h("div", { class: "chips" });
    this.resultEl = h("div", { class: "pane-box" });
    this.root = h("div", { class: "view stack" }, this.formEl, this.spacesEl, this.resultEl);
    this.draw();
    this.load();
    return this.root;
  }

  sync() {
    this.draw();
    this.load();
  }

  // Listening goes on in Home Assistant, only the updates here end.
  leave() {
    clearTimeout(this.timer);
  }

  set(key, value) {
    this.f[key] = value;
    this.panel.remember("monitor", this.f);
  }

  // Come here from the bus list.
  open(bus) {
    this.choose(bus);
    this.panel.setView("monitor");
  }

  choose(bus) {
    this.set("bus", bus);
    this.state = null;
    this.space = null;
    this.error = null;
  }

  get known() {
    return this.panel.buses.some((b) => b.id === this.f.bus);
  }

  async load(type = "monitor", data = {}) {
    clearTimeout(this.timer);
    if (!this.known) return;
    const bus = this.f.bus;
    const token = (this.token = {});
    try {
      const state = await this.panel.call(type, { bus, ...data });
      if (this.token !== token) return; // another bus or a newer answer
      this.state = state;
      this.error = null;
    } catch (err) {
      if (this.token !== token) return;
      this.error = err?.message ?? String(err);
    }
    if (!this.root?.isConnected) return;
    this.draw();
    if (this.state?.active && document.visibilityState === "visible") this.timer = setTimeout(() => this.load(), POLL);
  }

  act(action) {
    return this.load("monitor_set", { action });
  }

  draw() {
    this.drawForm();
    this.drawSpaces();
    this.drawResult();
  }

  drawForm() {
    const t = this.panel.t;
    // Updates only touch the status, so no button changes under someone's finger.
    const key = JSON.stringify([this.f.bus, this.state?.active, !!this.state?.heard, this.panel.buses]);
    if (this.formEl.firstChild && this.formKey === key) return this.drawStatus();
    this.formKey = key;
    if (!this.panel.buses.length) {
      this.formEl.replaceChildren(h("div", { class: "card-box" }, h("p", {}, t.no_bus), h("button", { class: "btn", onclick: () => this.panel.addBus() }, icon("plus"), t.to_buses)));
      return;
    }
    const { active, heard } = this.state ?? {};
    this.statusEl = h("div", { class: "status" });
    this.drawStatus();
    this.formEl.replaceChildren(h("div", { class: "card-box" },
      h("div", { class: "form" },
        busField(this.panel, this.f.bus, (v) => { this.choose(v); this.draw(); this.load(); }),
        active ? h("button", { class: "btn danger", onclick: () => this.act("stop") }, icon("stop"), t.listen_stop)
          : h("button", { class: "btn", disabled: !this.known, onclick: () => this.act("start") }, icon("ear-hearing"), t.listen_start),
        heard ? h("button", { class: "chip act", onclick: () => this.act("clear") }, icon("delete-outline"), t.listen_clear) : ""),
      this.statusEl,
      h("p", { class: "hint" }, t.listen_help)));
  }

  drawStatus() {
    const t = this.panel.t;
    const { active, heard } = this.state ?? {};
    const since = heard && new Date(heard.since).toLocaleString(this.panel.lang, { dateStyle: "short", timeStyle: "short" });
    this.statusEl?.replaceChildren(...[
      this.error ? h("span", { class: "pill bad" }, this.error) : null,
      active ? h("span", { class: "pill ok" }, t.listening) : heard ? h("span", { class: "pill" }, t.listen_stopped) : null,
      heard ? h("span", { class: "muted small" }, t.heard_since(since, heard.requests)) : null,
      heard?.dropped ? h("span", { class: "pill warn" }, t.heard_dropped(heard.dropped)) : null,
    ].filter(Boolean));
  }

  get spaces() {
    return this.state?.heard?.spaces ?? [];
  }

  // The integrations on this bus that hold the unit.
  users(unit) {
    const bus = this.panel.buses.find((b) => b.id === this.f.bus);
    return (bus?.users ?? []).filter((u) => u.units.includes(unit)).map((u) => u.title);
  }

  drawSpaces() {
    const t = this.panel.t;
    const same = (s) => s.unit === this.space?.unit && s.table === this.space?.table;
    if (!this.spaces.some(same)) this.space = this.spaces[0] ?? null;
    else this.space = this.spaces.find(same);
    this.spacesEl.hidden = !this.space;
    if (!this.space) return;
    this.spacesEl.replaceChildren(
      ...this.spaces.map((s) => h("button", { class: `chip ${s === this.space ? "active" : ""}`, title: this.users(s.unit).join(", "), onclick: () => { this.space = s; this.draw(); } },
        `ID ${s.unit} · ${t.tables[s.table]}`, h("span", { class: "muted" }, usage(blocksOf(this.state.heard, s.unit, s.table)).size))),
      h("span", { class: "grow" }),
      segment(this.f.show, [["values", t.heard_values], ["requests", t.heard_requests]], (v) => { this.set("show", v); this.draw(); }));
  }

  drawResult() {
    const t = this.panel.t;
    if (!this.space) {
      const text = !this.panel.buses.length ? "" : this.state?.active ? t.heard_nothing : t.listen_hint;
      return this.resultEl.replaceChildren(text ? h("p", { class: "empty" }, text) : "");
    }
    const { unit, table, chunks } = this.space;
    const blocks = blocksOf(this.state.heard, unit, table);
    const key = JSON.stringify([this.f.bus, unit, table, this.state.heard.since]);
    if (key !== this.key) this.pane.reset(table);
    this.key = key;
    this.pane.replace(chunks);
    this.pane.setUsage(blocks);
    if (!this.pane.sel && this.pane.data.size) this.pane.sel = { start: this.pane.data.keys().next().value, len: 1 };
    if (this.f.show === "requests") return this.resultEl.replaceChildren(this.requests(blocks));
    if (!this.pane.data.size) return this.resultEl.replaceChildren(h("p", { class: "empty" }, t.heard_no_values), ...this.pane.gaps.slice(0, 20).map((g) => this.pane.gapLine(g)));
    if (this.pane.root?.isConnected) this.pane.refresh();
    else this.resultEl.replaceChildren(this.pane.render());
  }

  requests(blocks) {
    const t = this.panel.t;
    const a = this.panel.addr;
    const time = (ms) => new Date(ms).toLocaleTimeString(this.panel.lang);
    const values = (b) => (b.written ? `${b.kind === "mask" ? "AND/OR " : ""}${b.written.slice(0, 8).join(", ")}${b.written.length > 8 ? " …" : ""}` : "");
    return h("div", { class: "list" }, blocks.slice(0, ROWS).map((b) => {
      const read = b.kind === "read";
      const seen = this.pane.data.has(b.address);
      return h("button", { class: "item", disabled: !seen, title: seen ? t.heard_show : null, onclick: () => { this.pane.sel = { start: b.address, len: Math.min(b.count, 125) }; this.set("show", "values"); this.draw(); } },
        icon(read ? "download-outline" : "pencil-outline"),
        h("span", { class: "txt" },
          h("b", {}, `${read ? t.heard_read : t.heard_write} ${b.count > 1 ? `${a(b.address)}–${a(b.address + b.count - 1)}` : a(b.address)}`),
          h("span", { class: "sub" }, [b.every !== null ? t.about_every(span(b.every)) : null, t.times(b.requests), t.last_at(time(b.last)), `${Math.round(b.ms)} ms`].filter(Boolean).join(" · "))),
        values(b) ? h("span", { class: "val mono" }, values(b)) : "",
        b.failed ? h("span", { class: `pill ${b.error ? "bad" : "warn"}`, title: b.error ? errorText(t, b.error) : null }, b.error ? errorText(t, b.error) : t.failed_n(b.failed)) : "");
    }), blocks.length > ROWS ? h("p", { class: "hint item" }, t.more_requests(blocks.length - ROWS)) : "");
  }
}
