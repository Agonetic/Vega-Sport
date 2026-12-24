import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import {
  prepareEntityBootstrap,
  resolveEntityId,
} from "../../../src/server/entity-bootstrap.js";
import {
  HEIGHT,
  WIDTH,
  ogCard,
  ogCardImages,
} from "../../../src/server/og-cards.jsx";
import {
  cardCacheHeaders,
  requestCardLanguage,
} from "../../../src/i18n/cards-server.js";
import { fetchCardImageDataUrl } from "../../../src/server/safe-card-image.js";
import {
  isShareImageUrl,
  shareImageUrl,
} from "../../../src/server/share-image-address.js";

export const dynamic = "force-dynamic";

const FONTS = [
  ["inter-latin-400-normal", 400],
  ["inter-latin-700-normal", 700],
  ["inter-latin-ext-400-normal", 400],
  ["inter-latin-ext-700-normal", 700],
  ["inter-cyrillic-400-normal", 400],
  ["inter-cyrillic-700-normal", 700],
];

let fonts;
async function loadFonts() {
  const read = async (file) => {
    for (const folder of ["src/server/fonts", "frontend/src/server/fonts"]) {
      try {
        return await readFile(join(process.cwd(), folder, `${file}.woff`));
      } catch {}
    }
    throw new Error(`font ${file} not found`);
  };
  fonts ??= Promise.all(
    FONTS.map(async ([file, weight]) => ({
      name: "Inter",
      weight,
      style: "normal",
      data: await read(file),
    })),
  );
  return fonts;
}

const dataUrl = (url) =>
  fetchCardImageDataUrl(url, { maxSide: 320, timeoutMs: 3000 });

/** GET /api/og?kind=player|club|match&id=…[&season=…]&lang=…: 1200 × 630 landscape Open Graph PNG. One address per
 * image, the one the site writes; any other way to ask for it leads there. */
export async function GET(request) {
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  if (!["player", "club", "match"].includes(kind)) {
    return new Response("Paramètre kind invalide.", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const id = resolveEntityId(kind, url.searchParams.get("id"));
  if (!id) {
    return new Response("Identifiant invalide.", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const lang = requestCardLanguage(request);
  const address = shareImageUrl(kind, id, url.searchParams.get("season"), lang);
  // Nothing is read or drawn here: an address already shared (without its language until December 2026), another
  // spelling, a parameter the site does not write.
  if (!isShareImageUrl(url, address))
    return new Response(null, {
      status: 307,
      headers: {
        Location: address,
        "Cache-Control": "private, no-store",
        Vary: "Cookie",
      },
    });
  try {
    const bootstrap = await prepareEntityBootstrap(
      kind,
      url.searchParams,
      undefined,
      Date.now(),
      {
        timeoutMs: 4000,
      },
    );
    if (!bootstrap?.entityReady) {
      return new Response("Fiche introuvable.", {
        status: 404,
        headers: { "Cache-Control": "public, s-maxage=60" },
      });
    }
    const urls = [...new Set(ogCardImages(kind, bootstrap.entityReady))];
    const [loaded, fontData] = await Promise.all([
      Promise.all(urls.map(dataUrl)),
      loadFonts(),
    ]);
    const images = Object.fromEntries(
      urls.map((url, i) => [url, loaded[i]]).filter(([, data]) => data),
    );
    return new ImageResponse(
      ogCard(kind, bootstrap.entityReady, images, lang),
      {
        width: WIDTH,
        height: HEIGHT,
        fonts: fontData,
        headers: cardCacheHeaders(request),
      },
    );
  } catch (error) {
    console.error("og image failed", kind, id, error?.message);
    return new Response("Image momentanément indisponible.", {
      status: 502,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
