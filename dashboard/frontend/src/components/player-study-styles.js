// Loaded with the player profile and scoped to the report.
export const playerStudyStyles = `
.ps-page {
 --ps-blue:light-dark(#2262aa,#8bbdff); --ps-gold:light-dark(#995f08,#eebf7e);
 --ps-line:color-mix(in srgb,var(--ink) 13%,transparent);
 --ps-tint:color-mix(in srgb,var(--ink) 5%,transparent);
}
:root .players-page .ps-page .player-head.card {padding:0;background:transparent;box-shadow:none;border:0;border-radius:0;gap:10px;overflow:visible}
.ps-page .player-head .ps-identity{
 background:linear-gradient(112deg,light-dark(#d8e6f4,#1e354f),light-dark(#e9ecef,#1b212c) 64%,light-dark(#efe6e4,#252125));
 border-radius:14px;position:relative;overflow:hidden;isolation:isolate;padding:0 20px;gap:18px;min-height:132px;
}
.ps-page .ps-identity .ps-crest,.ps-outline{position:absolute;pointer-events:none;z-index:-1}
.ps-page .ps-identity .ps-crest {width:190px;height:190px;top:-32px;left:-18px;opacity:.24;transform:rotate(-12deg)}
.ps-page .ps-identity .ps-crest .crest {width:100%;height:100%;background:none;border-radius:0;object-fit:contain}
.ps-outline {inset:auto 4% auto auto;top:-14px;font-size:clamp(72px,10vw,138px);font-weight:770;line-height:1;text-transform:uppercase;letter-spacing:-.083em;color:transparent;-webkit-text-stroke:1px color-mix(in srgb,var(--ink) 8%,transparent)}
:root .ps-page .player-head .ps-photo {align-self:end}
:root .ps-page .player-head .ps-photo .season-player-portrait{width:128px;height:128px;max-width:none;border:0;border-radius:0;background:none;box-shadow:none;object-fit:contain}
.ps-page .player-head .ps-identity .player-actions{align-items:center;margin-top:14px}
.ps-page .ps-metrics {display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:0;padding:13px 0;background:none;border-block:1px solid var(--ps-line)}
.ps-page .ps-metrics>div{padding:0 14px;min-width:0;border-left:1px solid var(--ps-line)}
.ps-page .ps-metrics>div:first-child{padding-left:0;border-left:none}
.ps-page .ps-metrics>div:nth-child(4) strong,.ps-overview .ps-table td:last-child,.ps-selected b:first-of-type{color:var(--ps-blue)}
.ps-page .ps-metrics>div:nth-child(6) strong,.ps-selected b:last-of-type{color:var(--ps-gold)}
.ps-kpi-tools,.ps-heading,.ps-key,.ps-tabs,.ps-selected,.ps-table button{display:flex;align-items:center;gap:9px}
.ps-page .ps-overview{font-variant-numeric:tabular-nums;font-size:12px}
.ps-kpi-tools{min-height:48px;justify-content:space-between}
.ps-page .ps-kpi-tools small,.ps-page .ps-heading small,.ps-key,.ps-cohort,.ps-table time,.ps-selected time,.ps-heading button{font-size:11.5px;color:var(--muted)}
.ps-cols{display:grid;gap:26px;grid-template-columns:repeat(2,minmax(0,1fr));min-width:0}
.ps-cols>section{min-width:0;border-top:1px solid var(--ps-line)}
.ps-cols.ps-lead{grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)}
.ps-heading{min-height:50px;justify-content:space-between}
.ps-heading h3{margin:0;display:flex;align-items:center;gap:8px;font-size:15px;letter-spacing:-.016em;color:var(--ink-strong);font-weight:540}
.ps-heading h3::before,.ps-key span::before{display:block;content:"";width:6px;height:6px;border-radius:50%;background:var(--ps-blue);flex:none}
.ps-cols>section:last-child h3::before{background:light-dark(#0d7e5a,#73deb8)}
.ps-heading small{text-align:right}
.ps-tabs {justify-content:center;min-height:74px}
.ps-page .ps-overview .segmented-control {flex:none;max-width:100%;overflow-x:auto}
.ps-chart{display:flex;flex-direction:column}
.ps-key small{margin-left:auto;font-size:inherit}
.ps-key span:nth-child(2)::before,.ps-trend button i:nth-child(2){background:var(--ps-gold)}
.ps-plot{position:relative;margin:32px 10px 42px 32px;flex:auto;min-height:220px}
.ps-gridline{position:absolute;left:0;right:0;font-size:11px;color:var(--muted);height:0;border-bottom:1px solid var(--ps-line);text-indent:-27px;line-height:0}
.ps-trend{display:flex;position:absolute;inset:0}
.ps-page .ps-trend button{flex:1;min-width:0;margin:0;padding:0;position:relative;display:flex;justify-content:center;align-items:flex-end;gap:5%;background:none;border:none;border-radius:0;cursor:pointer}
.ps-trend button i{width:27%;max-width:22px;background:var(--ps-blue);min-height:1px}
.ps-trend button i.ps-absent{background:transparent}
.ps-trend button>span{position:absolute;bottom:-27px;display:grid;place-items:center;max-width:100%;font-size:9px}
.ps-page .ps-trend button .crest{width:clamp(8px,1.15vw,19px);height:clamp(8px,1.15vw,19px);max-width:100%}
.ps-page .ps-trend button:hover,
.ps-trend button[aria-pressed=true],.ps-selected,.ps-table thead{background:var(--ps-tint)}
.ps-selected a{display:flex;align-items:center;gap:8px;min-width:0;flex:1}
.ps-selected a::after{content:"";position:absolute;inset:0;border-radius:8px}
.ps-selected a:focus-visible::after{outline:2px solid var(--ps-blue)}
.ps-selected svg{width:15px;height:15px;flex:none;color:var(--muted)}
.ps-selected:has(a):hover{background:var(--surface-hover)}
.ps-selected{position:relative;border:1px solid var(--ps-line);border-radius:8px;padding:8px 11px;min-height:42px}
.ps-selected time{margin-right:auto;white-space:nowrap}
.ps-selected strong,.ps-table .ps-game a span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ps-page :is(.ps-selected,.ps-table) .crest{width:18px;height:18px;flex:none}
.ps-pizza>div:nth-child(2){margin:-10px auto}
.ps-cohort{margin-top:5px;text-align:center}
.ps-table{width:100%;border-collapse:collapse;line-height:1.35}
.ps-table th,.ps-table td {font-weight:420;color:var(--ink-strong);height:35px;padding:4px 6px;text-align:right;border-bottom:1px solid var(--ps-line)}
.ps-table th:first-child{text-align:left}
.ps-table thead th{height:30px;font-size:11px;color:var(--muted)}
.ps-table button,.ps-heading>button{padding:0;border:0;background:none;cursor:pointer;font:inherit;color:inherit;text-align:left}
.ps-table button{height:33px;width:100%}
.ps-table button:hover,.ps-heading>button:hover{color:var(--ps-blue)}
.ps-table time{width:44px;flex:none}
.ps-table tr[data-active=true]{background:color-mix(in srgb,var(--ps-blue) 11%,transparent);box-shadow:inset 2px 0 var(--ps-blue)}
.ps-role>section>div>div:first-child{min-width:0}
@media (max-width:1040px){
  .ps-cols.ps-lead{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}
  .ps-page .player-head .ps-identity{padding:0 12px;gap:12px}
  .ps-page .ps-metrics>div{padding:0 8px}
}
@media(max-width:850px){
  .ps-cols,.ps-cols.ps-lead{grid-template-columns:minmax(0,1fr);gap:18px}
  .ps-page .ps-metrics{grid-template-columns:repeat(3,minmax(0,1fr));row-gap:14px}
  .ps-page .ps-metrics>div:nth-child(4){padding-left:0;border-left:none}
  .ps-heading{min-height:48px}
  .ps-heading h3{font-size:14px}
  .ps-heading small{max-width:54%}
  .ps-page .ps-trend button .crest{width:15px;height:15px}
  .ps-page .ps-overview .ps-tabs .segmented-control {flex:0 1 auto}
 .ps-page .ps-overview .ps-tabs .segmented-control button{min-height:38px;white-space:normal;line-height:1.2;padding-inline:8px;min-width:0}
 .ps-page .ps-overview .ps-selected{min-height:44px;gap:6px;padding:7px 8px}
}
.ps-page .player-top .ps-level-short {display:none}
.ps-page .player-top .player-bar + [role=dialog] {
 top:calc(100% + 6px);padding:12px;background:var(--surface-raised);border:1px solid var(--border-strong)
}
@media(max-width:640px){
 .ps-page .player-top .player-bar + [role=dialog]{left:0;right:0}
}
@media(max-width:720px){
 :root .players-page .ps-page .player-top .player-bar .home-settings-segment[aria-expanded=true]{background:var(--pill-fill);color:var(--pill-ink)}
 :root .players-page .ps-page .player-top .player-bar .ps-level-wide{display:none}
 :root .players-page .ps-page .player-top .player-bar .ps-level-short{display:inline}
 :root .players-page .ps-page .player-top .player-bar>.settings-picker{width:100%;justify-self:stretch}
 :root .players-page .ps-page .player-top .player-bar>.settings-picker>button{height:100%}
 .ps-overview .phone-fold-toggle.is-icon{margin-right:0}
 :root .players-page .ps-page .player-top .player-bar {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;align-items:stretch}
 :root .players-page .ps-page .player-top .player-bar > :only-child {grid-column:1/-1}
 :root .players-page .ps-page .player-top .player-bar .home-settings-segment{display:flex;justify-content:space-between;width:100%;height:auto;min-height:40px;padding:4px 11px;gap:4px;font-size:12px;line-height:1.2;text-align:left}
 :root .ps-page .player-top .player-bar .settings-picker .home-settings-segment span,
 :root .ps-page .player-top .player-bar .home-settings-segment b{white-space:normal;overflow-wrap:anywhere;line-height:1.2;overflow:visible}
}
@media(max-width:640px){
 .ps-page .player-head .ps-identity{padding:8px 9px;min-height:100px;gap:9px}
 :root .ps-page .player-head .ps-photo .season-player-portrait{width:77px;height:82px}
 .ps-page .ps-identity .ps-crest{width:130px;height:130px;top:-16px}
 .ps-page .ps-overview .ps-metrics strong{font-size:20px}
 .ps-page .ps-overview .ps-metrics>div:nth-child(n+4)>span{min-height:32px;line-height:16px}
 .ps-page .ps-overview .ps-metrics small{font-size:10px}
 .ps-page .ps-overview .ps-metrics>div{min-width:0;overflow-wrap:anywhere}
 .ps-table td,.ps-table th{padding:3px}
 .ps-table button{gap:4px}
 .ps-table .ps-game a span{max-width:20vw}
 .ps-cols .ps-table{font-size:11px}
 .ps-chart .ps-plot{min-height:185px;margin-left:28px;margin-right:0}
 .ps-tabs{justify-content:center;min-height:62px}
 .ps-page .ps-overview .ps-tabs .segmented-control{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%}
 .ps-page .ps-overview .ps-tabs .segmented-control button{font-size:11.5px;padding:4px;min-width:0;overflow-wrap:anywhere;height:auto}
}

.ps-key{flex-wrap:wrap}
.ps-key span{display:inline-flex;align-items:center;gap:6px}
.ps-role-history{height:36px;display:flex;align-items:end;gap:3px;flex-basis:100%}
.ps-role-history a{height:100%;display:flex;align-items:end;flex:1}
.ps-role-history a:before{content:"";height:var(--h);width:100%;background:var(--ps-blue);opacity:.4}
.ps-role-history a:is([data-lead=true],:hover,:focus-visible):before{opacity:1}
.ps-role-analysis [data-role-parts]>div{align-content:center}
@media(min-width:640px){.ps-page .ps-role-analysis ul{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px}}
.ps-page .ps-selected .ps-open,.ps-duel{font:inherit;background:none;border:0;color:var(--ps-blue);cursor:pointer;padding:0}
.ps-page .ps-selected .ps-open{position:relative;white-space:nowrap;min-height:32px}
.ps-game{position:relative;transform:translate(0);clip-path:inset(0)}
.ps-game a:after{content:"";position:absolute;inset:0}
.ps-game:has(a:focus-visible){outline:2px solid var(--ps-blue);outline-offset:-2px}
.ps-table .ps-game a{display:flex;align-items:center;gap:8px;min-height:34px}
.ps-game time{white-space:nowrap}
.ps-upcoming .ps-game:hover{background:var(--ps-tint)}

@media(max-width:800px){
 .ps-page .data-table.ps-metrics-table{min-width:0;width:100%;table-layout:fixed}
 .ps-page .ps-metrics-table tr>:nth-child(4){display:none}
 :root .ps-page table.ps-metrics-table :is(td,th){font-size:11px;padding:7px 2px;white-space:normal;overflow-wrap:anywhere}
 .ps-page .ps-metrics-table th:first-child{width:31%}
 .ps-page .ps-metrics-table button{white-space:normal;text-align:left}
}
@media(max-width:374px){
 :root .ps-page table.ps-metrics-table thead th{padding-inline:1px;font-size:10px}
 .ps-page .ps-metrics-table td:last-child span{display:block}
}
.ps-page .data-table tr[data-selected=true],.ps-match-log tbody tr:hover{background:var(--ps-tint)}
.ps-match-log tbody tr[data-selected=true] td:first-child{box-shadow:inset 2px 0 var(--ps-blue)}
.ps-page .ps-game-grid{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:24px;align-items:start}
.ps-game-grid>*{min-width:0}
.ps-reading,.ps-duel,.ps-pass-yield{font-size:13px;font-variant-numeric:tabular-nums}
.ps-reading select{min-width:0;max-width:85%;color:var(--ink-strong);background:var(--ps-tint);border:1px solid var(--ps-line);padding:0 10px;border-radius:22px;font:inherit;min-height:40px}
.ps-reading .segmented-control{margin:6px 0 12px;max-width:100%}
.ps-reading .segmented-control button{font-size:12px;padding-inline:12px;white-space:normal;line-height:1.2}
.ps-reading td:nth-child(2) strong,.ps-reading-footer a,.ps-chain b{color:var(--ps-blue);font-weight:550}
.ps-reading-footer,.ps-pass-yield{display:flex;align-items:center;gap:6px 15px;flex-wrap:wrap;justify-content:space-between;margin:10px 0 14px}
.ps-pass-yield{justify-content:flex-start}
.ps-reading-footer small,.ps-chain p,.ps-pass-yield small{font-size:11.5px;color:var(--muted)}
.ps-chain{border-top:1px solid var(--ps-line)}
.ps-chain summary{cursor:pointer;padding:12px 0;color:var(--ink-strong)}
.ps-events{max-height:232px;overflow:auto}
.ps-page .ps-step{color:inherit;background:none;border:0;padding:0;width:100%;text-align:left;cursor:pointer;display:grid;grid-template-columns:auto 72px 1fr auto;align-items:center;gap:8px;min-height:56px;border-bottom:1px solid var(--ps-line);font-size:12px}
.ps-step[aria-pressed=true],.ps-zones button[aria-pressed=true]{background:color-mix(in srgb,var(--ps-blue) 16%,transparent)}
.ps-page .ps-step[aria-pressed=true]{color:var(--ps-blue)}
.ps-page .ps-duel{display:inline-block;margin-bottom:16px}
.ps-pass-map .ps-cols{margin-top:16px;align-items:center}
.ps-zones{position:absolute;inset:0;display:grid;grid-template-columns:repeat(3,1fr)}
.ps-zones button{border:1px solid var(--ps-line);border-radius:0;background:none;cursor:pointer}
.ps-zones button:hover:not(:disabled){background:var(--ps-tint)}
.ps-zones button:disabled{cursor:default}
.ps-events time{color:var(--muted)}
@media(min-width:990px){.ps-page .ps-shots-split{grid-template-columns:minmax(0,1.6fr) minmax(0,1fr)}}
@media(max-width:960px){.ps-page .ps-game-grid{grid-template-columns:minmax(0,1fr);gap:12px}}
@media(max-width:590px){
 .ps-month-end{display:none}
 .ps-key{gap:4px 10px}
 .ps-chart .ps-key{min-height:28px}
 .ps-page .ps-adv-tabs .segmented-control:has(button:nth-child(3)),.ps-page .ps-reading .segmented-control{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%}
 .ps-page :is(.ps-reading,.ps-adv-tabs) .segmented-control button{font-size:11.5px;line-height:1.15;padding:4px;min-width:0;height:auto;white-space:normal}
 .ps-page .ps-selected .ps-open{font-size:11px}
 .ps-page .ps-selected svg{display:none}
}
`;
