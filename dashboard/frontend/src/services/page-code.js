// The code of a match page. Asked for from here (a shared module, so the root holds the only loader), a read
// ahead and the page itself fetch the same files: an `import()` written in two pages makes two copies.
export const loadMatchesPage = () => import("../views/MatchesPage.jsx");
export const loadMatchDetail = () => import("../components/MatchDetail.jsx");
export const loadMatchHighlights = () =>
  import("../components/MatchHighlights.jsx");
export const loadMatchPreview = () =>
  import("../components/MatchPreviewHeld.jsx");

// A failed file is not an error here: the page asks for it again when it needs it, and reports it.
const ahead = (...loads) =>
  Promise.all(loads.map((load) => load().catch(() => {})));

/** What every match page starts with, while the visitor is still looking through the matches. */
export const readMatchCodeAhead = () => ahead(loadMatchesPage, loadMatchDetail);

/** The code of the match being opened, together with its data instead of after it. */
export const readOpenedMatchCode = (tab) =>
  ahead(
    loadMatchesPage,
    loadMatchDetail,
    tab === "upcoming" ? loadMatchPreview : loadMatchHighlights,
  );
