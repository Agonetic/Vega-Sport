// Co-locate the styles with the match detail chunk, like the calendar centre.
// React adds this stylesheet once, when a completed match is first opened.
export const summaryStyles = /* css */ `
.match-detail[data-summary] {
  --ms-blue: #91c3fa;
  --ms-gold: #f3c384;
  --ms-green: #78ccaf;
  --ms-pitch: #16232c;
  --ms-pitch-line: #70808a;
  --ms-fill: color-mix(in srgb, var(--ink-strong) 6%, var(--bg));
  --ms-line: color-mix(in srgb, var(--ink-strong) 11%, var(--bg));
}
html[data-theme="light"] .match-detail[data-summary] {
  --ms-blue: #2264a9;
  --ms-gold: #975814;
  --ms-green: #17775b;
  --ms-pitch: #e4eef3;
  --ms-pitch-line: #8496a0;
}
.ms-fixture-toggle {
  background: var(--ms-fill); color: var(--muted); display: grid; place-items: center;
  width: 32px; height: 32px; flex-shrink: 0; border-radius: 50%; border: 0;
}
.ms-fixture-toggle .icon { width: 15px; }
.ms-fixture-toggle:is(:hover,[aria-expanded=true]) { color: var(--ink-strong); background: var(--ms-line); }
:root main.workspace .match-detail .ms-banner.scoreboard-main {
  position: relative; isolation: isolate; overflow: hidden; color: var(--ink-strong);
  border: 1px solid var(--ms-line); border-radius: 12px;
  background: linear-gradient(104deg, color-mix(in srgb, var(--home) 23%, var(--ms-fill)),
      var(--ms-fill) 45%, var(--ms-fill) 55%, color-mix(in srgb, var(--away) 18%, var(--ms-fill)));
  display: grid; grid-template-columns: minmax(0,1fr) auto minmax(0,1fr);
  grid-template-areas: "round round round" "home score away" "place place place";
  align-items: center; gap: 5px clamp(15px,2vw,32px); padding: 10px 20px 15px; margin-top: 12px;
}
.ms-round,.ms-venue { text-align: center; font-size: 12px; color: color-mix(in srgb,var(--ink-strong) 77%,transparent); }
.ms-round > :is(button,span) {
  padding: 0 6px; min-height: 23px; gap: 5px; background: transparent; color: inherit;
  font: inherit; letter-spacing: inherit; text-transform: inherit;
}
.ms-round > button:hover { background: var(--ms-fill); }
.ms-round { grid-area: round; font-size: 11px; font-weight: 600; letter-spacing: .055em; text-transform: uppercase; }
.ms-venue { grid-area: place; }
.ms-team { display: flex; align-items: center; gap: 17px; color: inherit; min-width: 0; }
.ms-team strong { font-size: clamp(18px,1.7vw,25px); font-weight: 570; line-height: 1.15; letter-spacing: -.035em; overflow-wrap: anywhere; }
.ms-team:hover strong { text-decoration: underline; text-underline-offset: .15em; }
.ms-home { grid-area: home; flex-direction: row-reverse; text-align: right; }
.ms-away { grid-area: away; }
.ms-team .ms-badge { width: 56px; height: 56px; flex-shrink: 0; }
.ms-team .ms-ghost { position: absolute; z-index: -1; width: 208px; height: 208px; pointer-events: none; opacity: .086; filter: saturate(.55); }
.ms-home .ms-ghost { left: -39px; transform: rotate(-12deg); }
.ms-away .ms-ghost { right: -25px; transform: rotate(12deg); }
.ms-score { grid-area: score; display: grid; gap: 5px; place-items: center; text-align: center; }
.ms-score b { font-size: clamp(36px,3.4vw,47px); letter-spacing: .02em; line-height: 1.03; font-weight: 570; font-variant-numeric: tabular-nums; }
.ms-ht { white-space: nowrap; }
.ms-ht::before { content: " · "; }
.ms-score span { font-size: 12px; color: var(--muted); }
.ms-summary { display: grid; gap: 20px; color: var(--ink-strong); font-size: 13px; font-variant-numeric: tabular-nums; }
.ms-summary > *, .ms-pair > * { min-width: 0; }
.ms-summary :is(.ms-flow,.ms-map,.ms-goals,.ms-log,.ms-grades,.ms-stats,.ms-details) { border-top: 1px solid var(--ms-line); }
.ms-pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 26px; }
.ms-top { grid-template-columns: minmax(0,1.42fr) minmax(0,1fr); }
.ms-pair > :only-child { grid-column: 1/-1; }
.ms-pair:empty { display: none; }
.ms-summary section > header, .ms-details > summary, .ms-best, .ms-legend, .ms-shot-readout {
 display: flex; justify-content: space-between; align-items: center; gap: 10px;
}
.ms-summary section > header { min-height: 48px; }
.ms-summary section > header h2 {
  display: flex; align-items: center; gap: 9px; font-size: 15px; font-weight: 540;
  color: inherit; letter-spacing: -.022em; margin: 0; line-height: 1.2;
}
.ms-summary section > header h2::before, .ms-legend i {
  content: ""; display: inline-block; flex: none; background: var(--ms-blue); width: 6px; height: 6px; border-radius: 100%;
}
.ms-summary :is(.ms-stats,.ms-map) > header h2::before { background: var(--ms-green); }
.ms-summary small,.ms-empty { color: var(--muted); font-size: 12px; }
.ms-summary :is(button,select) { font-family: inherit; cursor: pointer; color: inherit; background: none; padding: 0; border: 0; font-size: inherit; }
.ms-summary :is(button,select):focus-visible,.ms-details summary:focus-visible { outline: 2px solid var(--ms-blue); outline-offset: -2px; }
.ms-pills, .ms-summary .ms-log-toggle {
 background: var(--ms-fill); border: 1px solid var(--ms-line); border-radius: 99px; display: inline-flex;
 padding: 2px; align-items: center; white-space: nowrap; gap: 1px; font-size: 12px;
}
.ms-pills { overflow: auto; scrollbar-width: none; }
.ms-pills button { color: var(--muted); padding: 0 11px; border-radius: 99px; min-height: 25px; }
.ms-pills button:hover { color: inherit; }
.ms-pills button[aria-pressed=true],.ms-summary .ms-network { color: var(--bg); background: var(--ink-strong); font-weight: 540; }
.ms-summary .ms-log-toggle { padding: 0 11px; gap: 6px; min-height: 31px; }
.ms-summary .ms-log-toggle:hover { background: var(--ms-line); }
.ms-summary .icon { width: 14px; height: 14px; }
.ms-log-toggle[aria-expanded=true] .icon,.ms-details[open] > summary .icon { transform: rotate(180deg); }
.ms-chart-choice { display: inline-flex; align-items: center; position: relative; min-width: 0; padding: 5px 18px 5px 0; }
.ms-chart-choice:focus-within { outline: 2px solid var(--ms-blue); border-radius: 6px; }
.ms-chart-choice span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ms-chart-choice .ms-chart-select { opacity: 0; position: absolute; inset: 0; width: 100%; height: 100%; }
.ms-period button > span + span { display: none; }
.ms-chart-choice select option { color: var(--ink-strong); background: var(--surface); }
.ms-chart-choice .icon { position: absolute; pointer-events: none; right: 0; color: var(--muted); }
.ms-summary [data-side="home"] { --side: var(--ms-blue); }
.ms-summary [data-side="away"] { --side: var(--ms-gold); }
.ms-flow,.ms-stats,.ms-map { display: flex; flex-direction: column; }
.ms-graph { flex: 1; display: flex; flex-direction: column; }
.ms-legend { padding: 9px 0 16px; }
.ms-legend span { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--muted); }
.ms-legend b { color: var(--ink-strong); font-weight: 500; }
.ms-legend i { background: var(--side); }
.ms-curve { display: block; width: 100%; margin: auto; overflow: visible; }
.ms-curve text { font-size: 11px; fill: var(--muted); pointer-events: none; }
.ms-curve .ms-endpoint { fill: var(--side); font-weight: 600; }
.ms-gridline { stroke: var(--ms-line); }
.ms-summary svg [data-side] { color: var(--side); }
.ms-summary svg [data-shot] { cursor: pointer; outline: 0; }
.ms-summary .ms-ring { stroke: transparent; pointer-events: none; }
.ms-summary svg [data-shot]:is(:focus-visible,:hover,[aria-pressed=true]) .ms-ring { stroke: var(--ink-strong); }
.ms-map .ms-pitch { display: block; width: 96%; max-height: 390px; margin: auto auto 10px; }
.ms-shot-readout { padding: 13px 0; font-size: 12px; gap: 8px; border-bottom: 1px solid var(--ms-line); }
.ms-shot-readout > b,.ms-attempt b { font-weight: 520; color: var(--side); }
.ms-shot-readout button,.ms-shot-readout small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ms-shot-readout button:hover,.ms-best button:hover span,.ms-grade-row button:hover span { text-decoration: underline; text-underline-offset: 3px; }
.ms-values { display: flex; flex: none; gap: 12px; margin-left: auto; color: var(--muted); }
.ms-values b { color: var(--ink-strong); margin-left: 3px; font-weight: 480; }


.ms-crests { display: flex; gap: 12px; }
.ms-crests .crest, .ms-grade-row .crest { height: 19px; width: 19px; flex: none; }
.ms-statbars { display: grid; flex: 1; align-content: space-evenly; gap: 4px; }
.ms-statbars [data-stat] {
 display: grid; grid-template-columns: minmax(0,1fr) clamp(103px,10vw,148px) minmax(0,1fr);
 gap: 5px; font-size: 12px; align-items: center; min-height: 23px; text-align: center;
}
.ms-statbars [data-stat] > span:nth-child(2) { color: var(--muted); line-height: 1.15; }
.ms-statbars [data-side] { display: flex; align-items: center; gap: 9px; text-align: left; }
.ms-statbars b { font-weight: 500; width: 40px; }
.ms-statbars i { background: var(--ms-line); flex: 1; height: 4px; display: block; border-radius: 2px; }
.ms-statbars i i { background: var(--side); }
.ms-statbars [data-side=home] i i { margin-left: auto; }
.ms-statbars [data-side=away] { flex-direction: row-reverse; text-align: right; }
.ms-best { margin: 18px 0 15px; }
.ms-best button,.ms-grade-row button,.ms-grade-row td > span { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
.ms-best button span,.ms-grade-row button span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ms-summary :is(.ms-best,.ms-grade-row) .player-avatar { width: 26px; height: 26px; flex: none; border-radius: 50%; }
.ms-best b,.ms-grade-row .ms-high { font-weight: 550; color: var(--ms-green); }
.ms-summary .ms-network { margin: 5px 0 10px; min-height: 37px; border-radius: 30px; display: flex; align-items: center; justify-content: center; gap: 8px; }
.ms-network:hover { opacity: .9; }
.ms-columns,.ms-players thead { background: var(--ms-fill); color: var(--muted); font-size: 12px; }
.ms-summary .ms-attempt {
 display: grid; align-items: center; width: 100%; min-height: 32px; text-align: right; line-height: 1.3;
 grid-template-columns: 19% minmax(0,1fr) 19% 19%; gap: 6px; padding: 4px 8px; border-bottom: 1px solid var(--ms-line);
}
.ms-goals { container-type:inline-size; }
.ms-goals .ms-attempt .crest { display:inline-block; margin-right:6px; width:16px; height:16px; vertical-align:middle; }
.ms-goals[data-swings] .ms-attempt { grid-template-columns: 11% minmax(0,1fr) 12% 18% 24%; }
.ms-goals .ms-attempt > [data-change] { font-variant-numeric:tabular-nums; }
@container (max-width:440px) {
  .ms-summary .ms-goals[data-swings] .ms-attempt { grid-template-columns: 12% minmax(0,1fr) 12% 31%; gap: 3px; padding-inline: 5px; }
  .ms-goals .ms-attempt .crest { width:13px; height:13px; margin-right:4px; }
  .ms-goals[data-swings] .ms-attempt > :nth-child(4) { display:none; }
}
.ms-attempt > :nth-child(-n+2) { text-align: left; }
.ms-attempt span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ms-attempt small { display: block; font-size: 11px; margin-top: 2px; }
.ms-attempts,.ms-players { position: relative; overflow: auto; scrollbar-width: thin; scrollbar-color: var(--ms-line) transparent; }
.ms-log .ms-attempts[data-expanded=false] { max-height: 344px; }
.ms-summary button.ms-attempt { min-height: 41px; }
.ms-log button.ms-attempt { min-height: 48px; }
.ms-summary .ms-attempt:hover,.ms-grade-row:hover { background: var(--ms-fill); }
.ms-summary .ms-attempt[aria-pressed=true] { background: color-mix(in srgb,var(--ms-blue) 10%,var(--bg)); box-shadow: inset 3px 0 var(--ms-blue); }
.ms-players { max-height: 598px; }
.ms-players table { border: 0; width: 100%; border-collapse: separate; border-spacing: 0; table-layout: auto; }
.ms-players thead { position: sticky; top: 0; z-index: 1; }
.ms-players :is(th,td) { text-align: right; padding: 5px 8px; height: 32px; border: 0; border-bottom: 1px solid var(--ms-line); font-weight: inherit; white-space: nowrap; }
.ms-players thead th { font-weight: 460; }
.ms-players :is(th:first-child,[data-col=team]) { text-align: left; }
.ms-grade-row td > span { max-width: 16vw; overflow: hidden; }
.ms-grade-row button { max-width: 20vw; text-align: left; }
.ms-players [data-col=displayGrade]::first-letter { text-transform: uppercase; }
.ms-details > summary { cursor: pointer; list-style: none; min-height: 46px; font-size: 14px; font-weight: 530; }
.ms-details > summary::-webkit-details-marker { display:none; }
.ms-details > .match-kpis { padding: 16px; }
.ms-details[open] > * + * { margin-top: 12px; }
@media(max-width:1140px) {
  .ms-summary [data-col=recovered],.ms-summary [data-col=chancesCreated] { display: none; }
  .ms-pair { gap: 18px; }
  .ms-shot-readout { gap: 5px; }
  .ms-statbars b { width: 37px; }
  .ms-statbars [data-side] { gap: 3px; }
}
@media(max-width:920px) {
 .ms-pair { display: contents; }
 .ms-flow { order: -3; }
 .ms-goals { order: -2; }
 .ms-stats { order: -1; }
 .ms-statbars [data-stat] { grid-template-columns: 1fr 135px 1fr; min-height: 25px; }
 .ms-statbars [data-side] { gap: 8px; }
 .ms-summary [data-col=team],.ms-summary [data-col=passes] { display: none; }
 .ms-grade-row button { max-width: 33vw; }
 .ms-curve { max-height: 288px; }
}
@media(max-width:640px) {
 .ms-fixture-toggle { display: none; }
 :root main.workspace .match-detail .ms-banner.scoreboard-main { gap: 4px 6px; padding: 4px 5px 8px; border-radius: 9px; margin-top: 0; }
 .ms-round { font-size: 10px; }
 .ms-ht { display: block; margin-top: 2px; }
 .ms-ht::before { content: none; }
 .ms-period button > span:first-child { display: none; }
 .ms-period button > span + span { display: inline; }
 .ms-period button { min-width: 39px; }
 .ms-flow header { flex-wrap: wrap; }
 .ms-flow header .ms-period { margin-left: auto; }
 .ms-venue { font-size: 10px; }
 .ms-score { width: clamp(91px,29vw,137px); gap: 3px; }
 .ms-score b { font-size: 29px; }
 .ms-score span { font-size: 10px; line-height: 1.25; }
 .ms-team { flex-direction: column; gap: 3px; text-align: center; }
 .ms-team .ms-badge { height: 31px; width: 31px; }
 .ms-team .ms-ghost { width: 128px; height: 128px; }
 .ms-team strong { font-size: 13px; letter-spacing: -.025em; }
 .ms-summary { font-size: 12px; gap: 15px; }
 .ms-summary section > header h2 { font-size: 14px; gap: 6px; min-width: 0; }
 .ms-summary section > header { gap: 4px; min-height: 46px; }
 .ms-summary small,.ms-legend span,.ms-columns,.ms-players thead { font-size: 11px; }
 .ms-summary .ms-log-toggle, .ms-pills button { font-size: 11px; min-height: 28px; padding: 0 8px; }
 .ms-legend { padding: 5px 0 9px; gap: 12px; }
 .ms-legend span { line-height: 1.15; }
 .ms-legend span + span { text-align: right; }
 .ms-statbars [data-stat] { grid-template-columns: 1fr 101px 1fr; gap: 4px; }
 .ms-statbars [data-side] { gap: 1px; }
 .ms-map .ms-pitch { width: 100%; }
 .ms-shot-readout { font-size: 11px; }
 .ms-values { gap: 5px; }
 .ms-values b { margin-left: 0; }
 .ms-summary .ms-log .ms-attempt { grid-template-columns: 14% minmax(0,1fr) 20% 17%; padding-inline: 7px; }
 .ms-log .ms-attempts[data-expanded=false] { max-height: 290px; }
 .ms-players { max-height: 468px; }
 .ms-players :is(th,td) { padding: 5px 4px; }
 .ms-summary [data-col=xa],.ms-summary [data-col=xg] { display: none; }
 .ms-summary :is(.ms-best,.ms-grade-row) .player-avatar { width: 22px; height: 22px; }
 .ms-grade-row button { max-width: 40vw; gap: 5px; }
 .ms-best small { flex: 0 1 auto; }
}
@media(max-width:360px) {
 .ms-shot-readout small { display: none; }
 .ms-pills button { padding: 0 6px; }
 .ms-summary .ms-attempt { gap: 3px; }
 .ms-summary section > header h2 { font-size: 13px; }
 .ms-chart-choice { padding-right: 14px; }
 .ms-statbars [data-stat] { grid-template-columns: 1fr 96px 1fr; }
}
`;
