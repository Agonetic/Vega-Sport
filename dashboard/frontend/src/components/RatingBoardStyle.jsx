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
.rb .rb-pager button,.rb button.rb-return,.rb button.rb-close{border:1px solid var(--line);background:var(--tint);color:var(--ink-strong);font-size:19px;border-radius:50%;width:30px;height:30px;display:grid;place-items:center;cursor:pointer;line-height:1}
.rb .rb-pager form{display:flex;align-items:center;gap:6px;white-space:nowrap}
.rb .rb-pager form input{width:5.5ch;min-height:0;height:28px;border:1px solid var(--line);border-radius:8px;color:var(--ink-strong);background:var(--tint);padding:0 2px;text-align:center;font:inherit}
.rb .rb-close svg{width:16px;height:16px}
.rb .rb-close:hover,.rb .rb-pager button:enabled:hover{background:var(--line)}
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

/* Power Ranking: the toolbar belongs to the table, independent from the selected profile. */
:root main.power-ranking-page{--pill-segment-h:26px;--pill-pad:12px;--pill-text:12px;--rb-control:32px}
:root main.power-ranking-page:has(>.power-tabs){padding-top:14px;margin-bottom:8px}
:root main.power-ranking-page>.power-tabs{display:flex;align-items:center;justify-content:center;gap:8px;margin:0 auto 10px}
:root main.power-ranking-page>.power-tabs>.power-bar{flex:none;width:fit-content}
@media(min-width:931px){
 /* Keep the footer at the viewport edge. Share only the remaining space between
    full results and the matching comparison table, never inflate a short search. */
 .page-presentation:has(>main.power-ranking-page>.rb),
 main.power-ranking-page:has(>.rb),
 .power-ranking-page>.rb{display:flex;flex-direction:column;flex:1 0 auto}
 .power-ranking-page .rb .rb-columns{flex:1 0 auto;align-items:stretch}
 .power-ranking-page .rb .rb-columns>.rb-panel,
 .power-ranking-page .rb .rb-detail,
 .power-ranking-page .rb .rb-detail>.rb-panel:nth-child(2){display:flex;flex-direction:column}
 .power-ranking-page .rb .power-ranking-table[data-full=true],
 .power-ranking-page .rb:has(.power-ranking-table[data-full=true]) .rb-detail>.rb-panel:nth-child(2):has(tbody tr:nth-child(3)),
 .power-ranking-page .rb .rb-detail>.rb-panel:nth-child(2)>.rb-small{flex:1 0 auto}
 .power-ranking-page .rb .rb-nav{min-height:42px}
}
:root .power-ranking-page :is(.power-bar,.rb-tools) .home-settings-segment{font-size:12px;gap:6px;padding:0 10px;min-height:0}
:root .power-ranking-page .rb .home-settings{padding:0;height:var(--rb-control)}
:root .power-ranking-page .rb .home-settings-segment{height:var(--rb-control)}
.power-ranking-page .rb .rb-columns{column-gap:22px}
.power-ranking-page .rb .rb-heading{min-height:48px;gap:8px;padding:7px 0}
.power-ranking-page .rb .rb-heading h2{font-size:14px;gap:8px}
.power-ranking-page .rb .rb-tools{justify-content:flex-start;gap:7px;flex-wrap:nowrap;flex:1}
.power-ranking-page .rb .rb-columns>.rb-panel>.rb-heading>h2{display:none}
.power-ranking-page .rb .rb-tools>.settings-picker{min-width:0;max-width:52%}
.power-ranking-page .rb .rb-tools .home-settings{max-width:100%}
.power-ranking-page .rb .rb-tools .rb-filter{height:var(--rb-control);flex:1 1 160px;max-width:192px;gap:6px;padding-inline:11px}
.power-ranking-page .rb .rb-tools .rb-filter input{font-size:12px;width:100%}
.power-ranking-page .rb .rb-tools .rb-filter .icon{width:14px;height:14px}
.power-ranking-page .rb .rb-count{font-size:11.5px}
.power-ranking-page .rb[data-expanded=false] .rb-columns{grid-template-columns:minmax(0,1fr)}
.power-ranking-page .rb .rb-gap{color:var(--muted)}
.power-ranking-page .rb .rb-total .rb-up{color:inherit}
.power-ranking-page .rb .rb-heading strong{font-weight:550;color:var(--ink-strong)}
.power-ranking-page .rb .rb-heading .rb-inline{color:var(--muted)}
.power-ranking-page .rb .rb-detail .rb-heading{min-height:40px}
.power-ranking-page .rb .rb-detail>.rb-panel:first-child .rb-heading{min-height:48px}
.power-ranking-page .rb .rb-detail>*+*{margin-top:8px}
.power-ranking-page .rb .rb-nav{padding:6px 0 10px;color:var(--muted)}
.power-ranking-page .rb .rb-banner{min-height:78px;border-radius:10px;padding:0 13px}
.power-ranking-page .rb .rb-banner .rb-profile{gap:10px}
.power-ranking-page .rb .rb-banner .rb-photo{width:69px;height:80px}
.power-ranking-page .rb .rb-banner .rb-bio strong{font-size:clamp(17px,1.3vw,20px)}
.power-ranking-page .rb .rb-bio small{font-size:11.5px;margin-top:4px}
.power-ranking-page .rb .rb-banner .rb-watermark{width:42%;right:9%;opacity:.065}
.power-ranking-page .rb-rating{display:grid;text-align:right;flex:none}
.power-ranking-page .rb-rating strong{font-size:22px;letter-spacing:-.03em;line-height:1.2;font-weight:600}
.power-ranking-page .rb-rating small{font-size:11px;color:var(--muted)}
.power-ranking-page .rb .rb-provisional{display:block;color:var(--muted);font-size:11px;margin-top:5px}
:root .power-ranking-page .rb .power-ranking-table :is(th,td):last-child{padding-right:10px}
.power-ranking-page .rb-elo-value{display:grid;grid-template-columns:clamp(32px,calc(5vw - 33px),58px) 5ch;align-items:center;gap:5px;justify-content:end}
.power-ranking-page .rb-elo-track{justify-self:end;width:100%;height:4px;background:var(--line);border-radius:3px}
.power-ranking-page .rb-elo-track i{display:block;height:100%;border-radius:inherit;background:var(--blue)}
.power-ranking-page .rb-context .rb-elo-track i{background:var(--mint)}
.power-ranking-page .rb-elo-track i[data-negative=true]{background:var(--rose);margin-left:auto}
.power-ranking-page .rb-elo-value>span:last-child{grid-column:2;justify-self:end}
:root .power-ranking-page .rb .power-ranking-table th:has(.hint){padding-right:10px}
.power-ranking-page .rb .rb-identity{min-width:0}
.power-ranking-page .rb .rb-identity small{display:none}
@media(max-width:1420px){
 .power-ranking-page .rb .rb-identity small{display:block;color:var(--muted);font-size:10px;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
}
.power-ranking-page .rb .rb-score-value{display:flex;align-items:center;justify-content:flex-end;gap:9px;font-weight:600;letter-spacing:-.01em}
.power-ranking-page .rb .rb-score-track{width:clamp(44px,4.5vw,90px);height:4px;border-radius:2px;background:var(--line)}
.power-ranking-page .rb .rb-score-track i{display:block;height:100%;border-radius:inherit;background:var(--blue)}
.power-ranking-page .rb .power-ranking-table :is(.rb-own,.rb-context) .rb-up{color:var(--ink-strong)}
.power-ranking-page .rb .rb-analysis{font-size:12px}
.power-ranking-page .rb .rb-analysis h3{flex-wrap:wrap;margin:0;min-height:36px;font-size:12px;font-weight:550;display:flex;align-items:center;justify-content:space-between;column-gap:6px}
.power-ranking-page .rb .rb-analysis small{font-size:11px;font-weight:400;color:var(--muted)}
.power-ranking-page .rb .rb-analysis h3 small{white-space:nowrap;flex:none}
.power-ranking-page .rb .rb-analysis h3 small>span{margin-left:6px;font-weight:600;font-size:12px}
.rb-analysis section+section{margin-top:8px;border-top:1px solid var(--line)}
.rb-axis{display:grid;grid-template-columns:minmax(106px,26%) minmax(0,1fr) 60px;gap:8px;align-items:center;min-height:23px}
.rb-axis>span:last-child{text-align:right;font-size:11px;color:var(--muted)}
.rb-axis>span:last-child>span{font-size:12px;font-weight:500}
.rb .rb-axis .rb-up{color:var(--blue)}
.rb-axis .rb-scale{position:relative;background:var(--tint);height:6px;border-radius:2px}
.rb-axis .rb-scale:after{content:"";position:absolute;inset:-3px auto -3px 50%;width:1px;background:var(--muted)}
.rb-axis .rb-scale i{position:absolute;height:100%;border-radius:0 2px 2px 0;background:var(--blue)}
.rb-axis .rb-scale i[data-negative=true]{border-radius:2px 0 0 2px;background:var(--rose)}
.rb-keeper dl{margin:0}
.rb-keeper dl>div{display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--line);height:36px}
.rb-keeper dd{margin:0;font-weight:550}
.rb-trend{position:relative;height:77px;color:var(--blue)}
.rb-trend svg{display:block;width:100%;height:54px;stroke:currentColor;stroke-width:1.6}
.rb-trend>div{position:absolute;inset-block:0;display:grid;align-items:end;justify-items:center;transform:translateX(-50%);white-space:nowrap}
.rb-trend span{position:absolute;font-size:11px;color:var(--ink-strong);font-weight:500;line-height:1;transform:translateY(-18px)}
.rb-trend span:after{content:"";position:absolute;height:6px;width:6px;top:15px;left:calc(50% - 3px);background:var(--blue);border-radius:50%;box-shadow:0 0 0 2px var(--bg)}
@media(min-width:931px){
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table{
    width:100%;table-layout:fixed;
    --club-width:16%;--elo-width:11.5%;--score-width:11%;
 }
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th{white-space:normal;overflow-wrap:anywhere;line-height:1.2}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-left{width:var(--club-width)}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-role{width:13%}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-position{width:10%}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-minutes{width:7%}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th:is(.rb-own,.rb-context){width:var(--elo-width)}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-score-head{width:var(--score-width)}
 .power-ranking-page .rb .power-ranking-table .rb-role{white-space:normal;overflow-wrap:anywhere}
 .power-ranking-page .rb .power-ranking-table .rb-name{max-width:none}
 .power-ranking-page .rb .power-ranking-table .rb-number{width:auto;min-width:2em}
 .power-ranking-page .rb .power-ranking-table .rb-pick{gap:6px}
}
@media(min-width:931px) and (max-width:1420px){
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table{--club-width:19%;--elo-width:13.5%;--score-width:12%}
 .power-ranking-page .rb .power-ranking-table .rb-role{display:none}
}
@media(max-width:1250px) and (min-width:931px){
 .power-ranking-page .rb .rb-columns{column-gap:16px;grid-template-columns:minmax(0,1fr) minmax(328px,34%)}
 .power-ranking-page .rb .rb-score-track,.power-ranking-page .rb-elo-track{display:none}
 .power-ranking-page .rb-elo-value{display:block}
 .power-ranking-page .rb .power-ranking-table th{white-space:normal;overflow-wrap:anywhere}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table{--club-width:21%;--elo-width:12%;--score-width:14%}
}
@media(min-width:931px){
 :root .power-ranking-page .rb[data-kind=players][data-expanded=false] .power-ranking-table{
    --club-width:14%;--elo-width:10%;--score-width:8.5%;
 }
 :root .power-ranking-page .rb[data-expanded=false] .power-ranking-table th.rb-role{width:10%}
 :root .power-ranking-page .rb[data-expanded=false] .power-ranking-table th.rb-position{width:8%}
 :root .power-ranking-page .rb[data-expanded=false] .power-ranking-table th.rb-minutes{width:5.5%}
 :root .power-ranking-page .rb[data-expanded=false] .power-ranking-table th.rb-total{width:6%}
 :root .power-ranking-page .rb[data-expanded=false] .power-ranking-table th.rb-gap{width:8.5%}
 .power-ranking-page .rb[data-expanded=false] .power-ranking-table :is(.rb-role,.rb-position){display:table-cell}
 .power-ranking-page .rb[data-expanded=false] .power-ranking-table .rb-identity small{display:none}
 .power-ranking-page .rb[data-expanded=false] .power-ranking-table .rb-score{padding-right:10px}
 .power-ranking-page .rb .power-ranking-table .rb-role{text-align:left}
 .power-ranking-page .rb[data-expanded=false] .power-ranking-table .rb-identity .rb-name{white-space:normal;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
 .power-ranking-page .rb[data-expanded=false] .rb-elo-value{display:grid;grid-template-columns:minmax(18px,78px) 5ch}
 .power-ranking-page .rb[data-expanded=false] .rb-elo-track{display:block}
}
@media (min-width:1450px){
 .power-ranking-page .rb .rb-table{font-size:13px}
 .power-ranking-page .rb .rb-table th{font-size:11.5px}
}
@media(min-width:931px) and (max-height:860px){
 .power-ranking-page .rb[data-kind=players] .rb-detail .rb-small tbody tr:nth-child(n+4){display:none}
}
@media(min-width:931px){
 .power-ranking-page .rb .power-ranking-table .rb-portrait .crest{display:none}
}
@media(max-width:930px){
 :root main.power-ranking-page{--rb-control:36px;--pill-segment-h:30px}
 .power-ranking-page .rb .rb-tools{flex-basis:100%;order:-1}
 :root:lang(de) .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-position{width:max(18%,70px)}
 :root:lang(nl) .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-position{width:max(18%,62px)}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table td{height:40px}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-score-head{width:23%}
 :root .power-ranking-page .rb[data-kind=players] .power-ranking-table th.rb-position{width:18%}
 .power-ranking-page .rb[data-kind=players] .rb-pager{padding:7px 0}
 .power-ranking-page .rb[data-kind=players] .rb-columns>.rb-panel>.rb-heading{min-height:44px}
 .power-ranking-page .rb .rb-pager form input{font-size:16px;height:34px;width:50px}
 .power-ranking-page .rb button.rb-close{height:36px;width:36px}
 body:has(dialog#player-ranking-detail[open]){overflow:hidden}
 .power-ranking-page dialog.rb-detail{position:fixed;inset:0 0 0 auto;margin:0;padding:0 14px max(10px,env(safe-area-inset-bottom));border:0;width:min(100%,460px);max-width:100%;height:100dvh;max-height:none;overflow-y:auto;overscroll-behavior:contain;color:inherit;background:var(--bg)}
 .power-ranking-page dialog.rb-detail::backdrop{background:rgba(0,0,0,.4)}
 .power-ranking-page dialog.rb-detail>.rb-panel:first-child{border-top:none}
 .power-ranking-page dialog.rb-detail>.rb-panel:first-child>.rb-heading{position:sticky;top:0;z-index:2;background:var(--bg);flex-wrap:nowrap}
 .power-ranking-page dialog.rb-detail .rb-heading>.rb-inline{text-align:right}
 .power-ranking-page dialog.rb-detail .rb-close{flex:none}
 .power-ranking-page dialog.rb-detail .rb-banner .rb-photo{width:58px;height:72px}
 .power-ranking-page dialog.rb-detail .rb-banner .rb-bio strong{font-size:16px}
 .power-ranking-page dialog.rb-detail .rb-rating strong{font-size:20px}
 .power-ranking-page .rb .rb-columns>.rb-panel>.rb-heading{padding:7px 0 4px;gap:2px 8px}
 .power-ranking-page .rb .rb-columns>.rb-panel{border-top:0}
 .power-ranking-page .rb .rb-detail>.rb-panel:first-child{scroll-margin-top:60px}
 .power-ranking-page .rb .rb-columns>.rb-panel>.rb-phone{margin:2px 0 8px}
 .power-ranking-page .rb .rb-phone .rb-banner{min-height:54px;padding-inline:9px}
 .power-ranking-page .rb .rb-phone .rb-photo{width:45px;height:54px}
 .power-ranking-page .rb .rb-phone .rb-big{width:33px;height:33px}
 .power-ranking-page .rb .rb-phone .rb-bio strong{font-size:15px}
 .power-ranking-page .rb .rb-phone .rb-bio small{font-size:11px;margin-top:1px}
 .power-ranking-page .rb .rb-phone .rb-rating strong{font-size:18px}
 .power-ranking-page .rb .rb-phone .rb-rating small{font-size:10px}
 .power-ranking-page .rb .rb-facts{margin:9px 0}
 .power-ranking-page .rb .rb-facts dd{font-size:17px}
 .power-ranking-page .rb .rb-facts .rb-inline{gap:2px;flex-wrap:wrap}
 .power-ranking-page .rb .rb-context-club{display:grid;place-items:center;min-width:28px;min-height:28px;margin-block:-4px}
 .power-ranking-page .rb .rb-context-club .crest{width:17px;height:17px}
 .power-ranking-page .rb .rb-detail .rb-facts dt{font-size:11px}
 .power-ranking-page .rb .rb-tools .rb-filter{max-width:250px}
 .power-ranking-page .rb .rb-tools .rb-filter input{font-size:16px}
 .power-ranking-page .rb .rb-score-track{display:none}
 :root main.power-ranking-page>.power-tabs{margin-bottom:2px}
}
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
 :root .power-ranking-page .rb .power-ranking-table tr>.rb-score-head{width:26%}
 :root .power-ranking-page .rb .power-ranking-table tr>.rb-position{width:24%}
 :root .power-ranking-page .rb .power-ranking-table tr>.rb-club-elo{width:18%}
 :root .power-ranking-page .rb .power-ranking-table tr>.rb-minutes{width:18%}
 .rb .power-ranking-table .rb-pick{min-width:0}
 .rb .power-ranking-table .rb-pick .rb-name{max-width:none}
 .rb .power-ranking-table .rb-pick .rb-number{width:auto;min-width:1.55em}
 .rb .power-ranking-table th{white-space:normal}
 .power-ranking-page .rb .rb-tools input{width:100%}
 .power-ranking-page .rb .rb-tools input::placeholder{font-size:12px}
 .power-ranking-page .rb .rb-tools input:placeholder-shown::-webkit-search-cancel-button{display:none}
}
@media(max-width:640px){
 :root main.power-ranking-page>.power-tabs{gap:6px;flex-wrap:wrap}
 :root main.power-ranking-page>.power-tabs .segmented-control{width:auto;flex:1 0 auto}
 :root main.power-ranking-page>.power-tabs .segmented-control button{padding-inline:4px;font-size:12px}
 :root main.power-ranking-page>.power-tabs .power-bar button.home-settings-segment{padding-inline:7px;gap:4px}
 .power-ranking-page .rb .rb-heading{min-height:46px}
 .power-ranking-page .rb .rb-heading h2{font-size:13px;gap:6px}
 .power-ranking-page .rb .rb-tools{flex-wrap:nowrap}
 .power-ranking-page .rb .rb-tools .rb-filter{padding-inline:10px;gap:6px}
 .power-ranking-page .rb .rb-tools .settings-picker .home-settings-segment{max-width:100%;font-size:12px}
 .power-ranking-page .rb .rb-analysis h3{font-size:11.5px}
 .power-ranking-page .rb .rb-axis{font-size:11.5px;grid-template-columns:94px minmax(0,1fr) 58px;gap:5px}
 .power-ranking-page .rb .rb-history h3 small{font-size:10px}
 .power-ranking-page .rb .rb-tools .rb-filter{max-width:none}
}
@media(max-width:370px){
 .power-ranking-page .rb .rb-pager{gap:4px;font-size:11px}
 .power-ranking-page .rb .rb-history h3{flex-wrap:wrap}
 .power-ranking-page .rb .rb-banner .rb-photo{width:49px;height:62px}
 .power-ranking-page .rb .rb-tools .rb-filter{padding-inline:7px;gap:4px;flex-basis:128px}
 :root main.power-ranking-page .rb .rb-tools .home-settings-segment{padding-inline:7px;gap:4px}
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
