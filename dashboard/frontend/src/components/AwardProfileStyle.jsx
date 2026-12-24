import React from "react";

// Keep the sidebar's rules next to the board styles, scoped to this route.
export default function AwardProfileStyle() {
  return (
    <style href="vega-award-profile" precedence="rating">
      {styles}
    </style>
  );
}

const styles = `
.award-duel .rb-heading .rb-pills{flex-wrap:nowrap;max-width:100%}
.award-duel .rb-pills .award-compare,.award-duel .award-search input.award-rival{background:var(--tint);display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--line);border-radius:22px;height:30px;font:inherit;color:var(--ink-strong);padding:0 12px;cursor:pointer}
.award-duel .award-compare svg{height:15px;width:15px}
.award-duel .rb-pills .award-compare[aria-expanded=true]{width:30px;flex:none;padding:0}
.award-search{position:relative;width:min(48vw,216px);min-width:0}
.award-search>svg{position:absolute;inset:8px auto auto 10px;width:14px;height:14px;pointer-events:none;color:var(--muted)}
.award-duel .award-search input.award-rival{width:100%;min-height:30px;appearance:none;padding:0 10px 0 30px;cursor:text;outline-offset:1px;text-overflow:ellipsis}
.award-rival::placeholder{color:var(--muted)}
.award-duel .award-search input.award-rival:focus{outline:1px solid var(--blue)}
.award-rival:not(:focus)::-webkit-search-cancel-button{display:none}
.award-options{position:absolute;top:calc(100% + 6px);right:0;width:min(300px,calc(100vw - 106px));background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:0 8px 24px #0002;z-index:5;overflow:hidden}
.award-options [role=listbox]{max-height:min(272px,38dvh);overscroll-behavior:contain;overflow-y:auto}
.award-options [role=option]{display:grid;grid-template-columns:26px 26px minmax(0,1fr) auto;align-items:center;gap:7px;padding:5px 10px;min-height:45px;cursor:pointer}
.award-options [role=option]+[role=option]{border-top:1px solid var(--line)}
.award-options [aria-selected=true]{background:color-mix(in srgb,var(--blue) 12%,transparent)}
.award-options [role=option]:hover{background:var(--tint)}
.award-options .player-avatar{width:26px;height:26px}
.award-options strong,.award-options small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}
.award-options strong,.award-options b{font-weight:550;color:var(--ink-strong)}
.award-options small,.award-options [role=option]>span:first-child{font-size:11px;color:var(--muted)}
.award-options .crest{width:18px;height:18px;vertical-align:middle}
.award-options [role=status],.award-options [role=alert]{padding:14px}
@media(max-width:600px){
 .award-options{right:-68px;width:calc(100vw - 30px)}
 .award-rival::placeholder{font-size:13px}
}
.award-duel .award-compare:hover{background:var(--line)}
.rb .award-single .rb-banner{padding:0 14px 0 6px;border-radius:10px}
.award-single .rb-profile{gap:10px}
.award-single .rb-banner .rb-profile .rb-photo{width:88px;height:100px;border:0}
.award-single .rb-profile .rb-bio strong{font-size:clamp(16px,1.35vw,22px)}
.award-score{display:grid;justify-items:end;font-size:11px;color:var(--muted)}
.award-single .award-score button.award-score-trigger{font-size:23px;font-weight:600;letter-spacing:-.03em;color:var(--ink-strong)}
.award-duel>.rb-panel>.rb-panel{border-top:0}
.award-duel[data-single=true] .award-weight{grid-template-columns:42% 1fr;text-align:left;gap:6px;min-height:35px}
.award-duel[data-single=true] .award-weight>span{grid-column:1}
.award-duel[data-single=true] .award-weight small{white-space:nowrap;display:inline;margin-left:4px}
.award-duel[data-single=true] .award-weight div{flex-direction:row-reverse;text-align:right}
.award-duel[data-single=true] .award-weight div>span:first-child{min-width:86px}
.award-duel[data-single=true] .award-track i{margin-left:0;background:var(--blue)}
.award-stats{flex:1;display:flex;flex-direction:column}
.award-stats>.rb-panel{border:0;display:flex;flex-direction:column;flex:1}
.award-lines{display:grid;flex:1;grid-auto-rows:minmax(24px,auto);grid-template-columns:minmax(0,1fr)}
.award-lines>div{display:grid;align-items:center;grid-template-columns:1.75fr repeat(2,minmax(0,1fr));border-bottom:1px solid var(--line);padding:2px 6px;gap:6px;min-width:0}
.award-lines>div>span+span{text-align:right}
.award-lines .award-stat-labels{background:var(--tint);font-size:11px;color:var(--muted)}
.award-lines small,.award-stats small{font-size:11px;color:var(--muted);font-weight:400}
.award-duel[data-single=false] .award-lines span:nth-child(2){color:var(--gold)}
.award-duel[data-single=false] .award-lines span:last-child{color:var(--blue)}
.award-recent{margin-top:10px;color:var(--muted);font-size:11px}
.award-recent>div{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin:6px 0 10px}
.award-recent a{display:flex;align-items:center;justify-content:space-between;gap:3px;flex-wrap:wrap}
.award-recent a .crest{width:16px;height:16px}
.award-recent strong{font-weight:550;font-size:12px;color:var(--ink-strong)}
.award-recent .award-track{flex-basis:100%}
.award-stats .rb-analysis{border-top:1px solid var(--line)}
.award-stats .rb-nav,.award-stats h3{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px;padding:8px 0;margin:0;font:inherit}
.award-stats h3{padding:0 0 4px;color:var(--muted);font-size:11px}
.award-stats .rb-nav strong{font-weight:550;font-size:14px}
@media(min-width:931px){
 .award-race>.rb-panel{display:flex;flex-direction:column}
 .award-race .award-leaders{flex:auto}
 .award-page .award-duel .rb-panel .rb-panel .rb-heading{min-height:36px}
 .award-duel[data-single=true] .award-weight{min-height:31px}
}
@media(max-width:600px),(min-width:931px) and (max-width:1280px){
 .award-recent a:has(.crest) small{display:none}
 .award-lines small{display:block;font-size:10px}
}
@media(max-width:930px){
 .rb .award-duel>.rb-panel{scroll-margin-top:54px}
 /* Allow the focus scroll to reach the profile while its statistics load. */
 .award-duel[data-single=true]:has(.award-stats [role=status]){min-height:min(700px,85svh)}
 .award-page .award-duel .rb-panel .rb-panel .rb-heading{min-height:32px}
 .award-duel[data-single=true] .award-weight{min-height:28px}
 .award-stats .rb-axis{min-height:22px}
 .award-stats .rb-nav{padding-block:5px}
 .award-recent>div{margin-bottom:6px}
}
@media(max-width:600px){
 .award-single .rb-banner .rb-profile .rb-photo{width:70px;height:82px}
 .rb .award-single .rb-banner{min-height:82px;padding-inline:4px 10px}
 .award-single .rb-profile{gap:6px}
 .award-duel[data-single=true] .award-weight{font-size:11px}
 .award-stats .rb-axis{grid-template-columns:105px 1fr 56px}
 .award-recent>div{gap:9px}.award-recent a{justify-content:space-between}.award-lines .award-stat-labels>span{font-size:10px}
 .award-recent small{font-size:10px}
}
@media(max-width:360px){
 .award-duel[data-single=true] .award-weight{grid-template-columns:47% 1fr}
}
`;
