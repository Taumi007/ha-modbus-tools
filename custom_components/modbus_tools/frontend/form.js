// Form pieces shared by the views.
import { h } from "./util.js";

export function field(label, control, { help, cls = "" } = {}) {
  return h("label", { class: `fld ${cls}`, title: help }, h("span", { class: "fl" }, label), control);
}

export function input(value, onchange, props = {}) {
  return h("input", { class: "text", type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", value: value ?? "", oninput: (e) => onchange(e.target.value), ...props });
}

export function select(value, options, onchange, props = {}) {
  return h("select", { class: "text", onchange: (e) => onchange(e.target.value), ...props },
    options.map(([v, label]) => h("option", { value: v, selected: String(v) === String(value) }, label)));
}

export function segment(value, options, onchange) {
  return h("div", { class: "segment" }, options.map(([v, label, title]) =>
    h("button", { type: "button", title, class: v === value ? "active" : "", onclick: () => onchange(v) }, label)));
}

// A whole number within limits, or null.
export function whole(text, min, max) {
  const s = String(text).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

export function decimal(text, min, max) {
  const n = Number(String(text).trim().replace(",", "."));
  return String(text).trim() !== "" && n >= min && n <= max ? n : null;
}

export function busField(panel, value, onchange) {
  const t = panel.t;
  const known = panel.buses.some((b) => b.id === value);
  return field(t.bus, select(known ? value : "", [...(known ? [] : [["", t.choose_bus]]), ...panel.buses.map((b) => [b.id, `${b.title} (${b.endpoint})`])], onchange), { cls: "wide" });
}

export function tableField(panel, value, onchange) {
  const t = panel.t;
  return h("div", { class: "fld seg" }, h("span", { class: "fl" }, t.table),
    segment(value, ["holding", "input", "coil", "discrete"].map((k) => [k, t.tables[k], t.tables_help[k]]), onchange));
}

export function baseField(panel) {
  const t = panel.t;
  return h("div", { class: "fld", title: t.base_help }, h("span", { class: "fl" }, t.base),
    segment(panel.base, [[0, "0"], [1, "1"]], (v) => panel.setBase(v)));
}
