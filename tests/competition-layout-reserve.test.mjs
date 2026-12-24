/**
 * Competition/league page layout reservation: domestic league standings render a full-height
 * table skeleton while loading, and the highlights column holds its place above LeagueRoundCards
 * while preview fixtures load (eliminating the 0.42–0.56 phone CLS measured on Bundesliga, LaLiga,
 * and Azerbaijan Premier).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (rel) => readFile(root + rel, "utf8");

test("CompetitionSkeleton exports standalone StandingsTableSkeleton and CompetitionHighlightsSkeleton", async () => {
  const src = await read("dashboard/frontend/src/components/CompetitionSkeleton.jsx");
  assert.match(src, /export function StandingsTableSkeleton\(/);
  assert.match(src, /rows = 18/);
  assert.match(src, /data-page-loading/);
  assert.match(src, /export function CompetitionHighlightsSkeleton\(/);
  assert.match(src, /data-highlights-loading/);
});

test("CompetitionStandings uses StandingsTableSkeleton for served league tables while loading", async () => {
  const src = await read("dashboard/frontend/src/components/CompetitionStandings.jsx");
  assert.match(src, /import \{ StandingsTableSkeleton \} from "\.\/CompetitionSkeleton\.jsx"/);
  const uses = src.match(/<StandingsTableSkeleton\b/g) || [];
  assert.equal(uses.length, 2, "both external.loading and fixturesLoading branches should reserve table height");
});

test("CompetitionEdition renders CompetitionHighlightsSkeleton while overview fixtures load", async () => {
  const src = await read("dashboard/frontend/src/components/CompetitionEdition.jsx");
  assert.match(src, /import \{ CompetitionHighlightsSkeleton \} from "\.\/CompetitionSkeleton\.jsx"/);
  assert.match(src, /overviewFixturesLoading\s*\?\s*\(\s*<CompetitionHighlightsSkeleton \/>/);
});

test("skeletons.css mirrors CompetitionHighlights responsive side grid at <= 1050px and <= 640px", async () => {
  const css = await read("dashboard/frontend/src/skeletons.css");
  assert.match(css, /@media \(max-width: 1050px\)[\s\S]*?\.competition-skeleton-side[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*?\.competition-skeleton-side[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/);
});
