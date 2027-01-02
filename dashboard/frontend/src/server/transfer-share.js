/**
 * What a shared link of « S'il signe là » says before it is opened: the player, the club, his chance, in the page's head
 * and in its image (/api/og/transfer). It said « Joueurs » under our logo (2 January 2027).
 *
 * Only while the tool is everyone's (`free`, dashboard/shared/plan-access.js): an image anyone can ask for would give a
 * reserved figure away. The API refuses it then too, since the server asks without a pass, but an answer it kept from
 * before would still be drawn: the time is looked at here.
 */
import { FEATURES, freeUntil } from "../../../shared/plan-access.js";
import { LANGUAGE_META } from "../i18n/config.js";
import { readTextsJson } from "../i18n/details-server.js";
import { plansCopy } from "../i18n/plans-server.js";
import { chanceAt, named } from "../services/transfer.js";
import { transferPage, viewQuery } from "../services/view-pages.js";
import { serverJson } from "./directory-bootstrap.js";
import { shareMetadata } from "./share-metadata.js";

/** { player, club, price, chance, winter, asOf } at the price and the club asked, else those the page opens on; null without a chance to say. */
export async function readTransfer(
  asked,
  { fetchJson = serverJson, now = Date.now(), timeoutMs = 2500 } = {},
) {
  if (!asked?.player || !freeUntil(FEATURES.transfer, now)) return null;
  const body = await fetchJson(
    `/api/forecasts/signing?player=${asked.player}`,
    { signal: AbortSignal.timeout(timeoutMs) },
  );
  if (!body?.player) return null;
  const { player, clubs, best, fee, winter, asOf } = named(body);
  const club = clubs.find(({ id }) => id === (asked.club || best));
  if (!club) return null;
  const price = asked.price === "" ? player.price : Number(asked.price);
  return {
    player,
    club,
    price,
    chance: chanceAt(fee, club.z, price),
    winter,
    asOf,
  };
}

/** « 55 % » as the language writes it. */
export const percentText = (value, lang) =>
  new Intl.NumberFormat(LANGUAGE_META[lang].locale, {
    style: "percent",
  }).format(value / 100);

/** One address per image: the price and the club are always written, and the language. */
export const transferImageUrl = ({ player, club, price }, lang) =>
  `/api/og/transfer?${new URLSearchParams({ id: player, club, price: String(price), lang })}`;

/** The page's head, or null when there is nothing to say of this transfer. */
export async function transferMetadata(asked, lang, options) {
  const [found, texts] = await Promise.all([
    readTransfer(asked, options).catch(() => null),
    readTextsJson("tools", lang),
  ]);
  if (!found || !texts) return null;
  const { player, club, price, chance } = found;
  const shown = {
    player: player.id,
    club: club.id,
    price: String(price),
  };
  const title = `${player.name} → ${club.name} · ${percentText(chance, lang)} ${texts["transfer.chance"]}`;
  return shareMetadata({
    title,
    description: plansCopy(lang).rows.transfer[1],
    // For a search engine, one page; for who shares it, this transfer.
    canonical: "/joueurs",
    url: `/joueurs?${viewQuery("/joueurs", transferPage(shown))}`,
    code: lang,
    image: transferImageUrl(shown, lang),
    alt: title,
  });
}
