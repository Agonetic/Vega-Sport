// Reads recent finished matches from the public API and checks « Tournants » on each one:
// is it offered, does it follow the page's probabilities, do its parts add up?
// node docs/audits/2026-12-23/preuves/tournants/matchs-reels.mjs [matches per league]
import { reviewShots } from "../../../../../dashboard/frontend/src/services/match-summary.js";
import {
  closest,
  matchTurns,
  play,
  stateAt,
} from "../../../../../dashboard/frontend/src/services/match-turns.js";
const API = "https://dngp6kh9jx2bl.cloudfront.net/api";
const read = async (path) => {
  const answer = await fetch(API + path, {
    headers: { "user-agent": "Mozilla/5.0 Chrome/140" },
  });
  return answer.ok ? answer.json() : null;
};
const each = Number(process.argv[2]) || 25;
const leagues = [
  "l_4WFCIZ",
  "l_3FJFUl",
  "l_0bfbkO",
  "l_1Isor4",
  "l_2WZ2tt",
  "l_2Mh0jT",
];
const queue = (
  await Promise.all(
    leagues.map(async (league) => {
      const d = await read(
        `/fixtures/season?league=${league}&season=2026%2F2027&detail=nav`,
      );
      return (d?.data?.matches || [])
        .filter((m) => m.status === "finished")
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, each)
        .map((m) => ({ ...m, league }));
    }),
  )
).flat();
const asked = queue.length,
  refused = {},
  gaps = [];
let offered = 0,
  open = 0,
  options = 0;
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let m; (m = queue.shift());) {
      const [past, shots, summary] = await Promise.all([
        read(`/forecasts/live?match=${m.id}`),
        read(`/matches/${m.id}/shots`),
        read(`/matches/${m.id}/summary`),
      ]);
      const no = (why) => (refused[why] ??= []).push(m.id);
      const info = summary?.data?.match;
      if (!info) no("no summary");
      else if (!shots) no("no shots");
      else {
        const review = reviewShots({
          home: info.home,
          away: info.away,
          shots: (shots.data.periods || []).flatMap((p) =>
            p.shots.map((s) => ({
              id: s.id,
              period: p.period,
              playerId: s.player?.id,
              playerName: s.player?.name,
              teamId: s.team_id,
              x: s.x,
              y: s.y,
              xg: s.expected_goals,
              xgot: s.expected_goals_on_target,
              vegaXg: s.expected_goals_vega,
              agoneticXgot: s.agonetic_xgot ?? null,
              minute: s.minute,
              minuteAdded: s.minute_added,
              isBlocked: s.is_blocked,
              type: s.is_own_goal ? "OwnGoal" : s.event_type,
              isGoal: s.is_goal ?? ["Goal", "OwnGoal"].includes(s.event_type),
              isOwnGoal: s.is_own_goal ?? s.event_type === "OwnGoal",
              isOnTarget: s.is_on_target,
            })),
          ),
        });
        const game = matchTurns(review, past);
        if (!game) {
          no(
            !past
              ? "no probabilities"
              : !review.hasVega
                ? "no Vega xG"
                : past.extraTime
                  ? "extra time"
                  : !review.rows[0]?.score
                    ? "goals do not make the score"
                    : "goals differ from the model's",
          );
          continue;
        }
        offered++;
        const real = play(game, 0);
        const sum =
          real.start +
          real.clock +
          Object.values(real.causes).reduce((t, [h, a]) => t + h + a, 0);
        if (Math.abs(sum - real.end) > 1e-9) open++;
        let gap = 0,
          at = 0;
        for (const p of past.points.slice(0, 90)) {
          const odds = game.odds(p.minute, stateAt(real, p.minute));
          const d = Math.max(
            Math.abs(odds[0] - p.home),
            Math.abs(odds[1] - p.draw),
            Math.abs(odds[2] - p.away),
          );
          if (d > gap) [gap, at] = [d, p.minute];
        }
        gaps.push([gap, m.id, at]);
        options += [1, 0, -1].filter((t) => closest(game, t)).length;
      }
    }
  }),
);
gaps.sort((a, b) => b[0] - a[0]);
console.log({ asked, offered, refused, sumsOpen: open, options });
console.log(
  "gap to the page's curve: max",
  gaps[0],
  "| over the API's rounding:",
  gaps
    .filter(([g]) => g > 1.01e-4)
    .map(([g, id, at]) => `${id} ${g.toFixed(3)} at ${at}′`),
);
