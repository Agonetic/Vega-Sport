// The site's stylesheet budget is full: React loads these rules with an analysis view only.
export const analysisStyles = `
.an{
  --an-a:light-dark(#2262aa,#4f97ee);--an-b:light-dark(#975906,#c98423);
  --an-plus:light-dark(#096c50,#70dbad);--an-minus:light-dark(#aa342d,#ff8980);
  --an-line:color-mix(in srgb,var(--ink) 13%,transparent);--an-tint:color-mix(in srgb,var(--ink) 5%,var(--bg));
  --an-soft:color-mix(in srgb,var(--muted) 42%,transparent);
  font-size:12px;line-height:1.4;color:var(--ink);font-variant-numeric:tabular-nums;min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:22px
}
.an[data-sides=teams]{--an-a:var(--home);--an-b:var(--away)}
.an *{box-sizing:border-box}
.an button{font:inherit;color:inherit}
.an :is(button,a,[role=slider]):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.an .crest,.an .face{width:22px;height:22px;flex:none;object-fit:contain}
.an .face{width:28px;height:28px;border-radius:50%;overflow:hidden;background:var(--an-tint)}
.an :is(.crest,.face) img{width:100%;height:100%;padding:0;object-fit:contain}
.an .face img{object-fit:cover;object-position:top}
.an-views{display:flex;justify-content:center;gap:24px;margin-bottom:-4px;border-bottom:1px solid var(--an-line)}
.an-views button{padding:0 0 10px;margin-bottom:-1px;border:0;border-bottom:2px solid transparent;background:none;font-size:13px;font-weight:500;color:var(--muted);cursor:pointer}
.an-views button:hover{color:var(--ink-strong)}.an-views button[aria-current]{color:var(--ink-strong);border-color:var(--accent)}
@media(max-width:720px){.an-views{justify-content:flex-start;gap:20px}.an-views button{padding:11px 0 12px;font-size:14px}}
.an-finds{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);border-block:1px solid var(--an-line)}
.an-finds button{display:block;padding:14px 18px;border:0;border-left:1px solid var(--an-line);background:none;text-align:left;cursor:pointer}
.an-finds button:first-child{border-left:0;padding-left:4px}
.an-finds button:hover{background:var(--an-tint)}
.an-finds b{display:block;font-size:24px;line-height:1.2;letter-spacing:-.03em;font-weight:600;color:var(--ink-strong)}
.an-finds span{display:block;margin-top:4px;color:var(--ink);text-wrap:pretty}
.an-up{color:var(--an-plus)!important}.an-down{color:var(--an-minus)!important}
.an-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,404px);gap:22px 28px}
.an-grid[data-even=true]{grid-template-columns:repeat(2,minmax(0,1fr))}
.an-grid>:only-child{grid-column:1/-1}
.an-grid>:is(.an-block,.an-side){display:flex;flex-direction:column}.an-side>.an-block:last-child{display:flex;flex-direction:column;flex:1}
.an-grid :is(.an-block,[data-stakes])>.an-rows,.an-grid>.an-rows,.an-grid .an-block>[data-stakes]{flex:1;grid-auto-rows:minmax(min-content,1fr)}.an-grid .an-block>[data-stakes]{display:flex;flex-direction:column}
.an-grid .an-rows:has(>.an-head:first-child){grid-template-rows:auto}
.an-grid>.an-block>.segmented-control{align-self:flex-start}
.an-block{min-width:0;scroll-margin-top:calc(var(--header-h,60px) + 60px)}
.an-block>header{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;min-height:44px;border-top:1px solid var(--an-line);padding:6px 0}
.an-block>header h3{margin:0;font-size:15px;line-height:1.3;font-weight:600;letter-spacing:-.015em;color:var(--ink-strong)}
.an-block>header>div{margin-left:auto;display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.an-note{margin:8px 0 0;color:var(--muted);font-size:11.5px;text-wrap:pretty}
.an-key{display:flex;flex-wrap:wrap;gap:4px 14px;color:var(--muted);font-size:11.5px}
.an-key span{display:inline-flex;align-items:center;gap:6px}
.an-key i{width:9px;height:9px;border-radius:2px;background:var(--an-a)}
.an-key i[data-mark=b]{background:var(--an-b)}.an-key i[data-mark=soft]{background:var(--an-soft)}
.an-key i[data-mark=plus]{background:var(--an-plus)}.an-key i[data-mark=minus]{background:var(--an-minus)}
.an-key i[data-mark=line]{width:14px;height:2.5px}.an-key i[data-mark=faint]{width:14px;height:2.5px;background:var(--muted)}
.an-key i[data-mark=now]{width:0;height:12px;border-radius:0;background:none;border-left:1px dashed var(--ink)}
.an-chart{position:relative;min-width:0}
.an-chart svg{display:block;overflow:visible}
.an-chart[data-fill]{flex:1 0 auto}.an-chart[data-fill]>svg{position:absolute;inset:0}
.an-chart text{font-size:11px;fill:var(--muted)}
.an-chart text[data-strong]{font-size:12px;font-weight:650;fill:var(--ink-strong)}
.an-chart .gl{stroke:color-mix(in srgb,var(--ink) 9%,transparent)}
.an-chart .zr{stroke:color-mix(in srgb,var(--ink) 28%,transparent)}
.an-chart .md{stroke:color-mix(in srgb,var(--ink) 30%,transparent);stroke-dasharray:3 4}
.an-rows{display:grid;grid-template-columns:minmax(0,1fr)}
.an-row{display:grid;grid-template-columns:var(--cols);column-gap:12px;align-items:center;width:100%;min-height:42px;padding:4px 6px 4px 4px;border:0;border-bottom:1px solid var(--an-line);background:none;text-align:left;color:inherit;text-decoration:none}
.an-row>*{min-width:0}
:is(button,a).an-row{cursor:pointer}
:is(button,a).an-row:hover{background:var(--an-tint)}
.an-row[aria-pressed=true],.an-row[data-on=true]{background:color-mix(in srgb,var(--an-a) 12%,var(--bg));box-shadow:inset 2px 0 var(--an-a)}
.an-row strong{font-weight:500;color:var(--ink-strong)}
.an-row small{color:var(--muted);font-size:11.5px}
.an-row output,.an-row b{font-weight:650;color:var(--ink-strong);text-align:right}
.an-cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block}
.an-head{min-height:28px;color:var(--muted);font-size:11px}
.an-right{text-align:right}
.an-id{display:flex;align-items:center;gap:8px}.an-id>span{min-width:0}.an-row small{line-height:1.25}
.an-bar{display:block;height:8px;border-radius:0 3px 3px 0;background:var(--an-a);min-width:1px}
.an-bar[data-mark=b]{background:var(--an-b)}.an-bar[data-mark=soft]{background:var(--an-soft)}
.an-bar+.an-bar{margin-top:3px}
.an-axis{position:relative;height:100%;min-height:26px}
.an-axis>*{position:absolute}
.an-axis u{top:0;bottom:0;width:1px;background:color-mix(in srgb,var(--ink) 26%,transparent)}
.an-axis u[data-now]{background:none;border-left:1px dashed color-mix(in srgb,var(--ink) 42%,transparent)}
.an-axis i{top:50%;height:10px;margin-top:-5px;border-radius:2px;background:var(--an-plus)}
.an-axis i[data-down=true]{background:var(--an-minus)}
.an-axis s{top:50%;height:2px;margin-top:-1px;background:var(--ink-strong);opacity:.8}
.an-axis em{top:50%;height:4px;margin-top:-2px;border-radius:2px;background:var(--an-soft)}
.an-axis b{top:50%;width:11px;height:11px;margin:-5.5px;border-radius:50%;background:var(--an-plus);box-shadow:0 0 0 2px var(--bg)}
.an-axis b[data-down=true]{background:var(--an-minus)}
.an-axis b[data-mark=a]{background:var(--an-a)}.an-axis b[data-mark=b]{background:var(--an-b)}.an-axis b[data-mark=soft]{background:var(--muted)}
.an-axis span{transform:translateX(-50%);white-space:nowrap;font-size:11px;top:6px}
.an-three{display:grid;grid-template-columns:36px minmax(0,1fr) 36px;gap:8px;align-items:center}
.an-three[data-bare]{grid-template-columns:minmax(0,1fr)}
.an-three>span{display:flex;gap:2px;height:7px}
.an-three i{background:var(--an-a);border-radius:3px;min-width:2px}
.an-three i:nth-child(2){background:var(--an-soft)}.an-three i:nth-child(3){background:var(--an-b)}
.an-three b:last-child{text-align:right}
.an-big{display:flex;align-items:center;gap:14px;padding:4px 0 10px}
.an-big b{white-space:nowrap;font-size:34px;line-height:1;letter-spacing:-.04em;font-weight:600;color:var(--ink-strong)}
.an-points{position:relative}
.an-points>button,.an-points>a{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:50%;background:none;cursor:pointer;color:var(--ink-strong)}
.an-points>[data-tone]:before{content:"";position:absolute;inset:1px;border-radius:50%;box-shadow:inset 0 0 0 2px var(--an-soft)}
.an-points>[data-tone=plus]:before{box-shadow:inset 0 0 0 2px var(--an-plus)}
.an-points>[data-tone=minus]:before{box-shadow:inset 0 0 0 2px var(--an-minus)}
.an-points>[data-tone=me]{z-index:2}.an-points>[data-tone=me]:before{inset:-3px;box-shadow:inset 0 0 0 2.5px var(--an-a)}
.an-points>[data-tone=versus]{z-index:2}.an-points>[data-tone=versus]:before{inset:-3px;box-shadow:inset 0 0 0 2.5px var(--an-b)}
.an-points em{position:absolute;left:34px;font-style:normal;white-space:nowrap;font-size:11.5px;font-weight:600;text-shadow:0 0 4px var(--bg),0 0 4px var(--bg)}
.an-points em[data-left=true]{left:auto;right:34px}
.an .sb-tip,.sb-tip{position:fixed;left:0;top:0;z-index:120;max-width:280px;padding:7px 10px;border-radius:9px;font-size:12px;line-height:1.4;pointer-events:none;color:var(--ink-strong);background:light-dark(#fff,#24272d);box-shadow:0 0 0 1px var(--an-line),0 8px 26px #0003}
.sb-tip[hidden]{display:none}
.sb-tip div:first-child{font-weight:600}

.an-brush{position:relative;user-select:none}
.an-window{position:absolute;inset:0 0 18px;cursor:crosshair;touch-action:pan-y}
.an-window>span{position:absolute;top:-3px;bottom:0;border-radius:8px;background:color-mix(in srgb,var(--ink-strong) 5%,transparent);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ink-strong) 42%,transparent);pointer-events:none}
.an-handle{position:absolute;top:50%;width:18px;height:48px;margin:-24px -9px;cursor:ew-resize;display:grid;place-items:center;touch-action:none;pointer-events:auto}
.an-handle:before{content:"";width:8px;height:34px;border-radius:6px;background:var(--ink-strong);box-shadow:0 0 0 2px var(--bg)}
.an-pitch{position:relative;border-radius:12px;background:var(--an-tint);overflow:hidden}
.an-pitch svg{display:block;width:100%;height:auto}
.an-pitch .ln{fill:none;stroke:color-mix(in srgb,var(--ink) 20%,transparent);stroke-width:.22}
.an-pitch g:hover path{fill:var(--ink-strong)}
.an-ratio{display:grid;grid-template-columns:54px minmax(0,1fr) 54px;gap:14px;align-items:center;min-height:58px;border-bottom:1px solid var(--an-line)}
.an-ratio>b{font-size:20px;letter-spacing:-.03em;font-weight:500;color:var(--muted)}
.an-ratio>b[data-best=true]{color:var(--ink-strong);font-weight:650}
.an-ratio>b:last-child{text-align:right}
.an-ratio em{display:block;font-style:normal;text-align:center;margin-bottom:6px}
.an-ratio span{display:flex;gap:3px;height:9px}
.an-ratio i{border-radius:3px;background:var(--an-a);min-width:2px}.an-ratio i+i{background:var(--an-b)}

.an-cols{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr))}
.an-cols button{display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0;padding:0 0 7px;border:0;border-radius:0 0 8px 8px;background:none;cursor:pointer}
.an-cols button:hover{background:var(--an-tint)}
.an-cols button[aria-pressed=true]{background:color-mix(in srgb,var(--an-a) 12%,transparent)}
.an-cols button>span:first-child{position:relative;width:100%;height:var(--h,84px)}
.an-cols button>span:first-child:after{content:"";position:absolute;left:0;right:0;top:50%;border-top:1px solid color-mix(in srgb,var(--ink) 26%,transparent)}
.an-cols i{position:absolute;left:50%;width:min(18px,62%);transform:translateX(-50%);bottom:50%;border-radius:3px 3px 0 0;background:var(--an-plus)}
.an-cols i[data-down=true]{bottom:auto;top:50%;border-radius:0 0 3px 3px;background:var(--an-minus)}
.an-cols small{font-size:11px;white-space:nowrap}
.an-card{display:grid;gap:8px;margin-top:14px;padding:12px 14px;border-radius:12px;background:var(--an-tint);color:inherit;text-decoration:none}
a.an-card:hover{background:color-mix(in srgb,var(--ink) 9%,var(--bg))}
.an-score{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:10px;align-items:center;color:var(--ink-strong);font-weight:600}
.an-score>:last-child{justify-content:flex-end;text-align:right}
.an-score b{font-size:20px;letter-spacing:-.03em}
.an-line{display:grid;grid-template-columns:76px minmax(0,1fr);gap:10px;align-items:center;min-height:24px}
.an-line>span:first-child{color:var(--muted)}
.an-cells{display:grid;gap:3px}
.an-cells span{display:grid;place-items:center;border-radius:6px;font-size:12px;color:var(--ink-strong)}
.an-lines{display:grid;gap:14px}
.an-lines>div{border-bottom:1px solid var(--an-line);padding-bottom:12px}
.an-lines header{display:flex;justify-content:space-between;gap:10px}
.an-lines header strong{font-weight:600;color:var(--ink-strong)}.an-lines header span{color:var(--muted)}
.an-lines .an-axis{height:26px;min-height:0;margin:4px 8px 8px}
.an-lines .an-axis:before{content:"";position:absolute;left:0;right:0;top:50%;height:1px;background:color-mix(in srgb,var(--ink) 18%,transparent)}
.an-lines .an-axis b:is([data-mark=a],[data-mark=b]){width:15px;height:15px;margin:-7.5px}
.an-lines .an-axis b[data-mark=soft]{opacity:.7}
.an-faces{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px 18px}
.an-faces>span{display:flex;align-items:center;gap:10px}
.an-faces output{font-size:18px;font-weight:650;letter-spacing:-.02em}
.an-a{color:var(--an-a)}.an-b{color:var(--an-b)}
.an-faces a{display:flex;align-items:center;gap:4px;color:inherit;text-decoration:none}
.an-faces a b{font-weight:500}
.an-eleven{position:relative;aspect-ratio:1/1.12;max-height:520px;width:100%;border-radius:12px;background:var(--an-tint);overflow:hidden;--side:var(--an-a)}
.an-eleven[data-side=b]{--side:var(--an-b)}
.an-eleven>i{position:absolute;border:1px solid color-mix(in srgb,var(--ink) 16%,transparent)}
.an-eleven>i:nth-child(1){left:26%;right:26%;top:-1px;height:13%}.an-eleven>i:nth-child(2){left:26%;right:26%;bottom:-1px;height:13%}.an-eleven>i:nth-child(3){left:0;right:0;top:50%;border-width:1px 0 0}
.an-eleven a{position:absolute;transform:translate(-50%,-50%);display:grid;justify-items:center;width:92px;color:var(--ink-strong);text-decoration:none;line-height:1.25}
.an-eleven .face{width:38px;height:38px;box-shadow:0 0 0 2px var(--side);background:var(--bg)}
.an-eleven b{margin-top:4px;font-weight:600;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.an-eleven small{font-size:11px;color:var(--ink)}
.an-field{position:relative;aspect-ratio:105/54;border-radius:12px;background:var(--an-tint);overflow:hidden}
.an-field>svg{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:color-mix(in srgb,var(--ink) 18%,transparent)}
.an-field button{position:absolute;left:var(--x);top:var(--y);transform:translate(-50%,-50%);display:grid;justify-items:center;gap:2px;width:74px;padding:2px 0;border:0;border-radius:10px;background:none;cursor:pointer;color:var(--ink-strong);--side:var(--an-a)}
.an-field button[data-side=away]{--side:var(--an-b)}
.an-field .face{width:32px;height:32px;box-shadow:0 0 0 2px var(--side);background:var(--bg)}
.an-field button:hover .face,.an-field button[aria-pressed=true] .face{box-shadow:0 0 0 2px var(--side),0 0 0 4.5px var(--ink-strong)}
.an-field button[data-changed] .face{outline:2px dashed var(--ink-strong);outline-offset:3px}
.an-field span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-weight:600;line-height:1.2}
.an-now{display:grid;gap:4px;margin-bottom:6px}
.an-now>div:first-child{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.an-now strong{font-size:28px;line-height:1.1;letter-spacing:-.03em;font-weight:600;color:var(--ink-strong)}
.an-now small{display:block;font-size:12px;font-weight:600}
.an-now>div>span:nth-child(2){text-align:center}.an-now>div>span:last-child{text-align:right}
.an-close{display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-tint);cursor:pointer}
.an-text{padding:7px 13px;border:0;border-radius:18px;background:var(--an-tint);cursor:pointer}
.an-axis i[data-mark=total]{background:var(--an-side,var(--an-a))}.an-axis i[data-mark=start]{background:var(--muted)}
.an-trio{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:10px 0}
.an-trio>div:nth-child(2){text-align:center}.an-trio>div:nth-child(3){text-align:right}
.an-trio b{font-size:26px;line-height:1.15;letter-spacing:-.03em;font-weight:600;color:var(--ink-strong)}
.an-trio span{color:var(--muted)}
.an-cells[data-scores]{grid-template-columns:20px repeat(6,minmax(0,1fr));margin:14px 0 8px}
.an-cells em{display:grid;place-items:center;font-style:normal;font-size:11px;color:var(--muted)}
.an-cells span{min-height:30px;background:color-mix(in srgb,var(--c,var(--muted)) calc(6% + 58%*var(--p)),transparent)}
.an-cells span[data-side=a]{--c:var(--an-a)}.an-cells span[data-side=b]{--c:var(--an-b)}
.an-cells span[data-top]{box-shadow:0 0 0 2px var(--ink-strong);font-weight:650}
@media(max-width:1180px){.an-grid,.an-grid[data-even=true]{grid-template-columns:minmax(0,1fr)}}
@media(max-width:760px){
  .an-finds{grid-auto-flow:row;grid-template-columns:repeat(2,minmax(0,1fr))}
  .an-finds button,.an-finds button:first-child{padding:12px 10px;border-left:0;border-top:1px solid var(--an-line)}
  .an-finds button:nth-child(-n+2){border-top:0}.an-finds button:nth-child(even){border-left:1px solid var(--an-line)}
  .an-finds b{font-size:20px}
  .an-block>header>div:has(.segmented-control,select){margin-left:0;width:100%}
  .an-block>header .segmented-control{display:flex;width:100%}.an-block>header .segmented-control button{flex:1;padding-inline:6px}
  .an-wide{display:none!important}
  .an-field{aspect-ratio:auto;height:max(500px,140vw)}.an-field>svg{display:none}
  .an-field:before{content:"";position:absolute;left:0;right:0;top:50%;border-top:1px solid color-mix(in srgb,var(--ink) 18%,transparent)}
  .an-field button{left:var(--y);top:var(--px);width:66px}.an-field .face{width:28px;height:28px}
  .an-row{column-gap:8px}
  .an-points em{display:none}.an-points>:is([data-tone=me],[data-tone=versus]) em{display:block}
}
@media(max-width:640px){.an-row{grid-template-columns:var(--phone,var(--cols))}}
.an-block>.segmented-control{margin:12px 0 4px}
.an-pairs{position:relative}
.an-pairs>button{position:absolute;transform:translate(-50%,-50%);display:flex;gap:1px;padding:1px;border:0;border-radius:12px;background:var(--bg);box-shadow:0 0 0 1px var(--an-line);cursor:pointer}
.an-pairs>button .crest{width:21px;height:21px}
.an-pairs>button:hover{box-shadow:0 0 0 1.5px var(--ink)}
.an-pairs>button[data-odd=true]{box-shadow:0 0 0 1.5px var(--an-minus)}
.an-pairs>button[aria-pressed=true]{z-index:3;box-shadow:0 0 0 2.5px var(--an-a)}
.an-game{--cols:24px minmax(0,1fr) 20px 20px minmax(0,1fr) minmax(120px,.86fr) minmax(120px,.86fr) minmax(132px,.86fr);column-gap:12px}
.an-game>[data-cell]{padding-left:14px}
.an .an-league{width:24px;height:24px;padding:2px;border-radius:5px;background:#e9eaec}
.an-game .an-id:nth-child(2){justify-content:flex-end;text-align:right}
.an-game>b{text-align:center;font-size:14px}
.an-game>time{grid-column:3/5;text-align:center;color:var(--ink-strong);font-weight:600}
.an-share{display:grid;grid-template-columns:minmax(0,1fr) 40px;gap:8px;align-items:center}
.an-share>span{display:flex;gap:2px;height:7px}
.an-share i{background:var(--an-a);border-radius:2px;min-width:2px}.an-share i:nth-child(2){background:var(--an-soft)}.an-share i:nth-child(3){background:var(--an-b)}
.an-duel{display:grid;grid-template-columns:30px minmax(0,1fr) minmax(0,1fr) 30px;gap:6px;align-items:center}
.an-duel i{display:block;height:8px;border-radius:2px;background:var(--an-a)}.an-duel i:first-of-type{justify-self:end}.an-duel i+i{background:var(--an-b)}
.an-duel>:last-child{text-align:right}
.an-phone{display:none}
.an-link{color:var(--ink);text-decoration:underline;text-underline-offset:3px}
@media(max-width:760px){
  .an-pairs>button .crest{width:16px;height:16px}
  .an-game{--phone:minmax(0,1fr) 18px 52px 56px;padding-block:7px;row-gap:4px;column-gap:8px}
  [data-games=next] .an-game{--phone:minmax(0,1fr) 42px 44px 56px}
  .an-game>:first-child{display:none}
  .an-game>.an-id{grid-column:1;justify-content:flex-start;text-align:left;grid-row:1}
  .an-game>.an-id:nth-child(2){flex-direction:row-reverse;justify-content:flex-end;text-align:left}
  .an-game>.an-id[data-away]{grid-row:2}
  .an-game>b{grid-column:2}.an-game>b[data-home]{grid-row:1}.an-game>b[data-away]{grid-row:2}
  .an-game>time{grid-column:2;grid-row:1/3}
  .an-game>[data-cell]{grid-row:1/3;padding-left:0;text-align:right}.an-game>[data-cell="1"]{grid-column:3}.an-game>:is([data-cell="2"],[data-cell="3"]){grid-column:4}
  [data-games=past] .an-game>[data-cell="3"],[data-games=next] .an-game>[data-cell="2"],.an-game small{display:none}
  .an-phone{display:grid}.an-share{display:block}.an-share>span{display:none}
}
`;
