export const directoryStyles = `
.pd-root{
 --pd-blue:light-dark(#2262aa,#8bbdff);--pd-green:light-dark(#087250,#6bd5b5);--pd-red:light-dark(#af3924,#fa8d7e);
 --pd-line:color-mix(in srgb,var(--ink) 13%,transparent);--pd-shade:color-mix(in srgb,var(--ink) 5%,transparent);
 color:var(--ink-strong);font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums
}
.pd-root :where(button,a){color:inherit;cursor:pointer}
.pd-root :where(.pd-person,.pd-return,.pd-foot>button,.pd-table th button,.pd-compact,.pd-chips button){font:inherit;color:inherit;padding:0;border:0;background:none}
.pd-root :is(.pd-heading,.pd-tools,.pd-secondary,.pd-summary,.pd-foot,.pd-person,.pd-chips,.pd-banner,.pd-club,.pd-foot>button,.pd-banner a,.pd-banner small,.pd-chips button){display:flex;align-items:center;gap:8px;min-width:0}
:root .directory-page .players-tabs-row>.players-filter-body{min-width:0;grid-column:1/-1;flex:1 0 100%;margin:0}
.directory-page .players-tabs-row[data-stuck=true]>.players-filter-body{position:absolute;inset:calc(100% + 10px) 0 auto;background:var(--bg);border-radius:22px;box-shadow:0 12px 30px rgb(0 0 0 / .18);max-height:calc(100dvh - var(--secondary-nav-top) - 124px);overflow:auto;overscroll-behavior:contain}
:root .directory-page .players-bar{justify-self:start;min-width:0;max-width:100%}
:root .directory-page .players-bar .home-settings-segment{max-width:100%}
:root .directory-page .players-bar>.advanced-toggle,:root .directory-page .pd-scope>.settings-picker:first-child{flex:none}
.directory-page .players-bar #league-filter>.icon:first-child{display:none}
.pd-trend-actions{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.pd-tools>.select-pill:first-child{margin-right:auto;min-width:0}
.pd-tools>.pd-mobile-basis{display:none}
.pd-tools>.segmented-control,.pd-tools>.settings-picker:last-child{flex:none}
.pd-root #player-ranking-filter{font-size:15px;letter-spacing:-.02em;color:var(--ink-strong);font-weight:550;padding-left:0}
.pd-root #player-ranking-filter::before{content:"";width:6px;height:6px;flex:none;border-radius:50%;background:var(--pd-blue);margin-right:2px}
.pd-root .pd-more{display:grid;place-items:center;width:40px;height:40px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--ink)}
.pd-more span{display:flex}
.pd-more:is(:hover,[aria-expanded=true]),.pd-secondary>.button:hover{background:var(--pill-quiet)}
@media(min-width:641px){.pd-root .settings-picker-panel[data-pane=directory]{width:244px}}
.pd-root .pd-secondary{flex-direction:column;align-items:stretch;gap:4px}
.pd-secondary>.button,.pd-secondary>.select-pill,.pd-secondary>.select-pill>.home-settings,.pd-secondary #pd-sort{width:100%;justify-content:flex-start}
.pd-secondary>.button{background:none;border:none;box-shadow:none;padding:0 12px;font-size:var(--pill-text);font-weight:500;min-height:40px;border-radius:12px;text-decoration:none}
.pd-secondary #pd-sort .home-settings-chevron{margin-left:auto}
.pd-root .pd-chips{flex-wrap:wrap}
.pd-root .pd-chips button{height:40px;padding:0 14px;border:0;box-shadow:inset 0 0 0 1px var(--veil-line);border-radius:100px;background:var(--pill-track);font-weight:500;white-space:nowrap;font-size:13px}
.pd-chips svg,.pd-foot svg,.pd-return svg{width:15px;height:15px}
.pd-tools .segmented-control,.pd-comparison .segmented-control{height:40px;display:inline-flex;align-items:center;background:var(--pill-track);border-radius:40px;padding:3px}
.pd-root .segmented-control button{border:0;border-radius:32px;height:34px;background:none;color:var(--muted);padding:0 12px;font-size:13px;white-space:nowrap}
.pd-root .segmented-control [aria-pressed=true]{color:var(--bg);background:var(--ink-strong)}
.pd-grid{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(340px,1fr);gap:clamp(16px,2vw,30px)}
.pd-grid>*{min-width:0}
.pd-heading{border-top:1px solid var(--pd-line);min-height:54px;color:var(--muted);justify-content:flex-end}
.pd-heading h2{color:var(--ink-strong);display:flex;align-items:center;font-size:15px;letter-spacing:-.02em;line-height:1.24;font-weight:550;margin:0 auto 0 0}
.pd-heading h2::before{content:"";width:6px;height:6px;margin-right:10px;border-radius:50%;background:var(--pd-blue);flex:none}

.pd-root .home-settings-segment{min-width:0;max-width:100%}
.pd-scroll{overflow:auto;scrollbar-width:thin}
.pd-root table{font:inherit;border-spacing:0;border-collapse:collapse;min-width:100%;width:100%;white-space:nowrap;text-align:right}
.pd-root :is(th,td){text-align:right;padding:0 6px;border:0;border-bottom:1px solid var(--pd-line);height:40px;font-weight:400;background:none}
.pd-root thead th{color:var(--muted);height:30px;font-size:11px;background:var(--pd-shade)}
.pd-root :is(th,td):first-child{text-align:left}
.pd-root [data-field=name]{width:22%;max-width:180px}
.pd-root [data-field=club]{width:16%;max-width:120px}
.pd-root [data-field=role]{color:var(--muted);max-width:76px;text-overflow:ellipsis;overflow:hidden}
.pd-root [data-field=chart]{width:18%}
.pd-root th[aria-sort]{color:var(--ink-strong)}
.pd-root [data-sign="1"]{color:var(--pd-green)}
.pd-root [data-sign="-1"]{color:var(--pd-red)}
.pd-root tr[data-selected=true]{background:color-mix(in srgb,var(--pd-blue) 10%,transparent);box-shadow:inset 2px 0 var(--pd-blue)}
.pd-root tr[data-player-id]{cursor:pointer}
.pd-root tr[data-player-id]:hover,.pd-root .pd-chips button:hover{background:var(--pd-shade)}
.pd-root .pd-person{width:100%;text-align:left}
.pd-root .pd-person :is(b,small),.pd-club span,.pd-compact b,.pd-compact small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;font-weight:500}
.pd-person>span:last-child,.pd-banner a>span:last-child{min-width:0;overflow:hidden}
.pd-root :is(.pd-person,.pd-compact) small{display:none;color:var(--muted);font-size:11px;font-weight:400}
.pd-root .pd-club{gap:5px;justify-content:flex-end}
.pd-gap{height:20px;vertical-align:middle;width:100%;min-width:66px;display:block}
.pd-root .pd-foot{justify-content:space-between;min-height:46px;color:var(--muted)}
.pd-root .pagination{margin:0;padding:0;display:flex;align-items:center}
.pd-root .pd-foot>button{color:var(--ink-strong);min-height:38px}
.pd-foot>button:hover,.pd-banner a:hover b,.pd-table th button:hover{text-decoration:underline}
.pd-root .pd-report{outline:none;scroll-margin-top:76px}
.pd-report .pd-heading h2::before{background:var(--pd-green)}
.pd-banner,.pd-root .pd-compact{position:relative;overflow:hidden;isolation:isolate;border-radius:12px;background:linear-gradient(112deg,light-dark(#d5ede6,#213e38),light-dark(#f9fafc,#18191c) 72%);box-shadow:inset 0 0 0 1px var(--veil-line);padding:0 13px}
.pd-root .pd-banner a{flex:1;min-height:110px}
.pd-root .pd-banner b{font-size:clamp(17px,1.6vw,22px);font-weight:550;letter-spacing:-.035em;line-height:1.15}
.pd-root .pd-banner small{margin-top:7px;gap:4px;font-size:12px;color:var(--ink)}
.pd-banner .pd-bust{width:100px;height:100px;align-self:end;flex:none;border-radius:0;background:none;transform-origin:center bottom;transform:scale(1.09)}
.pd-banner .pd-bust img{object-fit:contain;object-position:center bottom}
.pd-banner .pd-watermark{position:absolute;z-index:-1;right:-20px;top:-40%;width:205px;height:205px;transform:rotate(-12deg);opacity:.11}
.pd-root .pd-banner .research-bookmark{border-radius:50%;background:var(--ink-strong);color:var(--bg);height:34px;width:34px;flex:none}
.pd-banner .research-bookmark[aria-pressed=true] svg{fill:currentColor}
.pd-root .pd-summary{padding:14px 0;gap:0}
.pd-summary span{flex:1;color:var(--muted)}
.pd-summary span+span{border-left:1px solid var(--pd-line);padding-left:14px}
.pd-summary b{display:block;font-size:22px;font-weight:530;letter-spacing:-.035em;color:var(--ink-strong)}
.pd-summary span:last-child b{color:var(--pd-green)}
.pd-rate{display:grid;grid-template-columns:1.2fr 1fr 30px;align-items:center;gap:8px;min-height:40px;border-bottom:1px solid var(--pd-line)}
.pd-rate b{text-align:right;font-weight:550}
.pd-rate>i,.pd-rate i i{background:var(--pd-line);border-radius:3px;height:4px;display:block}
.pd-rate i i{background:var(--pd-blue)}
.pd-rate i[data-high=true]{background:var(--pd-green)}
.pd-empty{color:var(--muted)}
.pd-comparison{margin-top:24px}
.pd-root .pd-chips{margin:4px 0 16px}
.pd-root .pd-chips button{padding:0 10px 0 6px}
.pd-compare-table th:first-child{white-space:normal;min-width:124px}
.pd-compare-table td,.pd-compare-table th+th{min-width:98px}
.pd-root .pd-banner a{color:inherit;text-decoration:none}
.pd-root :is(.pd-return,.pd-compact){display:none}
/* Let both desktop columns use the space above the footer. Short results keep their natural row height. */
@media(min-width:1041px){
 .page-presentation:has(>.directory-page .pd-grid),
 .directory-page:has(.pd-grid),
 #player-workspace-panel:has(>.pd-root .pd-grid),
 .pd-root:has(>.pd-grid){display:flex;flex-direction:column;flex:1 0 auto}
 .directory-page:has(.pd-grid){margin-bottom:10px}
 .pd-grid>section,.pd-grid>.pd-report{display:flex;flex-direction:column}
 .pd-grid,.pd-grid .pd-rate,.pd-grid .pd-scroll:has(tbody tr:nth-child(10)){flex:1 0 auto}
 .pd-grid .pd-roster{height:100%}
}
@media(min-width:1041px) and (max-width:1280px){.pd-root [data-field=role]{display:none}.pd-root table{font-size:11.5px}.pd-root :is(th,td){padding:0 4px}.pd-root .pd-table [data-field=name]{max-width:150px}.pd-root .pd-grid [data-field=club]{max-width:102px}}
@media(max-width:1320px){
 .directory-page .players-bar .advanced-text{display:none}
}
@media(min-width:820px) and (max-width:1100px){
 :root .directory-page .players-bar .home-settings-segment{padding-inline:8px;gap:5px}
 :root .players-page.directory-page .players-tabs-row{grid-template-columns:minmax(0,1.8fr) auto minmax(0,1fr)}
}
@media(max-width:819px){
 :root .players-page.directory-page .players-tabs-row{justify-content:center;gap:8px;margin-bottom:8px}
 :root .directory-page .players-bar{width:100%;justify-content:center}
 :root .directory-page .pd-scope>.settings-picker:nth-child(2){flex:1 1 auto}
 :root .directory-page .players-bar .home-settings-segment{width:100%;justify-content:center}
 :root .directory-page .players-bar>.advanced-toggle{width:auto}
}
.players-bar .pd-short-label{display:none}
@media(min-width:641px){
 :root .players-bar>.pd-scope{display:contents}
}
@media(max-width:640px){
 :root .players-page.directory-page .players-tabs-row{display:grid;grid-template-columns:minmax(0,1fr) auto}
 :root .directory-page .players-tabs-row>.players-bar{display:contents}
 .directory-page .pd-scope{grid-column:1/-1;min-width:0}
 .directory-page .research-tabs{grid-column:1/-1;justify-self:center}
 :root .directory-page .players-tabs-row .players-search{grid-area:3/1;min-width:0;width:100%;height:38px}
 :root .directory-page .players-bar>.advanced-toggle{grid-area:3/2;background:var(--pill-track);height:38px;gap:6px;padding:0 12px}
 :root .directory-page .players-bar .advanced-toggle>:is(.icon,.pd-short-label){display:block}
 :root .directory-page .pd-filter-sheet[open]{margin:auto 0 0;width:100%;max-width:none;max-height:calc(100dvh - env(safe-area-inset-top) - 12px);border:0;border-radius:22px 22px 0 0;background:var(--surface-raised)}
 .pd-filter-sheet .modal-header{padding:16px 56px 16px 18px}
 .pd-filter-sheet .modal-header h2{font-size:16px}
 .pd-filter-sheet .modal-close{height:40px;width:40px;top:8px;right:10px;border:none;border-radius:50%;background:var(--pill-track)}
 .pd-filter-sheet .modal-body{padding:0 16px}
 .pd-filter-sheet .modal-footer{padding:10px 16px calc(10px + env(safe-area-inset-bottom));background:inherit}
 .pd-filter-sheet .modal-footer button{font-size:13px;border-radius:24px;min-height:44px}
 .pd-filter-sheet .filter-reset-button{background:none;border:none;padding:0 4px;color:var(--ink-strong)}
 .pd-filter-sheet .filter-reset-button:disabled{opacity:.5}
 .pd-filter-sheet .button-primary{flex:1}
 .pd-filter-sheet .advanced-panel{display:grid;grid-template-columns:minmax(0,1fr);margin:0;padding:0;gap:0;border:0}
 .pd-filter-sheet .advanced-field{gap:8px;padding:11px 0;border-bottom:1px solid var(--border)}
 .pd-filter-sheet .advanced-field:last-child{border:0}
 .pd-filter-sheet .advanced-label{font-size:13px}
 .pd-filter-sheet .advanced-field:has(>.select-pill),.pd-filter-sheet .advanced-field:has(>.advanced-input){display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.55fr);align-items:center;padding:5px 0}
 .pd-filter-sheet .advanced-field>.select-pill,.pd-filter-sheet .advanced-field>.advanced-input{justify-self:end}
 .pd-filter-sheet .advanced-field>.select-pill>.home-settings{background:none;box-shadow:none;padding:0;height:auto}
 .pd-filter-sheet .advanced-field>.select-pill>.home-settings>.home-settings-segment{min-height:42px;padding:0;gap:4px;justify-content:flex-end;max-width:100%;white-space:normal;text-align:right}
 .pd-filter-sheet .advanced-field>.select-pill .home-settings-segment>span{white-space:normal;overflow-wrap:anywhere}
 :root .pd-filter-sheet .advanced-field>.segmented-control{display:flex;width:100%;height:auto;max-height:none;gap:2px}
 :root .pd-filter-sheet .advanced-field>.segmented-control>button{flex:1 1 auto;padding-inline:5px;height:auto;min-height:40px;font-size:13px;white-space:normal}
 .pd-filter-sheet .advanced-position-field{position:relative}
 .pd-filter-sheet .advanced-position-field .advanced-label{line-height:30px}
 :root .pd-filter-sheet .advanced-position-field>.segmented-control{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-radius:16px}
 :root .pd-filter-sheet .advanced-position-field>.segmented-control>button{border-radius:13px}
 :root .pd-filter-sheet .advanced-position-field>.segmented-control>button:first-child{position:absolute;top:6px;right:0;background:none;color:var(--ink-strong);min-height:40px;padding:0 4px;box-shadow:none}
 :root .pd-filter-sheet .advanced-position-field>.segmented-control>button:first-child[aria-pressed=false]{color:var(--muted)}
 .pd-filter-sheet .advanced-input{font-size:16px;min-height:40px;min-width:0}
 .pd-filter-sheet .advanced-dates{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:4px}
 .pd-filter-sheet .advanced-date{display:grid;align-items:center;min-width:0}
 .pd-filter-sheet .advanced-date input{width:100%;padding-inline:6px;grid-area:1/1}
 .pd-filter-sheet .advanced-date input:not(:focus):has(+span){color:transparent}
 .pd-filter-sheet .advanced-date input:not(:focus)+span{display:block;grid-area:1/1;pointer-events:none;position:relative;padding-left:9px;font-size:13px;color:var(--muted)}
 .pd-filter-sheet .advanced-add{min-height:40px}
 .pd-filter-sheet .advanced-condition{width:100%;gap:5px}
 .pd-filter-sheet .advanced-condition .settings-picker{min-width:0}
}
@media(max-width:359px){
 .pd-filter-sheet .advanced-dates{grid-template-columns:minmax(0,1fr)}
 .pd-filter-sheet .advanced-dates>span{display:none}
}
@media(max-width:520px){
 .pd-root .pd-tools>.segmented-control{display:none}
 .pd-tools>.pd-mobile-basis{display:block;flex:none}
 .pd-root #player-ranking-filter{font-size:14px;gap:6px;padding-right:4px}
}
@media(max-width:1040px){
 .pd-grid{grid-template-columns:100%;gap:16px}
 .pd-root .pd-return{display:grid;place-items:center;transform:rotate(180deg);width:32px;height:32px;background:var(--pd-shade);border-radius:50%}
 .pd-root button.pd-compact{display:grid;background:linear-gradient(112deg,light-dark(#dce9f7,#203446),light-dark(#ecf7f0,#162b26));padding:12px;border-radius:12px;grid-template-columns:32px minmax(0,1fr) auto auto;gap:10px;text-align:left;width:100%;padding:12px;margin:0 0 12px;align-items:center}
 .pd-root .pd-compact small{display:block}
 .pd-compact>span:nth-last-child(-n+2){text-align:right}
}
@media(max-width:840px){
 .pd-root .pd-table :is(td,th):not(:first-child):not([data-phone=true]){display:none}
 .pd-root .pd-person small{display:block}
 .pd-root .pd-person .pd-club{justify-content:flex-start}
 .pd-root .pd-table tr{height:auto}
 .pd-root .pd-table [data-field=name]{max-width:40vw;width:42%}
 .pd-root .pd-heading h2{font-size:14px}
.pd-root .pd-heading{gap:5px}
 .pd-root .pd-heading>span{font-size:11px}
 .pd-root .pd-heading h2::before{margin-right:6px}
 .pd-root :is(td,th){padding:0 4px}

 .pd-root .pd-comparison .pd-heading{flex-wrap:wrap;padding:6px 0}
 .pd-root .pd-compact{margin-top:0}
 .pd-root .pd-rate{grid-template-columns:1.2fr 1fr 26px}
 .pd-root .pd-banner .pd-bust{width:74px;height:88px}
 .pd-root .pd-banner small{font-size:11px}
 .pd-root .pd-banner a{min-height:96px}
 .pd-root .pd-heading>span{max-width:43%;text-align:right}
}
@media(max-width:840px){
 .directory-page .players-filter-body .filter-applied{display:flex;flex-flow:row nowrap;overflow:auto;scrollbar-width:none;gap:6px}
 .directory-page .filter-applied .filter-chip{flex-shrink:0}
}
@media(max-width:480px){
 .pd-root .pd-table{font-size:11.5px}
 .pd-root .pd-table thead th{font-size:10px}
 .pd-root .pd-table [data-field=name]{max-width:36vw}
 .pd-root .pd-table [data-field=name] .pd-person{gap:4px}
.pd-root .segmented-control button{padding-inline:6px;flex:1}
}
`;
