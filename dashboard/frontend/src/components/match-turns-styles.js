// Loaded with « Tournants » only, on top of the analysis kit's own rules.
export const turnsStyles = `
.mt [data-k="0"]{--c:var(--an-a)}.mt [data-k="1"]{--c:var(--an-b)}
.mt .an-finds button{display:grid;align-content:start}
.mt .an-finds b i{font-style:normal;font-size:.62em;color:var(--muted);margin:0 5px}
.mt-side{display:grid;gap:14px;min-width:0}
.mt-read{display:flex;align-items:center;flex-wrap:wrap;gap:4px 16px;min-height:28px;color:var(--muted)}
.mt-read b{font-weight:600;color:var(--ink-strong)}
.mt-read>b:first-child{min-width:38px;font-size:14px}
.mt-read span{display:inline-flex;align-items:center;gap:6px}
.mt-read i{width:8px;height:8px;border-radius:50%;background:var(--c,var(--muted))}
.mt-plot{flex:1 0 auto;position:relative;min-width:0;cursor:crosshair;touch-action:pan-y;user-select:none;-webkit-user-select:none}
.mt-plot svg{display:block;overflow:visible;position:absolute;inset:0}
.mt-plot svg+svg{position:absolute;inset:0;pointer-events:none}
.mt-plot text{font-size:11px;fill:var(--muted)}
.mt-plot text[data-strong]{font-size:11.5px;font-weight:600;fill:var(--ink-strong)}
.mt-plot .gl{stroke:color-mix(in srgb,var(--ink) 9%,transparent)}
.mt-plot .zr{stroke:color-mix(in srgb,var(--ink) 30%,transparent)}
.mt-plot .md{stroke:color-mix(in srgb,var(--ink) 26%,transparent);stroke-dasharray:3 4}
.mt-real{fill:none;stroke:var(--c);stroke-width:2.25;stroke-linejoin:round}
.mt-other{fill:none;stroke:var(--ink-strong);stroke-width:2;stroke-dasharray:5 4;stroke-linejoin:round}
.mt-under{fill:var(--c);opacity:.09}
.mt-plot [data-other] .mt-real{opacity:.42}.mt-plot [data-other] .mt-under{opacity:.04}
.mt-worth{fill:color-mix(in srgb,var(--c) 13%,transparent);stroke:color-mix(in srgb,var(--c) 45%,transparent)}
.mt-goal rect{fill:color-mix(in srgb,var(--c) 26%,var(--bg))}
.mt-goal text{fill:var(--ink-strong);font-weight:600}
.mt-goal line{stroke:color-mix(in srgb,var(--c) 55%,transparent)}
.mt-goal[data-gone]{opacity:.45}.mt-goal[data-gone] text{text-decoration:line-through}
.mt-red{fill:light-dark(#c3322b,#f0544c)}
.mt-shot{cursor:pointer;outline:none}
.mt-shot line{stroke:color-mix(in srgb,var(--c) 75%,transparent);stroke-width:1.5}
.mt-shot circle{fill:var(--bg);stroke:var(--c);stroke-width:1.75}
.mt-shot[data-goal] circle:not(.ring){fill:var(--c)}
.mt-shot[data-turned] circle:not(.ring){stroke-dasharray:2.5 2}
.mt-shot .ring{fill:none;stroke:none}
.mt-shot[aria-pressed=true] .ring{stroke:var(--ink-strong)}
.mt-shot:focus-visible .ring{stroke:var(--accent);stroke-width:2.5}
.mt-shot:hover circle:not(.ring){stroke:var(--ink-strong)}
.mt-shot[data-dim]{opacity:.2}
.mt-now{stroke:var(--ink-strong);opacity:.55}
.mt-key{display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;padding-top:8px;color:var(--muted);font-size:11.5px}
.mt-key span{display:inline-flex;align-items:center;gap:6px}
.mt-key span i{width:9px;height:9px;border-radius:50%;box-shadow:inset 0 0 0 1.75px var(--muted)}
.mt-key i[data-mark=goal]{background:var(--muted)}
.mt-key i[data-mark=worth]{border-radius:2px;box-shadow:none;background:var(--an-soft)}
.mt-key button{margin-left:auto}
.mt .mt-button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:32px;padding:0 13px;border:0;border-radius:18px;background:var(--an-tint);color:var(--ink-strong);font-size:12px;font-weight:500;white-space:nowrap;cursor:pointer}
.mt .mt-button:hover{background:color-mix(in srgb,var(--ink) 10%,var(--bg))}
.mt-card{flex:none;width:9px;height:13px;border-radius:2px;background:light-dark(#c3322b,#f0544c)}
.mt-scenario{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:10px;padding:8px 10px 8px 13px;border-radius:12px;background:var(--an-tint)}
.mt-scenario>strong{font-size:19px;letter-spacing:-.03em;color:var(--ink-strong);white-space:nowrap}
.mt-scenario>em{margin-left:auto;font-style:normal;color:var(--muted)}
.mt-scenario>em+button,.mt-scenario>button:last-child{margin-left:0}
.mt-scenario>:nth-last-child(1):not(em+button){margin-left:auto}
.mt .mt-chip{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 10px 0 4px;border:0;border-radius:16px;background:var(--bg);box-shadow:inset 0 0 0 1px var(--an-line);color:var(--ink-strong);font-size:12px;font-weight:500;white-space:nowrap}
.mt button.mt-chip{cursor:pointer}.mt button.mt-chip:hover{box-shadow:inset 0 0 0 1.5px var(--ink-strong)}
.mt .mt-chip .face{width:21px;height:21px;font-size:8px}.mt-chip .mt-card{margin:0 2px 0 7px}
.mt-chip u{text-decoration:none;font-weight:400;color:var(--muted)}
.mt-dismissal{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;margin-top:8px}
.mt-dismissal input{flex:1;min-width:140px;height:28px;accent-color:var(--ink-strong)}
.mt-dismissal output{min-width:32px;font-weight:600;color:var(--ink-strong)}
.mt-panel{padding:14px 16px 16px;border-radius:12px;background:var(--an-tint)}
.mt-panel>header{display:flex;align-items:center;gap:9px;color:var(--ink-strong);font-weight:500}
.mt-panel>header b{font-size:16px;font-weight:650;letter-spacing:-.02em}
.mt .mt-panel>header .crest{width:18px;height:18px}
.mt-panel>header>span{flex:1;min-width:0}
.mt .mt-step{display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--bg);color:var(--ink-strong);cursor:pointer}
.mt .mt-step:disabled{opacity:.35;cursor:default}
.mt-who{display:flex;align-items:center;gap:11px;margin:12px 0 4px}
.mt .mt-who .face{width:38px;height:38px}
.mt-who b{display:block;font-size:14px;font-weight:600;color:var(--ink-strong)}
.mt-who small{font-size:12px;color:var(--muted)}
.mt-who output{margin-left:auto;font-weight:600;color:var(--ink-strong)}
.mt-fork{display:block;width:100%;height:auto;margin:12px 0 8px;overflow:visible}
.mt-fork text{font-size:11.5px;fill:var(--muted)}
.mt-fork text[data-strong]{font-size:17px;font-weight:650;letter-spacing:-.03em;fill:var(--ink-strong)}
.mt-fork [data-off]{opacity:.5}
.mt-part{display:grid;grid-template-columns:minmax(0,1fr) auto 58px;gap:12px;align-items:center;min-height:36px;border-top:1px solid var(--an-line);color:var(--ink-strong)}
.mt-part span{color:var(--muted)}.mt-part b{font-weight:600;text-align:right}
.mt-part[data-total]{font-weight:650}
.mt .mt-turn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:42px;margin-top:10px;border:0;border-radius:22px;background:var(--ink-strong);color:var(--bg);font-weight:600;cursor:pointer}
.mt .mt-turn[data-on]{background:var(--bg);color:var(--ink-strong);box-shadow:inset 0 0 0 1px var(--an-line)}
.mt-other-result{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px 0;border-bottom:1px solid var(--an-line)}
.mt-other-result h4{display:flex;align-items:center;gap:8px;margin:0;font-size:13px;font-weight:600;color:var(--ink-strong)}
.mt .mt-other-result h4 .crest{width:18px;height:18px}
.mt-other-result h4 strong{font-size:18px;font-weight:650;letter-spacing:-.03em;white-space:nowrap}
.mt-other-result p{flex:1;margin:0;text-align:right;color:var(--muted)}
.mt-other-result>div{display:flex;flex-wrap:wrap;gap:6px;flex-basis:100%}
.mt-other-result>div button{margin-left:auto}
.mt-steps .an-row{--cols:104px minmax(0,1fr) 46px 46px 56px;--phone:78px minmax(0,1fr) 34px 34px 46px;min-height:40px;padding-inline:0}
.mt-steps .an-row>span:first-child{color:var(--ink-strong);font-weight:500}
.mt-steps .an-row small{text-align:right}
.mt .mt-steps .an-head .crest{width:16px;height:16px;justify-self:end}
.mt-steps .an-axis i{height:16px;margin-top:-8px;border-radius:3px}
.mt-steps .an-axis u{background:color-mix(in srgb,var(--ink) 12%,transparent);top:-4px;bottom:-5px}
.mt-steps .an-axis s{z-index:1;top:-17px;width:1px;height:25px;margin:0;background:color-mix(in srgb,var(--ink) 34%,transparent);opacity:1}
.mt-steps .an-axis i[data-mark]{background:color-mix(in srgb,var(--ink-strong) 34%,var(--bg))}
.mt-people .an-row{--cols:30px minmax(0,1.1fr) minmax(0,1fr) 46px;--phone:30px minmax(0,2.2fr) minmax(0,.7fr) 36px;min-height:46px}
.mt-people .an-row small{display:flex;align-items:center;gap:5px;white-space:nowrap;overflow:hidden}
.mt .mt-people small .crest{width:13px;height:13px}
.mt-people .an-axis u{left:50%;top:6px;bottom:6px}
.mt-people .an-axis i{background:var(--c)}
@media(max-width:760px){
  .mt .an-finds button:first-child{grid-column:1/-1}
  .mt .an-finds button:nth-child(2){border-top:1px solid var(--an-line);border-left:0}
  .mt .an-finds button:nth-child(3){border-left:1px solid var(--an-line)}
  .mt-read{column-gap:12px}
  .mt-scenario>em{flex-basis:100%;margin-left:0;order:9}
  .mt .mt-chip{min-height:32px}
}
`;
