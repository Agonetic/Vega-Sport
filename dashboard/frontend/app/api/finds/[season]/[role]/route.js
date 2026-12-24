import { keptAnswer, keptFinds } from "../../../../../src/server/kept-list.js";
import { currentSeason } from "../../../../../src/server/report-data.js";

// The API's own copy is forgotten after fifteen quiet minutes, and working it out again takes up to 3.6 s.
export const dynamic = "force-static";
export const revalidate = 300;

export function generateStaticParams() {
  const season = currentSeason().replace("/", "-");
  return ["O", "M", "D"].map((role) => ({ season, role }));
}

export async function GET(_request, { params }) {
  const { season, role } = await params;
  return keptAnswer(keptFinds(season, role));
}
