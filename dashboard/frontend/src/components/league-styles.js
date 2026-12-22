// React loads these rules with the league view only.
export const leagueStyles = `
.ls-head,
.ls-section {
  --ls-blue:light-dark(#2262aa,#8bbdff);
  --ls-gold:light-dark(#975906,#edbf80);
  --ls-green:light-dark(#096c50,#70dbad);
  --ls-red:light-dark(#aa342d,#ff8980);
  --ls-line:color-mix(in srgb,var(--ink) 13%,transparent);
  --ls-tint:color-mix(in srgb,var(--ink) 5%,transparent);
  --ls-art:linear-gradient(112deg,light-dark(#cee0f4,#223c59),light-dark(#f9fafc,#18191c) 70%);
  color:var(--ink-strong);font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums;
}
.ls-head {
  background:var(--ls-art);border-radius:13px;
  box-shadow:inset 0 0 0 1px var(--veil-line);
}
.ls-head {
  display:grid;grid-template-areas:"name bar";gap:0 16px;
  grid-template-columns:minmax(0,1fr) auto;align-items:center;
  padding:0 24px;margin-bottom:12px;
}
.ls-title,.ls-heading,.ls-heading h2 {display:flex;align-items:center;gap:8px;min-width:0;}
.ls-title {position:relative;isolation:isolate;overflow:hidden}
.ls-title {grid-area:name;gap:14px;align-self:stretch;padding:16px 0}
.ls-title h1 {margin:2px 0 5px;font-weight:600;letter-spacing:-.035em;font-size:26px;line-height:1.1}
.ls-title span {color:color-mix(in srgb,var(--ink-strong) 78%,transparent)}
.ls-title .ls-crest {width:52px;height:52px;flex:none;object-fit:contain}
.ls-head .ls-watermark {position:absolute;width:215px;height:215px;opacity:.075;left:260px;top:50%;transform:translateY(-50%) rotate(-12deg);z-index:-1;pointer-events:none;object-fit:contain}
.ls-title .ls-watermark {mask-image:linear-gradient(to bottom,#000 45%,transparent 68%)}
.ls-players {display:grid;grid-template-columns:minmax(0,1.42fr) minmax(0,1fr);gap:clamp(16px,2vw,30px)}
.ls-heading {min-height:53px;justify-content:space-between;color:var(--muted)}
.ls-section .ls-heading h2 {margin:0;color:var(--ink-strong);font-size:15px;letter-spacing:-.018em;font-weight:550;line-height:1.2}
.ls-heading h2:before {content:"";width:6px;height:6px;border-radius:50%;background:var(--ls-green);flex:none}
@media(max-width:1040px) {
  .ls-head {padding-inline:16px}
}
@media(max-width:800px) {
  .ls-head {grid-template-areas:"name" "bar";grid-template-columns:100%;padding:0 14px 12px;gap:0}
  .ls-title {gap:10px;padding:12px 0}
  .ls-title .ls-crest {width:36px;height:42px}
  .ls-title h1 {font-size:21px}
  .ls-head .ls-watermark {left:45%}
  :root .competitions-page .ls-head .edition-bar {justify-self:start;margin:0;max-width:100%;background:var(--ls-tint)}
}
@media(max-width:365px) {
  .ls-head {padding-inline:9px}
  .ls-head .edition-bar .home-settings-segment {padding-inline:6px;gap:4px}
}
/* Shared league sections. Embedded standings and cup pages keep their own layout. */
:root .competitions-page .ls-section :is(.matchday-current,.matchday-next,.league-race-view,.ls-week) {background:transparent;border:0;border-top:1px solid var(--ls-line);border-radius:0;padding:0;min-width:0;margin:0;}
:root .competitions-page .ls-section :is(.matchday-toolbar,.matchday-next-title,.league-race-view-head) {min-height:61px;padding:8px 0;margin:0;gap:8px;align-content:center;}
:root .competitions-page .ls-section :is(.matchday-heading,.matchday-next-heading,.league-race-heading) {display:flex;align-items:center;gap:8px;font-size:15px;letter-spacing:-.018em;font-weight:550;line-height:1.2;}
.ls-section :is(.matchday-heading,.matchday-next-heading,.league-race-heading):before {content:"";width:6px;height:6px;flex:none;border-radius:50%;background:var(--ls-blue);}
.ls-section .matchday-next-heading:before {background:var(--ls-green)}
:root .competitions-page .ls-section :is(.matchday-summary,.league-race-title .card-note) {margin:0 0 0 14px;font-weight:400;font-size:11px}
:root .competitions-page .ls-section .league-race-table :is(td,th) {height:39px;border-radius:0;border-bottom:1px solid var(--ls-line);font-size:12px;line-height:1.3;padding:0 7px;font-weight:400;}
:root .competitions-page .ls-section .league-race-table thead th {height:30px;background:color-mix(in srgb,var(--ink) 5%,var(--bg));font-size:11px;color:var(--muted);}
:root .competitions-page .ls-section .league-race-table tbody tr:hover :is(td,th) {background-color:color-mix(in srgb,var(--ink) 5%,var(--bg))}
/* Two adjacent rounds, one row per fixture. */
:root .competitions-page .ls-section .matchday-schedule {grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(16px,2vw,30px)}
.ls-section .matchday-schedule>:not(.matchday-next,.matchday-current),.ls-section .matchday-current:only-child {grid-column:1/-1}
:root .competitions-page .ls-section .matchday-schedule .match-row {display:flex;flex-wrap:nowrap;gap:5px;padding:6px;border-radius:0;border-bottom:1px solid var(--ls-line);min-height:68px;}
:root .competitions-page .ls-section .matchday-schedule .match-row:first-of-type {border-top:1px solid var(--ls-line)}
.ls-section .match-row .match-date {flex:0 0 58px;font-size:11px}
.ls-section .match-row .match-teams {gap:5px 8px;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)}
.ls-section .match-row .team-name {font-size:12px;font-weight:450;gap:7px;line-height:1.2}
.ls-section .team-name>span:not(.crest) {overflow-wrap:anywhere}
:root .competitions-page .ls-section .match-row .score {padding:2px 6px;font-size:12px;border-radius:6px;min-width:52px;font-weight:600;background:var(--ls-tint)}
.ls-section .match-row .list-forecast {width:min(224px,86%);gap:3px}
.ls-section .match-row .list-forecast-bar {height:4px}
.ls-section .match-row .list-forecast-shares b {font-weight:450;font-size:10px}
.ls-game-xg {grid-column:1/-1;justify-self:center;display:grid;grid-template-columns:1fr 52px 1fr;align-items:center;color:var(--muted);font-size:11px;gap:8px}
.ls-game-xg span:nth-child(2) {font-size:10px;text-align:center}
.ls-game-xg span:first-child {text-align:right}
.ls-section .match-row>.icon {margin-left:39px}
:root .competitions-page .ls-section .matchday-schedule:not(:has(.list-forecast,.ls-game-xg)) .match-row {min-height:52px}
:root .competitions-page .ls-section .matchday-next-title {gap:2px}
:root .competitions-page .ls-section .matchday-current .matchday-title {padding:0}
:root .competitions-page .ls-section .matchday-current .matchday-navigation {order:0}
@media(min-width:881px) {
  .ls-section .matchday-current:only-child:has(.match-row:nth-of-type(6)) {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:clamp(16px,2vw,30px)}
  .ls-section .matchday-current:only-child>:not(.match-row) {grid-column:1/-1}
}
/* One round picker controls both the season race and the XI. */
:root .competitions-page .ls-section .league-race-view {gap:0;align-self:start}
:root .competitions-page .ls-section .league-race-table :is(td,th) {width:auto;text-align:right}
:root .competitions-page .ls-section .league-race-table :is(td,th):first-child {width:32px;text-align:left;color:var(--muted)}
:root .competitions-page .ls-section .league-race-table :is(td,th):is(:nth-child(2),:nth-child(3)) {text-align:left;max-width:none;white-space:normal}
:root .competitions-page .ls-section .league-race-table .power-ranking-name {display:flex;gap:8px;font-size:12px}
:root .competitions-page .ls-section .league-race-table .power-ranking-name strong {font:inherit;white-space:normal;overflow-wrap:anywhere}
:root .competitions-page .ls-section .league-race-table .player-avatar {width:26px;height:26px;flex:none}
.ls-section .ls-player-club>span {display:flex;align-items:center;gap:7px}
.ls-section .ls-player-club .crest {width:18px;height:18px;flex:none}
.ls-section .league-race-table .rating-pill {height:22px;min-width:36px;font-size:11px}
.ls-section .league-race-view .pagination {margin:12px 0 0}
:root .competitions-page .ls-section .league-race-title {display:flex;align-items:baseline;gap:12px}
:root .competitions-page .ls-section .league-race-title .card-note {margin:0}
.ls-section .league-race-table .power-ranking-name {color:var(--ink-strong)}
.ls-week {display:flex;flex-direction:column}
.ls-week .ls-heading {min-height:61px}
:root .competitions-page .ls-week .team-pitch {
  border-radius:9px;min-height:416px;flex:1;align-content:space-around;gap:16px;
  padding:26px 12px 22px;
  background-color:light-dark(#e2ebe6,#101d1c);
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 150' preserveAspectRatio='none' fill='none' stroke='%237b9991' stroke-opacity='.44' stroke-width='.22'%3E%3Cpath d='M3 3h94v144H3zM3 75h94M22 3v23h56V3M37 3v8h26V3M22 147v-23h56v23M37 147v-8h26v8M40 26q10 9 20 0M40 124q10 -9 20 0'/%3E%3Ccircle cx='50' cy='75' r='12'/%3E%3C/svg%3E"),repeating-linear-gradient(0deg,#789e880a 0 8.33%,transparent 8.33% 16.66%);
}
.ls-week .team-pitch-player {flex:1;max-width:118px}
.ls-week .team-pitch-name {overflow-wrap:anywhere;white-space:normal;max-width:100%;font-size:12px}
.ls-week .team-pitch-line {align-items:flex-start}
.ls-week .team-pitch-avatar .rating-pill {right:-12px;bottom:-2px;font-size:10px;min-width:30px;height:18px;padding:0 4px;box-shadow:0 0 0 2px light-dark(#e2ebe6,#101d1c)}
@media(max-width:1040px) {
  .ls-players {grid-template-columns:1fr}
  :root .competitions-page .ls-week .team-pitch {min-height:465px}
  .ls-section .match-row>.icon {display:none}
  .ls-section .match-row .match-date {flex-basis:46px}
  .ls-section .match-row .team-name {gap:4px;font-size:11px}
  .ls-section .match-row .match-teams {gap:4px}
}
@media(max-width:880px) {
  :root .competitions-page .ls-section .matchday-schedule {grid-template-columns:minmax(0,1fr)}
}
@media(max-width:650px) {
  :root .competitions-page .ls-section .league-race-table :is(td,th) {padding-inline:4px;font-size:11px}
  :root .competitions-page .ls-section .league-race-table :is(td,th):first-child {width:23px}
  .ls-section .ls-player-club>span>span:not(.crest) {display:none}
  .ls-section .ls-player-club>span {justify-content:center}
  .ls-section .league-race-table .league-race-minutes {display:table-cell}
  .ls-week .team-pitch-name {font-size:10px}
  .ls-section .ls-heading h2,.ls-section .ls-heading span {min-width:0}
  .ls-week .ls-heading>span {font-size:11px;text-align:right}
  :root .competitions-page .ls-section .league-race-view-head {display:flex;flex-wrap:nowrap;justify-content:space-between}
  :root .competitions-page .ls-section .league-race-title .card-note {display:none}
  :root .competitions-page .ls-section .matchday-toolbar {flex-wrap:nowrap}
  :root .competitions-page .ls-section .matchday-current .matchday-navigation {width:auto;flex:none;gap:4px;justify-content:flex-end}
  .ls-section .matchday-current .matchday-navigation .settings-picker {flex:0 0 auto}
  :root .competitions-page .ls-section .matchday-current .matchday-navigation .home-settings-segment {min-width:0;padding:0 9px}
  :root .competitions-page .ls-section .matchday-summary {font-size:10px}
  :root .competitions-page .ls-section .matchday-navigation .filter-input-wrap {width:auto;min-width:0}
  :root .competitions-page .ls-section .matchday-navigation .select-pill {min-width:0}
  :root .competitions-page .ls-section .matchday-schedule .match-row {padding:5px 1px}
  :root .competitions-page .ls-section .match-row .score {min-width:42px}
  .ls-section .match-row .match-date {flex-basis:37px;font-size:10px}
}
@media(max-width:365px) {
  :root .competitions-page .ls-section .matchday-current .matchday-summary {display:none}
  :root .competitions-page .ls-section .matchday-current .matchday-heading {font-size:13px}
  :root .competitions-page .ls-section .matchday-current .matchday-navigation .home-settings-segment {padding-inline:7px;gap:4px}
  :root .competitions-page .ls-section .league-race-heading {font-size:13px}
  .ls-section .league-round-select .home-settings-segment {padding-inline:8px}
}
`;
