// The buses: what Home Assistant uses already, and links added by hand.
import { field, input, select, whole } from "./form.js";
import { h, icon } from "./util.js";

const KIND_ICONS = { shared: "share-variant-outline", yaml: "file-code-outline", saved: "lan" };

export class BusesView {
  constructor(panel) {
    this.panel = panel;
  }

  render() {
    this.root = h("div", { class: "view stack" });
    this.sync();
    return this.root;
  }

  sync() {
    if (!this.root) return;
    const t = this.panel.t;
    this.root.replaceChildren(
      h("div", { class: "note" }, icon("shield-check-outline"), h("span", {}, h("b", {}, t.read_only), ` – ${t.read_only_help}`)),
      h("p", { class: "hint" }, t.buses_intro),
      this.panel.buses.length ? h("div", { class: "cards" }, this.panel.buses.map((b) => this.card(b))) : h("p", { class: "empty" }, t.no_bus),
      h("button", { class: "btn", onclick: () => this.edit() }, icon("plus"), t.add_bus));
  }

  card(b) {
    const t = this.panel.t;
    const open = (unit) => this.panel.explorer.open({ bus: b.id, unit: String(unit) });
    return h("div", { class: "tile" },
      h("div", { class: "top" }, icon(KIND_ICONS[b.kind]), h("span", { class: "name" }, b.title), h("span", { class: `pill ${b.connected ? "ok" : ""}` }, b.connected ? t.connected : t.idle)),
      h("div", { class: "mono small muted" }, b.endpoint),
      h("div", { class: "small muted" }, t.kinds[b.kind], b.users.length ? "" : ` · ${t.no_users}`),
      ...b.users.map((u) => h("div", { class: "user" }, h("span", { class: "grow" }, u.title),
        u.units.map((n) => h("button", { class: "chip", title: t.open_explorer, onclick: () => open(n) }, `ID ${n}`)))),
      h("div", { class: "acts" },
        h("button", { class: "chip act", onclick: () => this.panel.scanner.findUnits(b.id) }, icon("radar"), t.find_devices),
        h("button", { class: "chip act", onclick: () => this.panel.monitor.open(b.id) }, icon("ear-hearing"), t.monitor),
        b.saved ? h("button", { class: "icon-btn", title: t.edit, onclick: () => this.edit(b.saved) }, icon("pencil-outline")) : "",
        b.saved ? h("button", { class: "icon-btn", title: t.delete, onclick: () => this.remove(b) }, icon("delete-outline")) : ""));
  }

  async remove(b) {
    if (!confirm(this.panel.t.delete_confirm(b.title))) return;
    try {
      this.panel.setBuses((await this.panel.call("bus_delete", { bus_id: b.id })).buses);
    } catch (err) {
      this.panel.toast(err?.message ?? String(err));
    }
  }

  edit(saved = null) {
    const t = this.panel.t;
    const f = { name: "", type: "tcp", host: "", port: "502", device: "", baudrate: "9600", bytesize: "8", parity: "N", stopbits: "1", framer: "rtu", ...saved };
    const body = h("form", { class: "dform" });
    const err = h("p", { class: "bad" });
    const text = (key, label, props, help) => field(label, input(f[key], (v) => (f[key] = v), props), { help });
    const pick = (key, label, options) => field(label, select(f[key], options, (v) => { f[key] = v; if (key === "type") draw(); }));
    const draw = () => body.replaceChildren(
      text("name", t.name, { required: true }),
      pick("type", t.type, Object.entries(t.types)),
      ...(f.type === "serial"
        ? [text("device", t.device, { placeholder: t.device_help }), pick("baudrate", t.baudrate, [...new Set([1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, Number(f.baudrate)])].map((b) => [b, b])),
          pick("bytesize", t.bytesize, [[8, 8], [7, 7]]), pick("parity", t.parity, Object.entries(t.parities)), pick("stopbits", t.stopbits, [[1, 1], [2, 2]]), pick("framer", t.framer, [["rtu", "RTU"], ["ascii", "ASCII"]])]
        : [text("host", t.host, { placeholder: "192.168.1.50" }), text("port", t.port, { inputmode: "numeric" })]),
      h("p", { class: "hint" }, t.second_link), err,
      h("div", { class: "acts end" }, h("button", { class: "chip act", type: "button", onclick: () => close() }, t.cancel), h("button", { class: "btn", type: "submit" }, t.save)));
    body.addEventListener("submit", async (e) => {
      e.preventDefault();
      const serial = f.type === "serial";
      const bus = serial
        ? { name: f.name.trim(), type: "serial", device: f.device.trim(), baudrate: Number(f.baudrate), bytesize: Number(f.bytesize), parity: f.parity, stopbits: Number(f.stopbits), framer: f.framer }
        : { name: f.name.trim(), type: f.type, host: f.host.trim(), port: whole(f.port, 1, 65535) };
      if (saved) bus.id = saved.id;
      if (Object.values(bus).some((v) => v === null || v === "")) return void (err.textContent = t.bad_number);
      try {
        const r = await this.panel.call("bus_save", { bus });
        close();
        if (!saved) {
          this.panel.explorer.set("bus", r.id);
          this.panel.scanner.set("bus", r.id);
        }
        this.panel.setBuses(r.buses);
      } catch (e2) {
        err.textContent = e2?.message ?? String(e2);
      }
    });
    draw();
    const close = this.panel.dialog(saved ? t.edit_bus : t.add_bus, body);
  }
}
