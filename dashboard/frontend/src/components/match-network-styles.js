export const networkStyles=/*css*/`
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
.pn-tools,.pn-tools>div,.pn-selected,.pn-selected>div,.pn-selected button,.pn-tools button { display:flex; align-items:center; gap:8px; }
.pn-tools { justify-content:flex-start; font-size:12px; }
.pn-tools>div { margin-right:auto; min-width:0; flex-wrap:wrap; gap:2px 10px; }
.pn-tools b { font-size:14px; font-weight:550; }
.pn-tools span { color:var(--muted); }
.pn-tools button,.pn-selected button.pn-clear {
  flex:none; justify-content:center; min-width:32px; min-height:32px; background:var(--pn-fill); border:1px solid var(--pn-line); border-radius:20px;
}
.pn-tools .pn-toggle { padding-inline:12px; }
.pn-tools button:hover,.pn-selected button.pn-clear:hover { background:var(--pn-line); }
.pn-pitch { overflow:hidden; touch-action:manipulation; user-select:none; }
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
.pn-selected { position:relative; padding:7px 40px 7px 10px; min-height:44px; background:var(--pn-fill); border-radius:8px; flex-wrap:wrap; justify-content:space-between; font-size:12px; }
.pn-selected>div { flex-wrap:wrap; }
.pn-selected button.pn-player-open { font-weight:550; gap:2px; }
.pn-selected button.pn-player-open:hover { text-decoration:underline; }
.pn-player-open .icon { width:14px; height:14px; }
.pn-selected button.pn-clear { position:absolute; right:6px; top:50%; transform:translateY(-50%); }
.pn-clear .icon { width:15px; }
.pn-roster { display:none; }
.pn-selected .pn-duo { width:100%; justify-content:center; gap:12px; }
.pn-links { max-height:190px; overflow:auto; scrollbar-width:thin; font-size:12px; }
.pn-links > div,.pn-links > button { display:grid; width:100%; min-height:32px; grid-template-columns:minmax(0,1fr) 8% 8% 15% 14%; gap:4px; padding:3px 6px; text-align:right; align-items:center; border-bottom:1px solid var(--pn-line); }
.pn-links > div { background:var(--bg); color:var(--muted); font-size:11px; position:sticky; top:0; min-height:28px; }
.pn-links > * > :first-child { text-align:left; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.pn-links button:is(:hover,[aria-pressed=true]) { background:var(--pn-fill); }
.pn-links b { font-weight:540; }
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
  .pn-roster { display:flex; overflow:auto; scrollbar-width:thin; gap:6px; }
  .pn-roster button { background:var(--pn-fill); border-radius:16px; padding:8px 10px; flex:none; font-size:12px; }
  .pn-roster button b { color:var(--pn-text); }
  .pn-roster button[aria-pressed=true] { outline:1px solid var(--pn-text); outline-offset:-1px; }
  .pn-pitch .pn-name { display:none; }
  .pn-pitch .pn-number,.pn-pitch [data-flow] text { font-size:15px; }
  .pn-links > div,.pn-links > button { min-height:36px; font-size:11px; grid-template-columns:minmax(0,1fr) 8% 8% 15% 14%; padding-inline:2px; }
}
@media(max-width:640px) {
  .pn-large { min-width:0; }
  .pn-large .pn-pitch { height:auto; max-height: min(60dvh,135vw); }
  .pn-large .pn-number,.pn-large .pn-pitch [data-flow] text { font-size:14px; }
  .pn-selected .pn-duo { gap:6px; }
  .pn-selected .pn-duo .icon { display:none; }
  .pn-selected .pn-duo button { max-width:32%; display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .pn-links { max-height:170px; }
}
`;
