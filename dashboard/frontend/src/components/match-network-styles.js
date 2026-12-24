export const networkStyles = /*css*/ `
.pn-block {min-width:0;scroll-margin-top:94px;}
.pn-grid { align-items:start; }
.pn-team,.pn-large {
  display:grid; gap:9px; min-width:0; color:var(--ink-strong); font-variant-numeric:tabular-nums;
  --pn-line: color-mix(in srgb,var(--ink-strong) 11%,var(--bg));
  --pn-fill: color-mix(in srgb,var(--ink-strong) 5%,var(--bg));
  --pn-text: color-mix(in srgb,var(--pn-color) 72%,var(--ink-strong));
}
.pn-team { container-type:inline-size; }
:is(.pn-team,.pn-large) button { background:transparent; color:inherit; border:0; padding:0; margin:0; font:inherit; cursor:pointer; }
:is(.pn-team,.pn-large) button:focus-visible { outline:2px solid var(--ink-strong); outline-offset:-2px; }
.pn-tools,.pn-tools>div,.pn-strip,.pn-strip>div,.pn-strip button,.pn-tools button { display:flex; align-items:center; gap:8px; }
.pn-tools { flex-wrap:wrap; justify-content:flex-start; font-size:12px; }
.pn-tools>div { margin-right:auto; min-width:0; flex-wrap:wrap; gap:2px 10px; }
.pn-tools b { font-size:14px; font-weight:550; }
.pn-tools span { color:var(--muted); }
.pn-tools button,.pn-strip button.pn-clear {
  flex:none; justify-content:center; min-width:32px; min-height:32px; background:var(--pn-fill); border:1px solid var(--pn-line); border-radius:20px;
}
.pn-tools .pn-toggle { padding-inline:12px; }
.pn-tools button:hover,.pn-strip button.pn-clear:hover { background:var(--pn-line); }
.pn-pitch { overflow:hidden; touch-action:manipulation; user-select:none; -webkit-tap-highlight-color:transparent; }
.pn-pitch [data-node],.pn-hit { cursor:pointer; outline:none; }
.pn-pitch [data-node] { transition:opacity .12s; }
.pn-ring { fill:transparent; stroke-width:1.75; stroke:transparent; }
.pn-pitch [data-node]:is(:focus-visible,:hover,[aria-pressed=true]) .pn-ring { stroke:var(--ink-strong); }
.pn-disc { fill:color-mix(in srgb,var(--pn-color) 80%,var(--pitch-ground)); stroke:var(--pn-text); stroke-width:1.4; }
.pn-number { fill:#fff; font-size:11.5px; font-weight:630; pointer-events:none; paint-order:stroke; stroke:rgba(0,0,0,.24); stroke-width:1.3; }
.pn-name,.pn-pitch [data-flow] text { paint-order:stroke; stroke:var(--pitch-ground); stroke-linejoin:round; stroke-width:3px; fill:var(--ink-strong); font-size:11px; pointer-events:none; }
.pn-pitch [data-flow] text { font-size:12px; font-weight:650; fill:currentColor; }
.pn-pitch [data-flow="out"] text { fill:var(--pn-text); }
.pn-hit { stroke:transparent; stroke-width:16; pointer-events:stroke; }
.pn-hit:is(:hover,:focus-visible) { stroke:color-mix(in srgb,var(--ink-strong) 11%,transparent); }
.pn-team [data-flow="out"],.pn-large [data-flow="out"] { color:var(--pn-text); }
.pn-pitch g[data-flow="out"] { color:var(--pn-color); }
.pn-strip { position:relative; padding:7px 40px 7px 10px; min-height:44px; background:var(--pn-fill); border-radius:8px; flex-wrap:wrap; justify-content:space-between; font-size:12px; }
.pn-strip>div { flex-wrap:wrap; }
.pn-strip button.pn-player-open { font-weight:550; gap:2px; }
.pn-strip button.pn-player-open:hover { text-decoration:underline; }
.pn-player-open .icon { width:14px; height:14px; }
.pn-strip button.pn-clear { position:absolute; right:6px; top:50%; transform:translateY(-50%); }
.pn-clear .icon { width:15px; }
.pn-strip .pn-duo { width:100%; justify-content:center; gap:12px; }
.pn-scroll { overflow:auto; scrollbar-width:thin; }
.pn-matrix { border-collapse:separate; border-spacing:2px; min-width:462px; width:100%; text-align:center; font-size:12px; table-layout:fixed; }
.pn-matrix th,.pn-matrix td { padding:0; font-weight:450; color:var(--ink-strong); background:var(--pn-fill); height:31px; border:0; text-align:center; }
.pn-matrix th,.pn-matrix tfoot td,.pn-matrix [data-total] { background:var(--bg); color:var(--muted); }
.pn-matrix th:first-child { width:105px; text-align:left; position:sticky; left:0; z-index:1; font-size:11px; }
.pn-matrix th:first-child button { text-align:left; }
.pn-matrix button { width:100%; min-height:31px; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.pn-matrix td button { background:color-mix(in srgb,var(--pn-color) var(--weight),var(--bg)); }
.pn-matrix button:is([aria-pressed=true],:hover,:focus-visible) { outline:1.5px solid var(--ink-strong); outline-offset:-1.5px; color:var(--ink-strong); }
dialog.modal.pn-dialog { width:min(1200px,96vw); max-width:96vw; max-height:96dvh; }
.pn-large .pn-pitch { width:100%; max-height:calc(95dvh - 186px); min-height:220px; }
.pn-large .pn-matrix button { min-height:36px; }
@container (max-width:510px) {
  .pn-tools>div { flex-direction:column; align-items:flex-start; }
  .pn-pitch .pn-name { font-size:16px; }
  .pn-pitch:has([data-flow]) [data-node][aria-pressed=false] .pn-name { display:none; }
  .pn-pitch .pn-number,.pn-pitch [data-flow] text { font-size:17px; }
}
@media(max-width:640px) {
  .pn-large { min-width:0; }
  .pn-large .pn-pitch { height:auto; max-height: min(60dvh,135vw); }
  .pn-large .pn-number,.pn-large .pn-pitch [data-flow] text { font-size:16px; }
  .pn-large .pn-name { font-size:14px; }
  .pn-strip .pn-duo { gap:6px; }
  .pn-strip .pn-duo .icon { display:none; }
  .pn-strip .pn-duo button { max-width:32%; display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
}

.pn-header,.pn-sides,.pn-sides button,.pn-reading header,.pn-reading button,.pn-flow,.pn-exchange {display:flex;align-items:center}
.pn-header {justify-content:space-between; flex-wrap:wrap; gap:8px; padding:0 0 12px; border-bottom:1px solid var(--ms-line,var(--border))}
.pn-sides {min-width:0;gap:4px; font-size:13px}
.pn-sides button {min-width:0; padding:7px 12px; gap:7px; color:var(--muted); background:none; border:none; font:inherit; border-radius:20px; cursor:pointer}
.pn-sides button span {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.pn-sides button:is(:hover,[aria-pressed=true]) {color:var(--ink-strong);background:var(--ms-fill,var(--surface-raised))}
.pn-sides button .crest {width:18px;height:18px}
.pn-scope {font-size:12px; color:var(--muted)}
.pn-single .pn-team {grid-template-columns:minmax(0,1.52fr) minmax(0,1fr); align-items:start;gap:24px}
.pn-surface,.pn-reading {min-width:0;display:grid;align-content:start;grid-template-columns:minmax(0,1fr)}
.pn-surface {gap:0}
.pn-tools,.pn-reading header {min-height:58px;gap:8px}
.pn-tools > .segmented-control,.pn-tools .pn-flow {margin:0 4px 0 0;gap:2px;flex-direction:row;align-items:center}
.pn-tools .segmented-control {padding:0;background:transparent;border:0}
.pn-tools :is(.segmented-control,.pn-flow) button {
  min-height:30px; min-width:0; background:none; box-shadow:none; padding:6px 9px;
  color:var(--muted); font-size:12px; border-radius:6px; border:none;
}
.pn-tools :is(.segmented-control,.pn-flow) button:is([aria-pressed=true],:hover) {background:var(--pn-fill);color:var(--ink-strong)}
.pn-tools .pn-flow button:not([data-direction=both]) {gap:5px}
.pn-tools .pn-flow button:not([data-direction=both])::before {content:"";width:6px;height:6px;border-radius:50%;background:var(--ink-strong)}
.pn-tools .pn-flow button[data-direction=out]::before {background:var(--pn-text)}
.pn-header .segmented-control {margin:0}
.pn-reading {font-size:13px; align-self:stretch}
.pn-reading header {justify-content:space-between}
.pn-reading h3 {font-size:14px;font-weight:550;margin:0}
.pn-reading button.pn-clear {justify-content:center; width:30px;height:30px;border-radius:50%;background:var(--pn-fill)}
.pn-reading button.pn-isolate {font-size:12px; gap:3px; color:var(--ms-blue,var(--ink))}
.pn-reading button.pn-isolate:hover {color:var(--ink-strong)}
.pn-reading .icon {flex:none; width:15px; height:15px}
.pn-profile {position:relative; isolation:isolate; overflow:hidden; min-height:92px; border-radius:8px; display:flex;
  background:linear-gradient(110deg,color-mix(in srgb,var(--pn-color) 20%,var(--bg)),var(--pn-fill))}
.pn-mark {display:flex;position:absolute;z-index:-1;right:5%;top:50%;transform:translateY(-50%);opacity:.11;pointer-events:none}
.pn-mark .crest {width:140px;height:140px;object-fit:contain}
.pn-profile .pn-player-open {justify-content:flex-start;gap:12px;padding:14px 16px;flex:1;min-width:0;text-align:left}
.pn-profile .player-avatar {width:58px;height:58px;object-fit:cover;border-radius:50%;flex:none}
.pn-profile .pn-player-open span {display:grid;gap:5px;min-width:0}
.pn-profile b {font-weight:550;font-size:17px;line-height:1.25;overflow-wrap:anywhere}
.pn-profile b .icon {margin-left:5px; vertical-align:middle; opacity:.65}
.pn-profile .pn-player-open:hover b,.pn-exchange button:hover {text-decoration:underline}
.pn-profile small {font-size:12px;color:var(--ink)}
.pn-profile strong {font-weight:550}
.pn-profile[data-duo=true] .pn-player-open {gap:8px;padding:10px}
.pn-profile[data-duo=true] .player-avatar {width:39px;height:39px}
.pn-profile[data-duo=true] b {font-size:14px}
.pn-profile[data-duo=true] .pn-mark {display:none}
.pn-totals {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:0;padding:19px 0 17px;border-bottom:1px solid var(--pn-line)}
.pn-totals div {display:flex;flex-direction:column;justify-content:space-between;padding-inline:12px}
.pn-totals div:first-child {padding-left:0}
.pn-totals div:last-child {padding-right:0}
.pn-totals div+div {border-left:1px solid var(--pn-line)}
.pn-totals dt,.pn-share small,.pn-best h4 {font-size:12px;color:var(--muted);font-weight:450;margin:0}
.pn-totals dd {font-size:21px;font-weight:550;margin:5px 0 0}
.pn-share {padding:16px 0; border-bottom:1px solid var(--pn-line)}
.pn-share>div:first-child {display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.pn-share b {font-weight:560;white-space:nowrap}
.pn-meter {overflow:hidden;background:var(--pn-line);height:5px;margin:9px 0 5px;border-radius:3px}
.pn-meter i {display:block;height:100%;background:var(--pn-color)}
.pn-best {padding-top:16px}
.pn-best .pn-partner {width:100%;min-height:38px; gap:8px; text-align:left}
.pn-best .pn-partner b {font-weight:550; margin-left:auto;white-space:nowrap}
.pn-partner .icon {color:var(--ms-blue,var(--ink))}
.pn-partner:hover span {text-decoration:underline}
.pn-exchange {padding:16px 0; gap:10px;justify-content:center;border-bottom:1px solid var(--pn-line)}
.pn-exchange span {white-space:nowrap;font-weight:600}
.pn-exchange button {text-align:left}
.pn-exchange button:last-child {text-align:right}
.pn-reading .pn-share:last-child {border-bottom:0}
@container(max-width:1110px) {
  .pn-tools {padding:6px 0}
  .pn-tools .pn-window {flex-direction:column;align-items:flex-start}
  .pn-profile[data-duo=true] .pn-player-open {display:grid}
  .pn-profile[data-duo=true] .player-avatar {display:none}
}
.pn-best .pn-partner:nth-of-type(n+7) {display:none}
@media(min-width:961px) {
  /* Beside the pitch: the links that fit, down to its end. */
  .pn-single .pn-team {align-items:stretch}
  .pn-single .pn-reading {display:flex;flex-direction:column}
  .pn-single .pn-best {flex:1 1 200px;min-height:0;overflow:hidden;display:flex;flex-flow:column wrap}
  .pn-single .pn-best>* {width:100%}
  .pn-single .pn-best .pn-partner:nth-of-type(n) {display:flex;flex:1 0 38px}
}
@media(max-width:960px) {
  .pn-single .pn-team {grid-template-columns:minmax(0,1fr);gap:0}
  .pn-totals dd {font-size:18px}
  .pn-totals,.pn-share,.pn-exchange {padding-block:12px}
  .pn-best {padding-top:12px}
}
@media(max-width:640px) {
  .pn-scope {display:none}
  .pn-sides {font-size:12px;max-width:100%;gap:2px}
  .pn-sides button {padding:8px;gap:5px}
  .pn-sides button[data-team=both] {flex:none}
  .pn-header {padding-bottom:8px}
  .pn-header .segmented-control {max-width:100%}
  .pn-tools:has(.pn-flow,.segmented-control) .pn-window {flex-basis:100%}
  .pn-single .pn-tools :is(.pn-flow,.segmented-control) {margin-right:auto}
  .pn-single .pn-tools .pn-flow {gap:0}
  .pn-tools :is(.segmented-control,.pn-flow) button {font-size:11.5px;padding-inline:6px}
  .pn-single .pn-tools {gap:5px 4px; padding:9px 0}
  .pn-tools .pn-toggle {padding-inline:9px}
  .pn-reading header {min-height:46px}
  .pn-totals div {padding-inline:7px}
  .pn-totals dt {font-size:11px}
  .pn-profile {min-height:74px}
  .pn-profile .pn-player-open {padding:10px}
  .pn-profile .player-avatar {width:46px;height:46px}
  .pn-profile b {font-size:15px}
  .pn-reading .pn-partner {font-size:12px}
  .pn-exchange {font-size:12px;gap:6px}
  .pn-large .pn-tools {gap:4px;padding-block:6px}
  .pn-large .pn-tools .pn-flow {margin-right:auto;gap:0}
}
`;
