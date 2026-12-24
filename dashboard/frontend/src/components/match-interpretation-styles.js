export const interpretationStyles = /* css */ `
.ma-review {
  display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.08fr); gap: 26px; padding-bottom: 6px;
  font-size: 13px; font-variant-numeric: tabular-nums; color: var(--ink-strong);
}
.ma-review > section { min-width: 0; border-top: 1px solid var(--ms-line); }
.ma-review header, .ma-sides, .ma-club, .ma-review h2, .ma-outcomes, .ma-outcomes > div, .ma-axes {
  display: flex; align-items: center; gap: 8px; min-width: 0;
}
.ma-review header, .ma-sides, .ma-outcomes, .ma-axes { justify-content: space-between; }
.ma-review header { min-height: 48px; }
.ma-review h2 { font-size: 15px; font-weight: 540; letter-spacing: -.022em; color: inherit; margin: 0; }
.ma-review h2::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--ms-blue); }
.ms-replay h2::before { background: var(--ms-green); }
.ma-review header > span, .ma-axes, .ma-scores span { color: var(--muted); font-size: 12px; }
.ma-review b { font-weight: 550; white-space: nowrap; }
.ma-club .crest { height: 20px; width: 20px; flex: none; }
.ma-club > span:last-child { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.ma-sides, .ma-outcomes { min-height: 31px; margin-bottom: 6px; }
.ma-sides > :last-child { flex-direction: row-reverse; }
.ma-outcomes > div:nth-child(2) { flex-shrink: 0; }
.ma-outcomes > div:last-child { justify-content: flex-end; }
.ma-outcomes > div:first-child b, .ma-axes > :first-child, .ma-split b:first-child, .ma-figures b:first-child { color: var(--ms-blue); }
.ma-outcomes > div:last-child b, .ma-axes > :last-child, .ma-split b:last-child, .ma-figures b:last-child { color: var(--ms-gold); }
.ma-track { display: grid; height: 6px; gap: 2px; overflow: hidden; border-radius: 2px; }
.ma-track > i { background: var(--muted); }
.ma-track > i:first-child { background: var(--ms-blue); }
.ma-track > i:last-child { background: var(--ms-gold); }
.ma-profile { display: flex; flex-direction: column; }
.ma-split { padding: 14px 0 8px; }
.ma-split > :first-child, .ma-figures > div {
  display: grid; grid-template-columns: 19% 1fr 19%; text-align: center; align-items: center; gap: 4px;
}
.ma-split b { font-size: 16px; }
.ma-split > :first-child { margin-bottom: 8px; }
.ma-review [data-stat] b:first-child { text-align: left; }
.ma-review [data-stat] b:last-child { text-align: right; }
.ma-figures { margin-top: 15px; display: grid; flex: 1; }
.ma-figures > div { min-height: 36px; border-bottom: 1px solid var(--ms-line); }
.ma-figures [data-stat="per_shot"] { background: var(--ms-fill); padding: 0 8px; }
.ma-situations { margin-top: 6px; }
.ma-review h3 {font-size:13px;font-weight:550;margin:0}
.ma-situations h3 {padding:13px 0 7px}
.ma-situations [data-situation] {display:grid;grid-template-columns:minmax(0,1fr) 33% minmax(0,1fr);align-items:center;gap:6px;min-height:44px}
.ma-situations [data-situation] > :last-child {text-align:right}
.ma-origin {text-align:center;line-height:1.35;color:var(--ink)}
.ma-blank {color:var(--muted)}
.ma-subtotal {display:flex;align-items:center;gap:7px;scroll-margin-block:110px;position:relative;background:none;border:none;padding:6px 0 10px;color:inherit;font:inherit;cursor:pointer;min-height:38px;flex-wrap:wrap}
.ma-subtotal:last-child {flex-direction:row-reverse}
.ma-subtotal:hover b,.ma-subtotal[aria-expanded=true] b {text-decoration:underline;text-underline-offset:3px}
.ma-subtotal small,.ma-highlight small,.ma-choice small {font-size:11.5px;color:var(--muted)}
.ma-subtotal i,.ma-subtotal::before {position:absolute;height:4px;left:0;bottom:2px;background:var(--ms-blue);border-radius:2px}
.ma-subtotal:last-child i {left:auto;right:0;background:var(--ms-gold)}
.ma-subtotal::before {content:"";width:100%;background:var(--ms-fill)}
.ma-highlight {display:flex;align-items:center;gap:12px;padding:12px 0 2px;margin-top:12px;border-top:1px solid var(--ms-line);font-size:13px}
.ma-highlight b:first-child {color:var(--ms-blue);font-size:17px}
.ma-highlight[data-side=away] b:first-child {color:var(--ms-gold)}
.ma-highlight b:last-child {margin-left:auto}
.ma-highlight small,.ma-choice small {display:block;margin-top:3px}
.ma-profile > header {flex-wrap:wrap;padding:6px 0;gap:6px}
.ma-scope {display:flex;align-items:center;gap:10px;max-width:100%;min-width:0}
.ma-filter {min-width:0;max-width:100%}
.ma-filter .home-settings-segment {max-width:min(42vw,245px)}
.ma-filter .home-settings-segment > span {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ma-filter .home-settings-panel[data-pane=select] {width:min(390px,calc(100vw - 24px))}
.ma-options {padding:6px 12px;max-height:70dvh;overflow:auto}
.ma-choice,.ma-distribution {display:flex;align-items:center;gap:6px;justify-content:space-between}
.ma-choice {min-height:58px;padding:6px 0;border-top:1px solid var(--ms-line)}
.ma-choice span {margin-right:auto;min-width:0;overflow-wrap:anywhere}
.ma-choice[data-off] span {color:var(--muted)}
.ma-options button,.ma-matrix-toggle,.ma-reset {font:inherit;background:none;border:0;color:var(--ms-blue);cursor:pointer;padding:7px 0;font-size:12px}
.ma-options button {padding:9px;border-radius:8px;color:var(--ink-strong)}
.ma-options .ma-all {display:block;text-align:left;width:100%;font-size:13px;margin:4px 0}
.ma-choice button {background:var(--ms-fill)}
.ma-options button:is([aria-pressed=true],:hover) {color:var(--ms-blue);background:var(--ms-fill)}
.ma-options button:disabled {color:var(--muted);opacity:.45;cursor:default}
.ma-distribution {margin:16px 0 6px}
.ma-matrix-toggle:hover,.ma-reset:hover {text-decoration:underline}
.ma-likely [data-score] {display:grid;grid-template-columns:45px 1fr 64px;align-items:center;gap:10px;min-height:43px;border-top:1px solid var(--ms-line)}
.ma-likely b:first-child {font-size:15px}
.ma-likely b:last-child {text-align:right}
.ma-likely [data-score]>div {height:7px;border-radius:2px}
.ma-likely i {display:block;height:100%;background:var(--muted);border-radius:inherit}
.ma-likely [data-outcome=home] i {background:var(--ms-blue)}
.ma-likely [data-outcome=away] i {background:var(--ms-gold)}
.ms-replay {display:flex;flex-direction:column}
.ma-likely {flex:1;display:grid;align-content:start;margin-bottom:8px;grid-auto-rows:minmax(44px,1fr)}
.ma-attempt-list { font-size:12px; font-variant-numeric:tabular-nums; max-height:60vh; overflow:auto; }
.ma-attempt-list > div { display:grid; grid-template-columns:auto 1fr auto; gap:10px; padding:4px 0; }
.ma-attempt-list > div:first-child { padding-bottom:7px; border-bottom:1px solid color-mix(in srgb,var(--ink-strong) 18%,transparent); }
.ms-matrix { margin: 9px -2px 2px; width: calc(100% + 4px); table-layout: fixed; border-spacing: 2px; border-collapse: separate; font-size: 12px; }
.ms-matrix :is(td,th) { text-align: center; padding: 0; border: 0; background: none; }
.ms-matrix th { font-weight: 500; color: var(--ms-blue); height: 23px; }
.ms-matrix thead th { color: var(--ms-gold); }
.ms-matrix thead th:first-child { width: 28px; color: var(--muted); }
.ms-matrix td { --tint: var(--muted); }
.ms-matrix td[data-outcome="home"] { --tint: var(--ms-blue); }
.ms-matrix td[data-outcome="away"] { --tint: var(--ms-gold); }
.ms-matrix td button {
  display: block; width: 100%; min-height: 32px; border: 0; padding: 0; font: inherit; cursor: pointer; color: inherit;
  background: color-mix(in srgb,var(--tint) var(--weight),var(--bg)); border-radius: 3px;
}
.ms-matrix [data-actual] button { box-shadow: inset 0 0 0 1px var(--ms-green); }
.ms-matrix button:is([aria-pressed=true],:focus-visible,:hover) { outline: 1.5px solid var(--ink-strong); outline-offset: -2px; font-weight: 620; }
.ma-axes { padding: 4px 0 10px 30px; }
.ma-scores { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding-top: 10px; border-top: 1px solid var(--ms-line); }
.ma-scores > * { display: grid; grid-template-columns: auto 1fr; align-items: baseline; gap: 3px 12px; }
.ma-scores > :last-child { grid-template-columns: 1fr auto; text-align: right; }
.ma-scores span { grid-column: span 2; }
.ma-scores b { font-size: 18px; letter-spacing: -.025em; }
@media(max-width: 945px) {
  .ma-review { grid-template-columns: minmax(0,1fr); gap: 20px; }
}
@media(max-width: 580px) {
  .ma-review { font-size: 12px; }
  .ma-subtotal,.ma-subtotal:last-child { flex-direction:column; justify-content:center; gap:2px; min-height:39px; align-items:flex-start; }
  .ma-subtotal:last-child { align-items:flex-end; }
  .ma-situations [data-situation] {min-height:54px}
  .ma-highlight {font-size:12px;gap:8px}
  .ma-choice button {padding:8px 6px}
  .ma-options {padding:4px}
  .ma-subtotal,.ma-subtotal:last-child {padding-bottom:10px}
  .ma-scope {gap:6px}
  .ma-scope:has(.ma-reset) {width:100%;justify-content:space-between;flex-direction:row-reverse}
  .ma-scope:has(.ma-reset) .home-settings-segment {max-width:62vw}
  .ma-likely {grid-auto-rows:auto}
  .ma-likely [data-score] {min-height:36px}
  .ma-review h2 { font-size: 14px; }
  .ma-review header > span, .ma-scores span, .ma-axes { font-size: 11px; }
  .ma-outcomes > div, .ma-club { gap: 5px; }
  .ma-outcomes .ma-club > span:last-child { display: none; }
  .ma-split { padding-top: 9px; }
  .ma-figures { margin-top: 9px; }
  .ms-matrix td button { min-height: 36px; }
  .ms-matrix thead th:first-child { width: 22px; }
  .ma-axes { padding-left: 24px; }
}
`;
