import BoardStyle from "../components/RatingBoardStyle.jsx";
import Page from "../views/NationsPage.jsx";

export default function NationsDirectoryPage() {
  return (
    <>
      <BoardStyle />
      <style href="vega-nations-directory" precedence="rating">
        {styles}
      </style>
      <Page />
    </>
  );
}

const styles = `
:root .nations-index-page {--pill-segment-h:26px;--pill-pad:12px;--pill-text:12px;padding-top:14px;margin-bottom:8px}
:root .nations-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 10px}
:root .nations-toolbar .nations-heading-bar{order:2;min-width:0;width:auto;height:34px}
:root .nations-toolbar .nations-search,:root .nations-toolbar .nations-heading-bar .settings-picker{height:34px}
:root .nations-toolbar .nations-search input,:root .nations-toolbar .home-settings-segment{min-width:0;font-size:12px}
:root .nations-toolbar .home-settings-segment{height:32px;min-height:0;padding:0 10px;gap:6px}
:root .nations-toolbar .segmented-control{min-width:0;max-width:100%}
:root .nations-toolbar .segmented-control button{font-size:12px;padding:5px 12px;min-height:28px}
.nations-toolbar .nations-short{display:none}
.nations-board .rb-heading{min-height:46px}
.nations-board .rb-table th button{border:0;background:none;color:inherit;padding:0;min-height:32px;font:inherit;cursor:pointer}
.nations-board .rb-table th[aria-sort]:not([aria-sort=none]) button,.nations-board .rb-table th button:hover{color:var(--blue)}
.nations-board .nations-list button.rb-pick{width:auto;flex:none}
.nations-board .rb-table .national-flag{width:20px;flex:none;font-size:15px}
:root .nations-board .rb-profile .national-flag{width:32px;height:24px;font-size:26px;flex:none}
.nations-board .rb-number{width:2.5em}
.nations-board .rb-detail .rb-facts{margin:12px 0}
.nations-board .rb-detail .rb-nav{padding:10px 0;justify-content:flex-end}
.nations-board .rb-detail .rb-name{max-width:min(16vw,205px)}
.nations-board .rb-bio{overflow-wrap:anywhere}
.nation-outcome{border-block:1px solid var(--line);padding:8px 0;display:grid;gap:7px}
.nation-outcome>div{display:grid;align-items:center;gap:10px;grid-template-columns:minmax(74px,auto) 1fr 44px}
.nation-outcome>div:last-child{display:flex;justify-content:space-between}
.nation-outcome strong{font-weight:500;text-align:right}
.nation-scale{height:5px;border-radius:4px;background:var(--tint)}
.nation-scale i{display:block;height:100%;border-radius:4px;background:var(--blue)}
.nation-outcome>div:nth-child(2) i{background:var(--muted)}
.nations-board .rb-history{margin-top:16px}
.nations-board .rb-history section{border:0;border-top:1px solid var(--line);background:transparent;box-shadow:none;border-radius:0;padding:14px 0 0}
.nations-board .rb-history h3{font-size:14px;font-weight:550}
.nations-board .rb-history .segmented-control button{font-size:11px;min-height:26px;padding:5px 9px}
@media(max-width:1060px) {
 :root .nations-toolbar{flex-wrap:wrap;justify-content:flex-start;gap:8px}
 :root .nations-toolbar .nations-heading-bar{order:0;width:100%}
 :root .nations-toolbar .nations-search{width:auto;flex:1}
}
@media(max-width:930px){
 .nations-board .rb-panel{scroll-margin-top:66px}
 .nations-board .rb-detail .rb-name{max-width:45vw}
 :root .nations-toolbar .nations-search input{font-size:16px}
 :root .nations-toolbar .nations-search input::placeholder{font-size:12px}
}
@media(max-width:600px){
 .nations-toolbar .nations-long{display:none}
 .nations-toolbar .nations-short{display:inline}
 :root .nations-toolbar .segmented-control{display:flex;width:100%;justify-content:space-between;overflow:visible}
 :root .nations-toolbar .segmented-control button{flex:1 1 auto;padding:5px 6px;font-size:11px;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
 .nations-board .rb-table :is(td,th){padding-inline:3px}
 .nations-board .rb-table .national-flag{font-size:13px;width:17px}
 .nations-board .rb-inline,.nations-board .rb-pick{gap:5px}
 .nations-board .rb-number{width:2.1em}
 .nations-board .nations-list .rb-name{max-width:calc(100vw - 290px)}
 .nations-board .nations-record b{padding:0 2px;min-width:16px;font-size:10px}
 .nations-board .rb-detail .rb-banner{min-height:76px}
 .nations-board .rb-history .segmented-control button{padding-inline:6px}
}
@media(max-width:430px){
 .nations-board .nations-record{display:none}
 .nations-board .nations-list .rb-name{max-width:calc(100vw - 244px)}
 :root .nations-toolbar .home-settings-segment{padding-inline:7px}
 :root .nations-toolbar .home-settings-segment .icon:first-child{display:none}
}
`;
