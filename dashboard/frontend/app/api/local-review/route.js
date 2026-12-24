// Optional developer-only input for the match preview. No trial token, request
// path or remote call. Only pre-kickoff probabilities for the requested match.
import { readFile } from "node:fs/promises";
export const dynamic = "force-dynamic";
const good = (p) =>
  Array.isArray(p) &&
  p.length === 3 &&
  p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
  Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 0.01;

// An archive can hold operator snapshots from the upstream feed, in addition
// to the trial. A last-seen price is never promoted to a closing price.
function quotes(rows, id) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter(
      (r) =>
        r.match === id &&
        Number.isFinite(Date.parse(r.at)) &&
        Array.isArray(r.prices) &&
        r.prices.length === 3 &&
        r.prices.every((x) => Number.isFinite(x) && x > 1),
    )
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const read = (r) => {
    if (!r) return;
    const total = r.prices.reduce((a, n) => a + 1 / n, 0);
    const [home, draw, away] = r.prices.map((n) => 1 / n / total);
    return { home, draw, away, at: r.at };
  };
  const observations = list
    .filter(
      (r) =>
        r.stage === "live" &&
        Number.isInteger(r.minute) &&
        r.minute >= 0 &&
        r.minute <= 120,
    )
    .map(({ minute, at, prices }) => ({ minute, at, prices }));
  return {
    observations,
    opening: read(list.find((r) => r.stage === "opening")),
    latest: read(list.findLast((r) => r.stage === "prematch")),
    closing: read(list.findLast((r) => r.stage === "closing")),
  };
}
export async function GET(request) {
  const reply = (value, status = 200) =>
    Response.json(value, {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  const id = new URL(request.url).searchParams.get("match");
  if (
    process.env.NEXT_PUBLIC_MATCH_EVENT_PREVIEW !== "1" ||
    !process.env.VEGA_LOCAL_TRIAL ||
    !/^m_\w+$/.test(id) ||
    request.headers.get("sec-fetch-site") !== "same-origin" ||
    !/^(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(
      request.headers.get("host") || "",
    )
  )
    return reply({}, 404);
  try {
    const archive = JSON.parse(
      await readFile(process.env.VEGA_LOCAL_TRIAL, "utf8"),
    );
    const market = quotes(archive.quotes, id);
    const matches = (archive.matches ?? []).filter(
      (m) =>
        !m.excluded &&
        Date.parse(m.pre?.at) < Date.parse(m.kickoff) &&
        good(m.pre.current),
    );
    const game = matches.find((m) => m.id === id);
    if (!game) return reply(market);
    const models = Object.fromEntries(
      ["current", "lem", "matchnet"]
        .filter((key) => good(game.pre[key]))
        .map((k) => [k, game.pre[k]]),
    );
    const results = matches.filter(
      (m) =>
        m.id !== id &&
        Array.isArray(m.score) &&
        m.score.length === 2 &&
        m.score.every(Number.isInteger) &&
        m.finishedAt &&
        Date.parse(m.finishedAt) < Date.parse(game.kickoff),
    );
    const bands = Array.from({ length: 10 }, (_, i) => {
      const sample = results.filter(
        (m) => Math.min(9, Math.floor(m.pre.current[0] * 10)) === i,
      );
      return {
        n: sample.length,
        wins: sample.filter((m) => m.score[0] > m.score[1]).length,
      };
    });
    return reply({ ...market, at: game.pre.at, models, bands });
  } catch {
    return reply({});
  }
}
