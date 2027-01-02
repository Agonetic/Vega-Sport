import { ImageResponse } from "next/og";
import { BRAND_SHARE_IMAGE } from "../../../../src/brand-config.js";
import { requestCardLanguage } from "../../../../src/i18n/cards-server.js";
import { readTextsJson } from "../../../../src/i18n/details-server.js";
import {
  clubColour,
  drawPoster,
  facePixels,
} from "../../../../src/server/alert-poster.js";
import { createCardFontLoader } from "../../../../src/server/card-fonts.js";
import { fetchCardImageBytes } from "../../../../src/server/safe-card-image.js";
import { isShareImageUrl } from "../../../../src/server/share-image-address.js";
import {
  HEIGHT,
  WIDTH,
  transferCard,
} from "../../../../src/server/transfer-card.jsx";
import {
  readTransfer,
  transferImageUrl,
} from "../../../../src/server/transfer-share.js";
import {
  pageTransfer,
  transferPage,
} from "../../../../src/services/view-pages.js";
import { FEATURES, freeUntil } from "../../../../../shared/plan-access.js";

export const dynamic = "force-dynamic";

const loadFonts = createCardFontLoader();
const pngUrl = async (image) =>
  `data:image/png;base64,${(await image.png().toBuffer()).toString("base64")}`;

/** Our own image, for an address that names no transfer and once the tool is its plan's again. */
const ours = () =>
  new Response(null, {
    status: 307,
    headers: { Location: BRAND_SHARE_IMAGE, "Cache-Control": "no-store" },
  });

/** Kept an hour, and never past the day the tool is its plan's again. */
function cacheFor(now) {
  const left = Math.floor(freeUntil(FEATURES.transfer, now) - now / 1000);
  const kept = Math.max(0, Math.min(3600, left));
  const old = Math.max(0, Math.min(86_400, left - kept));
  return `public, s-maxage=${kept}, stale-while-revalidate=${old}`;
}

/** GET /api/og/transfer?id=…&club=…&price=…&lang=…: a transfer of « S'il signe là », 1200 × 630 (server/transfer-share.js). */
export async function GET(request) {
  const url = new URL(request.url),
    now = Date.now();
  const given = (name) => url.searchParams.get(name) || "_";
  const asked = pageTransfer(
    transferPage({
      player: given("id"),
      club: given("club"),
      price: given("price"),
    }),
  );
  if (!asked?.club || !asked.price || !freeUntil(FEATURES.transfer, now))
    return ours();
  const lang = requestCardLanguage(request);
  const address = transferImageUrl(asked, lang);
  // One address per image, as /api/og: any other way to ask for it leads there, without a read or a drawing.
  if (!isShareImageUrl(url, address))
    return new Response(null, {
      status: 307,
      headers: { Location: address, "Cache-Control": "private, no-store" },
    });
  try {
    const found = await readTransfer(asked, { now, timeoutMs: 4000 });
    if (!found) return ours();
    const [photo, badge, fonts, texts] = await Promise.all([
      fetchCardImageBytes(found.player.imageUrl),
      fetchCardImageBytes(found.club.imageUrl),
      loadFonts(),
      readTextsJson("tools", lang),
    ]);
    const sharp = (await import("sharp")).default;
    const poster =
      photo && drawPoster({ face: await facePixels(sharp(photo)), bars: null });
    const colour =
      badge &&
      clubColour(
        await sharp(badge)
          .resize(96, 96, { fit: "inside" })
          .ensureAlpha()
          .raw()
          .toBuffer(),
      );
    const [face, crest] = await Promise.all([
      poster &&
        pngUrl(
          sharp(poster.data, {
            raw: { width: poster.width, height: poster.height, channels: 3 },
          }),
        ),
      badge && pngUrl(sharp(badge).resize(168, 168, { fit: "inside" })),
    ]);
    return new ImageResponse(
      transferCard({ found, face, crest, colour, texts }),
      {
        width: WIDTH,
        height: HEIGHT,
        fonts,
        headers: { "Cache-Control": cacheFor(now) },
      },
    );
  } catch (error) {
    console.error("transfer image failed", asked.player, error?.message);
    return new Response(null, {
      status: 502,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
