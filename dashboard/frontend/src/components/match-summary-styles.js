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
.ms-summary > *, .ms-stage > *, .ms-reading > * { min-width: 0; }
.ms-summary :is(.ms-goal-log,.ms-log,.ms-grades,.ms-details) { border-top: 1px solid var(--ms-line); }
.ms-summary section > header, .ms-details > summary {
 display: flex; justify-content: space-between; align-items: center; gap: 10px;
}
.ms-summary section > header { min-height: 48px; }
.ms-summary section > header h2 {
  display: flex; align-items: center; gap: 9px; font-size: 15px; font-weight: 540;
  color: inherit; letter-spacing: -.022em; margin: 0; line-height: 1.2;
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
.ms-gridline { stroke: var(--ms-line); }
.ms-summary svg [data-side] { color: var(--side); }
.ms-summary svg [data-shot] { cursor: pointer; outline: 0; }
.ms-summary .ms-ring { stroke: transparent; pointer-events: none; }
.ms-summary svg [data-shot]:is(:focus-visible,:hover,[aria-pressed=true]) .ms-ring { stroke: var(--ink-strong); }
.ms-attempt b { font-weight:520; color:var(--side); }
.ms-grade-row button:hover span {text-decoration:underline;}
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
 .ms-summary small,.ms-columns,.ms-players thead { font-size: 11px; }
 .ms-summary .ms-log-toggle, .ms-pills button { font-size: 11px; min-height: 28px; padding: 0 8px; }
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
.ms-summary .ms-video { border-top:1px solid var(--ms-line); margin-top:-12px; }
.ms-video > summary { display:flex; align-items:center; gap:10px; min-height:46px; cursor:pointer; font-weight:530; font-size:14px; list-style:none; }
.ms-video > summary::-webkit-details-marker { display:none; }
.ms-video > summary small { font-weight:400; }
.ms-video > summary .icon { margin-left:auto; }
.ms-video[open] > summary .icon { transform:rotate(180deg); }
.ms-area-grid {
 position:relative; display:grid; grid-template-columns:repeat(8,1fr); grid-template-rows:repeat(6,1fr);
 width:100%; max-width:397px; margin:auto; aspect-ratio:105/68; gap:1.5px; background:var(--ms-pitch);
}
.ms-control .ms-zones-key small { display:flex; align-items:center; gap:5px; }
.ms-area-grid > svg { position:absolute; inset:0; pointer-events:none; width:100%; height:100%; color:var(--ink-strong); opacity:.69; }
.ms-summary .ms-area-grid button { background:color-mix(in srgb,var(--side) var(--shade),transparent); border-radius:1px; }
.ms-area-grid button[data-current] { outline:1.5px solid var(--ink-strong); outline-offset:-1px; }
.ms-zones-key { min-height:40px; }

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

.ms-summary { container-type:inline-size; --ms-surface:color-mix(in srgb,var(--ink-strong) 3%,var(--bg)); }
.ms-summary [data-side="draw"] { --side: var(--muted); }
.ms-summary [data-shot],.ms-summary [data-cell] { -webkit-tap-highlight-color:transparent; }
.ms-stage,.ms-reading { display:grid; grid-template-columns:minmax(0,1.9fr) minmax(382px,1fr); align-items:stretch; }
.ms-stage:empty,.ms-reading:empty {display:none;}
.ms-stage > :only-child,.ms-reading > :only-child { grid-column:1/-1; }
.ms-stage { padding:2px 0 15px; border-bottom:1px solid var(--ms-line); }
.ms-story,.ms-compare { padding-right:clamp(20px,2.1vw,36px); }
.ms-summary .ms-story > header { min-height:40px; }
.ms-story h2 { margin-right:auto !important;min-width:0; }
.ms-story .ms-period { flex:none; }
.ms-summary :is(.ms-odds,.ms-see,.ms-when button) { display:grid; place-items:center; width:30px; height:30px; color:var(--muted); border-radius:50%; flex:none; }
.ms-summary :is(.ms-odds,.ms-see,.ms-when button):hover { color:var(--ink-strong); background:var(--ms-line); }
.ms-summary :is(.ms-odds,.ms-see,.ms-when button) .icon { width:16px; height:16px; }
.ms-summary .ms-odds { border:1px solid var(--ms-line); }
.ms-clock { width:100%; min-width:0; margin-top:4px; }
.ms-axis { display:block; width:100%; overflow:visible; }
.ms-axis text { font-size:11px; fill:var(--muted); pointer-events:none; font-variant-numeric:tabular-nums; }
.ms-score-stop { cursor:pointer; }
.ms-score-stop text,.ms-axis .ms-code { fill:currentColor; font-weight:550; }
.ms-axis .ms-code { font-size:10px; }
.ms-scrub { cursor:crosshair; touch-action:pan-y; }
.ms-plot-key,.ms-event-key,.ms-plot-key span,.ms-event-key span { display:flex; align-items:center; }
.ms-plot-key { min-height:37px; gap:16px; margin-bottom:5px; font-size:12px; }
.ms-plot-key strong { min-width:32px; font-size:14px; font-weight:560; }
.ms-plot-key span,.ms-event-key span { gap:5px; color:var(--muted); white-space:nowrap; }
.ms-plot-key i,.ms-event-key i { width:7px; height:7px; flex:none; border-radius:50%; background:var(--side); }
.ms-plot-key b { margin-left:2px; color:var(--ink-strong); font-weight:560; }
.ms-event-key { gap:15px; margin:4px 0 2px 1px; font-size:11px; color:var(--muted); }
.ms-event-key i { border:1.25px solid currentColor; }
.ms-event-key span:nth-child(2) i { background:var(--ink-strong); border-color:var(--ink-strong); }
.ms-event-key span:last-child { margin-left:auto; }
.ms-focus { display:flex; flex-direction:column; justify-content:space-between; padding:0 16px 12px; border-radius:11px; background:var(--ms-surface); }
.ms-when,.ms-when > div,.ms-finish,.ms-shooter,.ms-swing,.ms-attempt-data,.ms-burst { display:flex; align-items:center; }
.ms-when { gap:8px; min-height:50px; }
.ms-when b { color:var(--side); font-size:16px; font-weight:590; min-width:35px; }
.ms-when .crest { height:19px; width:19px; flex:none; }
.ms-when > span { font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ms-when strong { font-size:15px; font-weight:590; white-space:nowrap; }
.ms-when > div { margin-left:auto; gap:4px; }
.ms-when button:disabled { opacity:.32; cursor:default; }
.ms-summary .ms-when button { border:1px solid var(--ms-line); }
.ms-action { flex:1; display:flex; flex-direction:column; }
.ms-lens { position:relative; flex:1; display:grid; place-items:center; min-height:115px; overflow:hidden; border-radius:6px; background:color-mix(in srgb,var(--ms-pitch) 72%,var(--bg)); }
.ms-lens .ms-pitch { display:block; width:100%; max-height:207px; }
.ms-lens > small { position:absolute; bottom:8px; right:10px; color:var(--ink-strong); font-variant-numeric:tabular-nums; }
.ms-finish { justify-content:space-between; gap:9px; margin-top:12px; }
.ms-finish .ms-shooter { text-align:left; gap:9px; min-width:0; }
.ms-shooter .player-avatar { flex:none; width:33px; height:33px; border-radius:50%; }
.ms-shooter > span { display:grid; min-width:0; gap:3px; }
.ms-shooter b { font-size:14px; font-weight:560; }
.ms-shooter :is(b,small) { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ms-shooter:not(:disabled):hover b { text-decoration:underline; text-underline-offset:3px; }
.ms-finish strong { color:var(--side); font-size:13px; font-weight:600; }
.ms-attempt-data { flex-wrap:wrap; gap:5px 13px; color:var(--muted); min-height:35px; padding-top:7px; font-size:12px; }
.ms-attempt-data span { display:flex; gap:5px; white-space:nowrap; }
.ms-attempt-data b { color:var(--ink-strong); font-weight:540; }
.ms-attempt-data .ms-swing { margin-left:auto; }
.ms-burst { border-top:1px solid var(--ms-line); padding-top:10px; margin-top:6px; font-size:12px; gap:7px; flex-wrap:wrap; }
.ms-burst b { color:var(--side); font-weight:600; }
.ms-burst span { margin-left:auto; color:var(--muted); }
.ms-reading { padding:0 0 6px; }
.ms-reading header h2 { font-size:14px; }
.ms-summary .ms-reading header { min-height:41px; margin-bottom:6px; }
.ms-clubs,.ms-odds-table { display:grid; }
.ms-clubs > div,.ms-odds-table > div { display:grid; align-items:center; column-gap:7px; min-height:39px; font-size:13px; }
.ms-clubs > div { grid-template-columns:minmax(105px,1.48fr) repeat(var(--columns), minmax(0,1fr)); }
.ms-clubs > div:first-child,.ms-odds-table > div:first-child { color:var(--muted);font-size:11.5px; min-height:27px; align-items:end; padding-bottom:7px; }
.ms-clubs > div:not(:first-child), .ms-odds-table > div:not(:first-child) { border-top:1px solid var(--ms-line); }
.ms-clubs > div > *:not(:first-child) { text-align:right; }
.ms-clubs b { font-weight:490; }
.ms-clubs [data-side] > span { display:flex; gap:7px; align-items:center; }
.ms-clubs .crest { width:21px; height:21px; flex:none; }
.ms-clubs b[data-lead] { color:color-mix(in srgb,var(--side) 78%,var(--ink-strong)); font-weight:590; }
.ms-summary .ms-network,.ms-summary .ms-open-areas { display:inline-flex; gap:4px; align-items:center; color:var(--muted); font-size:12px; min-height:29px; white-space:nowrap; }
.ms-summary .ms-network { color:var(--ms-blue); }
.ms-summary .ms-network:hover,.ms-summary .ms-open-areas:hover { color:var(--ink-strong); }
.ms-summary .ms-compare header h2 { font-weight:550; }
.ms-baseline header h2 { gap:4px; }
.ms-odds-table>div { grid-template-columns:minmax(110px,1.55fr) repeat(3,minmax(0,1fr)); column-gap:12px; font-size:12px; }
.ms-odds-table>div > *:not(:first-child) { text-align:right; }
.ms-odds-table b { font-weight:550; }
.ms-odds-table b i { display:block; margin-top:4px; height:3px; border-radius:3px; background:var(--ms-line); }
.ms-odds-table b i i { margin:0; background:var(--side); }
.ms-zoom.modal { width:min(820px,96vw); }
.ms-zoom .ms-control .ms-area-grid { max-width:620px; }
.ms-control .ms-zones-key { max-width:620px; margin:auto; display:flex; align-items:center; justify-content:space-between; }
.ms-control .ms-zones-key span { color:var(--side); }
html[data-theme=light] .ms-summary [data-side] { --side:color-mix(in srgb,var(--home) 62%,var(--ink-strong)); }
html[data-theme=light] .ms-summary [data-side=away] { --side:color-mix(in srgb,var(--away) 62%,var(--ink-strong)); }
html[data-theme=light] .ms-summary [data-side=draw] { --side:var(--muted); }

@container(max-width:1120px) {
 .ms-stage { grid-template-columns:minmax(0,1.6fr) minmax(340px,1fr); }
 .ms-reading { grid-template-columns:minmax(0,1.6fr) minmax(340px,1fr); }
 .ms-summary .ms-story .ms-period span:first-child { display:none; }
 .ms-summary .ms-story .ms-period span+span { display:inline; }
 .ms-summary .ms-story .ms-period button { padding-inline:10px; }
 .ms-clubs>div,.ms-odds-table>div { font-size:12px;column-gap:5px; }
 .ms-summary .ms-reading h2 { font-size:13px; }
 .ms-clubs .ms-metrics,.ms-odds-table .ms-odds-labels {font-size:11px;}
 .ms-summary .ms-compare,.ms-summary .ms-story { padding-right:19px; }
 .ms-focus { padding-inline:12px; }
 .ms-attempt-data { column-gap:10px; font-size:11.5px; }
}
@container(max-width:916px) {
 .ms-stage,.ms-reading {grid-template-columns: minmax(0,1fr); gap:14px;}
 .ms-stage .ms-story,.ms-reading .ms-compare {padding-right:0}
 .ms-focus { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.05fr); grid-template-areas:"pitch when" "pitch player" "pitch value" "pitch moment"; align-items:center; column-gap:18px; padding:12px; }
 .ms-action {display:contents;}
 .ms-lens {grid-area:pitch;}
 .ms-when {grid-area:when;min-height:36px;}
 .ms-finish {grid-area:player;margin:0;}
 .ms-attempt-data {grid-area:value;padding-top:0;}
 .ms-burst {grid-area:moment;}
 .ms-reading .ms-baseline {border-top:1px solid var(--ms-line);padding-top:7px;}
 .ms-clubs > div,.ms-odds-table>div {min-height:36px;}
}
@container(max-width:696px) {
 .ms-plot-key {gap:11px; font-size:11px; min-height:31px;}
 .ms-axis text {font-size:10px;}
 .ms-plot-key strong {font-size:12px; min-width:22px;}
 .ms-focus {display:flex; align-items:stretch; padding-inline:12px; padding-top:4px;}
 .ms-when {min-height:41px;}
 .ms-lens .ms-pitch { max-height:175px; }
 .ms-finish {margin-top:9px;}
 .ms-attempt-data {padding-top:3px;}
 .ms-burst {padding-top:8px; margin-top:2px;}
 .ms-summary .ms-story .ms-period button {min-width:30px; padding-inline:7px;}
 .ms-clubs>div {grid-template-columns:repeat(var(--columns),minmax(0,1fr));min-height:44px; column-gap:2px; font-size:12px;}
 .ms-clubs>div>*:first-child { grid-column:1/-1; margin:6px 0; font-size:12px; color:var(--muted); }
 .ms-clubs>div.ms-metrics>span:first-child {display:none;}
 .ms-clubs>div>*:not(:first-child) {text-align:center;}
 .ms-clubs>div[data-side] {padding-bottom:8px;}
 .ms-clubs .crest { width:16px; height:16px; }
 .ms-clubs .ms-metrics,.ms-odds-table .ms-odds-labels {font-size:10.5px;line-height:1.15;}
 .ms-summary .ms-reading header {margin-bottom:3px; min-height:36px;}
 .ms-summary .ms-event-key {font-size:11px;}
 .ms-story h2 {overflow:hidden; text-overflow:ellipsis; white-space:nowrap;}
 .ms-summary .ms-story header {gap:6px;}
 .ms-plot-key span { gap:3px; }
 .ms-summary .ms-stage {padding-bottom:12px;}
 .ms-odds-table > div {column-gap:6px; }
}
@container(max-width:418px) {
 .ms-summary .ms-story h2 {font-size:13px;}
 .ms-plot-key { gap:8px; flex-wrap:wrap; }
 .ms-plot-key span { display:grid; grid-template-columns:auto auto; column-gap:4px; }
 .ms-plot-key span b {grid-column:2; margin-left:0;}
 .ms-summary .ms-plot-key { justify-content:space-between; gap:4px; }
 .ms-attempt-data {font-size:11px; gap:5px;}
 .ms-burst {font-size:11px;}
 .ms-summary .ms-event-key {gap:8px; font-size:10.5px;}
 .ms-summary .ms-network {font-size:11px;}
 .ms-summary .ms-when {gap:6px;}
 .ms-summary .ms-focus {padding-inline:9px;}
 .ms-summary .ms-story .ms-period button { min-width:28px; padding-inline:6px;}
}

.ms-chart-choice .ms-short-name {display:none;}
.ms-odds-table [data-scenario=without] > span {color:var(--ink-strong);font-weight:550;}
.ms-odds-table [data-scenario=start] > span,.ms-odds-table [data-scenario=replay] > span {color:var(--muted);}
.ms-odds-table [data-scenario=without] b i i {background:var(--side);}
.ms-clubs>div.ms-metrics>span {text-wrap:balance;}
.ms-clubs>div.ms-metrics>span:nth-child(3) {line-height:1.15;}
.ms-clubs>div:first-child,.ms-odds-table>div:first-child {min-height:36px;}
.ms-summary .ms-open-areas {margin-top:5px;}
.ms-when, .ms-focus .ms-finish strong {color:var(--ink-strong);}
@container(max-width:365px) {
 .ms-chart-choice[data-mode=probability] span:first-child {display:none;}
 .ms-chart-choice .ms-short-name {display:inline;}
 .ms-odds-table>div {grid-template-columns: minmax(100px,1.8fr) repeat(3,minmax(0,1fr));font-size:11px;}
 .ms-clubs>div.ms-metrics>span {font-size:10px;}
 .ms-summary .ms-reading header {flex-wrap:wrap;gap:2px 6px;}
 .ms-summary .ms-compare header { flex-wrap:nowrap; }
 .ms-burst span {margin:0;}
 .ms-attempt-data .ms-swing {margin-left:0;}
}
`;
