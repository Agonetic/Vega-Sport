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
.ms-summary { display: grid; gap: 12px; color: var(--ink-strong); font-size: 13px; font-variant-numeric: tabular-nums; }
.ms-summary > *, .ms-deck > *, .ms-trends > *, .ms-impact > * { min-width: 0; }
.ms-summary :is(.ms-goal-log,.ms-log,.ms-grades,.ms-details) { border-top: 1px solid var(--ms-line); }
.ms-summary section > header, .ms-details > summary, .ms-legend, .ms-shot-readout {
 display: flex; justify-content: space-between; align-items: center; gap: 10px;
}
.ms-summary section > header { min-height: 48px; }
.ms-summary section > header h2 {
  display: flex; align-items: center; gap: 9px; font-size: 15px; font-weight: 540;
  color: inherit; letter-spacing: -.022em; margin: 0; line-height: 1.2;
}
.ms-legend i {
  content: ""; display: inline-block; flex: none; background: var(--ms-blue); width: 6px; height: 6px; border-radius: 100%;
}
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
.ms-pills button[aria-pressed=true] { color: var(--bg); background: var(--ink-strong); font-weight: 540; }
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
.ms-summary [data-side="home"] { --side: color-mix(in srgb,var(--home) 83%,var(--ink-strong)); }
.ms-summary [data-side="away"] { --side: color-mix(in srgb,var(--away) 83%,var(--ink-strong)); }
.ms-flow,.ms-stats,.ms-map { display: flex; flex-direction: column; }
.ms-graph { flex: 1; display: flex; flex-direction: column; }
.ms-legend { padding: 10px 0 5px; }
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
.ms-shot-readout > b,.ms-attempt b { font-weight: 520; color: var(--side); }
.ms-shot-readout button,.ms-shot-readout small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ms-shot-readout button:hover,.ms-grade-row button:hover span { text-decoration: underline; text-underline-offset: 3px; }
.ms-values { display: flex; flex: none; gap: 12px; margin-left: auto; color: var(--muted); }
.ms-values b { color: var(--ink-strong); margin-left: 3px; font-weight: 480; }


