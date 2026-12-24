// « Fiabilité » and « Qui est devant ? », on top of the analysis kit's own rules.
export const truthStyles = `
.tool-read{display:flex;flex-wrap:wrap;align-items:center;gap:4px 18px;min-height:28px;margin:0;color:var(--muted)}
.tool-read>span{display:inline-flex;align-items:center;gap:6px}
.tool-read i{width:9px;height:9px;border-radius:50%;background:var(--an-a)}.tool-read i[data-mark=soft]{background:var(--muted)}.tool-read i[data-mark=b]{background:var(--an-b)}
.tool-read b{font-size:14px;font-weight:650;color:var(--ink-strong)}
.tool-scrub{cursor:crosshair;touch-action:pan-y;user-select:none;-webkit-user-select:none}
.tool-steps{display:flex;align-items:flex-end;gap:3px;height:150px}
.tool-steps button{flex:1;min-width:0;height:100%;display:flex;flex-direction:column;align-items:center;gap:5px;padding:0;border:0;background:none;color:var(--muted);font-size:11px;cursor:pointer}
.tool-steps button>span{flex:1;width:100%;display:flex;align-items:flex-end}
.tool-steps i{display:block;width:100%;min-height:2px;border-radius:3px 3px 0 0;background:var(--an-soft)}
.tool-steps button:hover i{background:color-mix(in srgb,var(--an-a) 60%,var(--bg))}
.tool-steps button[aria-pressed=true]{color:var(--ink-strong);font-weight:650}.tool-steps button[aria-pressed=true] i{background:var(--an-a)}
.tool-truths .an-row{--cols:minmax(120px,230px) minmax(0,1fr) 116px 90px}
.tool-was{text-align:right;white-space:nowrap;color:var(--muted)}
.tool-trust{display:block;height:6px;border-radius:4px;background:color-mix(in srgb,var(--ink) 11%,transparent)}
.tool-trust i{display:block;height:100%;border-radius:4px;background:var(--ink)}
.tool-score{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:16px;padding:6px 0 14px}
.tool-score>span{display:flex;align-items:center;gap:10px}.tool-score>:nth-child(2){flex-direction:column;gap:0;color:var(--muted)}.tool-score>:last-child{justify-content:flex-end}
.tool-score b{font-size:34px;line-height:1.1;letter-spacing:-.04em;font-weight:600}.tool-score>:nth-child(2) b{font-size:22px;color:var(--ink)}
.tool-score .face{width:40px;height:40px}
.tool-duel .an-row{--cols:58px minmax(0,1fr) 58px;min-height:46px}
.tool-duel{column-gap:28px}@media(min-width:1181px){.tool-duel{grid-template-columns:repeat(2,minmax(0,1fr))}}
.tool-duel .an-row strong{text-align:center}
.tool-duel .an-row output{font-weight:500}.tool-duel .an-row output:first-child{text-align:left}
.tool-duel .an-axis{display:block;min-height:0;height:12px}
.tool-duel .an-axis i{height:8px;margin-top:-4px;background:var(--an-a)}.tool-duel .an-axis i[data-side=b]{background:var(--an-b)}
.tool-duel .an-row[data-settled=false] i{opacity:.42}
@media(max-width:720px){
.tool-truths .an-row{--cols:minmax(0,1fr) auto 44px;padding-block:8px;row-gap:0}
.tool-truths .an-row .an-axis{grid-column:1/-1;grid-row:2;margin:0 6px;min-height:22px}
}
`;
