// The address of a page's share image, /api/og (24 December 2026). Written before the change: the site named the language
// in it except for French, and an address without it is private (src/i18n/cards-server.js, cardCacheHeaders), so the CDN
// kept no copy of the default image and it was read and drawn again at each request. A parameter the site does not write
// (or another spelling of the same ones) was one more copy to draw too.
//
// Failure modes and expected outcomes:
//  O1 The site names the language in every share address, French included, in one spelling; the route takes it as is and
//     its image is the public one, the same for everyone.
//  O2 An address already shared, without its language, and any other way to ask for the same image (another order or
//     encoding, a parameter the site does not write, one given twice, a season or a language that cannot be): a redirect
//     to the one spelling, naming the visitor's language when it had none. Private, without a read or a drawing.
//  O3 A kind or an id that cannot be: 400, without a read or a drawing, kept by no one.
//  O4 An entity without data answers 404, a failed drawing 502: as before.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { compile } from "./support/render-component.mjs";
import * as cardsServer from "../dashboard/frontend/src/i18n/cards-server.js";
import * as seo from "../dashboard/frontend/src/server/seo.js";
import { resolveEntityId } from "../dashboard/frontend/src/server/entity-bootstrap.js";
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES } from "../dashboard/frontend/src/i18n/config.js";

const SITE = "https://site.test";
// A namespace: before the change the module does not exist, and each test fails on its own.
const address = await import("../dashboard/frontend/src/server/share-image-address.js").catch(() => ({}));

/** The route as Next runs it, its reads and its drawing counted. `entity`: what the page's data gives. */
async function openRoute({ entity = (kind, id) => ({ kind, id, season: "2026/2027", seo: { name: "Test" } }), draw } = {}) {
  const reads = [],
    drawn = [];
  class ImageResponse extends Response {
    constructor(element, options = {}) {
      super("PNG", { status: 200, headers: { "content-type": "image/png", ...(options.headers || {}) } });
      drawn.push(element);
    }
  }
  const route = await compile("../app/api/og/route.jsx", {
    "node:fs/promises": { readFile: async () => Buffer.from("font") },
    "node:path": path,
    "next/og": { ImageResponse },
    "../../../src/server/entity-bootstrap.js": {
      resolveEntityId,
      prepareEntityBootstrap: async (kind, params) => {
        reads.push({ kind, query: params.toString() });
        const ready = entity(kind, params.get("id"));
        return ready ? { entityReady: ready } : null;
      },
    },
    "../../../src/server/og-cards.jsx": {
      HEIGHT: 630,
      WIDTH: 1200,
      ogCard: draw || ((kind, ready, images, lang) => ({ kind, id: ready.id, lang })),
      ogCardImages: () => [],
    },
    "../../../src/server/share-image-address.js": address,
    "../../../src/i18n/cards-server.js": cardsServer,
    "../../../src/server/safe-card-image.js": { fetchCardImageDataUrl: async () => null },
  });
  const get = (query, headers = {}) => route.GET(new Request(`${SITE}/api/og${query}`, { headers }));
  return { get, reads, drawn };
}

const CASES = [
  ["player", "p_2e0FPo"],
  ["club", "t_0tnX1I"],
  ["match", "m_v0792951"],
];

test("O1 one spelling per share image, its language named: drawn once and kept for everyone", async () => {
  const route = await openRoute();
  for (const [kind, id] of CASES)
    for (const lang of SUPPORTED_LANGUAGES) {
      const image = seo.entityMetadata(kind, id, { kind, id, season: "2026/2027", seo: { name: "Test", homeName: "A", awayName: "B" } }, lang).openGraph.images[0].url;
      assert.equal(image, `/api/og?kind=${kind}&id=${id}&season=2026%2F2027&lang=${lang}`);
      const response = await route.get(image.slice(image.indexOf("?")));
      assert.equal(response.status, 200, image);
      assert.match(response.headers.get("cache-control"), /^public\b.*s-maxage=\d+/, image);
      assert.equal(response.headers.get("vary"), null, image);
      assert.deepEqual(route.drawn.at(-1), { kind, id, lang });
    }
  assert.equal(route.drawn.length, CASES.length * SUPPORTED_LANGUAGES.length);
  // An entity whose season is unknown (a match not in the manifest) keeps its address without one.
  const bare = seo.entityMetadata("match", "m_8kQ2pL", { kind: "match", id: "m_8kQ2pL", season: null, seo: { homeName: "A", awayName: "B" } });
  assert.equal(bare.openGraph.images[0].url, `/api/og?kind=match&id=m_8kQ2pL&lang=${DEFAULT_LANGUAGE}`);
  assert.equal((await route.get("?kind=match&id=m_8kQ2pL&lang=fr")).status, 200);
});

