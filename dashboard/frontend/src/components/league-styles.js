// React loads these rules with the league view only.
export const leagueStyles = `
.ls-head,.ls-section {
  --ls-blue:light-dark(#2262aa,#8bbdff);
  --ls-gold:light-dark(#975906,#edbf80);
  --ls-green:light-dark(#096c50,#70dbad);
  --ls-red:light-dark(#aa342d,#ff8980);
  --ls-line:color-mix(in srgb,var(--ink) 13%,transparent);
  --ls-tint:color-mix(in srgb,var(--ink) 5%,transparent);
  --ls-art:linear-gradient(112deg,light-dark(#cee0f4,#223c59),light-dark(#f9fafc,#18191c) 70%);
  color:var(--ink-strong);font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums;
}
.ls-head,.ls-banner,.ls-compact {
  background:var(--ls-art);border-radius:13px;
  box-shadow:inset 0 0 0 1px var(--veil-line);
}
.ls-head {
  display:grid;grid-template-areas:"name bar";gap:0 16px;
  grid-template-columns:minmax(0,1fr) auto;align-items:center;
  padding:0 24px;margin-bottom:12px;
}
.ls-title,.ls-banner,.ls-club,.ls-controls,.ls-heading,.ls-heading h2,.ls-key,.ls-key span,.ls-form {
  display:flex;align-items:center;gap:8px;min-width:0;
}
.ls-title,.ls-banner {position:relative;isolation:isolate;overflow:hidden}
.ls-title {grid-area:name;gap:14px;align-self:stretch;padding:16px 0}
.ls-title h1 {margin:2px 0 5px;font-weight:600;letter-spacing:-.035em;font-size:26px;line-height:1.1}
.ls-title span,.ls-club small {color:color-mix(in srgb,var(--ink-strong) 78%,transparent)}
.ls-view button.ls-club {background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0}
.ls-club:is(a):hover {text-decoration:underline}
.ls-view .ls-crest {width:19px;height:19px;flex-shrink:0;object-fit:contain}
.ls-title .ls-crest {width:52px;height:52px;flex:none;object-fit:contain}
.ls-head .ls-watermark,.ls-view .ls-watermark {position:absolute;width:215px;height:215px;opacity:.075;left:260px;top:50%;transform:translateY(-50%) rotate(-12deg);z-index:-1;pointer-events:none;object-fit:contain}
.ls-view .ls-watermark {left:20%}
.ls-title .ls-watermark {mask-image:linear-gradient(to bottom,#000 45%,transparent 68%)}
.ls-view .ls-crest img {width:100%;height:100%;object-fit:contain}
.ls-grid,.ls-bottom,.ls-players {display:grid;grid-template-columns:minmax(0,1.42fr) minmax(0,1fr);gap:clamp(16px,2vw,30px)}
.ls-bottom {margin-top:18px}
.ls-games:only-child {grid-column:1/-1}
@media(min-width:1041px){
  .ls-view .ls-detail {display:flex;flex-direction:column}
  .ls-view .ls-chart {display:flex;flex-direction:column;flex:1 0 auto;min-height:0}
  .ls-view .ls-history {height:158px;flex:auto;max-height:none}
  .ls-detail .ls-places {height:157px;flex:auto;position:relative}
  .ls-detail .ls-chart:last-child .ls-metrics {margin-bottom:0}
  .ls-no-model:has(.ls-games){display:grid;grid-template-columns:minmax(0,1.42fr) minmax(0,1fr);column-gap:clamp(16px,2vw,30px);grid-template-rows:1fr auto}
  .ls-no-model:has(.ls-games) .ls-grid{display:contents}
  .ls-no-model .ls-main{grid-row:1/3}
  .ls-no-model .ls-bottom{grid-template-columns:100%;margin-top:0;align-content:start;gap:12px}
  .ls-no-model .ls-games:not(:only-child) td{height:31px}
  .ls-no-model .ls-games:not(:only-child) .ls-heading{min-height:40px}
}

.ls-grid>* , .ls-chart,.ls-games {min-width:0;border-top:1px solid var(--ls-line)}
.ls-heading {min-height:53px;justify-content:space-between;color:var(--muted)}
.ls-section .ls-heading h2 {margin:0;color:var(--ink-strong);font-size:15px;letter-spacing:-.018em;font-weight:550;line-height:1.2}
.ls-heading h2:before,.ls-key span:before {content:"";width:6px;height:6px;border-radius:50%;background:var(--ls-green);flex:none}
.ls-main h2:before,.ls-key span:before {background:var(--ls-blue)}
.ls-key span+span:before,.ls-games:last-child h2:before {background:var(--ls-gold)}
.ls-key span {gap:4px}
.ls-count,.ls-compact {display:none}
.ls-controls .ls-sort .home-settings-segment{justify-content:space-between;min-width:100px}
.ls-filter button:disabled {opacity:.55;cursor:default}
.ls-view table {width:100%;border-spacing:0;border-collapse:collapse;font:inherit;white-space:nowrap;color:inherit}
.ls-view :is(th,td) {text-align:right;padding:0 6px;border-bottom:1px solid var(--ls-line);font:inherit;height:39px}
.ls-view th {height:30px;font-size:11px;background:var(--ls-tint);color:var(--muted)}
.ls-view tr>:first-child {text-align:left}
.ls-view tbody tr {cursor:pointer;position:relative}
.ls-view tbody tr:hover {background:var(--ls-tint)}
.ls-view tr[data-selected=true] {background:color-mix(in srgb,var(--ls-blue) 10%,transparent);box-shadow:inset 2px 0 var(--ls-blue)}
.ls-view strong {font-weight:600}
.ls-view .league-table td:nth-last-child(2),.ls-detail>.ls-metrics div:nth-child(2) dd {color:var(--ls-blue)}
.ls-view .ls-plus {color:var(--ls-green)}
.ls-view .ls-minus {color:var(--ls-red)}
.ls-view .ls-club {color:inherit;text-decoration:none;text-align:left;white-space:normal;line-height:1.2}
.ls-view table .ls-club {max-width:clamp(165px,14vw,270px)}
.ls-view table .ls-club span:last-child {overflow-wrap:anywhere}
.ls-view button.ls-club span:first-child {color:var(--muted);min-width:15px}
.ls-view .ls-form {justify-content:flex-end;gap:4px;white-space:nowrap}
.ls-form span {display:grid;place-items:center;width:19px;height:19px;border-radius:50%;font-size:10px;background:color-mix(in srgb,currentColor 16%,var(--bg));color:var(--muted)}
.ls-form [data-pts="3"] {color:var(--ls-green)}
.ls-form [data-pts="0"] {color:var(--ls-red)}
.ls-banner {justify-content:space-between;gap:15px;padding:16px;min-height:88px;margin:12px 0 10px}
.ls-banner .ls-club {gap:14px}
.ls-banner .ls-crest {width:40px;height:40px}
.ls-banner strong {font-size:21px;letter-spacing:-.03em}
.ls-club small {display:block;font-size:12px;margin-top:5px}
.ls-main>small {display:block;margin:10px 0;color:var(--muted);font-size:11px}
.ls-metrics {display:flex;margin:0 0 18px}
.ls-metrics>div {flex:1}
.ls-metrics>div+div {border-left:1px solid var(--ls-line);padding-left:16px}
.ls-metrics dt {color:var(--muted)}
.ls-metrics dd {margin:3px 0 0;font-size:22px;letter-spacing:-.02em;line-height:1.22;font-weight:550}
.ls-detail>.ls-metrics div:nth-child(3) dd {color:var(--ls-gold)}
.ls-chart .ls-heading {min-height:44px}
.ls-history {display:block;width:100%;height:auto;max-height:210px;margin:0 0 14px}
.ls-history text {font-size:9px;fill:var(--muted);text-anchor:middle}
.ls-places {height:clamp(158px,12vw,200px);padding:32px 5px 30px;display:flex;gap:4px;border-bottom:1px solid var(--ls-line);margin-bottom:11px}
.ls-place {flex:1;display:flex;align-items:end;justify-content:center;position:relative;color:var(--muted)}
.ls-place div {min-height:1px;background:currentColor;width:100%;position:relative}
.ls-place b,.ls-place span {position:absolute;left:50%;transform:translateX(-50%);white-space:nowrap;font-weight:400}
.ls-place b {bottom:calc(100% + 6px);color:var(--ls-blue);font-size:13px}
.ls-place span {top:calc(100% + 6px)}
.ls-place:nth-child(-n+4) div,.ls-place:hover div {background:var(--ls-blue)}
.ls-place:nth-last-child(-n+2) div {background:var(--ls-red)}
.ls-games a:after {content:"";position:absolute;inset:0}
@media(max-width:1180px){
  .ls-view :is(th,td){padding-inline:4px}
  .ls-view .ls-form{gap:2px}
  .ls-form span{width:16px;height:16px}
}
@media(max-width:1040px){
  .ls-grid{grid-template-columns:100%}
  .ls-bottom{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ls-detail{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:22px}
  .ls-detail>.ls-metrics,.ls-banner,.ls-no-model .ls-chart{grid-column:1/-1}
  .ls-view:not(.ls-no-model) .ls-chart{display:flex;flex-direction:column}
  .ls-view:not(.ls-no-model) .ls-history{height:160px;flex:auto;max-height:none}
  .ls-head{padding-inline:16px}
}
@media(max-width:800px){
  .ls-head{grid-template-areas:"name" "bar";grid-template-columns:100%;padding:0 14px 12px;gap:0}
  .ls-title{gap:10px;padding:12px 0}
  .ls-title .ls-crest{width:36px;height:42px}
  .ls-title h1{font-size:21px}
  .ls-head .ls-watermark{left:45%}
  :root .competitions-page .ls-head .edition-bar{justify-self:start;margin:0;max-width:100%;background:var(--ls-tint)}
  .ls-bottom{grid-template-columns:100%}
  .ls-view .league-table:not(.lo-expected) tr>:is(:nth-child(4),:nth-child(5)){display:none}
}
@media(max-width:650px){
  .ls-view .league-table:not(.lo-expected) tr>:is(:nth-child(3),:nth-child(6)){display:none}
  .ls-view table .ls-club{gap:5px;max-width:42vw}
  .ls-view .ls-crest{height:17px;width:17px}
  .ls-compact{display:flex;align-items:center;gap:14px;padding:12px;min-height:65px;background:linear-gradient(110deg,light-dark(#d5e5f5,#1e3347),var(--veil) 67%,light-dark(#daece6,#172e29));margin-bottom:10px}
  .ls-compact .ls-club{flex:1}
  .ls-compact .ls-crest{width:28px;height:28px}
  .ls-compact strong{font-size:14px}
  .ls-compact>div{text-align:right;font-size:15px;white-space:nowrap;font-weight:550}
  .ls-compact>div:first-of-type{color:var(--ls-blue)}
  .ls-compact small{display:block;color:var(--muted);font-size:10px;font-weight:400;margin-top:4px}
  .ls-main .ls-heading{flex-wrap:wrap;padding:12px 0;gap:14px}
  .ls-count{display:inline}
  .ls-controls{width:100%;justify-content:space-between}
  .ls-controls .ls-filter button{padding-inline:8px}
  .ls-detail{display:block}
  .ls-view:not(.ls-no-model) .ls-chart{display:block}
  .ls-view:not(.ls-no-model) .ls-history{height:auto;aspect-ratio:480/162}
  .ls-view .ls-banner .ls-crest{width:30px;height:30px}
  .ls-banner .ls-club{gap:8px}
  .ls-banner strong,.ls-metrics dd{font-size:18px}
  .ls-places{gap:2px;font-size:10px}
  .ls-history text{font-size:12px}
  .ls-history{max-height:none}
}
@media(max-width:410px){
  .ls-view table,.ls-chart .ls-heading,.ls-metrics dt{font-size:11px}
  .ls-controls .ls-filter button{padding-inline:6px}
  .ls-controls .ls-sort .home-settings-segment{min-width:0;padding-inline:7px;gap:4px}
  .ls-view :is(th,td){padding-inline:3px}
  .ls-compact{padding:10px 8px;gap:7px}
  .ls-compact>div{font-size:13px}
  .ls-compact .ls-club{gap:5px}
  .ls-view table .ls-club{max-width:40vw}
  .ls-banner{padding:10px}
}
@media(max-width:365px){
  .ls-head{padding-inline:9px}
  .ls-controls{gap:4px}
  .ls-controls .ls-filter button{padding-inline:4px}
  .ls-head .edition-bar .home-settings-segment{padding-inline:6px;gap:4px}
}

/* Shared league sections. Embedded standings and cup pages keep their own layout. */
:root .competitions-page .ls-section :is(.matchday-current,.matchday-next,.league-race-view,.ls-week,.season-projection-view){
  background:transparent;border:0;border-top:1px solid var(--ls-line);border-radius:0;padding:0;min-width:0;margin:0;
}
:root .competitions-page .ls-section :is(.matchday-toolbar,.matchday-next-title,.league-race-view-head) {
  min-height:61px;padding:8px 0;margin:0;gap:8px;align-content:center;
}
:root .competitions-page .ls-section :is(.matchday-heading,.matchday-next-heading,.league-race-heading){
  display:flex;align-items:center;gap:8px;font-size:15px;letter-spacing:-.018em;font-weight:550;line-height:1.2;
}
.ls-section :is(.matchday-heading,.matchday-next-heading,.league-race-heading):before{
  content:"";width:6px;height:6px;flex:none;border-radius:50%;background:var(--ls-blue);
}
.ls-section .matchday-next-heading:before {background:var(--ls-green)}
:root .competitions-page .ls-section :is(.matchday-summary,.league-race-title .card-note){margin:0 0 0 14px;font-weight:400;font-size:11px}
:root .competitions-page .ls-section .league-race-table :is(td,th) {
  height:39px;border-radius:0;border-bottom:1px solid var(--ls-line);font-size:12px;line-height:1.3;padding:0 7px;font-weight:400;
}
:root .competitions-page .ls-section .league-race-table thead th {
  height:30px;background:color-mix(in srgb,var(--ink) 5%,var(--bg));font-size:11px;color:var(--muted);
}
:root .competitions-page .ls-section .league-race-table tbody tr:hover :is(td,th){background-color:color-mix(in srgb,var(--ink) 5%,var(--bg))}
/* Season forecast. Keep the selected comparison visible beside points on phones. */
:root .competitions-page .ls-section .ls-projected{border:0}
.ls-projected .ls-detail>.ls-metrics dd .hint{vertical-align:middle;margin-left:6px}
.ls-base{padding-right:7px;border-right:1px solid var(--ls-line);margin-right:3px}
.ls-sims:has(.ls-base){white-space:normal;flex-wrap:wrap;justify-content:flex-end;max-width:52%}
.ls-sims{display:inline-flex;align-items:center;gap:4px;white-space:nowrap;font-size:11px}
.ls-projected .ls-detail {scroll-margin-top:calc(var(--header-h) + 10px)}
.ls-projected .ls-return .icon{transform:rotate(180deg)}
@media(max-width:1040px) {
  .ls-projected .ls-banner {gap:8px}
  .ls-projected .ls-banner .ls-club{flex:1}
  .ls-projected .ls-form {flex:none}
  .ls-projected .ls-banner strong {overflow-wrap:anywhere}
}
@media(min-width:1041px){
  :root .competitions-page .ls-projected .ls-banner .ls-return {display:none}
}
.ls-projected .ls-bottom{grid-template-columns:repeat(2,minmax(0,1fr))}
.ls-projected .ls-games:first-child h2:before {background:var(--ls-blue)}
.ls-projected .ls-games:last-child h2:before {background:var(--ls-green)}
.ls-forecast th[aria-sort]{color:var(--ink-strong)}
.ls-forecast tr>:last-child{width:clamp(90px,9vw,135px)}
.ls-mini{height:20px;display:block;width:100%;fill:var(--muted)}
.ls-mini rect:nth-child(-n+4){fill:var(--ls-blue)}
.ls-mini rect:nth-last-child(-n+2){fill:var(--ls-red)}
.ls-place{cursor:crosshair}
.ls-place:first-child b {left:0;transform:none}
.ls-place:last-child b {left:auto;right:0;transform:none}
.ls-places:focus-visible {outline:1px solid var(--ls-blue);outline-offset:2px}
@media(min-width:1041px){
  .ls-projected .ls-history {margin-bottom:0}
}
@media(max-width:800px){
  .ls-projected .ls-bottom {grid-template-columns:100%}
}
@media(max-width:650px){
  .ls-forecast tr>:last-child,.ls-forecast tr>[data-stat]:not([data-stat=projectedPoints],[data-compare=true]) {display:none}
  .ls-projected .ls-main .ls-heading {gap:10px}
  .ls-projected .ls-forecast th {white-space:normal;line-height:1.15}
  .ls-projected .ls-forecast td:first-child {width:50%}
  .ls-projected .ls-forecast .ls-club {max-width:39vw}
  .ls-projected .ls-heading h2{flex:1}
  .ls-projected .ls-heading .ls-count {white-space:nowrap}
  .ls-projected .ls-place b{font-size:11px}
  .ls-place:nth-child(2) b {left:-4px;transform:none}
  .ls-place:nth-last-child(2) b {right:-4px;left:auto;transform:none}
}

/* Two adjacent rounds, one row per fixture. */
:root .competitions-page .ls-section .matchday-schedule {grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(16px,2vw,30px)}
.ls-section .matchday-schedule>:not(.matchday-next,.matchday-current),.ls-section .matchday-current:only-child {grid-column:1/-1}
:root .competitions-page .ls-section .matchday-schedule .match-row {
  display:flex;flex-wrap:nowrap;gap:5px;padding:6px;border-radius:0;border-bottom:1px solid var(--ls-line);min-height:68px;
}
:root .competitions-page .ls-section .matchday-schedule .match-row:first-of-type{border-top:1px solid var(--ls-line)}
.ls-section .match-row .match-date{flex:0 0 58px;font-size:11px}
.ls-section .match-row .match-teams{gap:5px 8px;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)}
.ls-section .match-row .team-name{font-size:12px;font-weight:450;gap:7px;line-height:1.2}
.ls-section .team-name>span:not(.crest){overflow-wrap:anywhere}
:root .competitions-page .ls-section .match-row .score{padding:2px 6px;font-size:12px;border-radius:6px;min-width:52px;font-weight:600;background:var(--ls-tint)}
.ls-section .match-row .list-forecast{width:min(224px,86%);gap:3px}
.ls-section .match-row .list-forecast-bar{height:4px}
.ls-section .match-row .list-forecast-shares b{font-weight:450;font-size:10px}
.ls-game-xg{grid-column:1/-1;justify-self:center;display:grid;grid-template-columns:1fr 52px 1fr;align-items:center;color:var(--muted);font-size:11px;gap:8px}
.ls-game-xg span:nth-child(2){font-size:10px;text-align:center}
.ls-game-xg span:first-child{text-align:right}
.ls-section .match-row>.icon{margin-left:39px}
:root .competitions-page .ls-section .matchday-schedule:not(:has(.list-forecast,.ls-game-xg)) .match-row{min-height:52px}
:root .competitions-page .ls-section .matchday-next-title{gap:2px}
:root .competitions-page .ls-section .matchday-current .matchday-title{padding:0}
:root .competitions-page .ls-section .matchday-current .matchday-navigation{order:0}
@media(min-width:881px){
  .ls-section .matchday-current:only-child:has(.match-row:nth-of-type(6)){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:clamp(16px,2vw,30px)}
  .ls-section .matchday-current:only-child>:not(.match-row){grid-column:1/-1}
}

/* One round picker controls both the season race and the XI. */
:root .competitions-page .ls-section .league-race-view{gap:0;align-self:start}
:root .competitions-page .ls-section .league-race-table :is(td,th) {width:auto;text-align:right}
:root .competitions-page .ls-section .league-race-table :is(td,th):first-child {width:32px;text-align:left;color:var(--muted)}
:root .competitions-page .ls-section .league-race-table :is(td,th):is(:nth-child(2),:nth-child(3)) {text-align:left;max-width:none;white-space:normal}
:root .competitions-page .ls-section .league-race-table .power-ranking-name {display:flex;gap:8px;font-size:12px}
:root .competitions-page .ls-section .league-race-table .power-ranking-name strong{font:inherit;white-space:normal;overflow-wrap:anywhere}
:root .competitions-page .ls-section .league-race-table .player-avatar{width:26px;height:26px;flex:none}
.ls-section .ls-player-club>span{display:flex;align-items:center;gap:7px}
.ls-section .ls-player-club .crest{width:18px;height:18px;flex:none}
.ls-section .league-race-table .rating-pill{height:22px;min-width:36px;font-size:11px}
.ls-section .league-race-view .pagination{margin:12px 0 0}
:root .competitions-page .ls-section .league-race-title{display:flex;align-items:baseline;gap:12px}
:root .competitions-page .ls-section .league-race-title .card-note{margin:0}
.ls-section .league-race-table .power-ranking-name {color:var(--ink-strong)}
.ls-week{display:flex;flex-direction:column}
.ls-week .ls-heading{min-height:61px}
:root .competitions-page .ls-week .team-pitch{
  border-radius:9px;min-height:416px;flex:1;align-content:space-around;gap:16px;
  padding:26px 12px 22px;
  background-color:light-dark(#e2ebe6,#101d1c);
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 150' preserveAspectRatio='none' fill='none' stroke='%237b9991' stroke-opacity='.44' stroke-width='.22'%3E%3Cpath d='M3 3h94v144H3zM3 75h94M22 3v23h56V3M37 3v8h26V3M22 147v-23h56v23M37 147v-8h26v8M40 26q10 9 20 0M40 124q10 -9 20 0'/%3E%3Ccircle cx='50' cy='75' r='12'/%3E%3C/svg%3E"),repeating-linear-gradient(0deg,#789e880a 0 8.33%,transparent 8.33% 16.66%);
}
.ls-week .team-pitch-player{flex:1;max-width:118px}
.ls-week .team-pitch-name{overflow-wrap:anywhere;white-space:normal;max-width:100%;font-size:12px}
.ls-week .team-pitch-line{align-items:flex-start}
.ls-week .team-pitch-avatar .rating-pill{right:-12px;bottom:-2px;font-size:10px;min-width:30px;height:18px;padding:0 4px;box-shadow:0 0 0 2px light-dark(#e2ebe6,#101d1c)}
@media(max-width:1040px){
  .ls-players{grid-template-columns:1fr}
  :root .competitions-page .ls-week .team-pitch{min-height:465px}
  .ls-section .match-row>.icon{display:none}
  .ls-section .match-row .match-date{flex-basis:46px}
  .ls-section .match-row .team-name{gap:4px;font-size:11px}
  .ls-section .match-row .match-teams{gap:4px}
}
@media(max-width:880px){
  :root .competitions-page .ls-section .matchday-schedule{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:650px){
  :root .competitions-page .ls-section .league-race-table :is(td,th){padding-inline:4px;font-size:11px}
  :root .competitions-page .ls-section .league-race-table :is(td,th):first-child{width:23px}
  .ls-section .ls-player-club>span>span:not(.crest){display:none}
  .ls-section .ls-player-club>span{justify-content:center}
  .ls-section .league-race-table .league-race-minutes{display:table-cell}
  .ls-week .team-pitch-name{font-size:10px}
  .ls-section .ls-heading h2,.ls-section .ls-heading span{min-width:0}
  .ls-week .ls-heading>span,.season-projection-view .ls-heading>span{font-size:11px;text-align:right}
  :root .competitions-page .ls-section .league-race-view-head{display:flex;flex-wrap:nowrap;justify-content:space-between}
  :root .competitions-page .ls-section .league-race-title .card-note{display:none}
  :root .competitions-page .ls-section .matchday-toolbar{flex-wrap:nowrap}
  :root .competitions-page .ls-section .matchday-current .matchday-navigation{width:auto;flex:none;gap:4px;justify-content:flex-end}
  .ls-section .matchday-current .matchday-navigation .settings-picker{flex:0 0 auto}
  :root .competitions-page .ls-section .matchday-current .matchday-navigation .home-settings-segment{min-width:0;padding:0 9px}
  :root .competitions-page .ls-section .matchday-summary{font-size:10px}
  :root .competitions-page .ls-section .matchday-navigation .filter-input-wrap{width:auto;min-width:0}
  :root .competitions-page .ls-section .matchday-navigation .select-pill{min-width:0}
  :root .competitions-page .ls-section .matchday-schedule .match-row{padding:5px 1px}
  :root .competitions-page .ls-section .match-row .score{min-width:42px}
  .ls-section .match-row .match-date{flex-basis:37px;font-size:10px}
}
@media(max-width:365px) {
  :root .competitions-page .ls-section .matchday-current .matchday-summary{display:none}
  :root .competitions-page .ls-section .matchday-current .matchday-heading{font-size:13px}
  :root .competitions-page .ls-section .matchday-current .matchday-navigation .home-settings-segment{padding-inline:7px;gap:4px}
  :root .competitions-page .ls-section .league-race-heading{font-size:13px}
  .ls-section .league-round-select .home-settings-segment{padding-inline:8px}
}

/* League outlook. Only wide data tables scroll, with the club kept in view. */
.lo{border-top:1px solid var(--ls-line);min-width:0}
.lo .ls-heading{flex-wrap:wrap;padding:6px 0}
.lo .ls-controls{flex-wrap:wrap}
.lo-scroll{max-width:100%;overflow-x:auto;scrollbar-width:thin;isolation:isolate}
.lo-scroll table{border-collapse:separate;width:100%}
.lo-scroll tbody tr{cursor:default}
.lo-scroll tbody th{color:inherit;font-size:inherit;height:40px}
.lo-scroll tr>:first-child{position:sticky;left:0;z-index:1;background:linear-gradient(var(--ls-tint),var(--ls-tint)),var(--bg);padding-inline:10px}
.lo-scroll thead th{height:34px}
.lo-scroll tr:not(:hover) th[scope=row]{background:var(--bg)}
.lo-scroll .ls-club{min-width:115px;font-weight:500}
.lo-link{background:none;color:var(--ls-blue);font:inherit;font-weight:500;border:none;cursor:pointer;white-space:nowrap;min-height:29px;padding:0 3px}
.lo-link:hover{text-decoration:underline}
.lo .lo-expected tr>*{padding-inline:10px}
.lo .lo-expected td:nth-child(3){color:var(--ls-blue)}
.ls-view .lo-expected td:nth-last-child(2){color:inherit}
.lo .lo-expected th:first-child{width:clamp(113px,22vw,340px)}
.lo-levels,.lo-replays{margin-right:auto;margin-left:10px}
.lo-modes{display:flex}
.lo-schedule :is(th,td):not(:first-child),.lo-matrix :is(th,td):not(:first-child){text-align:center}
.lo-scroll .lo-schedule td{padding:3px;min-width:108px}
.lo-schedule td a{background:var(--ls-tint);height:34px;border-radius:6px;display:flex;align-items:center;gap:6px;padding:0 8px;color:inherit;text-decoration:none}
.lo-schedule td a:hover{box-shadow:inset 0 0 0 1px var(--ls-blue)}
.lo-schedule td a[data-level="1"]{background:color-mix(in srgb,var(--ls-green) 28%,transparent)}
.lo-schedule td a[data-level="2"]{background:color-mix(in srgb,var(--ls-green) 14%,transparent)}
.lo-schedule td a[data-level="4"]{background:color-mix(in srgb,var(--ls-red) 14%,transparent)}
.lo-schedule td a[data-level="5"]{background:color-mix(in srgb,var(--ls-red) 28%,transparent)}
.lo-scroll .lo-schedule{table-layout:fixed}
.lo-schedule td a>.lo-opponent{text-overflow:ellipsis;overflow:hidden}
.lo-schedule small{font-size:10px;color:var(--ink);margin-left:auto}
.lo-schedule b{font-weight:600;min-width:10px}
.lo-selected,.lo-legend,.lo-axes{display:flex;gap:10px;align-items:center}
.lo-selected{min-height:36px;margin-bottom:6px}
.lo-selected b,.lo-pick b{color:var(--ls-blue);font-weight:600}
.lo-selected b{min-width:46px}
.lo-scroll .lo-matrix td{padding:1px}
.lo-matrix button{cursor:pointer;font:inherit;color:inherit;border:none;border-radius:4px;padding:0;min-width:32px;width:100%;height:34px;background:color-mix(in srgb,light-dark(#4a91d4,#4171aa) var(--weight),var(--ls-tint))}
.lo-matrix button:is([aria-pressed=true],:hover){box-shadow:inset 0 0 0 1.5px var(--ink-strong)}
.lo-matrix tr[data-active=true] th,.lo-matrix th[data-at=true]{color:var(--ls-blue)}
.lo-legend{gap:6px;margin:6px 0 0}
.lo-legend>span{display:flex;align-items:center;gap:6px;color:var(--muted);margin:0 auto 0 10px}
.lo-legend>span:before{content:"";width:20px;border-top:1px dashed var(--ls-gold)}
.lo-legend>button{cursor:pointer;border:1px solid var(--ls-line);border-radius:50%;background:none;color:inherit;width:34px;height:34px;font-size:17px}
.lo-legend>button:disabled{opacity:.42}
.lo-plot{height:clamp(280px,44vh,510px);position:relative;margin:40px 18px 58px 49px;border:1px solid var(--ls-line);color:var(--muted);background:linear-gradient(to right,transparent calc(100% - 1px),var(--ls-line) 0),linear-gradient(to bottom,transparent calc(100% - 1px),var(--ls-line) 0);background-size:25% 25%}
.lo-plot>*{position:absolute}
.lo-y,.lo-x{font-weight:500;color:var(--ink-strong)}
.lo-y{bottom:calc(100% + 12px);left:-36px}
.lo-x{top:calc(100% + 30px);right:0}
.lo-tick-y{right:calc(100% + 8px);transform:translateY(50%)}
.lo-tick-x{top:calc(100% + 7px);transform:translateX(-50%)}
.lo-field{inset:0;overflow:clip;overflow-clip-margin:7px}
.lo-avg-x,.lo-avg-y{position:absolute;opacity:.72}
.lo-avg-x{height:100%;border-left:1px dashed var(--ls-gold)}
.lo-avg-y{width:100%;border-top:1px dashed var(--ls-gold)}
.lo-field button{position:absolute;display:grid;place-items:center;transform:translate(-50%,50%);background:var(--bg);border:1px solid var(--ls-line);width:32px;height:32px;padding:0;border-radius:50%;cursor:pointer;color:var(--ink)}
.lo-field button[aria-pressed=true]{outline:2px solid var(--ls-blue);z-index:1}
.lo-field button:is(:hover,:focus-visible){z-index:2;outline:2px solid var(--ls-gold)}
.lo-pick{border-top:1px solid var(--ls-line);display:grid;grid-template-columns: minmax(0,1.4fr) 1fr 1fr;gap:5px 12px;padding:12px 0;color:var(--muted);text-align:right}
.lo-pick .ls-club{font-size:14px;color:var(--ink-strong);font-weight:550}
.lo-pick>span:nth-child(3n+1){text-align:left}
.lo-pick [data-axis]{align-self:end;font-size:11px;overflow-wrap:anywhere}
.lo-pick b{font-size:17px}
@media(max-width:1190px){
  .lo-scroll .lo-schedule{table-layout:auto}
  .lo-scroll .lo-schedule td{min-width:86px}
  .lo-schedule td a{display:grid;grid-template-columns:1fr auto 1fr;padding:2px 4px;gap:0 3px;height:40px;font-size:11px}
  .lo-schedule td a>.lo-opponent{grid-column:1/-1;grid-row:1;width:0;min-width:100%}
  .lo-schedule td a .ls-crest{justify-self:end;width:14px;height:14px}
  .lo-schedule b{text-align:left}
}
@media(max-width:860px){
  .lo .ls-heading{gap:8px;padding:9px 0}
  .lo-axes{max-width:100%}
  .lo-axes .select-pill{min-width:0}
  .lo .home-settings-segment{min-width:0;max-width:100%}
  .lo .home-settings-segment span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .lo-replays{display:none}
}
@media(max-width:650px){
  :root .competitions-page .ls-head+.edition-tools{margin-bottom:10px}
  :root .competitions-page .ls-head+.edition-tools .segmented-control:has(button:nth-child(5)){display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-radius:18px;width:100%;height:auto;overflow:visible}
  :root .competitions-page .ls-head+.edition-tools .segmented-control button{font-size:12px;min-height:33px;padding:0 3px}
  .lo .ls-heading:has(.lo-period){display:grid;grid-template-columns:minmax(0,1fr) auto}
  .lo .ls-heading:has(.lo-period) .ls-controls{display:contents}
  .lo .ls-heading:has(.lo-period) .ls-sort{grid-area:1/2}
  .lo .ls-heading .ls-filter,.lo .lo-period,.lo-period .segmented-control,.lo-modes,.lo-modes .segmented-control{display:flex;grid-column:1/-1;width:100%}
  .lo :is(.ls-filter,.lo-modes,.lo-period) button{flex:1;padding-inline:4px;font-size:12px}
  .lo-scroll table .ls-club{max-width:32vw;min-width:92px}
  .lo .lo-expected tr>*{padding-inline:7px}
  .lo .lo-expected tr>:first-child{min-width:113px}
  .lo-scroll tr>:first-child{padding-inline:4px;box-shadow:1px 0 var(--ls-line)}
  .lo-levels{margin:0 0 0 auto;font-size:11px}
  .lo-axes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;width:100%}
  .lo-axes :is(.settings-picker,.home-settings,.home-settings-segment){width:100%;max-width:100%}
  .lo-legend .select-pill{max-width:65%;margin-right:auto}
  .lo-legend>span{display:none}
  .lo-plot{margin-left:40px;margin-right:15px;height:clamp(245px,38vh,330px);font-size:10px}
  .lo-field button{width:25px;height:25px}
  .lo-pick{font-size:11px;grid-template-columns:minmax(0,1fr) 24% 26%;gap:6px}
  .lo-pick .ls-club{font-size:12px}
  .lo-pick b{font-size:15px}
}
`;
