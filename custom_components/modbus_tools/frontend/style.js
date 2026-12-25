// Styles: only Home Assistant theme variables, so light and dark follow the
// theme. The look follows ClimateMesh.

export const STYLE = `
:host {
  --mt-bg: var(--primary-background-color);
  --mt-card: var(--card-background-color, var(--ha-card-background, #fff));
  --mt-text: var(--primary-text-color);
  --mt-sub: var(--secondary-text-color);
  --mt-div: var(--divider-color);
  --mt-accent: var(--primary-color);
  --mt-raised: color-mix(in srgb, var(--mt-card) 88%, var(--mt-text) 12%);
  --mt-hover: color-mix(in srgb, var(--mt-card) 82%, var(--mt-text) 18%);
  --mt-sel: color-mix(in srgb, var(--mt-card) 75%, var(--mt-accent) 25%);
  --mt-ok: var(--success-color, #43a047);
  --mt-warn: var(--warning-color, #ffa600);
  --mt-bad: var(--error-color, #db4437);
  display: flex; flex-direction: column; height: 100vh; height: 100dvh; overflow: hidden;
  background: var(--mt-bg); color: var(--mt-text);
  font-family: var(--paper-font-body1_-_font-family, Roboto, system-ui, sans-serif); font-size: 14px;
  -webkit-tap-highlight-color: transparent;
}
* { box-sizing: border-box; }
button { font: inherit; color: inherit; cursor: pointer; }
.ico { flex: none; --mdc-icon-size: 20px; display: inline-flex; }
.muted { color: var(--mt-sub); }
.small { font-size: 12px; }
.grow { flex: 1; min-width: 0; }
.row { display: flex; align-items: center; gap: 8px; }
.empty { padding: 32px; color: var(--mt-sub); line-height: 1.5; }

header { flex: none; display: flex; align-items: center; gap: 8px; height: var(--header-height, 56px); padding: 0 8px; padding-left: max(8px, env(safe-area-inset-left));
  background: var(--app-header-background-color, var(--mt-card)); color: var(--app-header-text-color, var(--mt-text)); border-bottom: 1px solid var(--mt-div); }
.icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 50%; border: 0; background: transparent; flex: none; }
.icon-btn:hover { background: var(--mt-hover); }
.menu-btn { display: none; }
:host([narrow]) .menu-btn, :host([sidebar-hidden]) .menu-btn { display: inline-flex; }
.brand { display: flex; align-items: center; gap: 8px; font-size: 20px; padding-left: 8px; white-space: nowrap; }
.tabs { display: flex; align-self: stretch; margin-left: 8px; overflow-x: auto; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
.tab { flex: none; background: none; border: 0; border-bottom: 2px solid transparent; padding: 0 12px; min-width: 56px; color: inherit; opacity: .7; font-weight: 500; }
.tab.active { opacity: 1; border-bottom-color: currentColor; }
.tab .tico { display: none; --mdc-icon-size: 22px; }
@media (max-width: 560px) { .tab .tl { display: none; } .tab .tico { display: inline-flex; } .tab { min-width: 48px; padding: 0 10px; } }
:host([narrow]) .brand .name { display: none; }
:host([narrow]) header { gap: 4px; }
:host([narrow]) .brand { display: none; }
:host([narrow]) .tabs { margin-left: 0; }
:host([narrow]) .tab { padding: 0 8px; min-width: 44px; }

main { flex: 1; min-height: 0; position: relative; }
.view { position: absolute; inset: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
  padding: 16px max(16px, env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
.stack { display: flex; flex-direction: column; gap: 12px; }
.stack > * { flex: none; }
[hidden] { display: none !important; }
.mono { font-family: ui-monospace, "SF Mono", Menlo, Consolas, "Roboto Mono", monospace; }
.bad { color: var(--mt-bad); }
.hint { font-size: 12px; color: var(--mt-sub); line-height: 1.4; margin: 0; }
.ro { display: inline-flex; align-items: center; gap: 6px; padding-right: 12px; font-size: 13px; opacity: .8; }
@media (max-width: 560px) { .ro .tl { display: none; } }

/* Forms */
.card-box { border: 1px solid var(--mt-div); border-radius: 14px; background: var(--mt-card); padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
.card-box p { margin: 0; line-height: 1.5; }
.form { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
.form.sub { border-top: 1px solid var(--mt-div); padding-top: 12px; }
.fld { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.fld .fl { font-size: 12px; font-weight: 500; color: var(--mt-sub); white-space: nowrap; }
.fld.wide { flex: 1 1 240px; }
.fld.seg { flex: 0 1 360px; }
.fld.short { width: 130px; }
.fld.tiny { width: 92px; }
.full { flex-basis: 100%; }
.fld.full { align-items: flex-start; }
.fld.full .segment button { padding: 0 20px; }
input.text, select.text { width: 100%; min-width: 0; min-height: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--mt-div); background: var(--mt-raised); color: var(--mt-text); font: inherit; font-size: 16px; }
select.text { padding: 0 8px; }
select.slim { width: auto; max-width: 260px; min-height: 40px; font-size: 14px; }
input:focus-visible, select:focus-visible, button:focus-visible, summary:focus-visible { outline: 2px solid var(--mt-accent); outline-offset: 1px; }
.segment { display: flex; border: 1px solid var(--mt-div); border-radius: 10px; overflow: hidden; }
.segment button { flex: 1; min-height: 42px; border: 0; background: transparent; color: var(--mt-sub); padding: 0 14px; white-space: nowrap; }
.segment button + button { border-left: 1px solid var(--mt-div); }
.segment button.active { background: var(--mt-sel); color: var(--mt-text); font-weight: 600; }
.segment.small { display: inline-flex; }
.segment.small button { min-height: 38px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; --mdc-icon-size: 18px; padding: 0 12px; }
.segment.small button .ico { --mdc-icon-size: 18px; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; align-self: flex-start; min-height: 44px; padding: 0 20px; border: 0; border-radius: 22px; background: var(--mt-accent); color: var(--text-primary-color, #fff); font-weight: 500; white-space: nowrap; }
.form .btn, .form > .chip { align-self: flex-end; }
.btn.danger { background: var(--mt-bad); }
.btn:disabled { opacity: .5; cursor: default; }
.btn.busy { opacity: .6; }
.chip { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; border-radius: 18px; border: 1px solid var(--mt-div); background: var(--mt-card); font-size: 13px; font-weight: 500; white-space: nowrap; }
.chip:hover { background: var(--mt-hover); }
.chip.act { min-height: 44px; border-radius: 22px; padding: 0 16px; color: var(--mt-accent); }
.chip.active { background: var(--mt-sel); border-color: var(--mt-accent); }
.chips { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.check { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; cursor: pointer; }
.check input { width: 20px; height: 20px; margin: 0; accent-color: var(--mt-accent); flex: none; }
.check .hint { display: block; }
.pill { display: inline-flex; align-items: center; min-height: 22px; padding: 0 8px; border-radius: 11px; font-size: 12px; font-weight: 500; background: var(--mt-raised); color: var(--mt-sub); }
.pill.ok { color: var(--mt-ok); background: color-mix(in srgb, var(--mt-ok) 14%, transparent); }
.pill.warn { color: var(--mt-warn); background: color-mix(in srgb, var(--mt-warn) 14%, transparent); }
.pill.bad { color: var(--mt-bad); background: color-mix(in srgb, var(--mt-bad) 14%, transparent); }
.pill.busy { color: var(--mt-accent); background: color-mix(in srgb, var(--mt-accent) 14%, transparent); }
.status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.status:empty { display: none; }
.track { height: 8px; border-radius: 4px; background: var(--mt-raised); overflow: hidden; }
.track i { display: block; height: 100%; background: var(--mt-accent); transition: width .3s; }

/* Data: grid on the left, inspector on the right; stacked on phones */
.pane-box { flex: 1 0 auto; display: flex; flex-direction: column; min-height: 0; }
.pane { flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) 400px; border: 1px solid var(--mt-div); border-radius: 14px; background: var(--mt-card); overflow: hidden; height: max(460px, calc(100vh - 290px)); }
.pane-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.pane-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 10px 12px; border-bottom: 1px solid var(--mt-div); }
.pane-bar input.text { width: 160px; min-height: 40px; }
.grid-box { flex: 1; min-height: 0; overflow: auto; padding: 0 12px 12px; overscroll-behavior: contain; }
.grid-box:focus-visible { outline: none; }
.hrow { display: grid; grid-template-columns: 68px repeat(var(--n), minmax(40px, 58px)) auto; align-items: center; width: max-content; min-width: 100%;
  font: 14px/1 ui-monospace, "SF Mono", Menlo, Consolas, "Roboto Mono", monospace; user-select: none; -webkit-user-select: none; }
.hrow > * { padding: 9px 4px; }
.hrow:not(.head):hover { background: color-mix(in srgb, var(--mt-card) 95%, var(--mt-text)); }
.head { position: sticky; top: 0; z-index: 1; background: var(--mt-card); color: var(--mt-sub); font-size: 12px !important; border-bottom: 1px solid var(--mt-div); }
.ha { color: var(--mt-sub); font-variant-numeric: tabular-nums; }
.hc { text-align: center; border-radius: 5px; }
.hc[data-a] { cursor: pointer; }
.hc[data-a]:hover { background: var(--mt-hover); }
.hc.zero { color: var(--mt-sub); }
.hc.one { font-weight: 700; color: var(--mt-accent); }
.hc.used { box-shadow: inset 0 -2px var(--mt-accent); border-radius: 0; }
.lrow.used { box-shadow: inset 3px 0 var(--mt-accent); }
.pill.used { color: var(--mt-text); border-bottom: 2px solid var(--mt-accent); border-radius: 4px; }
.hc.miss { color: var(--mt-div); }
.hs { padding-left: 16px !important; color: var(--mt-sub); white-space: pre; letter-spacing: 1px; }
.changed { color: var(--mt-warn) !important; font-weight: 700; }
.hc.sel, .hc.sel:hover { background: var(--mt-accent); color: var(--text-primary-color, #fff) !important; }
.gap { padding: 8px 0; font-size: 12px; color: var(--mt-sub); border-block: 1px dashed var(--mt-div); margin: 4px 0; }
.gap + .gap { border-top: 0; margin-top: -4px; }
.gap b { font-variant-numeric: tabular-nums; }
.lrow { display: grid; grid-template-columns: 60px 52px 62px 66px 104px 104px 112px 50px; gap: 8px; width: max-content; min-width: 100%; cursor: pointer;
  font: 13px/1 ui-monospace, "SF Mono", Menlo, Consolas, "Roboto Mono", monospace; padding: 9px 4px; border-radius: 5px; text-align: right; }
.lrow > :first-child, .lrow .l { text-align: left; }
.lrow .l { white-space: pre; padding-left: 8px; }
.lrow.head { cursor: default; border-radius: 0; }
.lrow:not(.head):hover { background: var(--mt-hover); }
.lrow.sel { background: var(--mt-sel) !important; }
.more { margin: 12px 0; }
.list { display: flex; flex-direction: column; border: 1px solid var(--mt-div); border-radius: 12px; overflow: hidden; background: var(--mt-card); }
.item { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 8px 12px; border: 0; background: transparent; text-align: left; width: 100%; }
.item + .item { border-top: 1px solid var(--mt-div); }
button.item:disabled { cursor: default; }
button.item:not(:disabled):hover { background: var(--mt-hover); }
.item .ico { color: var(--mt-sub); }
.item .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.item .sub { color: var(--mt-sub); font-size: 12px; }
.item .val { font-variant-numeric: tabular-nums; font-weight: 500; }

/* Inspector */
.insp { border-left: 1px solid var(--mt-div); overflow-y: auto; overscroll-behavior: contain; min-height: 0; }
.insp-head { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 4px; padding: 8px 8px 8px 16px; background: var(--mt-card); border-bottom: 1px solid var(--mt-div); }
.stitle { flex: 1; min-width: 0; }
.stitle b { display: block; font-size: 18px; font-weight: 500; }
.stitle .sub { font-size: 12px; color: var(--mt-sub); }
.icon-btn:disabled { opacity: .3; cursor: default; }
.insp-body { padding: 14px 16px 20px; display: flex; flex-direction: column; gap: 18px; }
.section { display: flex; flex-direction: column; }
.section h3 { margin: 0 0 6px; font-size: 12px; font-weight: 500; color: var(--mt-sub); text-transform: uppercase; letter-spacing: .6px; }
.kv { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; width: 100%; min-height: 32px; padding: 6px 0; border: 0; border-bottom: 1px solid var(--mt-div); background: none; text-align: left; font-size: 13px; }
.insp > .kv { padding: 12px 16px; }
.kv > span { color: var(--mt-sub); white-space: nowrap; }
.kv b { font-weight: 600; font-size: 14px; text-align: right; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
button.kv:hover, .otab:hover { background: color-mix(in srgb, var(--mt-card) 94%, var(--mt-text)); }
.bitrow { display: grid; grid-template-columns: repeat(16, 1fr); gap: 2px; margin-top: 8px; font: 13px/1 ui-monospace, Menlo, Consolas, monospace; }
.bitrow span { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px 0; border-radius: 4px; background: var(--mt-raised); color: var(--mt-sub); }
.bitrow i { font-size: 9px; font-style: normal; }
.bitrow .one { background: var(--mt-sel); color: var(--mt-text); font-weight: 700; }
.otab { display: grid; grid-template-columns: 44px repeat(3, minmax(0, 1fr)); font-size: 13px; cursor: pointer; }
.otab > * { padding: 7px 0 7px 6px; border-bottom: 1px solid var(--mt-div); text-align: right; overflow-wrap: anywhere; }
.otab .ol { text-align: left; padding-left: 0; color: var(--mt-sub); font-size: 12px; }
.otab .oh { font-size: 11px; color: var(--mt-sub); }
.otab.o4 .mono { font-size: 11px; }

/* Log */
.log summary { cursor: pointer; font-weight: 500; min-height: 24px; }
.log { display: block; }
.log > * + * { margin-top: 8px !important; }
.logrows { max-height: 320px; overflow: auto; font-size: 12px; }
.logrow { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 8px; padding: 6px 0; border-top: 1px solid var(--mt-div); line-height: 1.6; overflow-wrap: anywhere; }
.logrow i { font-style: normal; color: var(--mt-sub); margin-right: 8px; }

/* Buses */
.note { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-radius: 12px; background: var(--mt-raised); font-size: 13px; line-height: 1.4; }
.note .ico { color: var(--mt-ok); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 12px; }
.tile { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border: 1px solid var(--mt-div); border-radius: var(--ha-card-border-radius, 12px); background: var(--mt-card); overflow-wrap: anywhere; }
.tile .top { display: flex; align-items: center; gap: 10px; }
.tile .top .ico { color: var(--mt-sub); }
.tile .name { flex: 1; min-width: 0; font-weight: 600; font-size: 15px; }
.user { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.acts { display: flex; align-items: center; gap: 4px; margin-top: auto; padding-top: 4px; }
.acts.end { justify-content: flex-end; gap: 8px; }

/* Dialog */
.modal { position: fixed; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0,0,0,.45); }
.dlg { width: 100%; max-width: 460px; max-height: 100%; display: flex; flex-direction: column; border-radius: 16px; background: var(--mt-card); box-shadow: 0 8px 32px rgba(0,0,0,.3); }
.dhead { display: flex; align-items: center; padding: 8px 8px 8px 20px; border-bottom: 1px solid var(--mt-div); }
.dhead b { flex: 1; font-size: 18px; font-weight: 500; }
.dbody { padding: 16px 20px 20px; overflow-y: auto; }
.dform { display: flex; flex-direction: column; gap: 12px; }
.dform .bad:empty { display: none; }

:host([phone]) .view { padding-left: max(12px, env(safe-area-inset-left)); padding-right: max(12px, env(safe-area-inset-right)); }
:host([phone]) .pane { display: flex; flex-direction: column; height: auto; }
:host([phone]) .grid-box { max-height: 46vh; }
:host([phone]) .insp { border-left: 0; border-top: 1px solid var(--mt-div); overflow: visible; }
:host([phone]) .hrow { grid-template-columns: 56px repeat(var(--n), minmax(30px, 1fr)) auto; width: auto; }
:host([phone]) .hrow > * { padding: 12px 2px; }
:host([phone]) .hs { padding-left: 8px !important; letter-spacing: 0; }
:host([phone]) .fld.seg { flex-basis: 100%; }
:host([phone]) .fld.wide { flex-basis: 100%; }
:host([phone]) .fld.short { flex: 1 1 110px; width: auto; }
:host([phone]) .fld.tiny { flex: 1 1 80px; width: auto; }
:host([phone]) .segment button { padding: 0 8px; }
`;
