// A shared link of « S'il signe là » says its transfer (docs/FAILURE_MODES_SIGNING.md, S15 and S16). It said « Joueurs »,
// under our logo, until 2 January 2027.
import assert from "node:assert/strict";
import test from "node:test";
import { tree } from "./support/render-tree.mjs";
import * as brandMark from "../dashboard/frontend/src/brand-mark.js";
import * as cards from "../dashboard/frontend/src/i18n/cards-server.js";
import * as details from "../dashboard/frontend/src/i18n/details-server.js";
import * as plans from "../dashboard/frontend/src/i18n/plans-server.js";
import { pageTransfer, transferPage, viewPage, viewQuery } from "../dashboard/frontend/src/services/view-pages.js";
import { FEATURES } from "../dashboard/shared/plan-access.js";

const UNTIL = FEATURES.transfer.free * 1000, OPEN = UNTIL - 86_400_000;
const SITE = "https://site.test", LOGO = "/branding/agonetic/og.png";
const P = "p_2LE0rN", A = "t_aaaaaa", B = "t_bbbbbb";
const page = (query, now = OPEN) => viewPage("/joueurs", new URLSearchParams(`playersView=transfer&${query}`), now);

const ANSWER = {
  player: { id: P, name: "Vinícius Júnior", price: 80, team: { id: "t_cccccc", name: "Real Madrid CF" } },
  clubs: [{ id: A, name: "Arsenal FC", z: 0 }, { id: B, name: "FC Barcelona", z: 0.5 }],
  best: B, fee: [0, 0, 0], past: [], winter: true, asOf: "2027-01-02",
};

/** The head's and the image's code as they are, but the read of the API, the pictures and the drawing. */
function site({ answer = ANSWER } = {}) {
  const asked = [], drawn = [];
  const load = tree({
    "brand-mark.js": brandMark, "i18n/cards-server.js": cards, "i18n/details-server.js": details, "i18n/plans-server.js": plans,
    "server/alert-poster.js": {},
    "server/directory-bootstrap.js": {
      serverJson: async (path) => {
        asked.push(path);
        if (answer instanceof Error) throw answer;
        return structuredClone(answer);
      },
    },
    "server/safe-card-image.js": { fetchCardImageBytes: async () => null },
    "server/card-fonts.js": { createCardFontLoader: () => async () => [] },
    "next/og": {
      ImageResponse: class extends Response {
        constructor(element, { headers, width, height }) {
          super("png", { headers });
          drawn.push({ element, width, height });
        }
      },
    },
  });
  const { transferMetadata } = load("server/transfer-share.js");
  const { GET } = load("../app/api/og/transfer/route.jsx");
  return { asked, drawn, head: transferMetadata, image: (query, headers) => GET(new Request(`${SITE}/api/og/transfer?${query}`, { headers })) };
}
const at = (t, now) => (t.mock.timers.reset(), t.mock.timers.enable({ apis: ["Date"], now }));

test("S15 a transfer's address has its page while the tool is open to all, and only what is well written enters it", () => {
  for (const [query, name] of [
    [`joueur=${P}`, `transfer~${P}~_~_`],
    [`joueur=${P}&club=${A}&prix=80&vue=affiche`, `transfer~${P}~${A}~80`],
    [`joueur=${P}&prix=0`, `transfer~${P}~_~0`],
    [`joueur=${P}&club=../x&prix=81`, `transfer~${P}~_~_`],
    ["joueur=p_v0196625", "transfer~p_v0196625~_~_"],
  ]) {
    assert.equal(page(query), name, query);
    assert.equal(page(query, UNTIL), "transfer", `${query}, once it is Pro again`);
    const back = new URLSearchParams(viewQuery("/joueurs", name));
    assert.equal(viewPage("/joueurs", back, OPEN), name, "the page's own address leads back to it");
  }
  for (const query of ["joueur=nobody", "joueur=p_2LE0rN~x", `club=${A}`, "joueur="]) assert.equal(page(query), "transfer", query);
  for (const name of ["transfer", "transfer-example", "transfer~", `transfer~${P}`, `transfer~${P}~${A}~81`, `transfer~${P}~${A}~80~x`, `transfer~nobody~${A}~80`, `transfer~${P}~~80`, undefined])
    assert.equal(pageTransfer(name), null, String(name));
  assert.equal(viewQuery("/clubs", transferPage({ player: P })), "", "another section has none");
});

