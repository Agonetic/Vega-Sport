/**
 * The analyses and files the site makes from public figures and that a plan opens: POST /api/analyses/{kind}
 * (docs/COMPTES_SITE.md section 14). A calculation shipped to every browser cannot be refused, so these run here and
 * answer only once the account's level is known. The reserved reads of the API are refused at the edge instead
 * (infra/aws/api.yaml, EdgeGate); both follow dashboard/shared/plan-access.js. Tests: tests/reserved-analyses.test.mjs.
 *
 * With the paywall off, or in a preview (whose locks protect nothing), everyone is answered. The body is a question
 * the page can already answer for itself: nothing of it is kept or logged.
 */
import { FEATURES } from "../../../shared/plan-access.js";
import { handleAccountRequest } from "./account-proxy.js";
import { matchPlan } from "./opposition-plan.js";
import { shotZonesFile, WORDS, ZONES } from "./shot-zones-file.js";
import { similarProfiles } from "./similar-profiles.js";

export const MAX_BODY = 512 * 1024;
const JSON_TYPE = /^application\/json\s*(;.*)?$/i;
const TEXT = {
  NOT_FOUND: [404, "Analyse inconnue."],
  METHOD_NOT_ALLOWED: [405, "Méthode non permise."],
  INVALID_REQUEST: [400, "Requête invalide."],
  SESSION_REQUIRED: [401, "Connexion requise."],
  LEVEL_REQUIRED: [403, "Offre insuffisante."],
  BODY_TOO_LARGE: [413, "Corps trop volumineux."],
  ACCOUNT_UNREACHABLE: [503, "Le serveur des comptes ne répond pas."],
};
const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};
const refuse = (code, more = {}) =>
  new Response(
    JSON.stringify({
      ok: false,
      error: { code, message: TEXT[code][1], ...more },
    }),
    { status: TEXT[code][0], headers: HEADERS },
  );

const isId = (v) => typeof v === "string" && v.length > 0 && v.length <= 40;
const isFigure = (v) => v === null || v === undefined || Number.isFinite(v);
const listOf = (v, most, ok) =>
  Array.isArray(v) && v.length <= most && v.every(ok);

const isForm = (form) =>
  (form?.side === "home" || form?.side === "away") &&
  isId(form.match?.id) &&
  listOf(
    form.match.stats,
    200,
    (row) =>
      Array.isArray(row) &&
      typeof row[0] === "string" &&
      isFigure(row[1]) &&
      isFigure(row[2]),
  );
const isRow = (row) =>
  Array.isArray(row) &&
  isId(row[0]) &&
  isId(row[1]) &&
  row.slice(2).every(isFigure);

/**
 * Each kind: the feature of the grid that opens it, its question read and checked (null: refused), its calculation, and
 * the longest question it takes when it is not MAX_BODY.
 */
const KINDS = {
  "match-plan": {
    feature: "matchPlan",
    read({ clubs, appearances } = {}) {
      const sides = ["home", "away"];
      if (
        !sides.every(
          (side) =>
            isId(clubs?.[side]?.id) &&
            listOf(clubs[side].forms, 10, isForm) &&
            listOf(appearances?.[side], 600, isRow),
        )
      )
        return null;
      const club = ({ id, forms }) => ({
        id,
        forms: forms.map(({ side, match }) => ({
          side,
          match: {
            id: match.id,
            ...(match.flagged && { coverage: { teamStatsReliable: false } }),
            stats: match.stats.map(([key, home, away]) => ({
              key,
              home,
              away,
            })),
          },
        })),
      });
      const row = ([playerId, matchId, minutes, xg, xa, goals]) => ({
        playerId,
        matchId,
        minutes,
        xg,
        xa,
        goals,
      });
      return {
        clubs: { home: club(clubs.home), away: club(clubs.away) },
        appearances: {
          home: appearances.home.map(row),
          away: appearances.away.map(row),
        },
      };
    },
    answer: matchPlan,
  },
  "similar-profiles": {
    feature: "similar",
    // Every player of a position in all competitions: 7,274 defenders in 2025/2026, 564 KB.
    maxBody: 2 * 1024 * 1024,
    read({ keys, target, rows } = {}) {
      return isId(target) &&
        listOf(keys, 60, (key) => typeof key === "string") &&
        listOf(
          rows,
          15_000,
          (row) =>
            Array.isArray(row) &&
            row.length === keys.length + 1 &&
            isId(row[0]) &&
            row.slice(1).every(isFigure),
        )
        ? { keys, target, rows }
        : null;
    },
    answer: similarProfiles,
  },
  "shot-zones-file": {
    feature: "exports",
    read({ rows, words, comma } = {}) {
      const isCount = (v) => Number.isInteger(v) && v >= 0;
      return listOf(
        rows,
        2 * ZONES.length,
        (row) =>
          (row?.side === "home" || row?.side === "away") &&
          ZONES.includes(row.zone) &&
          isCount(row.shots) &&
          isCount(row.goals) &&
          isFigure(row.mean) &&
          isFigure(row.xg),
      ) &&
        WORDS.every(
          (key) => typeof words?.[key] === "string" && words[key].length <= 80,
        )
        ? { rows, words, comma: comma === true }
        : null;
    },
    answer: shotZonesFile,
  },
};

/** The visitor's level, asked of the account API with the session of this request: a number, or the refusal's code. */
async function levelOf(request, account) {
  const url = new URL("/api/account/session", request.url);
  const response = await handleAccountRequest(
    new Request(url, {
      method: "POST",
      headers: {
        cookie: request.headers.get("cookie") || "",
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
      },
    }),
    account,
  );
  if (response.status === 401) return "SESSION_REQUIRED";
  if (!response.ok) return "ACCOUNT_UNREACHABLE";
  const level = (await response.json())?.level;
  return Number.isInteger(level) ? level : "ACCOUNT_UNREACHABLE";
}

/** `mode`: paywallSetting(); `account`: the options of handleAccountRequest. */
export async function handleReservedAnalysis(
  request,
  kind,
  { mode, account } = {},
) {
  if (!Object.hasOwn(KINDS, kind)) return refuse("NOT_FOUND");
  if (request.method !== "POST") return refuse("METHOD_NOT_ALLOWED");
  if (!JSON_TYPE.test(request.headers.get("content-type") ?? ""))
    return refuse("INVALID_REQUEST");
  const { feature, read, answer, maxBody = MAX_BODY } = KINDS[kind];
  if (mode === "on") {
    const { level: minimumLevel } = FEATURES[feature];
    const level = await levelOf(request, account);
    if (typeof level === "string") return refuse(level, { minimumLevel });
    if (level < minimumLevel) return refuse("LEVEL_REQUIRED", { minimumLevel });
  }
  if (Number(request.headers.get("content-length")) > maxBody)
    return refuse("BODY_TOO_LARGE");
  const text = await request.text();
  if (text.length > maxBody) return refuse("BODY_TOO_LARGE");
  let question;
  try {
    question = read(JSON.parse(text) ?? undefined);
  } catch {}
  if (!question) return refuse("INVALID_REQUEST");
  return new Response(JSON.stringify({ ok: true, data: answer(question) }), {
    headers: HEADERS,
  });
}
