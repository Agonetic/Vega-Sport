import { keptAnswer, keptStyles } from "../../../../src/server/kept-list.js";
import { currentSeason } from "../../../../src/server/report-data.js";

// Ten answers of the API and five leagues to rank: once for everyone.
export const dynamic = "force-static";
export const revalidate = 300;

export function generateStaticParams() {
  return [{ season: currentSeason().replace("/", "-") }];
}

export async function GET(_request, { params }) {
  return keptAnswer(keptStyles((await params).season));
}
