// The scene beside the sign-in form (docs/COMPTES_SITE.md, section 13), loaded with the page's own code.
export const sceneStyles = `
.scene{--a:var(--home);--b:var(--away);position:absolute;inset:0;display:flex;flex-direction:column;animation:scene-in 0.4s cubic-bezier(0.2,0.8,0.2,1)}
.scene [data-side="0"]{--c:var(--a)}
.scene [data-side="1"]{--c:var(--b)}
.scene .crest{width:20px;height:20px}
.scene-score{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:clamp(16px,2.4vw,34px);margin-top:clamp(84px,15vh,150px);padding:0 34px}
.scene-score>span{display:grid;justify-items:center;gap:12px;color:var(--ink-strong);font-size:17px;font-weight:600;letter-spacing:-0.02em;text-align:center}
.scene-score .crest{width:clamp(58px,6.2vw,84px);height:clamp(58px,6.2vw,84px)}
.scene-score strong{display:flex;color:var(--ink-strong);font-size:clamp(76px,9vw,126px);font-weight:600;line-height:0.95;letter-spacing:-0.07em}
.scene-score b{font-weight:inherit}
.scene-score b + b::before{content:"–";color:var(--ink-strong)}
.scene-score b[data-hit]{animation:scene-hit 0.7s cubic-bezier(0.2,1.4,0.4,1)}
.scene-score time{display:block;margin-top:10px;color:var(--muted);font-size:15px;font-weight:600;text-align:center}
.scene-plot{position:relative;flex:1;min-height:0;margin-top:14px}
.scene-plot svg{position:absolute;inset:0;overflow:visible}
.scene-line{fill:none;stroke:var(--c);stroke-width:3;stroke-linejoin:round}
.scene-under{fill:var(--c);opacity:0.1}
.scene-goal{stroke:var(--c);opacity:0.35}
.scene-scorer,.scene-chance{position:absolute;pointer-events:none}
.scene-scorer{transform:translate(-50%,-50%)}
.scene-scorer>*{display:block;width:38px;height:38px;overflow:hidden;border-radius:50%;background:var(--surface);box-shadow:0 0 0 2.5px var(--c);animation:scene-pop 0.4s cubic-bezier(0.2,1.5,0.4,1)}
.scene-chance{transform:translate(28px,-50%);font-size:12.5px;font-weight:500;line-height:1.15;white-space:nowrap}
.scene-chance b{display:block;color:var(--c);font-size:26px;font-weight:650;letter-spacing:-0.04em}
.scene-reel{display:flex;gap:8px;padding:14px 22px 20px}
.scene-reel button{display:flex;align-items:center;gap:7px;height:42px;padding:0 13px;border-radius:21px;background:var(--veil);color:var(--muted);font-weight:600}
.scene-reel :is(button:hover,[aria-pressed="true"]){color:var(--ink-strong)}
.scene-reel [aria-pressed="true"]{box-shadow:inset 0 0 0 1px var(--ring)}
.scene-reel .scene-pause{justify-content:center;width:42px;margin-left:auto;padding:0}
.scene-clubs{padding:94px 34px 0}
.scene-clubs h2{font-size:clamp(30px,3.3vw,44px)}
.scene-search{position:relative;flex:none;max-width:340px;margin:18px 0 16px}
.scene-search svg{position:absolute;top:14px;left:15px;color:var(--muted)}
.signin .scene-search input:not([type="checkbox"]){width:100%;height:44px;padding:0 16px 0 42px;border:0;border-radius:22px;background-color:var(--veil);color:var(--ink-strong);font-size:14px;transition:background-color .16s ease}
.signin .scene-search input:not([type="checkbox"]):focus-visible{outline:2px solid transparent;background-color:var(--veil-strong)}
.scene-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-content:start;gap:8px;margin:0 -4px;padding:2px 4px 26px;overflow:auto;scrollbar-width:none}
.scene-grid button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:11px;height:clamp(94px,14.2vh,128px);padding:0 6px;border-radius:16px;background:var(--veil);color:var(--ink-strong);font-size:12.5px;font-weight:500;line-height:1.2}
.scene-grid button:hover{background:color-mix(in srgb,var(--ink) 12%,transparent)}
.scene-grid .crest{width:42px;height:42px}
.scene-club{gap:20px;padding:92px 34px 24px}
.scene .scene-mark{position:absolute;top:-50px;right:-70px;z-index:-1;width:420px;height:420px;opacity:0.09}
.scene-club header{display:flex;align-items:center;gap:18px}
.scene-club header .crest{flex:none;width:72px;height:72px}
.scene-club h2{font-size:clamp(28px,3vw,42px)}
.scene-club header p{margin-top:5px;font-size:14px}
.scene-club header button{flex:none;height:38px;margin-left:auto;padding:0 15px;border-radius:19px;background:color-mix(in srgb,var(--ink) 9%,var(--surface));color:var(--ink-strong);font-weight:600}
.scene-club dl{display:grid;grid-auto-columns:minmax(0,1fr);grid-auto-flow:column;border-block:1px solid var(--ring)}
.scene-club dl div{display:flex;flex-direction:column-reverse;justify-content:flex-end;padding:13px 18px}
.scene-club dl div + div{border-left:1px solid var(--ring)}
.scene-club dl div:first-child{padding-left:2px}
.scene-club dt{color:var(--muted)}
.scene-club dd{color:var(--ink-strong);font-size:30px;font-weight:600;line-height:1.15;letter-spacing:-0.045em}
.scene-places{display:flex;flex:0 1 270px;flex-direction:column;min-height:90px}
.scene-places ol{display:grid;flex:1;grid-auto-columns:minmax(0,1fr);grid-auto-flow:column;gap:3px;min-height:0}
.scene-places li{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:5px;height:100%;color:var(--muted);font-size:11px}
.scene-places i{width:100%;min-height:2px;border-radius:4px 4px 0 0;background:var(--a)}
.scene-places :is(b,[data-now] span){color:var(--ink-strong);font-weight:650}
.scene-next>div{display:grid;grid-template-columns:58px minmax(0,1fr) 104px 40px;align-items:center;gap:12px;min-height:42px;border-top:1px solid var(--ring);color:var(--ink-strong);font-weight:500}
.scene-next :is(time,small){color:var(--muted);font-size:inherit;font-weight:400}
.scene-next span{display:flex;align-items:center;gap:9px;min-width:0}
.scene-next .scene-bar{gap:2px}
.scene-bar i{height:8px;border-radius:3px;background:color-mix(in srgb,var(--muted) 42%,transparent)}
.scene-bar i:first-child{background:var(--a)}
.scene-next b{font-weight:650;text-align:right}
@keyframes scene-in{from{opacity:0;translate:0 10px}}
@keyframes scene-hit{0%{scale:0.6;color:var(--c)}
40%{scale:1.16;color:var(--c)}}
@keyframes scene-pop{from{scale:0}}
@media (prefers-reduced-motion:reduce){.scene,.scene *{animation:none !important}}
@media (max-width:1080px){.scene-grid{grid-template-columns:repeat(4,minmax(0,1fr))}
.scene-reel button{padding:0 9px}}
@media (max-width:820px){.scene{position:static}
.scene-score{gap:14px;margin-top:58px;padding:0 20px}
.scene-score>span{display:flex;align-items:center;justify-content:flex-end;gap:9px;font-size:14px}
.scene-score>span:last-child{flex-direction:row-reverse}
.scene-score .crest{width:30px;height:30px}
.scene-score strong{font-size:44px}
.scene-score time{margin-top:0;font-size:12px}
.scene-plot{flex:none;height:112px;margin:4px 0 10px}
.scene-line{stroke-width:2.25}
.scene-scorer>*{width:26px;height:26px;box-shadow:0 0 0 2px var(--c)}
.scene-chance{transform:translate(19px,-50%)}
.scene-chance b{font-size:16px}
.scene-reel button:not(.scene-pause),.scene-chance span,.scene-search,.scene-places,.scene-next{display:none}
.scene-reel{position:absolute;right:6px;bottom:6px;padding:0}
.scene-reel .scene-pause{background:none}
.scene-clubs{padding:62px 0 14px}
.scene-clubs h2{padding:0 20px;font-size:22px}
.scene-grid{display:flex;margin:0;padding:14px 20px 4px}
.scene-grid button{flex:none;width:78px;height:84px;gap:8px;padding:0 4px;font-size:11.5px}
.scene-grid .crest{width:34px;height:34px}
.scene-club{gap:12px;padding:62px 20px 14px}
.scene-club header{gap:12px}
.scene-club header .crest{width:42px;height:42px}
.scene-club h2{font-size:22px}
.scene-club header p{margin-top:2px;font-size:12.5px}
.scene .scene-mark{top:-20px;width:230px;height:230px}
.scene-club dl div{padding:9px 10px}
.scene-club dd{font-size:21px}
.scene-club dt{font-size:11.5px}}
@media (max-width:350px){.scene-score>span{font-size:12.5px}}
`;
