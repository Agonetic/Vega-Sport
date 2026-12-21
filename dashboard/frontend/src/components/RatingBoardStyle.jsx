"use client";
import React from "react";
export default function BoardStyle() {
  return (
    <style href="vega-rating-board" precedence="rating">
      {styles}
    </style>
  );
}
const styles = `
.rb {--blue:light-dark(#276aba,#8bbdff);--mint:light-dark(#08795a,#70d8b2);--rose:light-dark(#ac3831,#ff8b82);--line:color-mix(in srgb,var(--ink) 13%,transparent);--tint:color-mix(in srgb,var(--ink) 5%,transparent);color:var(--ink-strong);font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums;min-width:0}
.rb .rb-columns{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(345px,1fr);gap:20px 28px;align-items:start}
.rb .rb-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 26px;align-items:start}
.rb>*+*{margin-top:20px}
.rb .rb-panel{min-width:0;border-top:1px solid var(--line);scroll-margin-top:100px}
.rb .rb-panel:focus:not(:focus-visible){outline:none}
.rb .rb-heading,.rb .rb-tools,.rb .rb-pager,.rb .rb-nav,.rb .rb-pick,.rb .rb-inline,.rb .rb-banner,.rb .rb-profile,.rb .rb-bio small{display:flex;align-items:center;gap:8px;min-width:0}
.rb .rb-heading,.rb .rb-tools,.rb .rb-nav{justify-content:space-between}
.rb .rb-heading{min-height:53px;padding:6px 0;color:var(--muted);flex-wrap:wrap}
.rb .rb-heading h2{display:flex;align-items:center;gap:10px;font-size:15px;line-height:1.25;font-weight:550;letter-spacing:-.02em;color:var(--ink-strong);margin:0}
.rb .rb-heading h2:before{content:"";width:6px;height:6px;border-radius:50%;background:var(--blue)}
.rb .rb-panel[data-rb-accent="true"]>.rb-heading h2:before{background:var(--mint)}
.rb .rb-table{width:100%;text-align:right;font-size:12px;border-collapse:collapse;line-height:1.25;table-layout:auto;background:transparent;white-space:nowrap;color:inherit}
.rb .rb-table :is(td,th){border:0;border-bottom:1px solid var(--line);padding:0 6px;font-size:inherit;text-align:right;font-weight:400;height:42px}
.rb .rb-table th{color:var(--muted);background:var(--tint);font-size:11px;height:32px}
.rb .rb-table :is(th,td):first-child,.rb .rb-table .rb-left{text-align:left}
.rb .rb-table tbody tr:is([data-selected="true"],:has([aria-pressed=true])){background:color-mix(in srgb,var(--blue) 10%,transparent);box-shadow:inset 2px 0 var(--blue)}
.rb .rb-table tr[data-selected],.rb button.rb-pick{cursor:pointer}
.rb .rb-table tr[data-selected]:hover{background-color:var(--tint)}
.rb .rb-table.rb-small td{height:36px}
.rb .rb-up{color:var(--mint)}.rb .rb-down{color:var(--rose)}.rb .rb-score{color:var(--blue);font-weight:550}
.rb button.rb-pick{border:0;background:none;color:inherit;font:inherit;width:100%;padding:0;text-align:left;min-height:34px}
.rb .rb-name{display:block;min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;font-weight:500;max-width:clamp(125px,12vw,300px)}
.rb .rb-number{width:2.2em;flex:none;color:var(--muted);font-size:11px}
.rb .rb-table .crest,.rb .rb-bio .crest{flex:none;width:20px;height:20px;object-fit:contain}
.rb .rb-table .player-avatar{flex:none;width:28px;height:28px;object-fit:cover}
.rb .rb-pager{justify-content:flex-end;color:var(--muted);padding:10px 0;font-size:12px}
.rb .rb-pager span{margin-right:auto}
.rb .rb-pager button,.rb button.rb-return{border:1px solid var(--line);background:var(--tint);color:var(--ink-strong);font-size:19px;border-radius:50%;width:30px;height:30px;display:grid;place-items:center;cursor:pointer;line-height:1}
.rb .rb-pager button:disabled{opacity:.42;cursor:default}
.rb .rb-hero,.rb .rb-banner{isolation:isolate;position:relative;overflow:hidden;border-radius:13px;background:linear-gradient(110deg,light-dark(#dce9f7,#233955),var(--surface) 85%);box-shadow:inset 0 0 0 1px var(--veil-line)}
.rb .rb-banner{padding:0 16px;justify-content:space-between;min-height:92px}
.rb .rb-banner[data-medal="1"]{background:linear-gradient(110deg,light-dark(#f5ebd7,#48341d),var(--surface) 84%)}
.rb .rb-profile{align-self:stretch;gap:15px;flex:1}
.rb .rb-banner .rb-watermark{position:absolute;z-index:-1;right:0;width:58%;height:auto;max-height:none;opacity:.10;transform:rotate(-12deg);pointer-events:none}
.rb .rb-banner .rb-big{width:50px;height:50px;flex:none}
.rb .rb-banner .rb-photo{width:clamp(80px,7vw,114px);height:clamp(95px,8.5vw,135px);align-self:flex-end;flex:none;border-radius:0;object-fit:cover;object-position:center top;background:none}
.rb .rb-bio{min-width:0;overflow-wrap:anywhere;line-height:1.2}
.rb .rb-bio strong{font-size:clamp(18px,1.5vw,24px);letter-spacing:-.035em;font-weight:600}
.rb .rb-bio small{margin-top:6px;color:var(--muted);font-size:12px;gap:6px}
.rb .rb-facts{margin:14px 0 18px;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:10px}
.rb .rb-facts>div+div{padding-left:12px;border-left:1px solid var(--line)}
.rb .rb-facts dt{color:var(--muted);font-size:12px}
.rb .rb-facts dd{margin:2px 0 0;font-size:clamp(19px,1.65vw,24px);font-weight:550;letter-spacing:-.025em}
.rb .rb-nav{padding:14px 0;gap:12px;flex-wrap:wrap}
.rb a{color:inherit;text-decoration:none}
.rb a:hover,.rb .rb-pick:hover .rb-name{text-decoration:underline}
.rb a.rb-profile:hover{text-decoration:none}.rb a.rb-profile:hover strong{text-decoration:underline}
.rb .rb-filter{max-width:min(42%,240px);min-width:0}
.rb .rb-filter input{min-width:0}
.rb .rb-tools{flex-wrap:wrap}
.rb .rb-detail{min-width:0}
.rb .rb-detail>*+*{margin-top:12px}
.rb .rb-sub{color:var(--muted);font-size:11px;font-weight:400;display:block}
.rb .rb-panel .rb-pills{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.rb .rb-pills button{border:0;border-radius:30px;padding:6px 10px;background:var(--tint);color:inherit;font:inherit;cursor:pointer}
.rb .rb-pills button[aria-pressed=true]{color:light-dark(white,#111);background:var(--ink-strong)}
.power-ranking-page .rb .rb-pick{color:var(--ink-strong)}
.power-ranking-page .rb .rb-portrait{position:relative;display:flex;flex:none;margin-right:2px}
.power-ranking-page .rb .rb-portrait .crest{position:absolute;right:-3px;bottom:-1px;width:12px;height:12px;background:var(--surface);border-radius:50%}
@media(min-width:761px){
 :root main.power-ranking-page{display:grid;grid-template-columns:minmax(0,1fr) auto;align-content:start;column-gap:18px}
 :root main.power-ranking-page>:not(.power-tabs,.page-heading){grid-column:1/-1;min-width:0}
 :root main.power-ranking-page>.page-heading{justify-content:flex-start;align-items:center}
 :root main.power-ranking-page>.page-heading>.heading-actions{margin-left:0}
 :root main.power-ranking-page>.power-tabs{margin:4px 0 18px;align-self:center}
}
:root .power-ranking-page .rb .power-ranking-table thead th:last-child{padding-right:10px}
:root .power-ranking-page .rb .power-ranking-table tbody td:last-child{padding-right:10px}
.power-ranking-page .rb>.rb-columns,.power-ranking-page .rb>.rb-phone{margin-top:12px}
.power-ranking-page .rb-tools>.settings-picker,.power-ranking-page .rb-tools>.home-settings{max-width:49%;min-width:0}
.power-ranking-page .rb-tools>.rb-filter{flex:1;max-width:240px}
.power-ranking-page .rb .rb-phone .rb-banner>strong{font-size:20px;letter-spacing:-.03em}
.rb .rb-balance{display:grid;gap:12px;margin:15px 0 20px}
.rb .rb-balance>div{display:grid;grid-template-columns:34px minmax(0,1fr) 125px minmax(0,1fr) 34px;gap:6px;align-items:center;text-align:center}
.rb .rb-balance span{color:var(--muted);font-size:11.5px}
.rb .rb-balance b{font-weight:500;text-align:left}
.rb .rb-balance b:last-child{text-align:right}
.rb .rb-balance meter{width:100%;height:4px;appearance:none;border:0;border-radius:4px;background:var(--line);--fill:light-dark(#a36814,#edbf78)}
.rb .rb-balance meter:first-of-type{transform:scaleX(-1);--fill:var(--blue)}
.rb .rb-balance meter::-webkit-meter-bar{background:transparent;height:4px;border:0}
.rb .rb-balance meter::-webkit-meter-optimum-value{background:var(--fill);border-radius:4px}
.rb .rb-balance meter::-moz-meter-bar{background:var(--fill);border-radius:4px}
@media(max-width:1140px) and (min-width:931px){.rb .power-ranking-table .rb-position{display:none}}
@media(max-width:930px){
 .power-ranking-page .rb .power-ranking-table{table-layout:fixed;width:100%}
 :root .power-ranking-page .rb .power-ranking-table tr>:last-child{width:26%}
 :root .power-ranking-page .rb .power-ranking-table tr>.rb-position{width:24%}
 :root .power-ranking-page .rb .power-ranking-table tr:has(.rb-country)>:nth-child(5){width:18%}
 :root .power-ranking-page .rb .power-ranking-table tr>.rb-minutes{width:18%}
 .rb .power-ranking-table .rb-pick{min-width:0}
 .rb .power-ranking-table .rb-pick .rb-name{max-width:none}
 .rb .power-ranking-table .rb-pick .rb-number{width:auto;min-width:1.55em}
 .rb .power-ranking-table th{white-space:normal}
 .power-ranking-page .rb .rb-heading .rb-ranges button{font-size:12px;min-height:32px;height:32px;padding:0 10px}
 .power-ranking-page .rb .rb-tools input{width:100%}
 .power-ranking-page .rb .rb-tools input::placeholder{font-size:12px}
 .power-ranking-page .rb .rb-tools input:placeholder-shown::-webkit-search-cancel-button{display:none}
}
@media(max-width:640px){
 :root .power-ranking-page>.page-heading{display:grid;grid-template-columns:1fr auto;align-items:center;gap:10px;margin-bottom:12px}
 :root .power-ranking-page>.page-heading>.heading-actions{display:contents}
 :root .power-ranking-page>.page-heading .power-bar{justify-self:end;width:auto}
 .power-ranking-page .rb .rb-heading{min-height:46px}
 .power-ranking-page .rb .rb-heading h2{font-size:13px;gap:6px}
 .power-ranking-page .rb .rb-tools{flex-wrap:nowrap}
 .power-ranking-page .rb .rb-tools .rb-filter{padding-inline:10px;gap:6px}
 .power-ranking-page .rb .rb-tools .settings-picker button{max-width:100%;font-size:12px}
}
@media(max-width:370px){
 .power-ranking-page .rb .rb-heading .rb-inline>span{display:none}
 .power-ranking-page .rb .rb-tools .rb-filter{padding-inline:7px;gap:4px}
 .power-ranking-page .rb .rb-tools .rb-filter input::placeholder{font-size:11px}
 .power-ranking-page .rb .rb-balance>div{grid-template-columns:27px 1fr 106px 1fr 27px;gap:4px}
 .power-ranking-page .rb .rb-balance span{font-size:10px}
}
 :root .power-ranking-page .rb .power-ranking-table :is(td,th){height:42px;padding-inline:5px;width:auto}
:root .power-ranking-page .rb .power-ranking-table th{height:32px}
@media(max-width:400px){:root .power-ranking-page .rb .power-ranking-table :is(td,th){padding-inline:3px}.rb .power-ranking-table .rb-name{max-width:27vw}.rb .power-ranking-table .rb-number{width:1.75em}}
@media(max-width:355px){.rb .power-ranking-table .rb-country{display:none}}
.rb .rb-return svg{transform:rotate(180deg);width:16px;height:16px}
@media(min-width:931px){.rb button.rb-return,.rb .rb-phone{display:none}}
@media(max-width:1140px){.rb .rb-extra{display:none}}
@media(max-width:930px){.rb .rb-columns,.rb .rb-pair{grid-template-columns:minmax(0,1fr);gap:16px}.rb .rb-wide{display:none}.rb .rb-name{max-width:40vw}.rb .rb-banner .rb-photo{width:90px;height:100px}}
@media(max-width:600px){.rb .rb-table{font-size:11.5px}.rb .rb-table :is(td,th){padding:0 4px}.rb .rb-table th{font-size:10px}.rb .rb-table .player-avatar{width:23px;height:23px}.rb .rb-table .crest{width:17px;height:17px}.rb .rb-pick,.rb .rb-inline{gap:5px}.rb .rb-number{font-size:10px}.rb .rb-name{max-width:30vw}.rb .rb-pager button{width:34px;height:34px}.rb .rb-facts{gap:6px}.rb .rb-facts>div+div{padding-left:8px}.rb .rb-facts dt{font-size:11px}.rb .rb-filter{max-width:48%}.rb .rb-banner{padding:0 10px}.rb .rb-profile{gap:9px}.rb .rb-banner .rb-photo{width:76px;height:90px}.rb .rb-bio small{font-size:11px}.rb .rb-heading h2{font-size:14px}.rb .rb-heading{min-height:47px}}
`;
