/**
 * Red before code: docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md, N1. No database.
 * PostgreSQL refuses a value that is sent and never written in the statement ("could not determine data type of parameter"): a 503,
 * whatever the season holds. Every combination of the directory's filters is asked here, and each value of each statement looked for.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlayerReadRoute } from "../src/routes/players.mjs";

// What a request can carry. Each list changes which parts the statement is made of; "" is the filter left out.
const FILTERS = [
  ["", "league=l_wideAA", "leagues=l_wideAA,l_wideBB"],
  ["", "q=la", "q=egal", "q=egal 7", "q=jude berrin", "q=·"],
  ["", "teams=t_w31005,t_w31006"],
  ["", "minutes=0"],
  ["", "pos=D", "group=O"],
  ["", "venue=home", "from=2026-09-01", "from=2026-11-01&to=2026-11-30", "role=sub&result=win", "match=m_aaac01"],
  ["", "sort=goals&basis=total", "sort=name", "ranking=score", "ranking=clinical"],
  ["", "whole=1", "page=40", "detail=profile"],
];
// What each adds is a condition or a value of its own: they are dealt out over the combinations above, and the test checks that each one
// met every filter.
const TURNS = [["", "stats=goals:1,passAccuracy:50"], ["", "gmin=60", "smin=20"], ["", "minTotalMinutes=900"], ["", "generation=7"], [false, true]];
const combinations = (lists) => lists.reduce((all, list) => all.flatMap((kept) => list.map((next) => [...kept, next])), [[]]);

const DONE = new Error("the selection was asked");
/** The statements of one request, its selection the last; `named`: the name typed is one a source gives a player. */
async function statements(query, named) {
  const asked = [];
  const read = async (sql, values = []) => {
    asked.push({ sql, values });
    if (/vega:v2:players(:rollup|:appearances)?\*/.test(sql)) throw DONE;
    if (/vega:v2:players:named/.test(sql)) return named ? [{ player_id: 7 }, { player_id: 9 }] : [];
    if (/ AS season_id/.test(sql)) return [{ season_id: 2026, ids: [1, 2] }];
    return [{ generation: "7" }];
  };
  const url = new URL(`https://api.test/api/read/players?season=2026/2027&${query}`);
  await assert.rejects(createPlayerReadRoute(read, { clock: () => Date.parse("2026-12-25T10:00:00Z") })(new Request(url), url.pathname, url.searchParams), DONE, query);
  return asked;
}
/** The values a statement never writes, and the ones it writes without a value. */
const strays = ({ sql, values }) => {
  const written = new Set([...sql.matchAll(/\$(\d+)/g)].map((found) => Number(found[1])));
  return [...values.keys()].map((i) => i + 1).filter((n) => !written.delete(n)).concat([...written]);
};

test("N1: every combination of filters: each value sent is written in the statement, and the other way round", async () => {
  const faults = [], seen = new Set(), met = new Set(), every = combinations(FILTERS);
  for (const [i, kept] of every.entries()) {
    // A fixed scatter of the combination's number (Knuth's multiplier): the same turns at every run.
    const turns = TURNS.map((list, t) => list[(Math.imul(i * TURNS.length + t + 1, 2654435761) >>> 12) % list.length]);
    // A profile is never pinned to a generation (parsePlayerRead).
    if (kept.includes("detail=profile")) turns[3] = "";
    for (const filter of kept) for (const turn of turns) met.add(`${filter} ${turn}`);
    const named = turns.pop(), query = [...kept, ...turns].filter(Boolean).join("&");
    for (const statement of await statements(query, named)) {
      seen.add(/vega:v2:([a-z:]+)\*/.exec(statement.sql)?.[1] ?? "");
      const stray = strays(statement);
      if (stray.length) faults.push(`${query}${named ? " (named)" : ""}: ${stray.map((n) => "$" + n)}`);
    }
  }
  const unmet = FILTERS.flat().flatMap((filter) => TURNS.flat().filter((turn) => !met.has(`${filter} ${turn}`)).map((turn) => `${filter} ${turn}`));
  assert.deepEqual(unmet, ["detail=profile generation=7"]);
  assert.deepEqual(["players", "players:appearances", "players:named", "players:rollup"].filter((name) => !seen.has(name)), [], "the three statements and the names");
  assert.equal(faults.length, 0, `${faults.length} of ${every.length} combinations, the first: ${faults.slice(0, 5).join("\n")}`);
});
