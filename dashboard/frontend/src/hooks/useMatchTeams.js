/**
 * The two teams' figures of a match's advanced data. The whole of it opens with the analyses' plan
 * (dashboard/shared/plan-access.js); without the plan, the three figures of the summary, on a public read of their own.
 */
import { useAccess } from "./useAccess.js";
import useMatchSection from "./useMatchSection.js";

export default function useMatchTeams(match) {
  const access = useAccess("matchAnalysis");
  return useMatchSection(
    match,
    access === "open" ? "advanced" : "territory",
    access !== "pending",
  );
}