test("O2 any other way to ask for an image leads to its one address, without a read or a drawing", async () => {
  const route = await openRoute();
  const player = "kind=player&id=p_2e0FPo&season=2026%2F2027";
  const cases = [
    // What the site wrote until 24 December 2026, in French.
    [`?${player}`, {}, `${player}&lang=fr`],
    ["?kind=match&id=m_8kQ2pL", {}, "kind=match&id=m_8kQ2pL&lang=fr"],
    [`?${player}`, { cookie: "theme=dark; vega.lang=pt" }, `${player}&lang=pt`],
    ["?kind=club&id=t_0tnX1I", { cookie: "vega.lang=xx" }, "kind=club&id=t_0tnX1I&lang=fr"],
    // Another order or encoding.
    ["?lang=en&id=t_0tnX1I&kind=club", {}, "kind=club&id=t_0tnX1I&lang=en"],
    ["?kind=player&id=%70_2e0FPo&lang=de", {}, "kind=player&id=p_2e0FPo&lang=de"],
    ["?kind=player&id=p_2e0FPo%20&lang=de", {}, "kind=player&id=p_2e0FPo&lang=de"],
    [`?${player}&lang=FR`, {}, `${player}&lang=fr`],
    // What the site does not write.
    [`?${player}&lang=fr&x=1`, {}, `${player}&lang=fr`],
    [`?${player}&lang=fr&v=2`, {}, `${player}&lang=fr`],
    [`?${player}&lang=fr&lang=en`, {}, `${player}&lang=fr`],
    [`?${player}&lang=xx`, { cookie: "vega.lang=it" }, `${player}&lang=it`],
    // A season that cannot be: the image without it, the current season's, as before.
    ...["", "2026", "2026%2F2028", "1234%2F1235", "9998%2F9999", "2026-2027"].map((season) => [
      `?kind=player&id=p_2e0FPo&season=${season}&lang=fr`,
      {},
      "kind=player&id=p_2e0FPo&lang=fr",
    ]),
  ];
  for (const [query, headers, target] of cases) {
    const response = await route.get(query, headers);
    assert.equal(response.status, 307, query);
    assert.equal(response.headers.get("location"), `/api/og?${target}`, query);
    assert.match(response.headers.get("cache-control"), /^private\b.*no-store/, query);
    assert.match(response.headers.get("vary") || "", /\bCookie\b/i, query);
    assert.deepEqual([route.reads.length, route.drawn.length], [0, 0], query);
  }
  // Where it leads is drawn, whatever the visitor's cookie, its season's slash encoded or not: never a second redirect.
  for (const [, headers, target] of cases)
    for (const spelling of [target, target.replace("%2F", "/")])
      assert.equal((await route.get(`?${spelling}`, headers)).status, 200, spelling);
});

test("O3 a kind or an id that cannot be is refused before any read", async () => {
  const route = await openRoute();
  const refused = ["", "?", "?lang=fr", "?kind=league&id=p_2e0FPo&lang=fr", "?kind=constructor&id=p_2e0FPo", "?kind=player", "?kind=player&id=t_0tnX1I&lang=fr", "?kind=player&id=..%2F..%2Fstatus&lang=fr"];
  for (const query of refused) {
    const response = await route.get(query);
    assert.equal(response.status, 400, query || "(no query)");
    assert.match(response.headers.get("cache-control") || "", /no-store/, query);
  }
  assert.deepEqual([route.reads.length, route.drawn.length], [0, 0]);
});

test("O4 an entity without data and a failed drawing answer as before", async () => {
  const empty = await openRoute({ entity: () => null });
  const missing = await empty.get("?kind=player&id=p_2e0FPo&lang=fr");
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get("cache-control"), /s-maxage=60/);
  assert.equal(empty.drawn.length, 0);

  const log = console.error;
  console.error = () => {};
  try {
    const broken = await openRoute({
      draw: () => {
        throw new Error("no card");
      },
    });
    const failed = await broken.get("?kind=player&id=p_2e0FPo&lang=fr");
    assert.equal(failed.status, 502);
    assert.match(failed.headers.get("cache-control"), /no-store/);
  } finally {
    console.error = log;
  }
});
