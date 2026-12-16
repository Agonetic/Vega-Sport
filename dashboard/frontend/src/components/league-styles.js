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
  display:grid;grid-template-areas:"name bar" "nav nav";gap:0 16px;
  grid-template-columns:minmax(0,1fr) auto;align-items:center;
  padding:0 24px;min-height:116px;margin-bottom:14px;
}
.ls-title,.ls-banner,.ls-club,.ls-head nav,.ls-head button,.ls-controls,.ls-filter,.ls-heading,.ls-heading h2,.ls-key,.ls-key span,.ls-form {
  display:flex;align-items:center;gap:8px;min-width:0;
}
.ls-title,.ls-banner {position:relative;isolation:isolate;overflow:hidden}
.ls-title {grid-area:name;gap:14px;align-self:stretch;padding:16px 0 12px}
.ls-title h1 {margin:2px 0 5px;font-weight:600;letter-spacing:-.035em;font-size:26px;line-height:1.1}
.ls-title span,.ls-club small {color:color-mix(in srgb,var(--ink-strong) 78%,transparent)}
.ls-head nav {grid-area:nav;gap:30px;overflow-x:auto;scrollbar-width:none;align-self:end}
.ls-head nav button,.ls-view button {background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0}
.ls-head nav button {position:relative;font-size:13px;font-weight:500;min-height:40px;color:color-mix(in srgb,var(--ink-strong) 72%,transparent);flex:none}
.ls-head nav button:is(:hover,[aria-current]) {color:var(--ink-strong)}
.ls-head nav button:after {content:"";position:absolute;inset:auto 0 0;height:2px;border-radius:2px}
.ls-head nav button:hover:after {background:var(--ls-line)}
.ls-head nav button[aria-current]:after {background:currentColor}
.ls-head nav button:focus-visible {outline-offset:-2px}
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
.ls-filter,.ls-view .ls-order {background:var(--ls-tint);border-radius:22px;border:1px solid var(--ls-line);padding:2px;gap:0;max-width:100%}
.ls-filter button {border-radius:22px;padding:4px 11px;color:var(--ink);white-space:nowrap;min-height:25px}
.ls-filter button[aria-pressed=true] {background:var(--ink-strong);color:var(--bg)}
.ls-filter button:disabled {opacity:.55;cursor:default}
.ls-view .ls-order {position:relative;display:flex;align-items:center;justify-content:space-between;gap:7px;height:33px;padding:0 12px;color:var(--ink);width:116px;white-space:nowrap}
.ls-order:after {content:"";width:5px;height:5px;border:solid var(--muted);border-width:0 1px 1px 0;transform:translateY(-1px) rotate(45deg)}
.ls-order:focus-within {outline:2px solid var(--ls-blue);outline-offset:1px}
.ls-order .ls-sort {position:absolute;inset:0;width:100%;height:100%;margin:0;cursor:pointer;opacity:0}
.ls-sort option {background:var(--bg)}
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
  .ls-controls{font-size:11px}
  .ls-filter button{padding-inline:8px}
  .ls-view .ls-order{width:102px}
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
  .ls-head{grid-template-areas:"name name" "bar bar" "nav nav";padding:0 14px;gap:0;grid-template-columns:100% 0;margin:0 0 10px}
  .ls-title{gap:10px;padding:12px 0}
  .ls-title .ls-crest{width:36px;height:42px}
  .ls-title h1{font-size:21px}
  .ls-head .ls-watermark{left:45%}
  :root .competitions-page .ls-head .edition-bar{justify-self:start;margin:0;max-width:100%;background:var(--ls-tint)}
  .ls-head nav{justify-content:space-between;gap:12px;margin-top:3px}
  .ls-head nav button{min-height:41px;font-size:12px}
  .ls-bottom{grid-template-columns:100%}
  .ls-view .league-table tr>:is(:nth-child(4),:nth-child(5)){display:none}
}
@media(max-width:650px){
  .ls-view .league-table tr>:is(:nth-child(3),:nth-child(6)){display:none}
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
  .ls-controls{width:100%;font-size:12px}
  .ls-view .ls-order{width:103px}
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
  .ls-controls,.ls-head nav,.ls-view table,.ls-chart .ls-heading,.ls-metrics dt{font-size:11px}
  .ls-head nav{gap:8px}
  .ls-head nav button{font-size:11.5px}
  .ls-view .ls-order{width:97px;font-size:11px}
  .ls-filter button{padding-inline:6px}
  .ls-view :is(th,td){padding-inline:3px}
  .ls-compact{padding:10px 8px;gap:7px}
  .ls-compact>div{font-size:13px}
  .ls-compact .ls-club{gap:5px}
  .ls-view table .ls-club{max-width:40vw}
  .ls-banner{padding:10px}
}
@media(max-width:365px){
  .ls-head{padding-inline:9px}
  .ls-head nav button{font-size:11px}
  .ls-controls{gap:5px}
  .ls-view .ls-order{width:90px;padding-inline:9px}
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
.ls-section .season-projection-view .ls-heading h2:before {background:var(--ls-blue)}
:root .competitions-page .ls-section :is(.matchday-summary,.league-race-title .card-note){margin:0 0 0 14px;font-weight:400;font-size:11px}
:root .competitions-page .ls-section :is(.league-race-table,.season-projection) :is(td,th) {
  height:39px;border-radius:0;border-bottom:1px solid var(--ls-line);font-size:12px;line-height:1.3;padding:0 7px;font-weight:400;
}
:root .competitions-page .ls-section :is(.league-race-table,.season-projection) thead th {
  height:30px;background:color-mix(in srgb,var(--ink) 5%,var(--bg));font-size:11px;color:var(--muted);
}
:root .competitions-page .ls-section :is(.league-race-table,.season-projection) tbody tr:hover :is(td,th){background-color:color-mix(in srgb,var(--ink) 5%,var(--bg))}
:root .competitions-page .ls-section .season-projection tbody :is(th,td:first-child){background-color:var(--bg)}
:root .competitions-page .ls-section .season-projection tbody td:first-child {color:var(--muted)}
:root .competitions-page .ls-section .season-projection .standings-points{color:inherit;font-weight:550}
:root .competitions-page .ls-section .season-projection tbody td:nth-child(5){color:var(--ls-blue);font-weight:550}
:root .competitions-page .ls-section .projection-share>span{
  --heat:var(--ls-blue);border-radius:5px;min-width:52px;height:23px;background:color-mix(in srgb,var(--heat) calc(var(--p)*36%),transparent);padding:0 5px;font-weight:500;
}
:root .competitions-page .ls-section .projection-share>span[data-tone="out"]{--heat:var(--ls-red)}
.ls-section .season-projection-view .standings-note{font-size:11px}
.ls-section .season-projection .standings-team {font:inherit;color:inherit}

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
  :root .competitions-page .ls-section :is(.league-race-table,.season-projection) :is(td,th){padding-inline:4px;font-size:11px}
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
  :root .competitions-page .ls-section .matchday-current .matchday-navigation .home-settings-segment{min-width:0;padding:0 9px;height:32px;font-size:12px}
  :root .competitions-page .ls-section .matchday-summary{font-size:10px}
  :root .competitions-page .ls-section .matchday-navigation .filter-input-wrap{width:auto;min-width:0}
  :root .competitions-page .ls-section .matchday-navigation .select-pill{min-width:0}
  :root .competitions-page .ls-section .matchday-schedule .match-row{padding:5px 1px}
  :root .competitions-page .ls-section .match-row .score{min-width:42px}
  .ls-section .match-row .match-date{flex-basis:37px;font-size:10px}
}
@media(max-width:800px){
  :root .competitions-page .ls-section .season-projection{min-width:555px}
  .ls-section .season-projection thead th:first-child{width:26px}
  .ls-section .season-projection thead th:nth-child(2){width:112px}
  .ls-section .season-projection thead th:nth-child(3){width:40px}
  .ls-section .season-projection thead th:nth-child(4){width:30px}
  .ls-section .season-projection thead th:nth-child(5){width:74px}
  .ls-section .season-projection thead th:nth-child(6){width:56px}
  .ls-section .season-projection thead th:last-child{width:86px}
  :root .competitions-page .ls-section .season-projection thead th{height:38px;white-space:normal;line-height:1.15;padding-inline:3px}
  .ls-section .season-projection .standings-team{gap:4px}
  .ls-section .season-projection .standings-team>span:last-child{white-space:normal;overflow-wrap:anywhere;line-height:1.15}
  :root .competitions-page .ls-section .projection-share>span{min-width:44px;padding-inline:2px}
}
@media(max-width:365px) {
  :root .competitions-page .ls-section .matchday-current .matchday-summary{display:none}
  .ls-section .season-projection thead th:nth-child(2){width:103px}
  :root .competitions-page .ls-section .matchday-current .matchday-heading{font-size:13px}
  :root .competitions-page .ls-section .matchday-current .matchday-navigation .home-settings-segment{padding-inline:7px;gap:4px}
  :root .competitions-page .ls-section .league-race-heading{font-size:13px}
  .ls-section .league-round-select .home-settings-segment{font-size:11px;padding-inline:8px}
}
`;
