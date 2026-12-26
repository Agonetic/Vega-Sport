/**
 * The end of a match on its page. The base has the score first, the events and the statistics some minutes later, each on
 * its own: until they are there, the feed's blocks stay (docs/audits/2026-12-26/FAILURE_MODES_FINAL_WHISTLE.md).
 */
import { isLiveWindow } from "./live-client.js";
import { liveStatRows } from "./match-live.js";
import { isFull } from "./remote-match.js";

export const CORE_TERMINAL_STATUSES = new Set([
  "finished",
  "abandoned",
  "postponed",
  "canceled",
  "awarded",
]);

/** The edge keeps a 404 up to a minute: what the final page did not get is asked once more after it (ms). */
export const ABSENT_KEPT = 75_000;

/** Nothing more is awaited from the base. `eventsDue`: the feed has events that the base has not yet. */
export function isSettled(match, now, { eventsDue = false } = {}) {
  if (!CORE_TERMINAL_STATUSES.has(match.status)) return false;
  if (match.summaryState === "pending") return false;
  if (match.status !== "finished") return true;
  return (
    (isFull(match) && !eventsDue) ||
    !isLiveWindow({ ...match, status: "in_play" }, now)
  );
}

/** The feed has events and has not been told that the base has them. */
export const eventsAhead = (feed) =>
  Boolean(feed?.events?.length) && feed.families?.events !== "core";

/** Whether the base has them: a failed read says no, the next one will tell. */
export const hasEvents = (id, read, signal) =>
  read(`/api/matches/${encodeURIComponent(id)}/events`, { signal }).then(
    () => true,
    () => false,
  );

/** The final page would lose what the feed of a finished match shows: its statistics or its events. */
export const feedAhead = (feed, match) =>
  feed?.status === "finished" &&
  (eventsAhead(feed) ||
    (!match.stats?.length &&
      Boolean(liveStatRows({ ...feed, families: null }, match))));

/** The feed beside a result the base has: one that still says "in play" is late, and the base's score is the right one, even
 * once the feed was told of it: a result corrected since reaches the feed later. */
export function feedAfterResult(feed, match) {
  if (!feed || match.status !== "finished" || match.summaryState === "pending")
    return feed;
  if (feed.status !== "finished") return null;
  const { home, away } = match;
  if (home.score == null || away.score == null) return feed;
  if (
    feed.families?.score === "core" &&
    feed.score?.home === home.score &&
    feed.score?.away === away.score
  )
    return feed;
  return {
    ...feed,
    score: { ...feed.score, home: home.score, away: away.score },
    families: { ...feed.families, score: "core" },
  };
}

const ALL_LIVE = { score: "live", events: "live", stats: "live" };

/** The feed as its blocks read it while they stay: as between the whistle and the base's score. */
export const heldFeed = (feed) => ({ ...feed, families: ALL_LIVE });