test("S15 the head names the player, the club and his chance, in the reader's language; what the address leaves out is the page's", async (t) => {
  at(t, OPEN);
  const { head, asked } = site();
  const fr = await head({ player: P, club: A, price: "40" }, "fr");
  assert.match(fr.title, /^Vinícius Júnior → Arsenal · 50\s% /);
  assert.equal(fr.openGraph.images[0].url, `/api/og/transfer?id=${P}&club=${A}&price=40&lang=fr`);
  assert.deepEqual(fr.twitter.images, [fr.openGraph.images[0].url]);
  assert.equal(fr.openGraph.url, `/joueurs?playersView=transfer&joueur=${P}&club=${A}&prix=40`);
  assert.equal(fr.alternates.canonical, "/joueurs");
  const en = await head({ player: P, club: "", price: "" }, "en");
  assert.match(en.title, /^Vinícius Júnior → .*Barcelona · 62% /);
  assert.equal(en.openGraph.images[0].url, `/api/og/transfer?id=${P}&club=${B}&price=80&lang=en`);
  assert.deepEqual(asked, Array(2).fill(`/api/forecasts/signing?player=${P}`));
});

test("S15 nothing to say of it: the directory's head, never an error", async (t) => {
  at(t, OPEN);
  for (const answer of [new Error("401"), null, { player: null }, { ...ANSWER, clubs: [] }])
    assert.equal(await site({ answer }).head({ player: P, club: A, price: "40" }, "fr"), null);
  assert.equal(await site().head({ player: P, club: "t_zzzzzz", price: "" }, "fr"), null);
  assert.equal(await site().head(null, "fr"), null);
});

test("S16 once the tool is Pro again, neither the head nor the image gives a figure, and nothing is asked", async (t) => {
  at(t, UNTIL);
  const { head, image, asked, drawn } = site();
  assert.equal(await head({ player: P, club: A, price: "40" }, "fr"), null);
  const answer = await image(`id=${P}&club=${A}&price=40&lang=fr`);
  assert.deepEqual([answer.status, answer.headers.get("location"), answer.headers.get("cache-control")], [307, LOGO, "no-store"]);
  assert.deepEqual([asked, drawn], [[], []]);
});

test("S16 the image: one address each, kept an hour and never past the last day", async (t) => {
  at(t, OPEN);
  const { image, asked, drawn } = site();
  const good = `id=${P}&club=${A}&price=40&lang=en`;
  const answer = await image(good);
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("cache-control"), "public, s-maxage=3600, stale-while-revalidate=82800");
  assert.deepEqual([drawn.length, drawn[0].width, drawn[0].height], [1, 1200, 630]);
  // Another spelling leads to it, unread and undrawn.
  for (const query of [`club=${A}&id=${P}&price=40&lang=en`, `${good}&x=1`, `id=${P}&club=${A}&price=40&lang=xx`]) {
    const other = await image(query, { "accept-language": "en" });
    assert.equal(other.status, 307, query);
    assert.match(other.headers.get("location"), /^\/api\/og\/transfer\?id=p_2LE0rN&club=t_aaaaaa&price=40&lang=(en|fr)$/, query);
  }
  for (const query of ["", `id=${P}`, `id=${P}&club=${A}`, `id=nobody&club=${A}&price=40`, `id=${P}&club=${A}&price=41`])
    assert.equal((await image(query)).headers.get("location"), LOGO, query);
  assert.deepEqual([asked.length, drawn.length], [1, 1]);
  at(t, UNTIL - 90_000);
  assert.equal((await image(good)).headers.get("cache-control"), "public, s-maxage=90, stale-while-revalidate=0");
});

test("S16 a player with no chance to say gets our logo, an API that fails an error nobody keeps", async (t) => {
  at(t, OPEN);
  const good = `id=${P}&club=${A}&price=40&lang=fr`;
  assert.equal((await site({ answer: { player: null } }).image(good)).headers.get("location"), LOGO);
  t.mock.method(console, "error", () => {});
  const down = await site({ answer: new Error("down") }).image(good);
  assert.deepEqual([down.status, down.headers.get("cache-control")], [502, "no-store"]);
});
