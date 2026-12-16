// React loads these rules with the league view only.
export const leagueStyles = `
.ls-head,.ls-view {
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
.ls-grid,.ls-bottom {display:grid;grid-template-columns:minmax(0,1.42fr) minmax(0,1fr);gap:clamp(16px,2vw,30px)}
.ls-bottom {margin-top:20px;grid-template-columns:repeat(2,minmax(0,1fr))}
.ls-grid>* , .ls-chart,.ls-games {min-width:0;border-top:1px solid var(--ls-line)}
.ls-heading {min-height:53px;justify-content:space-between;color:var(--muted)}
.ls-view .ls-heading h2 {margin:0;color:var(--ink-strong);font-size:15px;letter-spacing:-.018em;font-weight:550;line-height:1.2}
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
  .ls-detail{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:22px}
  .ls-detail>.ls-metrics,.ls-banner{grid-column:1/-1}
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
`;
