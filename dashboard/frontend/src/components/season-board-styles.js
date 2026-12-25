// The site's stylesheet budget is full: React loads these rules with the league
// table only, after the shared league styles.
export const boardStyles = `
.sb{
  --sb-a:light-dark(#2262aa,#4f97ee);--sb-b:light-dark(#975906,#c98423);
  --sb-plus:light-dark(#096c50,#70dbad);--sb-minus:light-dark(#aa342d,#ff8980);
  --sb-line:color-mix(in srgb,var(--ink) 13%,transparent);--sb-row:var(--bg);
  --sb-cell:color-mix(in srgb,var(--ink) 6%,var(--bg));
  --sb-sheet:light-dark(#fbfaf7,#15171b);
  font-size:12px;line-height:1.35;color:var(--ink);font-variant-numeric:tabular-nums;min-width:0;
}
.sb [data-zone=cl]{--zone:light-dark(#1c5fa6,#72beff)}
.sb [data-zone=cl-q]{--zone:color-mix(in srgb,light-dark(#1c5fa6,#72beff) 50%,transparent)}
.sb :is([data-zone=el],[data-zone=el-q]){--zone:#e8590c}
.sb :is([data-zone=ecl],[data-zone=promotion]){--zone:#2f9e44}
.sb [data-zone=promotion-po]{--zone:color-mix(in srgb,#2f9e44 55%,transparent)}
.sb [data-zone=relegation]{--zone:#e03131}
.sb [data-zone=relegation-po]{--zone:color-mix(in srgb,#e03131 55%,transparent)}
:is(.sb-order,.sb-pick,.sb-dot,.sb-close,.sb-clear){font:inherit;color:inherit}
.sb-plus{color:var(--sb-plus)}
.sb-minus{color:var(--sb-minus)}
.sb .crest{width:20px;height:20px;flex:none;object-fit:contain}
.sb .crest img{width:100%;height:100%;padding:0;object-fit:contain}
.sb :is(button,a,input):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
:root .competitions-page .ls-section .competition-detail:has(.sb){overflow:visible}

.sb-bar{display:flex;align-items:center;gap:8px;min-height:56px;padding:8px 0;border-top:1px solid var(--sb-line)}
.sb-bar .sb-space{flex:1}
.sb-bar button:disabled{opacity:.5;cursor:default}
.sb-stage{display:grid;grid-template-columns:minmax(0,1fr)}
.sb-stage[data-open=true]{grid-template-columns:minmax(0,1fr) 404px;column-gap:20px}
.sb-area{min-width:0}
.sb-view{container:board/inline-size}
.sb-note{margin:10px 0 0;color:var(--muted);font-size:11px}

.sb-table{width:100%;table-layout:fixed;border-collapse:separate;border-spacing:0;font:inherit;text-align:left}
.sb-table :is(th,td){height:40px;padding:0 7px;border-bottom:1px solid var(--sb-line);font-weight:400;background:var(--sb-row)}
.sb-table tr>:first-child{padding-left:10px}
.sb-table tr>:last-child{padding-right:10px}
.sb-table thead th{--sb-row:color-mix(in srgb,var(--ink) 5%,var(--bg));height:50px;padding-bottom:6px;vertical-align:bottom;color:var(--muted);font-size:11px;white-space:nowrap;position:sticky;top:var(--header-h);z-index:3}
.sb-table tbody tr{cursor:pointer}
.sb-table tbody tr:hover{--sb-row:color-mix(in srgb,var(--ink) 5%,var(--bg))}
.sb-table tbody tr[data-selected=true]{--sb-row:color-mix(in srgb,var(--sb-a) 13%,var(--bg))}
.sb-table tbody tr[data-versus=true]{--sb-row:color-mix(in srgb,var(--sb-b) 13%,var(--bg))}
.sb-table tr[data-selected=true]>:first-child{box-shadow:inset 2px 0 var(--sb-a)}
.sb-table tr[data-versus=true]>:first-child{box-shadow:inset 2px 0 var(--sb-b)}
.sb-num{text-align:right}
.sb-order{background:none;border:0;padding:0;height:24px;margin-bottom:-4px;cursor:pointer;white-space:nowrap}
.sb-order:hover,.sb-table th[aria-sort] .sb-order{color:var(--ink-strong)}
.sb-table th[aria-sort] .sb-order:before{content:"";display:inline-block;margin-right:4px;border:3.5px solid transparent;border-top-color:currentColor;vertical-align:-2px}
.sb-table th[aria-sort=ascending] .sb-order:before{transform:rotate(180deg);vertical-align:2px}
.sb-club{display:flex;align-items:center;gap:8px;min-width:0}
.sb-rank{flex:none;width:22px;padding-right:6px;text-align:right;color:var(--muted);line-height:18px;position:relative}
.sb-rank[data-zone]:before{content:"";position:absolute;left:-7px;top:1px;bottom:1px;width:2.5px;border-radius:2px;background:var(--zone)}
.sb-pick{flex:1;min-width:0;padding:0;border:0;background:none;text-align:left;cursor:pointer}
.sb-pick span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;color:var(--ink-strong);font-weight:500;line-height:1.15}
.sb-points{color:var(--ink-strong);font-weight:650;font-size:13px}
.sb-points sup{position:absolute;line-height:1}
.sb-soft{color:var(--muted)}
.sb-key{display:flex;align-items:center;gap:10px;white-space:nowrap}
.sb-key>*{display:inline-flex;align-items:center;gap:5px;font-weight:400}
.sb-key b{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;font-weight:500;color:var(--ink)}
.sb-key i{width:8px;height:8px;border-radius:50%;background:var(--sb-a);flex:none}
.sb-key i[data-mark=ring]{background:none;box-shadow:inset 0 0 0 1.5px var(--muted)}
.sb-key i[data-mark=home]{border-radius:2px;background:color-mix(in srgb,var(--muted) 65%,transparent)}
.sb-key i[data-mark=away]{border-radius:2px;background:none;box-shadow:inset 0 0 0 1.5px var(--muted)}
.sb-key i[data-mark=now]{width:6px;height:6px;background:var(--ink-strong)}
.sb-key i[data-mark=line]{width:14px;height:2px;border-radius:1px}
.sb-key i[data-mark=faint]{width:14px;height:2px;border-radius:1px;background:var(--muted)}
.sb-key i[data-mark=dash]{width:14px;height:2px;border-radius:0;background:repeating-linear-gradient(90deg,var(--sb-a) 0 4px,transparent 4px 7px)}
.sb-key i[data-mark=versus]{width:14px;height:2px;border-radius:1px;background:var(--sb-b)}
.sb-axis{position:relative;height:13px;margin:3px 8px 0;font-size:10px}
.sb-axis span{position:absolute;transform:translateX(-50%)}
.sb-table td.sb-duel{position:relative}
.sb-plot{position:absolute;inset:0 15px}
.sb-plot u{position:absolute;top:0;bottom:0;width:1px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.sb-plot :is(em,b,s){position:absolute;top:50%;transition:left .45s cubic-bezier(.2,.8,.2,1),width .45s cubic-bezier(.2,.8,.2,1)}
.sb-plot em{height:4px;margin-top:-2px;border-radius:2px;background:currentColor;opacity:.55}
.sb-plot :is(b,s){width:10px;height:10px;margin:-5px;border-radius:50%}
.sb-plot b{background:var(--sb-a);box-shadow:0 0 0 2px var(--sb-row)}
.sb-plot s{background:var(--sb-row);box-shadow:inset 0 0 0 1.75px var(--muted),0 0 0 2px var(--sb-row)}
.sb-dots{display:flex;gap:4px;justify-content:center}
.sb-dots span{width:18px;height:18px;border-radius:50%;display:grid;place-items:center;font-size:10px;font-weight:500;color:var(--muted);background:color-mix(in srgb,currentColor 16%,var(--bg))}
.sb-dots [data-points="3"]{color:var(--sb-plus)}
.sb-dots [data-points="0"]{color:var(--sb-minus)}
.sb-table .sb-form{text-align:center}
.sb-chips,.sb-slots{display:flex;gap:5px}
.sb-slots{margin-top:3px;font-size:10px;text-align:center}
.sb-slots span{flex:1}
.sb-chip{flex:1;min-width:0;height:26px;border-radius:7px;display:flex;align-items:center;justify-content:center;gap:4px;font-size:11px;color:var(--ink-strong);text-decoration:none;background:color-mix(in srgb,var(--sb-odds,var(--muted)) 34%,var(--bg))}
.sb-chip[data-home=false]{background:none;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--sb-odds,var(--muted)) 55%,var(--bg))}
.sb-chip:hover{box-shadow:inset 0 0 0 1.5px var(--ink-strong)}
.sb .sb-chip .crest{width:16px;height:16px}
.sb-strip,.sb-ranks{display:flex;gap:2px}
.sb-strip i{flex:1 1 0;min-width:0;height:18px;border-radius:2.5px;position:relative;background:color-mix(in srgb,var(--sb-a) calc(var(--p)*1%),var(--sb-cell))}
.sb-strip i[data-now]:after{content:"";position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:var(--ink-strong);box-shadow:0 0 0 1.5px color-mix(in srgb,var(--bg) 70%,transparent)}
.sb-ranks{font-size:10px;margin-top:2px}
.sb-table[data-dense=true] .sb-ranks span:not([data-shown]){font-size:0}
.sb-ranks span{flex:1 1 0;min-width:0;text-align:center;padding-bottom:2px;border-bottom:2px solid var(--zone,transparent)}
.sb [data-break]{margin-left:4px}
.sb-lens{display:none}

.sb-table .sb-club-col{width:204px}
.sb-table .sb-played{width:34px}
.sb-table .sb-wdl{width:74px}
.sb-table .sb-goals{width:66px}
.sb-table .sb-diff{width:46px}
.sb-table .sb-pts{width:44px}
.sb-table .sb-xp{width:52px}
.sb-table .sb-gap{width:56px}
.sb-table .sb-form{width:118px}
.sb-table .sb-next{width:266px}
.sb-table .sb-nextx{width:60px}
.sb-table .sb-finish{width:306px}
.sb-table .sb-proj{width:62px}
.sb-table[data-xpts=false] .sb-club-col{width:auto}
@container board (min-width:1600px){.sb-table .sb-finish{width:430px}.sb-table[data-dense=true] .sb-ranks span:not([data-shown]){font-size:inherit}}
@container board (max-width:1290px){
  .sb-table .sb-club-col{width:164px}.sb-table .sb-gap{width:54px}
  .sb-table .sb-next{width:236px}.sb-table .sb-nextx{width:58px}.sb-table .sb-finish{width:274px}.sb-table .sb-proj{width:56px}
  .sb-table[data-next=true] .sb-form{display:none}
  .sb-ranks span:not([data-shown]){font-size:0}
}
@container board (max-width:1080px){
  .sb-table .sb-club-col{width:150px}.sb-table .sb-pts{width:42px}.sb-table .sb-xp{width:46px}.sb-table .sb-gap{width:52px}
  .sb-table .sb-next{width:222px}.sb-table .sb-finish{width:262px}.sb-table .sb-proj{width:54px}
  .sb-table .sb-nextx,.sb-table[data-next=true] :is(.sb-wdl,.sb-goals){display:none}
}
@container board (max-width:900px){
  .sb-table .sb-club-col{width:auto}
  .sb-table[data-next=true] :is(.sb-xp,.sb-duel){display:none}
}
@container board (max-width:760px){
  .sb-lens{display:flex;margin-bottom:8px}
  .sb-lens .segmented-control{display:flex;width:100%}
  .sb-lens button{flex:1;padding-inline:4px!important}
  .sb-table :is(th,td){height:44px;padding:0 5px}
  .sb-table thead th{height:46px;top:0;position:static}
  .sb-table tr>:first-child{padding-left:8px}
  .sb-table tr>:last-child{padding-right:6px}
  .sb-table tr>:not(.sb-club-col){display:none}
  .sb-table[data-lens=points] :is(.sb-pts,.sb-duel,.sb-gap),
  .sb-table[data-lens=points][data-uneven=true] .sb-played,
  .sb-table[data-lens=points][data-xpts=false] :is(.sb-played,.sb-diff,.sb-form),
  .sb-table[data-lens=next] :is(.sb-next,.sb-nextx),
  .sb-table[data-lens=final] :is(.sb-finish,.sb-proj){display:table-cell!important}
  .sb-table .sb-club-col{width:38%}
  .sb-table .sb-played{width:26px}.sb-table .sb-pts{width:36px}.sb-table .sb-gap{width:48px}.sb-table .sb-nextx{width:46px}.sb-table .sb-proj{width:46px}
  .sb-table .sb-form{width:112px}.sb-table .sb-diff{width:40px}
  .sb-table :is(.sb-next,.sb-finish){width:auto}
  .sb-table[data-lens=points][data-xpts=false] .sb-club-col{width:auto}
  .sb-club{gap:6px}
  .sb-rank{width:18px;padding-right:3px}
  .sb .sb-club .crest{width:18px;height:18px}
  .sb-plot{inset:0 12px}.sb-axis{margin-inline:7px}
  .sb-chips,.sb-slots{gap:3px}
  .sb-chip{height:28px;gap:2px;font-size:10.5px}
  .sb .sb-chip .crest{width:13px;height:13px}
  .sb-strip,.sb-ranks{gap:1.5px}
  .sb-strip i{height:20px}
  .sb [data-break]{margin-left:3px}
  .sb-key{gap:7px}
}
@container board (max-width:480px){
  .sb-table .sb-club-col{width:136px}
  .sb-table[data-lens=points] .sb-club-col{width:142px}
}
@container board (max-width:480px){.sb-key .sb-wide{display:none}}
@container board (min-width:481px){.sb-tight{display:none!important}}
@container board (max-width:330px){
  .sb-table :is(th,td){padding:0 3px}
  .sb-table .sb-club-col,.sb-table[data-lens=points] .sb-club-col{width:112px}
  .sb-table .sb-pts{width:28px}.sb-table .sb-gap{width:40px}.sb-table .sb-proj{width:38px}
  .sb-table[data-lens=next] .sb-nextx{display:none!important}
  .sb-club{gap:4px}.sb-key{gap:5px;font-size:10px}.sb-key>*{gap:3px}
}

.sb-cloud{position:relative;height:clamp(420px,calc(100dvh - 330px),770px)}
.sb-field{position:absolute;inset:26px 6px 40px 46px;border-left:1px solid var(--sb-line);border-bottom:1px solid var(--sb-line)}
.sb-field>:is(u,span,em){position:absolute}
.sb-field u{background:color-mix(in srgb,var(--ink) 7%,transparent)}
.sb-field span{font-size:10px;color:var(--muted)}
.sb-field em{font-style:normal;font-size:10px;color:var(--muted);white-space:nowrap}
.sb-field em[data-axis=x]{top:0;bottom:0;border-left:1.5px dashed color-mix(in srgb,var(--muted) 60%,transparent);padding:3px 0 0 6px}
.sb-field em[data-axis=y]{left:0;right:0;border-top:1.5px dashed color-mix(in srgb,var(--muted) 60%,transparent);padding:3px 4px 0;text-align:right}
.sb-cloud>b{position:absolute;font-weight:500;color:var(--ink-strong)}
.sb-dot{position:absolute;width:36px;height:36px;margin:-18px;padding:0;border:0;border-radius:50%;display:grid;place-items:center;background:var(--bg);box-shadow:inset 0 0 0 1px var(--sb-line);cursor:pointer;transition:left .5s cubic-bezier(.2,.8,.2,1),top .5s cubic-bezier(.2,.8,.2,1)}
.sb-dot:is(:hover,:focus-visible){z-index:3;box-shadow:inset 0 0 0 1.5px var(--ink-strong)}
.sb-dot[aria-pressed=true]{z-index:2;box-shadow:inset 0 0 0 2px var(--sb-a)}
.sb-dot[data-versus=true]{z-index:2;box-shadow:inset 0 0 0 2px var(--sb-b)}
.sb-dot small{position:absolute;top:100%;margin-top:1px;font-size:10.5px;color:var(--muted);white-space:nowrap;pointer-events:none}

.sb-panel{min-width:0;contain:size;border:0;padding:0;background:none;color:inherit}
.sb-card{position:sticky;top:calc(var(--header-h) + 8px);height:min(100%,calc(100dvh - var(--header-h) - 20px));overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;border-radius:13px;background:var(--sb-sheet);box-shadow:inset 0 0 0 1px var(--veil-line);--sb-row:var(--sb-sheet)}
.sb-top{position:sticky;top:0;z-index:4;padding:14px 14px 12px;border-bottom:1px solid var(--sb-line);border-radius:13px 13px 0 0;background:linear-gradient(112deg,color-mix(in srgb,var(--sb-a) 26%,var(--sb-sheet)),var(--sb-sheet) 75%)}
.sb-who{display:flex;align-items:center;gap:11px}
.sb .sb-who>.crest{width:36px;height:36px}
.sb-who h2{margin:0;font-size:19px;line-height:1.15;letter-spacing:-.03em;font-weight:600;color:var(--ink-strong)}
.sb-who h2 a{color:inherit;text-decoration:none}
.sb-who h2 a:hover{text-decoration:underline}
.sb-who p{margin:3px 0 0;color:var(--muted)}
.sb-close,.sb-clear{border:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;background:var(--veil-line);color:var(--muted);flex:none;padding:0}
.sb-close{margin-left:auto;width:36px;height:36px}
.sb-close .icon,.sb-clear .icon,.sb-find .icon{width:16px;height:16px}
.sb-find{position:relative;margin-top:11px}
.sb-find label{display:flex;align-items:center;gap:9px;height:38px;padding:0 6px 0 13px;border-radius:999px;background:var(--veil-line);box-shadow:inset 0 0 0 1px var(--veil-line);color:var(--muted)}
.sb-find label:focus-within{box-shadow:inset 0 0 0 1.5px var(--accent)}
:root .sb-find input:is(*,:hover,:focus,:focus-visible)[role=combobox]{flex:1;min-width:0;min-height:0;height:36px;border:0;border-radius:0;outline:0;background:none;padding:0;color:var(--ink-strong)}
.sb-find input::placeholder{color:var(--muted);opacity:1}
.sb .sb-find label .crest{width:18px;height:18px}
.sb-clear{width:28px;height:28px;background:none}
.sb-options{position:absolute;z-index:6;left:0;right:0;top:44px;max-height:262px;overflow:auto;margin:0;padding:5px;list-style:none;border-radius:12px;background:var(--sb-sheet);box-shadow:0 0 0 1px var(--sb-line),0 18px 40px #0007}
.sb-options li{display:flex;align-items:center;gap:9px;min-height:36px;padding:0 9px;border-radius:8px;cursor:pointer}
.sb-options li:is([aria-selected=true],:hover){background:var(--veil-line);color:var(--ink-strong)}
.sb-options small{margin-left:auto;color:var(--muted);font-size:12px}
.sb-part{padding:14px 14px 0}
.sb-part:last-child{padding-bottom:18px}
.sb-part h3{margin:0 0 9px;display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;font-size:13px;font-weight:600;letter-spacing:-.01em;color:var(--ink-strong)}
.sb-part h3 .sb-key{margin-left:auto;font-size:11px;font-weight:400;color:var(--muted);letter-spacing:0}
.sb-kpi{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);margin:0}
.sb-kpi>div+div{padding-left:12px;border-left:1px solid var(--sb-line)}
.sb-kpi dt{color:var(--muted);font-size:11px}
.sb-kpi dd{margin:2px 0 0;font-size:22px;line-height:1.2;letter-spacing:-.025em;font-weight:600;color:var(--ink-strong);font-variant-numeric:normal}
.sb-kpi dd small{margin-left:5px;font-size:11px;font-weight:400;letter-spacing:0;color:var(--muted)}
.sb-kpi[data-small]{margin-top:12px;padding-top:11px;border-top:1px solid var(--sb-line)}
.sb-kpi[data-small] dd{font-size:15px;letter-spacing:-.01em}
.sb-versus{width:100%;border-collapse:collapse;font:inherit}
.sb-versus :is(td,th){height:29px;padding:0;border-bottom:1px solid var(--sb-line);font-weight:400;text-align:center;color:var(--muted)}
.sb-versus td{width:32%;font-size:13px;color:var(--ink)}
.sb-versus td:first-child{text-align:left}
.sb-versus td:last-child{text-align:right}
.sb-versus td[data-best=true],.sb-versus thead td{font-weight:650;color:var(--ink-strong)}
.sb-versus thead i{display:inline-block;width:8px;height:8px;margin-right:7px;border-radius:50%;background:var(--sb-a)}
.sb-versus thead td:last-child i{margin:0 0 0 7px;background:var(--sb-b)}
.sb-path{display:block;width:100%;overflow:visible;touch-action:pan-y;cursor:crosshair}
.sb-path text{font-size:10px;fill:var(--muted)}
.sb-path .sb-end{font-weight:600;fill:var(--ink-strong)}
.sb-hist{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:2px;height:122px;padding-top:18px}
.sb-hist>div{position:relative;display:flex;align-items:flex-end;gap:1px;margin-bottom:18px;border-bottom:1px solid var(--sb-line)}
.sb-hist i{flex:1;min-height:1px;border-radius:3px 3px 0 0;background:var(--sb-a)}
.sb-hist i+i{background:var(--sb-b)}
.sb-hist>div:hover i{filter:brightness(1.2)}
.sb-hist b{position:absolute;bottom:calc(100% + 2px);left:50%;transform:translateX(-50%);font-size:11px;font-weight:600;color:var(--ink-strong);white-space:nowrap}
.sb-hist span{position:absolute;top:calc(100% + 4px);left:50%;transform:translateX(-50%);min-width:15px;font-size:10px;line-height:14px;text-align:center;border-radius:4px;color:var(--muted)}
.sb-hist [data-now] span{background:light-dark(#0b0d0f,#f4f1ea);color:light-dark(#f4f1ea,#07080b);font-weight:600}
.sb-hist[data-two=true] [data-now=a] span{background:var(--sb-a);color:light-dark(#fff,#07080b)}
.sb-hist[data-two=true] [data-now=b] span{background:var(--sb-b);color:light-dark(#fff,#07080b)}
.sb-list{margin:0;padding:0;list-style:none}
.sb-list a{display:grid;align-items:center;gap:8px;min-height:34px;border-bottom:1px solid var(--sb-line);color:inherit;text-decoration:none}
.sb-list li:first-child a{border-top:1px solid var(--sb-line)}
.sb-list a:hover{background:var(--veil-line)}
.sb .sb-list .crest{width:17px;height:17px}
.sb-list small{color:var(--muted);font-size:11px}
.sb-foe{display:flex;align-items:center;gap:7px;min-width:0;color:var(--ink-strong)}
.sb-foe>span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sb-list[data-kind=swings] a{grid-template-columns:46px minmax(0,1fr) 34px 68px 34px}
.sb-list[data-kind=swings] a>:nth-child(n+3){text-align:right;white-space:nowrap}
.sb-list[data-kind=ahead] a{grid-template-columns:46px minmax(0,1fr) 34px 90px 26px}
.sb-list[data-kind=ahead] a>:last-child{text-align:right;font-weight:600;color:var(--ink-strong)}
.sb-wdlbar{display:flex;gap:2px;height:6px}
.sb-wdlbar i{border-radius:3px;background:color-mix(in srgb,var(--muted) 45%,transparent)}
.sb-wdlbar i:first-child{background:var(--sb-plus)}
.sb-wdlbar i:last-child{background:var(--sb-minus)}
.sb-duo{display:grid;grid-template-columns:minmax(0,1fr) 40px minmax(0,1fr)}
.sb-duo>*{display:flex;align-items:center;gap:7px;min-width:0;height:34px;border-bottom:1px solid var(--sb-line)}
.sb-duo>:nth-child(3n+2){justify-content:center;color:var(--muted);font-size:11px}
.sb-duo>:nth-child(3n){flex-direction:row-reverse}
.sb-duo .sb-chip{flex:none;width:50px;height:24px}
.sb-duo small{color:var(--muted);font-size:11px}
.sb-profile{display:grid;grid-template-columns:minmax(0,1fr) 116px 48px 36px;align-items:stretch}
.sb-profile[data-two=true]{grid-template-columns:minmax(0,1fr) 116px 50px 50px}
.sb-profile>*{min-height:30px;display:flex;align-items:center;border-bottom:1px solid var(--sb-line)}
.sb-profile>b{justify-content:flex-end;font-weight:600;color:var(--ink-strong)}
.sb-profile>small{justify-content:flex-end;font-size:12px;color:var(--muted)}
.sb-profile>div{position:relative}
.sb-profile i{position:absolute;top:50%;height:10px;width:2px;margin:-5px -1px;border-radius:1px;background:color-mix(in srgb,var(--muted) 42%,transparent)}
.sb-profile div b{position:absolute;top:50%;width:10px;height:10px;margin:-5px;border-radius:50%;background:var(--sb-a);box-shadow:0 0 0 2px var(--sb-sheet)}
.sb-profile div b[data-b]{background:var(--sb-b)}
.sb-more{display:flex;align-items:center;justify-content:center;gap:7px;height:38px;border-radius:999px;background:var(--veil-line);box-shadow:inset 0 0 0 1px var(--veil-line);font-weight:500;color:var(--ink-strong);text-decoration:none}
.sb-more .icon{width:14px;height:14px}
.sb-tip{position:fixed;z-index:60;left:0;top:0;pointer-events:none;max-width:280px;padding:7px 10px;border-radius:9px;background:light-dark(#0b0d0f,#262a31);color:#f8f9fb;font-size:12px;line-height:1.45;box-shadow:0 8px 26px #0006}
.sb-tip div:first-child{font-weight:600}
.sb-tip div+div{opacity:.78}
@media(max-width:930px){
  .sb-stage[data-open=true]{grid-template-columns:minmax(0,1fr)}
  dialog.sb-panel{contain:none;position:fixed;inset:auto 0 0;width:100%;max-width:100%;height:min(88dvh,820px);max-height:none;margin:0;overflow:hidden;animation:sb-rise .32s cubic-bezier(.2,.8,.2,1)}
  dialog.sb-panel::backdrop{background:#0009}
  dialog .sb-card{position:relative;top:0;height:100%;border-radius:20px 20px 0 0;padding-bottom:env(safe-area-inset-bottom)}
  dialog .sb-top{border-radius:20px 20px 0 0}
}
@keyframes sb-rise{from{transform:translateY(100%)}}
@media(min-width:651px){.sb-bar .sb-phone{display:none}}
@media(max-width:650px){
  .sb-bar{flex-wrap:wrap;gap:6px;min-height:0;padding:0 0 8px;border:0}
  .sb-bar :is(.sb-desktop,.sb-space){display:none}
  .sb-bar .select-pill{flex:1 0 auto}
  .sb-bar .home-settings-segment{width:100%;min-width:max-content;justify-content:space-between;padding-inline:12px;gap:4px}
  .sb-bar[data-view=scatter]>:first-child{flex:1 0 100%;display:flex}
  .sb-bar[data-view=scatter]>:first-child button{flex:1}
  .sb-bar[data-view=scatter] .select-pill{flex:1;min-width:0}
  .sb-bar[data-view=scatter] .home-settings-segment{width:100%;min-width:0;justify-content:space-between}
  .sb-bar[data-view=scatter] .home-settings-segment span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sb-cloud{height:480px}
  .sb-field{inset:26px 4px 38px 34px}
  .sb-dot{width:30px;height:30px;margin:-15px}
  .sb .sb-dot .crest{width:17px;height:17px}
}
@media(max-width:360px){
  .sb-bar .segmented-control button{padding-inline:7px}
  .sb-bar .home-settings-segment{padding-inline:9px;gap:2px}
  .sb-part,.sb-top{padding-left:11px;padding-right:11px}
}
@media(prefers-reduced-motion:reduce){.sb *,dialog.sb-panel{transition:none!important;animation:none!important}}
`;
