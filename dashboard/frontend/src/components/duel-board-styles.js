import { peerPlotStyles } from "./DuelPeerPlot.jsx";
// Only loaded with the comparison, like directory-board-styles on the players list.
export const duelStyles = `
.pc-duel {--home:light-dark(#155ca2, #8ac0ff);--away:light-dark(#925410, #f4c274);color:var(--ink);font-variant-numeric:tabular-nums;min-width:0}
.pc-top,
.pc-board header,
.pc-note,
.pc-legend {display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pc-top {min-height:54px;padding:4px 0 12px}
.pc-top h1 {font-size:clamp(18px, 1.65vw, 24px);letter-spacing:-0.04em;margin:0;font-weight:600;line-height:1.2}
.pc-top small,
.pc-note,
.pc-legend,
.pc-board header small {color:var(--muted);font-size:12px}
.pc-action {margin-left:auto}
.pc-top button,
.pc-action {min-height:36px;display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:0 12px;border-radius:999px;font-size:13px;font-weight:500;color:var(--ink-strong);background:var(--surface-subtle);flex:none}
.pc-top button:first-child {padding:0 6px;background:none}
.pc-top button:hover,
.pc-action:hover,
.pc-action[aria-expanded="true"] {background:var(--surface-hover)}
.pc-top svg,
.pc-action svg {width:16px;height:16px}
.pc-players,
.pc-board {display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:clamp(16px, 2vw, 32px)}
.pc-banner {position:relative;display:grid;grid-template-columns:clamp(82px, 8.6vw, 134px) 1fr auto;align-items:center;gap:16px;min-height:clamp(104px, 9vw, 138px);border-radius:12px;isolation:isolate;overflow:hidden;padding:0 20px;box-shadow:
    inset 0 0 0 1px var(--veil-line),
    inset 0 -2px color-mix(in srgb, var(--side) 58%, transparent);background:linear-gradient(
    112deg,
    color-mix(in srgb, var(--side) 20%, var(--surface)),
    var(--surface) 74%
  )}
.pc-banner .pc-face {width:100%;height:clamp(98px, 8.6vw, 134px);border-radius:0;border:0;align-self:end;background:none;transform-origin:center bottom;transform:scale(1.04)}
.pc-banner .pc-face img {object-fit:contain;object-position:center bottom}
.pc-banner .pc-watermark {position:absolute;z-index:-1;right:4%;top:50%;width:35%;height:auto;aspect-ratio:1;opacity:0.1;transform:translateY(-50%) rotate(-12deg)}
.pc-banner strong,
.pc-tally b {display:block;color:var(--ink-strong);font-size:clamp(18px, 1.55vw, 24px);letter-spacing:-0.035em;font-weight:580;line-height:1.15;overflow-wrap:anywhere}
.pc-banner small,
.pc-tally {font-size:12px}
.pc-banner small {display:flex;align-items:center;gap:6px;margin-top:7px}
.pc-banner small .crest {width:17px;height:17px;flex:none}
.pc-tally {text-align:right;color:var(--muted)}
.pc-tally b {margin-bottom:5px}
.pc-board {font-size:13px;margin:2px 0 14px}
.pc-board section {border-top:1px solid var(--border);min-width:0}
.pc-board header {justify-content:space-between;min-height:56px;padding:8px 0}
.pc-board h3 {margin:0;display:flex;align-items:center;gap:9px;font-size:15px;letter-spacing:-0.018em;font-weight:550;color:var(--ink-strong);min-width:0}
.pc-board h3::before,
.pc-legend b::before {content:"";width:7px;height:7px;border-radius:50%;background:var(--home);flex:none}
.pc-board > div h3::before {background:var(--away)}
.pc-switcher {display:flex;gap:1px;flex-wrap:wrap;padding:3px;border-radius:18px;background:var(--surface-subtle);max-width:100%}
.pc-switcher button {padding:0 12px;min-height:30px;font-weight:500;border-radius:999px;color:var(--muted);font-size:12px}
.pc-switcher button:hover {color:var(--ink-strong)}
.pc-switcher button[aria-pressed="true"] {background:var(--ink-strong);color:var(--bg)}
.pc-legend,
.pc-note {min-height:36px;justify-content:space-between;padding:6px 0}
.pc-legend {border-bottom:1px solid var(--border);justify-content:flex-start}
.pc-legend b {display:flex;align-items:center;gap:6px;font-weight:500}
.pc-legend b::before {background:currentColor}
.pc-legend span {margin-left:auto;text-align:right}
@media (max-width: 700px) { .pc-legend span {max-width:55%} }
.pc-home {color:var(--home)}
.pc-away {color:var(--away)}
.pc-rank,
.pc-stat,
.pc-columns,
.pc-mirror {display:grid;width:100%;gap:10px;align-items:center;min-height:37px;padding:5px 6px;border-bottom:1px solid var(--border);font-size:inherit;font-weight:400;text-align:left;line-height:1.3}
.pc-rank,
.pc-stat {background:none;border-radius:0;color:inherit}
.pc-rank:hover,
.pc-stat:hover,
.pc-rank[aria-pressed="true"],
.pc-stat[aria-pressed="true"] {background:color-mix(in srgb, var(--home) 9%, transparent)}
.pc-rank[aria-pressed="true"],
.pc-stat[aria-pressed="true"] {box-shadow:inset 2px 0 var(--home)}
.pc-rank b,
.pc-stat b,
.pc-columns b,
.pc-mirror b {font-weight:550;text-align:right}
.pc-rank {grid-template-columns:minmax(0, 1.05fr) 4ch minmax(0, 1.6fr) 4ch}
.pc-track,
.pc-rail {height:2px;position:relative;background:var(--border);margin:0 5px}
.pc-track > * {position:absolute;top:50%;transform:translate(-50%, -50%)}
.pc-track em {height:2px;transform:translateY(-50%);background:var(--muted)}
.pc-track i {height:14px;left:50%;border-left:1px solid var(--muted)}
.pc-track u {width:8px;height:8px;border-radius:50%;background:currentColor}
.pc-track u + u {width:6px;height:6px}
.pc-stat,
.pc-columns {grid-template-columns:minmax(0, 1.65fr) repeat(2, minmax(0, 1fr)) minmax(
      0,
      0.82fr
    );text-align:right}
.pc-columns {background:var(--surface-subtle);color:var(--muted);font-size:12px}
.pc-columns b,
.pc-rank span,
.pc-stat span,
.pc-columns span {overflow-wrap:anywhere}
.pc-stat > :first-child,
.pc-columns > :first-child {text-align:left}
.pc-stat small {display:block;color:var(--muted);font-size:10px}
.pc-finish {margin-top:24px}
.pc-mirror {grid-template-columns:7ch 1fr minmax(78px, auto) 1fr 7ch;text-align:center;border:0;min-height:30px}
.pc-mirror > :first-child {text-align:left}
.pc-rail {display:flex;height:4px;justify-content:flex-end;border-radius:3px;overflow:hidden;margin:0}
.pc-rail i {background:var(--home);border-radius:inherit}
.pc-rail:nth-child(4) {justify-content:start}
.pc-rail:nth-child(4) i {background:var(--away)}
.pc-disclose {display:inline-block;width:6px;height:6px;border:solid var(--muted);border-width:0 1px 1px 0;transform:translateY(-2px) rotate(-45deg);margin:0 10px 0 2px}
[aria-expanded=true] .pc-disclose {transform:translateY(-3px) rotate(45deg)}
.pc-board .pc-pair {display:grid;grid-template-columns:minmax(0,1.55fr) repeat(2,minmax(0,1fr));gap:8px;align-items:center;padding:7px 6px;line-height:1.35;overflow-wrap:anywhere}
.pc-pair b {text-align:right;font-weight:550}
.pc-tech .pc-pair {border-bottom:1px solid var(--border)}
.pc-tech header.pc-pair {padding-left:0}
.pc-tech + .pc-tech h3::before {background:var(--away)}
.pc-tech header b {font-weight:500;font-size:12px}
.pc-tech small {display:block;color:var(--muted);font-weight:400;font-size:11px;margin-top:1px}
.pc-detail {scroll-margin-block:110px 76px;background:var(--surface-subtle);border-bottom:1px solid var(--border);font-size:12px;padding:4px 2px}
.pc-detail .pc-pair {padding-block:4px;grid-template-columns:minmax(0,1.2fr) repeat(2,minmax(0,1fr))}
.pc-detail span {color:var(--muted)}
.pc-detail strong {font-weight:550}
.pc-detail .pc-pair:first-child {border-bottom:1px solid var(--border);padding-bottom:7px;margin-bottom:3px}
.pc-scout > header {display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:56px;padding:8px 0}
.pc-scout > header h3 {margin:0;font-size:15px;font-weight:550;letter-spacing:-.02em}
.pc-scout .pc-board {margin-top:0;margin-bottom:20px;align-items:start}
.pc-scout h4 {display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin:0;font-weight:500;line-height:1.35;font-size:14px}
.pc-scout h4 b {color:var(--side);font-weight:550}
.pc-scout h4 span {color:var(--ink-strong)}
.pc-read p,.pc-models p {font-size:12px;line-height:1.4;margin:5px 0;color:var(--muted)}
.pc-scout .pc-zone {display:grid;grid-template-columns:minmax(0,40%) minmax(0,1fr);align-items:center;gap:clamp(12px,1.4vw,25px)}
.pc-map {margin:0;width:100%;max-width:320px;justify-self:center}
.pc-field {position:relative;background:var(--surface-subtle);border-radius:3px;overflow:hidden}
.pc-field svg {display:block;width:100%;color:var(--ink-strong)}
.pc-field button {position:absolute;inset:0 0 auto;display:flex;align-items:center;padding:0 5px;width:100%;height:33.333%;font-size:11px;line-height:1.2;color:var(--ink);border-radius:0;text-align:left;background:none}
.pc-field button:nth-of-type(2){top:33.333%}
.pc-field button:nth-of-type(3){top:66.666%}
.pc-field button span {padding:3px 5px;background:color-mix(in srgb,var(--surface) 86%,transparent);border-radius:3px}
.pc-field button b {font-weight:600}
.pc-field button:hover,.pc-field button[aria-pressed=true]{box-shadow:inset 0 0 0 1px var(--side)}
.pc-map figcaption,.pc-context,.pc-signal small,.pc-models small {font-size:11px;color:var(--muted);font-weight:400}
.pc-map figcaption {display:flex;align-items:center;justify-content:space-between;gap:3px;line-height:1.3;margin-top:5px}
.pc-map figcaption span {font-size:15px;line-height:1}
.pc-context {margin-bottom:10px}
.pc-no-map {min-height:150px;display:grid;place-items:center;color:var(--muted);background:var(--surface-subtle);padding:12px;font-size:12px}
.pc-territory,.pc-signal,.pc-model {display:grid;align-items:center;gap:10px;line-height:1.32}
.pc-territory {font-size:12px;grid-template-columns:auto 1fr auto;padding:5px 0 10px}
.pc-signal {grid-template-columns:1fr auto 3.2em;min-height:49px;padding:6px 0;border-top:1px solid var(--border)}
.pc-signal small {display:block}
.pc-signal div:nth-child(2) {text-align:right}
.pc-signal b,.pc-territory b,.pc-model b,.pc-model strong {font-weight:550}
.pc-signal div:first-child span {overflow-wrap:anywhere}
.pc-percent {font-size:12px;text-align:right;font-weight:550}
.pc-signal[data-signal=strong] .pc-percent {color:var(--side)}
.pc-signal[data-signal=watch] .pc-percent {color:var(--muted)}
.pc-territory i,.pc-model i {height:4px;border-radius:4px;background:var(--border);overflow:hidden}
.pc-territory em,.pc-model em {display:block;background:var(--side);height:100%;border-radius:inherit}
.pc-evolution {position:relative}
.pc-evolution svg {width:100%;display:block}
.pc-evolution input {position:absolute;inset:0 1% 0 5%;width:94%;height:100%;margin:0;cursor:crosshair;opacity:0}
.pc-evolution:focus-within {outline:1px solid var(--side);outline-offset:3px}
.pc-dates {display:flex;justify-content:space-between;margin:0 2.5% 10px 6.5%;font-size:11px;color:var(--muted)}
.pc-form output {display:flex;align-items:center;flex-wrap:wrap;gap:5px 12px;color:var(--muted);font-size:12px}
.pc-form output strong {font-size:15px;color:var(--side);font-weight:550}
.pc-form output span:last-child {margin-left:auto}
.pc-models h4,.pc-form h4 {justify-content:space-between;padding:6px 0 8px}
.pc-models h4 span,.pc-form h4 span {font-size:12px;color:var(--muted)}
.pc-model {grid-template-columns:minmax(0,1fr) 7ch 7ch minmax(10%,23%);padding:10px 0;border-top:1px solid var(--border)}
.pc-model strong,.pc-model > span {text-align:right}
.pc-model span {color:var(--muted);font-size:12px}
.pc-model b {display:inline-block;min-width:42px}
.pc-models small {display:block;margin-top:6px}
@media(min-width:981px) and (max-width:1170px) {
.pc-scout .pc-zone {grid-template-columns:minmax(0,38%) minmax(0,1fr)}
.pc-signal {gap:5px;font-size:12px}
.pc-scout h4 {font-size:13px}
}
@media(max-width:700px){
.pc-scout > header h3 {font-size:14px}
.pc-scout .pc-board {margin-bottom:14px}
.pc-scout .pc-zone {grid-template-columns:minmax(0,41%) minmax(0,1fr);gap:8px 12px;align-items:start}
.pc-scout h4 {font-size:13px}
.pc-scout .pc-read {display:contents}
.pc-read h4 {grid-row:1;grid-column:1/-1}
.pc-read p {grid-row:2;grid-column:2;margin:0}
.pc-territory {grid-row:3;grid-column:2;font-size:11px;gap:5px;padding:0}
.pc-signal {grid-row:4;grid-column:1/-1;min-height:0;padding:5px 0;grid-template-columns:1fr auto 3em;gap:6px;align-items:center}
.pc-signal + .pc-signal {grid-row:5;margin-top:-8px}
.pc-signal div {display:flex;align-items:baseline;gap:6px}
.pc-signal small {font-size:10px}
.pc-map,.pc-no-map {grid-row:2/4;grid-column:1}
.pc-no-map {min-height:90px;font-size:11px}
.pc-map figcaption {font-size:10px}
.pc-field button {padding:0 3px;font-size:10px}
.pc-field button span {padding:2px 3px}
.pc-scout .pc-board>div+div {border-top:1px solid var(--border);padding-top:12px}
.pc-model {grid-template-columns:minmax(0,1fr) 6.5ch 6.5ch 16%;gap:7px}
.pc-model b {display:block}
.pc-model span,.pc-form output {font-size:11px}
}
@media(max-width:450px){
.pc-signal div:nth-child(2) {display:block}
.pc-signal div:first-child {flex-wrap:wrap;gap:2px 6px}
.pc-scout > header h3 {font-size:13px}
.pc-map figcaption span {display:none}
}
@media (max-width: 980px) {
  .pc-board {
    grid-template-columns: minmax(0, 1fr);
  }
  .pc-banner {padding:0 12px;gap:10px;grid-template-columns:76px 1fr auto;min-height:90px}
  .pc-banner .pc-face {height:86px}
}
@media (max-width: 700px) {
  .pc-players {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .pc-banner {grid-template-columns:72px 1fr auto;min-height:84px;gap:12px}
  .pc-banner .pc-face {height:80px}
  .pc-banner small,
  .pc-tally {font-size:11px}
  .pc-top {gap:5px;min-height:48px}
  .pc-top h1 {font-size:17px}
  .pc-top button:first-child {padding:0 4px;min-width:32px}
  .pc-top small {display:none}
  .pc-board {font-size:12px}
  .pc-disclose {margin-right:6px}
  .pc-board .pc-pair {padding-inline:2px;gap:4px}
  .pc-tech .pc-pair {grid-template-columns:minmax(0,1.4fr) repeat(2,minmax(0,1fr))}
  .pc-tech small,.pc-detail {font-size:11px}
  .pc-board header {gap:4px;min-height:54px}
  .pc-board h3 {font-size:14px;gap:6px}
  .pc-switcher button {padding:0 8px;min-height:32px;font-size:11px}
  .pc-legend,
  .pc-note,
  .pc-columns,
  .pc-board header small {font-size:11px}
  .pc-rank,
  .pc-stat,
  .pc-columns,
  .pc-mirror {gap:5px;padding:5px 2px}
  .pc-rank {grid-template-columns:minmax(0, 1.15fr) 3.5ch minmax(0, 1.25fr) 3.5ch;min-height:34px}
  .pc-stat,
  .pc-columns {grid-template-columns:
      minmax(0, 1.42fr) minmax(0, 1fr) minmax(0, 1fr)
      minmax(0, 0.86fr)}
  .pc-mirror {grid-template-columns:6ch 1fr 72px 1fr 6ch}
  .pc-finish {margin-top:16px}
}

.pc-duel .pc-top {flex-wrap:nowrap}
.pc-duel .pc-top h1 {font-size:clamp(16px, 1.65vw, 24px)}
@media (max-width: 700px) {
  .pc-duel .pc-top h1 {
    font-size: 18px;
  }
  .pc-banner .pc-watermark {opacity:0.08}
}
@media (max-width: 365px) {
  .pc-duel .pc-top h1 {
    font-size: 16px;
  }
  .pc-action span {display:none}
  .pc-action {padding:0 10px}
  .pc-banner {grid-template-columns:65px minmax(0, 1fr) auto;gap:8px;padding:0 9px}
  .pc-banner strong,
  .pc-tally b {font-size:16px}
  .pc-banner small {font-size:10px}
  .pc-switcher button {padding:0 6px}
  .pc-board h3 {font-size:13px}
}
.pc-quick {display:flex;justify-content:flex-end;margin-top:8px}
.pc-quick + .pc-finish {margin-top:10px}
.pc-line {display:flex;justify-content:space-between;align-items:center;font-size:13px;gap:12px}
.pc-line span {min-width:0}
.pc-sheet.modal {width:min(540px, 100%);background:var(--surface-raised)}
.pc-sheet .modal-footer {padding:12px 16px calc(12px + env(safe-area-inset-bottom))}
.pc-sheet .modal-footer button {width:100%;border-radius:24px;min-height:44px}
.pc-sheet .pc-line .home-settings {border:none;background:none}
@media (max-width: 700px) {
  .pc-sheet.modal[open] {
    max-height: calc(100dvh - env(safe-area-inset-top) - 12px);
    margin: auto 0 0;
    width: 100%;
    max-width: none;
    border: 0;
    border-radius: 22px 22px 0 0;
  }
  .pc-sheet .modal-header {padding:16px 56px 16px 18px}
  .pc-sheet .modal-header h2 {font-size:16px}
  .pc-sheet .modal-close {width:40px;height:40px;top:8px;right:10px;border:none;border-radius:50%;background:var(--pill-track)}
  .pc-sheet .modal-body {padding:0 16px 12px}
}
@media (max-width:700px){
 .pc-dialog.modal[open]{margin:0;padding:0;width:100%;height:100dvh;max-height:100dvh;max-width:100%;border:0;border-radius:0}
 .pc-dialog .modal-header{padding:calc(10px + env(safe-area-inset-top)) 12px 10px}
 .pc-dialog .modal-body{padding:12px 12px calc(16px + env(safe-area-inset-bottom))}
 .pc-dialog .modal-header h2{font-size:16px;line-height:1.2}
 .pc-dialog .modal-custom-header .modal-close{position:static;flex:none}
 .pc-sheet .home-settings-segment{min-height:40px}
}
.pc-sheet .modal-footer{flex:none}
.pc-sheet .settings-picker{min-width:0}
.pc-sheet .home-settings-segment{max-width:100%}
.pc-sheet [data-duel-settings] article .home-settings-segment {padding-inline:9px}
.pc-sheet [data-duel-settings] article .home-settings-segment>svg:first-child{display:none}
.pc-sheet [data-duel-settings] article .home-settings-segment span{white-space:normal;line-height:1.25}
.pc-impact {margin-bottom:20px}
.pc-impact section+section h3::before {background:var(--away)}
.pc-impact-controls {display:flex;align-items:center;gap:4px;max-width:100%;margin-left:auto}
.pc-impact-controls label {position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px;font-size:12px;font-weight:500;min-width:0;padding:3px 14px;border-radius:20px;background:var(--surface-subtle);color:var(--ink-strong);line-height:1.25}
.pc-impact-controls label::after {content:"";flex:none;width:6px;height:6px;transform:translateY(-2px) rotate(45deg);border:solid var(--muted);border-width:0 1px 1px 0}
.pc-impact-controls label:hover {background:var(--surface-hover)}
.pc-impact-controls label:focus-within {outline:1px solid var(--home)}
.pc-impact-controls select {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:16px}
.pc-effect small::before {content:"· "}
.pc-impact-head {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:6px 0}
.pc-impact-head div:last-child {text-align:right}
.pc-impact-head b,.pc-strip-top b,.pc-effect b,.pc-game-strip output strong {color:var(--side);font-weight:550;overflow-wrap:anywhere}
.pc-impact-head span,.pc-impact details,.pc-strip-top span,.pc-game-strip output,.pc-empty-impact {font-size:11px;color:var(--muted)}
.pc-impact-head span {display:block;margin-top:3px}
.pc-effect {display:grid;grid-template-columns:minmax(56px,1fr) minmax(0,4fr) minmax(56px,1fr);align-items:center;min-height:53px;padding:7px 0;gap:10px}
.pc-effect b {font-size:15px}
.pc-effect b:nth-child(2) {grid-column:3;text-align:right}
.pc-effect>div {grid-column:2;grid-row:1;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:9px;font-size:12px}
.pc-effect strong {font-weight:550}
.pc-effect small {color:var(--muted);font-size:inherit}
.pc-effect-bar {grid-column:1/-1;position:relative;height:5px;background:var(--surface-subtle);border-radius:3px}
.pc-effect-bar::after {content:"";position:absolute;left:50%;top:-3px;height:11px;width:1px;background:var(--muted)}
.pc-effect-bar i {position:absolute;height:100%;border-radius:2px}
.pc-effect:not([data-impact-effect]) {border-top:1px solid var(--border);margin-top:5px;font-weight:550}
.pc-effect:not([data-impact-effect]) b {font-size:19px;letter-spacing:-.03em}
.pc-impact summary {cursor:pointer;width:fit-content;padding:6px 0}
.pc-impact details p {line-height:1.55;margin:4px 0}
.pc-strip-top,.pc-game-strip output {display:flex;align-items:baseline;gap:4px 12px;flex-wrap:wrap}
.pc-strip-top b {margin-right:auto}
.pc-strip-top strong {color:var(--ink-strong);font-weight:500}
.pc-strip-top span:last-child strong {margin-left:3px}
.pc-game-strip {padding:6px 0}
.pc-game-strip+.pc-game-strip {border-top:1px solid var(--border);padding-top:12px;margin-top:3px}
.pc-stems {display:flex;position:relative;height:51px;align-items:end;border-bottom:1px solid var(--border);margin:10px 0 5px}
.pc-stems i {position:absolute;left:0;right:0;border-top:1px dashed var(--muted);opacity:.55}
.pc-stems span {flex:1;position:relative;color:var(--side)}
.pc-stems span::before,.pc-stems span::after {position:absolute;content:"";left:50%;transform:translateX(-50%);background:currentColor}
.pc-stems span::before {top:0;bottom:0;width:min(34%,10px);opacity:.25;border-radius:2px 2px 0 0}
.pc-stems span::after {top:-2px;border-radius:50%;width:5px;height:5px}
.pc-stems span[data-picked=true]::before {opacity:.85}
.pc-stems span[data-picked=true]::after {width:8px;height:8px;top:-4px;box-shadow:0 0 0 2px var(--bg),0 0 0 3px var(--side)}
.pc-stems input {position:absolute;inset:-6px 0;height:calc(100% + 12px);width:100%;margin:0;opacity:0;cursor:crosshair;touch-action:pan-y}
.pc-stems:has(:focus-visible) {outline:1px solid var(--side);outline-offset:3px}
.pc-game-strip output {min-height:24px;align-items:center}
.pc-game-strip output strong {font-size:14px}
.pc-game-strip output a {color:var(--ink);margin-left:auto;overflow-wrap:anywhere;padding-block:4px}
.pc-game-strip output a:hover {color:var(--side)}
@media(max-width:1190px) and (min-width:981px),(max-width:570px){
 .pc-impact header {gap:6px}
 .pc-impact-controls {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);width:100%}
 .pc-impact-controls label {min-height:40px;padding-inline:11px;gap:6px;overflow-wrap:anywhere}
 .pc-effect small::before {content:none}
 .pc-strip-top {gap:5px 8px}
 .pc-strip-top b {width:100%}
 .pc-strip-top span:first-of-type {margin-right:auto}
 .pc-effect {grid-template-columns:55px minmax(0,1fr) 55px;gap:5px}
 .pc-effect b {font-size:13px}
 .pc-effect>div {font-size:11px;gap:7px}
 .pc-effect small {display:block}
 .pc-effect:not([data-impact-effect]) b {font-size:16px}
 .pc-effect-bar {height:4px}
 .pc-game-strip output a {padding-block:7px}
}
${peerPlotStyles}
`;
