// Scoped to finished matches. React installs this alongside the score banner.
export const sectionStyles = /* css */ `
.ms-paths {
  display:grid; grid-template-columns:repeat(auto-fit,minmax(min(224px,100%),1fr));
  border-block:1px solid var(--ms-line); margin:12px 0 18px; font-variant-numeric:tabular-nums;
}
.ms-paths a {
  display:grid; grid-template-columns:minmax(0,1fr) 32%; gap:9px 5px;
  align-content:start; align-items:center; min-width:0; color:var(--muted);
  padding:15px 16px; text-decoration:none; font-size:12px; line-height:1.35;
}
.ms-paths a + a {border-left:1px solid var(--ms-line)}
.ms-paths strong {
  grid-column:1/-1; display:flex; gap:4px; justify-content:space-between;
  align-items:center; color:var(--ink-strong); font-size:14px; font-weight:550;
}
.ms-paths strong svg {width:15px; height:15px; color:var(--ms-blue)}
.ms-paths b {display:block; color:var(--ink-strong); font-size:13px; font-weight:550; margin-bottom:3px}
.ms-paths a > svg {width:100%; height:58px}
.ms-paths a:is(:hover,:focus-visible) {background:var(--ms-fill)}
.ms-paths a:is(:hover,:focus-visible) strong {color:var(--ms-blue)}
.ma-analyses[tabindex="-1"]:focus {outline:none}
.ma-analyses {scroll-margin-top:calc(var(--header-h,56px) + 60px)}
.ma-analyses .ma-impact > :only-child {grid-column:1/-1}
.ma-topics,.ms-lineup-metrics {display:flex; flex-wrap:wrap; align-items:center; gap:4px 20px; min-width:0}
.ma-topics {border-bottom:1px solid var(--ms-line)}
.ma-topics button,.ms-lineup-metrics button {
  color:var(--muted); min-height:36px; line-height:1.25; background:none;
  font-size:13px; font-weight:500; padding:6px 0 9px; border:0; cursor:pointer;
}
.ma-topics button {border-bottom:2px solid transparent; margin-bottom:-1px}
.ma-topics button[aria-pressed=true] {border-color:var(--ms-blue);color:var(--ink-strong)}
.ma-topics button:hover,.ms-lineup-metrics button:hover {color:var(--ink-strong)}
.ms-lineup-metrics {justify-content:center; gap:4px; padding:0 0 10px}
.ms-lineup-metrics button {padding:5px 12px; min-height:30px; border-radius:5px; font-size:12px}
.ms-lineup-metrics button[aria-pressed=true] {color:var(--ink-strong); background:var(--ms-fill)}
.match-detail[data-summary] [data-player-metric] {
  background:var(--bg); color:var(--ink-strong); border:1px solid var(--ms-pitch-line);
  border-radius:4px; padding:1px 4px; font-variant-numeric:tabular-nums;
}
.match-detail[data-summary] .match-lineups-view .card {border-top:none}
.match-detail[data-summary] .stats-board {border-top:0; font-variant-numeric:tabular-nums}
.match-detail[data-summary] .stats-board-head {padding:0 0 12px}
.ms-quality {display:grid; grid-template-columns:1fr 1fr; gap:16px; margin:0; padding:12px 0 6px}
.ms-quality div {display:grid; grid-template-columns:1fr auto 1fr; align-items:center; background:var(--ms-fill); padding:10px 14px; border-radius:6px}
.ms-quality dt {grid-column:2; color:var(--ink); font-size:13px}
.ms-quality dd {grid-row:1; margin:0; font-size:17px; color:var(--home); font-weight:600}
.ms-quality dd:last-child {grid-column:3; text-align:right; color:var(--away)}
.match-detail[data-summary] .stats-possession {padding:6px 0 12px}
.match-detail[data-summary] .stats-possession .stat-value {font-size:15px}
.match-detail[data-summary] .stats-sections {padding:0 0 14px; column-gap:40px}
.match-detail[data-summary] .stats-section h3 {font-size:14px}
.match-detail[data-summary] .stat-row {padding:5px 0; gap:4px 10px}
.match-detail[data-summary] .stat-row :is(dt,.stat-value) {font-size:13px}
.match-detail[data-summary] .stat-track {height:2px}
.match-detail[data-summary] .stat-row.is-share .stat-track {height:4px}
.match-detail[data-summary] .standings-table [data-rank-gap] > * {border-top:8px solid var(--bg); box-shadow:inset 0 1px var(--ms-line)}
.match-detail[data-summary] .standings-table [data-rank-gap] > td:first-child {position:relative}
.match-detail[data-summary] .standings-table [data-rank-gap] > td:first-child::before {
  content:"⋯"; position:absolute; top:-11px; left:50%; transform:translateX(-50%); color:var(--muted); line-height:10px;
}
.match-detail[data-summary] .match-lineups-view .table-scroll {max-height:68vh; scrollbar-gutter:stable}
.match-detail[data-summary] .match-lineups-view thead th {position:sticky; top:0; z-index:2; background:var(--bg)}
.ma-team-key {display:flex; justify-content:space-between; padding:4px 0; gap:8px; font-size:13px}
.ma-team-key b:first-child {color:var(--home)}
.ma-team-key b:last-child {color:var(--away)}
.ma-impact [data-value-player] {grid-template-columns:32px minmax(0,1fr) 28% 42px}
.ma-impact [data-style-row] > span:not(:nth-child(3)),.ma-impact [data-value-player] > span:nth-child(3) {height:5px}
.ma-zone {min-width:0; --ma-side:var(--home)}
.ma-zone[data-side=away] {--ma-side:var(--away)}
.ma-zone > svg :is(path,line,rect:not([fill]),circle) {stroke:var(--ms-pitch-line);stroke-width:1.2}
.ma-zone > div:first-child > :last-child {max-width:62%}
.ma-territory {font-size:12px; color:var(--muted); font-variant-numeric:tabular-nums}
.ma-territory > div {display:flex; align-items:baseline; gap:4px 10px; justify-content:space-between; margin-top:12px; flex-wrap:wrap}
.ma-territory b {font-weight:550; color:var(--ink-strong); white-space:nowrap; margin-left:3px}
.ma-lanes span {position:relative; flex:1; display:flex; flex-wrap:wrap; justify-content:space-between; padding-bottom:6px; border-bottom:3px solid var(--ms-fill)}
.ma-lanes i {position:absolute; left:0; bottom:-3px; height:3px; background:var(--ma-side)}
@media(max-width:760px) {
  .match-detail[data-summary] .match-lineups-view section.card {padding-inline:0}
  .match-detail[data-summary] [data-formation] [data-side] {display:grid; gap:2px; justify-content:start}
  .match-detail[data-summary] [data-formation] [data-side=away] {justify-content:end}
  .match-detail[data-summary] [data-lineup-pitch] {width:100%; min-width:0; aspect-ratio:auto; min-height:790px; max-width:460px; margin:auto}
  .match-detail[data-summary] [data-lineup-pitch] > svg circle {display:none}
  .match-detail[data-summary] [data-lineup-pitch]::after {
    content:""; position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); border:1px solid var(--pitch-mark);
    border-radius:50%; width:26.5%; aspect-ratio:1; pointer-events:none;
  }
  .match-detail[data-summary] [data-marker] {width:min(20%,68px)}
  .match-detail[data-summary] [data-marker] > span:nth-child(2) {max-width:100%}
  .match-detail[data-summary] [data-marker] > span:first-child > .player-avatar {width:29px!important; height:29px!important}
  .match-detail[data-summary] [data-marker] [data-player-metric] {font-size:10px; top:-6px; right:-13px; padding:0 3px}
}
@media(min-width:761px) and (max-width:970px) {
  .match-detail[data-summary] [data-lineup-pitch] {min-height:530px; width:100%; min-width:0}
  .match-detail[data-summary] [data-marker] {width:68px}
  .match-detail[data-summary] [data-marker] > span:nth-child(2) {max-width:67px; font-size:11px}
  .match-detail[data-summary] [data-marker] > span:first-child > .player-avatar {width:34px!important; height:34px!important}
  .match-detail[data-summary] [data-marker] [data-player-metric] {font-size:10px; right:-8px}
}
@media(max-width:520px) {
  .ma-impact [data-style-row] {grid-template-columns:46px minmax(0,1fr) min(39vw,154px) minmax(0,1fr) 46px; gap:4px}
  .ma-impact [data-value-player] {grid-template-columns:30px minmax(0,1fr) 22% 37px; gap:6px}
  .ma-impact [data-value-player] small {white-space:nowrap; text-overflow:ellipsis; overflow:hidden}
  .match-detail[data-summary] .match-standings-card .card-body {padding-inline:0}
  .ms-lineup-metrics button {font-size:11.5px}
}
.match-detail[data-summary] .match-standings-card .ma-topics {margin-bottom:10px}
.ms-kickoff {margin:8px 0 14px; font-variant-numeric:tabular-nums}
.ms-kickoff h3 {font-size:13px; color:var(--muted); font-weight:500; margin:0; text-align:center}
.ms-kickoff div {display:flex; align-items:center; gap:3px; margin-top:7px; color:var(--ink); font-size:13px}
.ms-kickoff span {flex:1; display:flex; gap:8px; align-items:baseline}
.ms-kickoff span:nth-child(2) {flex:0 0 auto; justify-content:center}
.ms-kickoff span:last-child {flex-direction:row-reverse; text-align:right}
.ms-kickoff b {font-weight:600; color:var(--ink-strong)}
.ms-kickoff i {height:5px; background:var(--muted-light)}
.ms-kickoff i:first-child {background:var(--home)}
.ms-kickoff i:last-child {background:var(--away)}
.match-detail[data-summary] .match-context .context-form,
.match-detail[data-summary] .match-context .context-history {grid-column:1/-1}
.match-detail[data-summary] .match-context .context-history {order:1}
.match-detail[data-summary] .match-context .research-context {margin:0; padding:6px 0; background:none}
@media(min-width:851px) {
  .match-detail[data-summary] .match-context :is(.match-overview-grid,.context-teams) {grid-template-columns:repeat(2,minmax(0,1fr)); gap:26px}
  .match-detail[data-summary] .match-context .match-overview-grid {row-gap:0}
  .match-detail[data-summary] .match-context .match-overview-wide {grid-column:auto}
  .match-detail[data-summary] .match-context .context-players {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-content:start}
}
@media(max-width:1120px) {
  .ms-paths {grid-template-columns:repeat(2,minmax(0,1fr))}
  .ms-paths a:nth-child(odd) {border-left:0}
  .ms-paths a:nth-child(n+3) {border-top:1px solid var(--ms-line)}
}
@media(max-width:680px) {
  .ms-paths a {padding:10px; grid-template-columns:1fr; font-size:11px; gap:6px}
  .ms-paths a > svg {grid-row:2; height:54px}
  .ms-paths b {font-size:12px}
  .ms-paths strong {font-size:12px}
  .ms-paths strong svg {flex-shrink:0; width:12px}
  .ma-topics {gap:0 14px}
  .ma-topics button {font-size:12px; min-height:36px}
  .ma-analyses .ma-topics {display:grid; grid-template-columns:1fr 1fr; gap:4px; border:0}
  .ma-analyses .ma-topics button {border:0; border-radius:5px; margin:0; padding:5px}
  .ma-analyses .ma-topics button[aria-pressed=true] {background:var(--ms-fill)}
  .ms-lineup-metrics button {padding:4px 8px; min-height:34px}
  .ms-quality {grid-template-columns:1fr; gap:4px; padding-top:8px}
  .ms-quality div {padding:7px 10px}
  .ms-quality dd {font-size:14px}
  .ms-quality dt,.match-detail[data-summary] .stat-row :is(dt,.stat-value) {font-size:12px}
  .ms-kickoff span, .ms-kickoff span:last-child {flex-direction:column; gap:3px; font-size:12px}
  .ms-kickoff span:last-child {align-items:end}
  .ms-kickoff span:nth-child(2) {align-items:center}
  .ms-kickoff div {align-items:end}
}
`;
