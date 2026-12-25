// ModbusTools panel: read registers by hand, scan ranges, and list the buses.
import { BusesView } from "./buses.js";
import { ExplorerView } from "./explorer.js";
import { blocksOf } from "./heard.js";
import { texts } from "./i18n.js";
import { MonitorView } from "./monitor.js";
import { ScannerView } from "./scanner.js";
import { STYLE } from "./style.js";
import { fireEvent, h, icon } from "./util.js";

const PHONE = 760;

class ModbusToolsPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.buses = [];
    this.base = this.recall("base", { value: 0 }).value;
    this.addr = (a) => a + this.base;
    this.view = "explorer";
    this.explorer = new ExplorerView(this);
    this.scanner = new ScannerView(this);
    this.monitor = new MonitorView(this);
    this.busesView = new BusesView(this);
  }

  // Height of the visible area below the panel's top (iOS safe areas, companion app)
  connectedCallback() {
    this._fit = () => {
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const top = Math.max(0, this.getBoundingClientRect().top);
      this.style.height = `${Math.max(240, Math.floor(vh - top))}px`;
      const phone = this.clientWidth > 0 && this.clientWidth <= PHONE;
      if (phone !== this.phone) {
        this.phone = phone;
        this.toggleAttribute("phone", phone);
        this.explorer.pane.refresh();
        this.scanner.pane.refresh();
        this.monitor.pane.refresh();
      }
    };
    this._fit();
    requestAnimationFrame(this._fit);
    window.addEventListener("resize", this._fit);
    window.visualViewport?.addEventListener("resize", this._fit);
    this._visible = () => {
      if (document.visibilityState !== "visible" || !this.shell) return;
      this.load();
      this.explorer.schedule();
      if (this.view === "monitor") this.monitor.load();
    };
    document.addEventListener("visibilitychange", this._visible);
    if (this.shell) {
      this.load();
      this.setView(this.view); // subscriptions ended when the panel was left
    }
  }

  disconnectedCallback() {
    window.removeEventListener("resize", this._fit);
    window.visualViewport?.removeEventListener("resize", this._fit);
    document.removeEventListener("visibilitychange", this._visible);
    this.explorer.stop();
    this.scanner.leave();
    this.monitor.leave();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    this.t = texts(hass);
    this.lang = hass.locale?.language ?? hass.language ?? "en";
    this.toggleAttribute("sidebar-hidden", hass?.dockedSidebar === "always_hidden");
    if (first) this.start();
  }

  get hass() {
    return this._hass;
  }

  set narrow(v) {
    this.toggleAttribute("narrow", !!v);
  }

  set panel(_v) {}
  set route(_v) {}

  // ── Helpers for the views ───────────────────────────────────────────────
  call(type, data = {}) {
    return this.hass.callWS({ type: `modbus_tools/${type}`, ...data });
  }

  // Mark in a data view what integrations request, if the bus was listened to.
  async markUsage(pane, { bus, unit, table }) {
    const { heard } = await this.call("monitor", { bus }).catch(() => ({}));
    pane.setUsage(blocksOf(heard, unit, table));
  }

  num(value, digits = 7) {
    const size = Math.abs(value);
    if (size && (size >= 1e15 || size < 1e-5)) return value.toExponential(4).replace(".", (0.5).toLocaleString(this.lang)[1]);
    return value.toLocaleString(this.lang, { maximumSignificantDigits: digits, useGrouping: false });
  }

  toast(message) {
    fireEvent(this, "hass-notification", { message });
  }

  recall(key, defaults) {
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem(`modbus_tools_${key}`)) };
    } catch {
      return { ...defaults };
    }
  }

  remember(key, value) {
    localStorage.setItem(`modbus_tools_${key}`, JSON.stringify(value));
  }

  // The address fields keep their digits: whoever switches means the manual's.
  setBase(value) {
    this.base = value;
    this.remember("base", { value });
    this.current.sync();
  }

  dialog(title, body) {
    const close = () => box.remove();
    const box = h("div", { class: "modal", onclick: (e) => e.target === box && close(), onkeydown: (e) => e.key === "Escape" && close() },
      h("div", { class: "dlg", role: "dialog", "aria-label": title }, h("div", { class: "dhead" }, h("b", {}, title), h("button", { class: "icon-btn", type: "button", title: this.t.cancel, onclick: close }, icon("close"))), h("div", { class: "dbody" }, body)));
    this.shadowRoot.append(box);
    box.querySelector("input, .icon-btn")?.focus();
    return close;
  }

  addBus() {
    this.setView("buses");
    this.busesView.edit();
  }

  // ── Views ───────────────────────────────────────────────────────────────
  start() {
    const t = this.t;
    this.tabs = {};
    const tab = (key, label, ico) =>
      (this.tabs[key] = h("button", { class: "tab", title: label, onclick: () => this.setView(key) }, icon(ico, "ico tico"), h("span", { class: "tl" }, label)));
    this.main = h("main", {});
    this.shadowRoot.replaceChildren(h("style", {}, STYLE),
      h("header", {},
        h("button", { class: "icon-btn menu-btn", title: "Menu", onclick: () => fireEvent(this, "hass-toggle-menu") }, icon("menu")),
        h("div", { class: "brand" }, icon("magnify-scan"), h("span", { class: "name" }, "ModbusTools")),
        h("nav", { class: "tabs" }, tab("explorer", t.explorer, "table-search"), tab("scanner", t.scanner, "radar"), tab("monitor", t.monitor, "ear-hearing"), tab("buses", t.buses, "lan")),
        h("span", { class: "grow" }),
        h("span", { class: "ro", title: t.read_only_help }, icon("shield-check-outline"), h("span", { class: "tl" }, t.read_only))),
      this.main);
    this.shell = true;
    this.main.replaceChildren(h("p", { class: "empty" }, t.loading));
    this.load().then(() => this.setView(this.view));
  }

  get current() {
    return { explorer: this.explorer, scanner: this.scanner, monitor: this.monitor, buses: this.busesView }[this.view];
  }

  async load() {
    try {
      const { buses } = await this.call("buses");
      const changed = JSON.stringify(buses) !== JSON.stringify(this.buses);
      if (changed) this.setBuses(buses);
    } catch (err) {
      this.toast(`${this.t.load_failed}: ${err?.message ?? err}`);
    }
  }

  setBuses(buses) {
    this.buses = buses;
    // With one bus there is nothing to choose.
    for (const view of [this.explorer, this.scanner, this.monitor]) {
      if (!buses.some((b) => b.id === view.f.bus) && buses.length === 1) view.set("bus", buses[0].id);
    }
    if (this.current.root?.isConnected) this.current.sync();
  }

  setView(view) {
    if (view !== "explorer") this.explorer.stop();
    if (view !== "scanner") this.scanner.leave();
    if (view !== "monitor") this.monitor.leave();
    this.view = view;
    for (const [k, el] of Object.entries(this.tabs)) el.classList.toggle("active", k === view);
    this.main.replaceChildren(this.current.render());
    if (view === "buses") this.load();
  }
}

customElements.define("modbus-tools-panel", ModbusToolsPanel);
