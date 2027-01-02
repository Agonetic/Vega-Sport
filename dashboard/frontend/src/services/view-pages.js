// The views with a static page of their own (proxy.js): made with the view, where the directory's page was
// drawn first and replaced under the reader's eyes (docs/FAILURE_MODES_TOOLS.md, SP-1 to SP-3).
import { FEATURES, freeUntil } from "../../../shared/plan-access.js";
import { requestedPlayerView } from "./duel.js";

// `example`: a view that opens on the site's example has a second page, with that example in its HTML
// (joueurs/v/transfer-example), for an address without any of these settings: one that names a player, a club or a
// price must never show the example first.
const EXAMPLE = "-example";
const VIEW_PAGES = {
  "/joueurs": {
    name: "playersView",
    views: ["finds", "compare", "transfer"],
    example: { transfer: ["joueur", "club", "prix", "vue"] },
  },
  "/clubs": { name: "clubsView", views: ["styles"] },
  "/matchs": { name: "tab", views: ["record"] },
};

const PLAYER = /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/;
const CLUB = /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/;
/** The prices of the tool's slider, in millions of euros. */
const PRICE = /^(?:0|5|[1-7][05]|80)$/;
const SHARED = "transfer~";

/** The transfer that an address of « S'il signe là » names: { player, club, price }, the last two "" when it leaves them to the page. */
function transferOf(params) {
  const asked = (name, valid) =>
    valid.test(params.get(name) || "") ? params.get(name) : "";
  const player = asked("joueur", PLAYER);
  return (
    player && { player, club: asked("club", CLUB), price: asked("prix", PRICE) }
  );
}

/**
 * A transfer's own page (joueurs/v/transfer~p_…~t_…~80): the tool's, whose head says this transfer when its address is
 * shared. Only while every visitor has the tool: its figures are then no one's secret.
 */
export function transferPage({ player, club, price }) {
  return SHARED + [player, club || "_", price || "_"].join("~");
}

/** The transfer of such a page, or null. */
export function pageTransfer(page) {
  if (!page?.startsWith(SHARED)) return null;
  const [joueur, club, prix, ...rest] = page.slice(SHARED.length).split("~");
  const asked = transferOf(new URLSearchParams({ joueur, club, prix }));
  return asked && !rest.length && transferPage(asked) === page ? asked : null;
}

/** The view of a section that an address asks for, when it has its page; "" otherwise. */
export function viewPage(section, params, now = Date.now()) {
  const page = Object.hasOwn(VIEW_PAGES, section) && VIEW_PAGES[section];
  // An archived World Cup match is named by `cdm`: a page of its own, like an id.
  if (!page || params.get("id") || params.get("cdm")) return "";
  const view =
    section === "/joueurs"
      ? requestedPlayerView(params)
      : params.get(page.name);
  if (!page.views.includes(view)) return "";
  const transfer =
    view === "transfer" &&
    freeUntil(FEATURES.transfer, now) &&
    transferOf(params);
  if (transfer) return transferPage(transfer);
  const settings = page.example?.[view];
  return settings && !settings.some((name) => params.has(name))
    ? view + EXAMPLE
    : view;
}

/** Whether a view's page is the one that holds its example, and the view it shows. */
export const examplePage = (section, page) => {
  const view = page?.endsWith(EXAMPLE) ? page.slice(0, -EXAMPLE.length) : "";
  return Object.hasOwn(VIEW_PAGES[section]?.example || {}, view) ? view : "";
};

/** The part of the address a view's page is made with. */
export const viewQuery = (section, page) => {
  const shared = section === "/joueurs" && pageTransfer(page);
  if (shared) {
    const { player: joueur, club, price: prix } = shared;
    return new URLSearchParams({
      playersView: "transfer",
      joueur,
      ...(club && { club }),
      ...(prix && { prix }),
    }).toString();
  }
  const view = examplePage(section, page) || page;
  return VIEW_PAGES[section]?.views.includes(view)
    ? `${VIEW_PAGES[section].name}=${view}`
    : "";
};

export const viewsOf = (section) => VIEW_PAGES[section].views;
