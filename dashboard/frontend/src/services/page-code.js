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

/** A step that takes longer is on a slow network: the first takes 0.4 s at 1.6 Mb/s, 0.8 s and more on 3G. */
const SLOW_STEP_MS = 800;
/** Step -> how long it takes, asked once: a second rest, during it or later, knows the same time. */
const times = new Map();
const timed = async (load) => {
  const asked = performance.now();
  await ahead(load);
  return performance.now() - asked;
};

/**
 * What every match page starts with, while the visitor is still looking through the matches, in two steps: 40 KB,
 * then 160 KB. A step starts only while `calm()`, so that another page opened meanwhile does not wait behind both.
 * The first also tells how fast the network is, which Safari and Firefox do not say: on a slow one it is the last.
 * False if a step is left for a later rest.
 */
export async function readMatchCodeAhead(
  calm,
  steps = [loadMatchesPage, loadMatchDetail],
) {
  for (const load of steps) {
    await new Promise((idle) =>
      (window.requestIdleCallback || setTimeout)(idle),
    );
    if (!calm()) return false;
    if (!times.has(load)) times.set(load, timed(load));
    if ((await times.get(load)) > SLOW_STEP_MS) break;
  }
  return true;
}

/** The code of the match being opened, together with its data instead of after it. */
export const readOpenedMatchCode = (tab) =>
  ahead(
    loadMatchesPage,
    loadMatchDetail,
    tab === "upcoming" ? loadMatchPreview : loadMatchHighlights,
  );
