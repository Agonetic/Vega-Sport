// Loaded with « Évolution » only, on top of the analysis kit's own rules.
export const evolutionStyles = `
.ev-coaches{display:flex;gap:2px;height:22px;margin-bottom:6px}
.ev-coaches span{min-width:0;padding:0 8px;border-radius:5px;background:var(--an-tint);color:var(--muted);font-size:11px;line-height:22px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ev-coaches span[data-new]{color:var(--ink-strong);background:color-mix(in srgb,var(--an-a) 20%,var(--bg))}
.ev-level{position:relative;user-select:none;-webkit-user-select:none}
.ev-level .an-cols{margin-top:4px}
.ev-level .an-cols button{padding-top:6px;border-radius:8px}
.ev-level .an-cols em{display:grid;place-items:center;height:28px}
.ev-level .an-cols[data-dense=true] em{height:12px}
.ev-split{position:absolute;top:0;bottom:0;width:44px;margin-left:-22px;cursor:ew-resize;touch-action:none;z-index:2}
.ev-split:before{content:"";position:absolute;left:50%;top:22px;bottom:54px;border-left:1.5px solid var(--ink-strong)}
.ev-split:after{content:"";position:absolute;left:50%;top:calc(50% - 38px);width:10px;height:36px;margin-left:-4.5px;border-radius:6px;background:var(--ink-strong);box-shadow:0 0 0 3px var(--bg)}
.an .ev-split:focus-visible{outline:0}.ev-split:focus-visible:after{outline:2px solid var(--accent);outline-offset:4px}
.ev-split b{position:absolute;left:50%;top:-2px;transform:translateX(-50%);padding:2px 8px;border-radius:999px;background:var(--ink-strong);color:var(--bg);font-size:11px;font-weight:600;white-space:nowrap}
.ev-why .an-row{--cols:minmax(120px,196px) minmax(0,1fr) 48px;min-height:36px}
.ev-why .an-row[data-end] strong{font-weight:600}
.ev-play .an-row{--cols:minmax(120px,1.25fr) minmax(0,1.3fr) auto;min-height:40px}
.ev-play .an-row output{min-width:104px;font-weight:500;color:var(--ink);white-space:nowrap}
.ev-play .an-row[data-clear=true] output{font-weight:650;color:var(--ink-strong)}
.ev-play .an-row[data-clear=false] .an-axis :is(i,b){opacity:.55}
.ev-play .an-axis q{position:absolute;top:50%;width:1px;height:8px;margin-top:-4px;background:color-mix(in srgb,var(--ink) 30%,transparent);quotes:none}
.ev-play .an-axis i{height:3px;margin-top:-1.5px}
.ev-play .an-axis b[data-mark=soft]{width:9px;height:9px;margin:-4.5px}
.ev-play [data-plain] :is(i,b:last-child){background:var(--an-a)!important}
.ev-tag{display:inline-block;margin-left:7px;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--an-a) 22%,var(--bg));color:var(--ink-strong);font-size:10.5px;font-weight:600;white-space:nowrap}
.ev-chip{height:32px;padding:0 14px;border:0;border-radius:999px;background:var(--an-tint);box-shadow:inset 0 0 0 1px var(--an-line);cursor:pointer;white-space:nowrap}
.ev-chip:hover{color:var(--ink-strong)}
.ev-who{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 28px}
.ev-who h4{margin:4px 0 2px;font-size:11px;font-weight:500;color:var(--muted)}
.ev-who .an-row{--cols:28px minmax(0,1fr) auto;column-gap:10px;min-height:46px}
.ev-who output{white-space:nowrap}.ev-who output small{font-weight:400}
.ev-min{position:relative;display:block;height:4px;margin-top:5px;border-radius:3px;background:color-mix(in srgb,var(--ink) 10%,transparent)}
.ev-min i{position:absolute;top:0;bottom:0;border-radius:3px;background:var(--an-plus)}.ev-min i[data-down=true]{background:var(--an-minus)}
.ev-min s{position:absolute;top:-2px;width:2px;height:8px;margin-left:-1px;border-radius:1px;background:var(--ink-strong)}
.an .an-key b{color:var(--ink-strong)}
.ev-slide{margin:4px 0 18px;padding-top:4px}
.ev-slide input[type=range]{appearance:none;-webkit-appearance:none;width:100%;height:32px;min-height:0;margin:0;padding:0!important;border:0!important;background:none!important;box-shadow:none!important;cursor:pointer;--rail:linear-gradient(90deg,var(--an-a) var(--v),color-mix(in srgb,var(--ink) 16%,transparent) var(--v))}
.ev-slide input::-webkit-slider-runnable-track{height:6px;border-radius:4px;background:var(--rail)}
.ev-slide input::-moz-range-track{height:6px;border-radius:4px;background:var(--rail)}
.ev-slide input::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;margin-top:-8px;border-radius:50%;background:var(--ink-strong);border:4px solid var(--bg);box-shadow:0 0 0 1.5px var(--ink-strong)}
.ev-slide input::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:var(--ink-strong);border:4px solid var(--bg);box-shadow:0 0 0 1.5px var(--ink-strong)}
.ev-slide input:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:8px}
.ev-slide>div{display:flex;justify-content:space-between;color:var(--muted);font-size:11.5px}
.ev-outs{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);margin:0 0 12px;border-block:1px solid var(--an-line)}
.ev-outs div{padding:10px 12px;border-left:1px solid var(--an-line)}.ev-outs div:first-child{border-left:0;padding-left:4px}
.ev-outs :is(dt,small){color:var(--muted);font-size:11.5px}
.ev-outs dd{margin:2px 0 0;font-size:20px;line-height:1.2;font-weight:600;letter-spacing:-.03em;color:var(--ink-strong)}
.ev-map{display:grid;grid-template-columns:minmax(0,1fr) 316px;gap:10px 32px;align-items:start}
.ev-map .an-points>a{width:26px;height:26px}
.ev-map .an-points .crest{width:20px;height:20px}
.ev-map .an-points>a[data-tone=me]{z-index:3}
.ev-map .an-points>[data-dot]{width:18px;height:18px}
.ev-map [data-dot]:after{content:"";width:7px;height:7px;border-radius:50%;background:var(--muted);opacity:.6}
.ev-map [data-dot]:hover:after{background:var(--ink-strong);opacity:1}
.ev-say{margin:0 0 8px;font-size:13px;color:var(--ink-strong);text-wrap:pretty}
.ev-top .an-row{--cols:22px minmax(0,1fr) auto 52px;min-height:44px}
@media(min-width:1000px){.ev-play{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:28px}}
@media(max-width:1100px){.ev-map{grid-template-columns:minmax(0,1fr)}}
@media(max-width:720px){
.ev-chip{width:100%;height:40px}
.ev-level .an-cols small{font-size:9.5px;letter-spacing:-.03em}.ev-level .an-cols .crest{width:17px;height:17px}
.ev-coaches span{padding:0 5px}
.ev-why .an-row{--cols:128px minmax(0,1fr) 44px;column-gap:8px}
.ev-play .an-row{--cols:minmax(0,1fr) auto;row-gap:0;padding-block:8px}
.ev-play .an-row .an-axis{grid-column:1/-1;grid-row:2;margin:0 6px;min-height:22px}
.ev-play .an-row output{grid-row:1;grid-column:2;min-width:0}
.ev-who{grid-template-columns:minmax(0,1fr)}
.ev-outs{grid-auto-flow:row;grid-template-columns:repeat(2,minmax(0,1fr))}
.ev-outs div:nth-child(3){border-left:0;padding-left:4px}.ev-outs div:nth-child(n+3){border-top:1px solid var(--an-line)}
}
`;
