/* The match page holds the place of the blocks that arrive after its first paint: a block drawn late above
 * others pushes them (layout shift, 0.54 to 0.69 measured on a phone, WORKLOG 15 December 2026). A place is held
 * only for a block the page has reason to expect. Two limits, for two kinds of hold:
 * - a wait (the preview drawn at once, what follows the « minute par minute » card) hides what could already
 *   be shown, so it ends after HOLD_MS and the page goes on as it did before;
 * - a held place (the leaders, the strip, the fifth figures tile) stays while its reads are out. Closed by a
 *   timer it moved the page once, and the block arriving moved it again: 1.14 measured on a phone with an API
 *   answering in 5 s, against 0.4 to 0.7 before any place was held. PLACE_HOLD_MS is only there for a read
 *   that never ends or is never asked, so that it cannot leave an empty place for ever. */
import { useEffect, useState } from "react";

/** How long a wait lasts for reads that have not answered. */
export const HOLD_MS = 4000;

/** How long a held place stays for reads that have not answered: longer than any read that will answer. */
export const PLACE_HOLD_MS = 30000;

/* The shared reads' keys, as their own hooks name them (services/forecasts.js, services/match-grades.js): those
 * hooks give a value or nothing, not whether the read has answered (tests/match-layout-reserve.test.mjs keeps
 * the names in step). */
export const forecastKey = (matchId) => `match-forecast:${matchId || "none"}`;
export const winProbabilityKey = (matchId) =>
  `match-win-probability:${matchId || "none"}`;
export const gradesKey = (matchId) => `match-grades:${matchId || "none"}`;

/** Whether any of these reads (useResource's states) has neither a value nor an error yet. */
export const anyPending = (...states) =>
  states.some((state) => state?.loading === true);

/** Whether a finished match's summary announces the players' statistics its leaders are read from. */
export const expectsLeaders = (match) => match?.coverage?.playerStats === true;

/**
 * Whether what follows the « minute par minute » card waits for it. Without the summary's xG the card is only
 * drawn once the match's probabilities answer, above the shots and the grades: they wait for that answer
 * instead of being pushed by it. With the xG the card is there from the first paint, and nothing waits.
 */
export const holdsOverviewRest = ({ matchId, hasXg, probability, open }) =>
  Boolean(
    open && !hasXg && /^m_/.test(matchId || "") && anyPending(probability),
  );

const NEVER = Symbol("never");

/** True for `ms` after the mount, and again after `resetKey` changes (another match): the hold's time limit. */
export function useHoldWindow(resetKey, ms = HOLD_MS) {
  const [expired, setExpired] = useState(NEVER);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(resetKey), ms);
    return () => clearTimeout(timer);
  }, [resetKey, ms]);
  return expired !== resetKey;
}