.ms-grade-row .crest { height: 19px; width: 19px; flex: none; }
.ms-grade-row button,.ms-grade-row td > span { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
.ms-grade-row button span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ms-summary .ms-grade-row .player-avatar { width: 26px; height: 26px; flex: none; border-radius: 50%; }
.ms-grade-row .ms-high { font-weight: 550; color: var(--ms-green); }
.ms-columns,.ms-players thead { background: var(--ms-fill); color: var(--muted); font-size: 12px; }
.ms-summary .ms-attempt {
 display: grid; align-items: center; width: 100%; min-height: 32px; text-align: right; line-height: 1.3;
 grid-template-columns: 19% minmax(0,1fr) 19% 19%; gap: 6px; padding: 4px 8px; border-bottom: 1px solid var(--ms-line);
}
.ms-goal-log { container-type:inline-size; }
.ms-goal-log .ms-attempt .crest { display:inline-block; margin-right:6px; width:16px; height:16px; vertical-align:middle; }
.ms-goal-log[data-swings] .ms-attempt { grid-template-columns: 11% minmax(0,1fr) 12% 18% 24%; }
.ms-goal-log .ms-attempt > [data-change] { font-variant-numeric:tabular-nums; }
@container (max-width:440px) {
  .ms-summary .ms-goal-log[data-swings] .ms-attempt { grid-template-columns: 12% minmax(0,1fr) 12% 31%; gap: 3px; padding-inline: 5px; }
  .ms-goal-log .ms-attempt .crest { width:13px; height:13px; margin-right:4px; }
  .ms-goal-log[data-swings] .ms-attempt > :nth-child(4) { display:none; }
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
}
@media(max-width:920px) {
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
 .ms-values { gap: 5px; }
 .ms-values b { margin-left: 0; }
 .ms-summary .ms-log .ms-attempt { grid-template-columns: 14% minmax(0,1fr) 20% 17%; padding-inline: 7px; }
 .ms-log .ms-attempts[data-expanded=false] { max-height: 290px; }
 .ms-players { max-height: 468px; }
 .ms-players :is(th,td) { padding: 5px 4px; }
 .ms-summary [data-col=xa],.ms-summary [data-col=xg] { display: none; }
 .ms-summary .ms-grade-row .player-avatar { width: 22px; height: 22px; }
 .ms-grade-row button { max-width: 40vw; gap: 5px; }
}
@media(max-width:360px) {
 .ms-pills button { padding: 0 6px; }
 .ms-summary .ms-attempt { gap: 3px; }
 .ms-summary section > header h2 { font-size: 13px; }
 .ms-chart-choice { padding-right: 14px; }
}

.ms-mobile-scorers { display:none; }
.ms-team-name small span,.ms-mobile-scorers small span { display:inline-block; }
.ms-team-name small span+span::before { content:" · "; white-space:pre; }
.ms-team-name { display: grid; gap: 5px; min-width: 0; }
.ms-team-name small { color: color-mix(in srgb,var(--ink-strong) 75%,transparent); line-height: 1.4; font-size: 11.5px; text-wrap: balance; }
.ms-summary .ms-scope { margin-top:5px; text-align:right; }
.ms-summary .ms-video { border-top:1px solid var(--ms-line); margin-top:-12px; }
.ms-video > summary { display:flex; align-items:center; gap:10px; min-height:46px; cursor:pointer; font-weight:530; font-size:14px; list-style:none; }
.ms-video > summary::-webkit-details-marker { display:none; }
.ms-video > summary small { font-weight:400; }
.ms-video > summary .icon { margin-left:auto; }
.ms-video[open] > summary .icon { transform:rotate(180deg); }
.ms-summary { --panel-gap: 12px; --pad: 13px; --rule: color-mix(in srgb,var(--ink-strong) 7%,transparent); container-type: inline-size; }
.ms-deck, .ms-trends, .ms-impact { display: grid; gap: var(--panel-gap); }
.ms-deck { grid-template-columns: minmax(0,2.1fr) repeat(2,minmax(0,1fr)); }
.ms-deck[data-mapped=false], .ms-deck:not(:has(.ms-map)) { grid-template-columns: repeat(2,minmax(0,1fr)); }
.ms-impact { grid-template-rows: auto 1fr; }
.ms-trends { grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); }
.ms-deck:empty,.ms-impact:empty,.ms-trends:empty { display: none; }
.ms-deck > :only-child, .ms-deck > :first-child:nth-last-child(2) { grid-column:1/-2; }
.ms-deck > :only-child { grid-column:1/-1; }
.ms-deck section,.ms-trends section {
 display: flex; flex-direction: column; min-width: 0; border-radius: 12px; border: 1px solid var(--ms-line);
 background:color-mix(in srgb,var(--ink-strong) 2.8%,var(--bg)); padding: 0 var(--pad);
}
.ms-summary :is(.ms-deck,.ms-trends) section > header {
 min-height: 43px; padding: 4px var(--pad); margin-inline: calc(-1 * var(--pad)); border-bottom: 1px solid var(--rule); gap: 6px;
}
.ms-summary :is(.ms-deck,.ms-trends) h2 { font-size: 14px; letter-spacing: -.018em; gap: 5px; font-weight: 560; }
.ms-summary .ms-more { display: grid; place-items:center; width:31px; min-height:30px; margin-right:-6px; color:var(--muted); border-radius:7px; }
.ms-summary .ms-more:hover { background:var(--ms-line); color:var(--ink-strong); }
.ms-summary .ms-network,.ms-summary .ms-odds { color:var(--ms-blue); display:inline-flex; align-items:center; justify-content:center; gap:5px; font-size:12px; min-height:32px; }
.ms-summary .ms-network:hover,.ms-summary .ms-odds:hover { text-decoration:underline; text-underline-offset:3px; }
.ms-pitches { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; align-items:center; margin-bottom:auto; }
.ms-map-team,.ms-map-foot,.ms-symbols,.ms-symbols span { display:flex; align-items:center; }
.ms-map-team { min-height:39px; gap:6px; font-size:12px; }
.ms-map-team .crest { height:17px; width:17px; flex:none; }
.ms-map-team > b { font-weight:530; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ms-map-team small { margin-left:auto; white-space:nowrap; }
.ms-map-team small b { font-weight:550; color:var(--side); }
html[data-theme=light] .ms-summary [data-side] { --side-text:color-mix(in srgb,var(--side) 65%,var(--ink-strong)); }
.ms-map-team small b,.ms-summary .ms-zones-key span,.ms-summary .ms-pressure-key span,.ms-summary .ms-shot-readout > b { color:var(--side-text,var(--side)); }
.ms-pitch { display:block; width:100%; margin:auto; border-radius:4px; background:var(--ms-pitch); box-shadow:inset 0 0 0 1px var(--ms-line); }
.ms-pitch g[data-shot] { transition:opacity .15s; }
.ms-pitch:has([data-shot]:hover) [data-shot]:not(:hover,[aria-pressed=true]) { opacity:.64; }
.ms-shot-readout { padding: 8px 10px; min-height: 37px; font-size:12px; gap:8px; border:1px solid var(--ms-line); border-radius:7px; margin-top:10px; background:color-mix(in srgb,var(--bg) 60%,transparent); justify-content:flex-start; }
.ms-shot-readout > button { font-weight:530; min-width:0; }
.ms-shot-readout small { flex-shrink: 2; }
.ms-map-foot { flex-wrap:wrap; justify-content:space-between; margin-block:3px; gap:0 6px; }
.ms-map-foot .ms-network { margin-left:auto; }
.ms-symbols { gap:12px; font-size:11px; color:var(--muted); min-height:30px; }
.ms-symbols span { gap:5px; }
.ms-symbols i { width:8px; height:8px; border-radius:50%; background:currentColor; }
.ms-symbols span:first-child i { outline:1px solid var(--ink-strong); outline-offset:1px; }
.ms-symbols span:nth-child(3) i { border:1px solid currentColor; background:var(--ms-line); }
.ms-figures { display:flex; flex:1; flex-direction:column; padding-block: 2px; }
.ms-figures [data-stat],.ms-origins [data-situation] > div:first-child {
 display:grid; grid-template-columns:minmax(47px,1fr) minmax(0,auto) minmax(47px,1fr); align-items:center; text-align:center;
 gap:3px; font-size:12.5px; line-height:1.2; color:var(--muted);
}
.ms-figures [data-stat] { flex:1; min-height:31px; }
.ms-figures [data-stat]+[data-stat],.ms-standouts > button+button { border-top: 1px solid var(--rule); }
.ms-figures b,.ms-origins b { font-weight:540; justify-self:start; color:var(--ink-strong); white-space:nowrap; }
.ms-figures b:last-child,.ms-origins b:last-child { justify-self:end; }
.ms-figures b { padding:4px 6px; border-radius:5px; }
.ms-figures b[data-best] { color:color-mix(in srgb,var(--side) 69%,var(--ink-strong)); background:color-mix(in srgb,var(--side) 15%,transparent); font-weight:590; }
.ms-deck .ms-origins { padding-bottom: 11px; }
.ms-origins [data-situation] { margin-top:10px; }
.ms-origins [data-situation] > div:first-child { font-size:12px; grid-template-columns:1fr auto 1fr; }
.ms-balance { display:flex; gap:2px; margin-top:6px; }
.ms-balance span,.ms-standouts > button > i { flex:1; height:4px; background:var(--ms-line); border-radius:3px; }
.ms-balance i,.ms-standouts > button > i i { display:block; height:100%; border-radius:inherit; background:var(--side); }
.ms-balance span:first-child i { margin-left:auto; }
.ms-sort { display:flex; gap:12px; align-self:stretch; }
.ms-summary .ms-sort button { color:var(--muted); font-size:12px; position:relative; }
.ms-summary .ms-sort button[aria-pressed=true] { color:var(--ink-strong); }
.ms-sort button[aria-pressed=true]::after { content:""; position:absolute; bottom:-4px; left:0; right:0; height:2px; border-radius:2px; background:currentColor; }
.ms-summary .ms-standouts > button { display:grid; flex:1; grid-template-columns:auto minmax(0,1fr) minmax(26px,19%) 36px; text-align:left; align-items:center; gap:7px; min-height:34px; font-size:12px; }
.ms-standouts > button:hover { background:var(--rule); }
.ms-standouts > button > span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ms-standouts .player-avatar { width:23px; height:23px; border-radius:50%; }
.ms-standouts b { font-weight:540; text-align:right; }
.ms-summary .ms-odds { font-size:11.5px; }
.ms-zoom.modal { width:min(860px,96vw); }
.ms-trends .ms-graph { padding-top:2px; }
.ms-summary [data-shot],.ms-summary [data-cell] { -webkit-tap-highlight-color:transparent; }
.ms-trends .ms-curve { flex:1; min-height:148px; }
.ms-trends > .ms-flow:only-child .ms-graph {width:100%;margin-inline:auto;max-width:850px;}
.ms-pressure-plot svg[data-pressure]:focus-visible {outline:1px solid var(--ink-strong);}
.ms-moments { display:grid; gap:6px; padding:5px 0 10px; }
.ms-goals { display:flex; gap:5px; flex-wrap:wrap; justify-content:center; }
.ms-summary .ms-goals button {
 flex:1 0 auto; border-radius:5px; font-size:11px; font-weight:540; padding:4px; min-height:25px; max-width:67px;
 background:color-mix(in srgb,var(--side) 12%,transparent); color:color-mix(in srgb,var(--side) 72%,var(--ink-strong));
}
.ms-goals button:is([aria-pressed=true],:hover) { box-shadow:inset 0 0 0 1px var(--side); }
.ms-swing,.ms-spell,.ms-pressure-key,.ms-zones-key { display:flex; align-items:center; justify-content:space-between; gap:6px; font-size:12px; min-height:21px; }
.ms-swing span,.ms-pressure-key span,.ms-zones-key span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ms-swing b { color:var(--muted); font-weight:450; white-space:nowrap; font-size:11.5px; }
.ms-pressure-key { padding-block:12px; }
.ms-pressure-key span,.ms-zones-key span { color:var(--side); }
.ms-pressure-key b,.ms-zones-key b { margin-inline:3px; font-weight:560; color:var(--ink-strong); }
.ms-pressure-plot { flex:1; display:flex; flex-direction:column; margin-inline:4px; }
.ms-pressure-plot svg[data-pressure] { display:block; width:100%; height:152px; flex:1; cursor:crosshair; touch-action:pan-y; }
.ms-ticks { position:relative; color:var(--muted); font-size:11px; height:26px; }
.ms-ticks span { position:absolute; transform:translateX(-50%); top:6px; }
.ms-spell { border-top:1px solid var(--rule); justify-content:flex-start; gap:8px; min-height:39px; }
.ms-spell b { font-weight:500; color:var(--muted); }
.ms-spell small {margin-left:auto;}
.ms-spell strong { color:var(--side); font-weight:560; }
.ms-area-grid {
 position:relative; display:grid; grid-template-columns:repeat(8,1fr); grid-template-rows:repeat(6,1fr);
 width:100%; max-width:397px; margin:auto; aspect-ratio:105/68; gap:1.5px; background:var(--ms-pitch);
}
.ms-control > header { margin-bottom:11px; }
.ms-area-grid > svg { position:absolute; inset:0; pointer-events:none; width:100%; height:100%; color:var(--ink-strong); opacity:.69; }
.ms-summary .ms-area-grid button { background:color-mix(in srgb,var(--side) var(--shade),transparent); border-radius:1px; }
.ms-area-grid button[data-current] { outline:1.5px solid var(--ink-strong); outline-offset:-1px; }
.ms-zones-key { min-height:40px; }

@container (max-width:1150px) {
 .ms-deck { grid-template-columns:minmax(0,1.9fr) minmax(0,1fr); --pad:11px; }
 .ms-impact { grid-column:1/-1; grid-template-columns:repeat(2,minmax(0,1fr)); grid-template-rows:auto; }
 .ms-origins [data-situation] { display:flex; flex:1; flex-direction:column; justify-content:center; gap:3px; margin-top:5px; }
 .ms-summary .ms-odds { font-size:11px; gap:2px; }
 .ms-deck > :first-child:nth-last-child(2) {grid-column:auto}
}
@container (max-width:890px) {
 .ms-deck { grid-template-columns:minmax(0,1.65fr) minmax(0,1fr); }
 .ms-summary .ms-map-team { flex-wrap:wrap; gap:3px 6px; padding-block:6px; }
 .ms-map-team small { width:100%; margin-left:0; }
 .ms-map-team > b { max-width:calc(100% - 24px); }
 .ms-map .ms-period button > span:first-child { display: none; }
 .ms-map .ms-period button > span + span { display: inline; }
 .ms-map .ms-period button { padding:0 10px; }
 .ms-map-foot .ms-symbols { gap:8px; }
 .ms-shot-readout { gap:5px; padding:7px; }
 .ms-shot-readout small { display:none; }
 .ms-figures [data-stat] { min-height:28px; font-size:12px; }
 .ms-trends { grid-auto-flow:row; grid-template-columns:repeat(2,minmax(0,1fr)); }
 .ms-control:last-child:nth-child(odd) { grid-column:1/-1; }
 .ms-control .ms-zones-key { width:100%; max-width:397px; margin-inline:auto; }
}
@container (max-width:680px) {
 .ms-deck,.ms-deck[data-mapped=false],.ms-trends,.ms-impact { grid-template-columns:minmax(0,1fr); --panel-gap:10px; --pad:11px; }
 .ms-deck > *, .ms-trends > * { grid-column:1/-1; }
 .ms-map .ms-period button { min-width:35px; padding-inline:8px; }
 .ms-pitches { gap:7px; }
 .ms-standouts > button { min-height:38px; }
 .ms-origins [data-situation] { margin-top:11px; }
 .ms-map .ms-shot-readout { font-size:12px; }
 .ms-map .ms-shot-readout { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:4px 7px; }
 .ms-shot-readout small { display:block; grid-row:2; grid-column:1/3; }
 .ms-shot-readout .ms-values { display:grid; grid-column:3; grid-row:1/3; gap:4px; text-align:right; }
 .ms-shot-readout button { flex:1; text-align:left; }
 .ms-summary .ms-network { font-size:12px; }
 .ms-figures [data-stat] { min-height:32px; font-size:13px; }
 .ms-figures b { padding-block:3px; }
 .ms-trends .ms-curve { flex:none; }
 .ms-area-grid { max-width:360px; }
 .ms-map-team .crest { height:16px; width:16px; }
 .ms-summary .ms-more { width:32px; min-height:30px; }
 .ms-map-foot .ms-symbols { gap:10px; }
 .ms-map-foot .ms-symbols span:last-child { display:none; }
 .ms-summary .ms-goals button { min-height:30px; }
}
@container (max-width:395px) {
 .ms-pitches .ms-map-team small { font-size:11.5px; }
 .ms-map .ms-shot-readout { padding-inline:6px; }
 .ms-symbols span { gap:3px; }
 .ms-summary .ms-map-foot .ms-symbols { gap:6px; font-size:10px; }
 .ms-summary .ms-network { font-size:11px; gap:2px; }
 .ms-summary .ms-odds { max-width:55%; text-align:right; }
 .ms-goals {gap:4px;}
 .ms-summary .ms-goals button {font-size:11px;}
 .ms-summary .ms-map .ms-period button {min-width:30px;padding:0 7px;}
 .ms-legend { gap:6px; }
 .ms-swing { font-size:11.5px; }
 .ms-pressure-key { font-size:11px; }
}
@media (max-width:720px) {
 :root main.workspace .match-detail .ms-banner.scoreboard-main {
    grid-template-areas:"round round round" "home score away" "scorers scorers scorers" "place place place";
 }
 .ms-banner .ms-mobile-scorers { grid-area:scorers; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; padding:2px 6px; }
 .ms-mobile-scorers small { display:flex; flex-wrap:wrap; align-content:start; column-gap:9px; font-size:11px; color:color-mix(in srgb,var(--ink-strong) 83%,transparent); line-height:1.5; text-align:left; }
 .ms-mobile-scorers small+small { justify-content:flex-end; text-align:right; }
 .ms-team-name {gap:0;}
 .ms-team-name small {display:none;}
}
`;
