import BoardStyle from "../components/RatingBoardStyle.jsx";
import Page from "../views/ClubsPage.jsx";

// The static directory and the in-app navigation shell share the same styles.
export default function ClubDirectoryPage() {
  return (
    <>
      <BoardStyle />
      <style href="vega-club-directory" precedence="rating">
        {styles}
      </style>
      <Page />
    </>
  );
}

const styles = `
:root main:has(>.club-directory-toolbar){--pill-segment-h:26px;--pill-pad:12px;--pill-text:12px;padding-top:14px;margin-bottom:8px}
:root main:has(>.club-directory-toolbar)>.matches-view-switch{margin-bottom:10px}
:root .club-directory-toolbar{gap:8px;margin-bottom:8px}
:root .club-directory-toolbar .club-directory-search,:root .club-directory-toolbar .home-settings{height:34px;min-width:0}
:root .club-directory-toolbar .club-directory-search input,:root .club-directory-toolbar .home-settings-segment{font-size:12px;min-width:0}
:root .club-directory-toolbar .home-settings-segment{height:32px;min-height:0;padding:0 10px;gap:6px}
.club-directory-toolbar .home-settings-segment span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.club-directory-toolbar .filter-reset-button{min-height:26px;padding:4px}
.club-board .rb-heading{min-height:46px}
.club-board .rb-table th button{font:inherit;background:none;border:0;cursor:pointer;color:inherit;padding:0;min-height:32px}
.club-board .rb-table th[aria-sort]:not([aria-sort=none]) button,.club-board .rb-table th button:hover{color:var(--blue)}
.club-board .rb-pills,.club-scope .rb-pills{display:flex;gap:4px}
.club-scope{margin-bottom:8px}
.club-wheel{display:block;width:100%;max-width:303px;margin:auto}
.club-wheel g{cursor:pointer;fill:var(--blue)}
.club-wheel g[data-phase="1"]{fill:var(--mint)}
.club-wheel g[data-phase="2"]{fill:light-dark(#7356ad,#b3a5e0)}
.club-wheel g[aria-pressed=false] path+path{opacity:.63}
.club-phases{margin-bottom:10px;color:var(--blue)}
.club-phases span:nth-child(2){color:var(--mint)}
.club-phases span:last-child{color:light-dark(#6344a6,#b3a5e0)}
@media(max-width:930px){
 :root .club-directory-toolbar{grid-template-columns:minmax(0,1fr)}
 :root .club-directory-toolbar .filter-rail{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.65fr) auto;gap:6px;padding:0;margin:0;overflow:visible}
 :root .club-directory-toolbar .settings-picker,:root .club-directory-toolbar .home-settings,:root .club-directory-toolbar .home-settings-segment{min-width:0;width:100%;max-width:none}
 :root .club-directory-toolbar .home-settings-segment{justify-content:space-between;gap:3px;padding:0 7px}
 :root .club-directory-toolbar .club-directory-search input{font-size:16px}
 .club-directory-toolbar .club-directory-search input::placeholder{font-size:12px}
 .club-board .rb-panel{scroll-margin-top:114px}
}
@media(max-width:600px){
 :root .club-directory-toolbar .home-settings-segment .icon:first-child{display:none}
 .club-board .rb-table .rb-name{max-width:min(210px,calc(100vw - 235px))}
 .club-board .rb-heading .rb-pills button{padding:7px 8px}
 .club-board .rb-detail .rb-banner{min-height:76px}
 .club-board .rb-detail .rb-facts{margin:10px 0}
}
@media(max-width:365px){
 .club-board .rb-table .rb-name{max-width:29vw}
 .club-board .rb-table :is(td,th){padding-inline:2px}
}
`;
