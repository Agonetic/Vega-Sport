import { useMemo } from "react";
import { useFootball } from "./FootballContext.jsx";
import {
  anchored,
  leaguePhaseMatches,
  leagueStakesSteps,
  stakeOf,
} from "../services/analysis-models.js";
import {
  seasonProjectionResource,
  winProbabilityResource,
} from "../services/forecasts.js";
import { loadMatchNav } from "../services/match-nav.js";
import { inSlices, pool } from "../services/pool.js";
import { primeResource, useResource } from "../services/resources.js";
import { projectionZones } from "../services/standings-zones.js";

// A busy Saturday has 145 matches in 35 competitions: the first ones in the page's order.
const LEAGUES = 14,
  MATCHES = 80;
/** Fewer replays than the club's page: several leagues are played at once. */
const RUNS = 2000;

/** What the day's coming matches of one league change for their clubs: Map(match → [stake]).
 * In steps, as leagueStakesSteps. */
function* stakes(league, matches, projection, targets) {
  if (!projection?.teams?.length || !targets.length) return new Map();
  const zones = projectionZones(league, projection.teams);
  const goals = new Map(
    projection.teams.map((team) => [team.id, stakeOf(team.places, zones)]),
  );
  const phase = zones.includes("ko") ? leaguePhaseMatches(matches) : matches;
  const odds = yield* leagueStakesSteps(phase, {
    targets,
    reaches: (place, club) => goals.get(club)?.reaches(place) ?? false,
    official: projection.teams,
    runs: RUNS,
  });
  return new Map(
    [...(odds || [])].map(([id, clubs]) => [
      id,
      [...clubs]
        .filter(([club]) => goals.get(club))
        .map(([club, values]) => {
          const goal = goals.get(club),
            moved = anchored(values, goal.share);
          return {
            club,
            key: goal.key,
            now: goal.share,
            odds: moved,
            gap: moved.win - moved.loss,
          };
        })
        .sort((a, b) => b.gap - a.gap),
    ]),
  );
}

/**
 * groups: the day's competitions in the page's order, [{id, entries: [{fixture, kickoff}]}].
 * Each match with its forecast before kick-off, its expected goals and what it changes in the
 * season. { matches, total, loading, error, retry }.
 */
export default function useDayAnalysis(groups) {
  const f = useFootball();
  const version = f.manifest?.publicationVersion || "";
  const kept = useMemo(() => {
    let room = MATCHES;
    return groups
      .filter((group) => group.id)
      .slice(0, LEAGUES)
      .flatMap((group) => {
        const list = group.entries.slice(0, room);
        room -= list.length;
        return list.length ? [{ id: group.id, entries: list }] : [];
      });
  }, [groups]);
  const key = kept
    .flatMap((group) =>
      group.entries.map((e) => e.fixture.id + e.fixture.status[0]),
    )
    .join();
  const resource = useResource(
    `day-analysis:${version}:${key}`,
    async ({ signal }) => {
      const seasons = new Map(),
        projections = new Map(),
        before = new Map(),
        changes = new Map();
      const season = (group) => group.entries[0].fixture.season || f.season;
      const open = (group) =>
        group.entries.filter((e) => e.fixture.rates).map((e) => e.fixture.id);
      const missed = () => null;
      await pool(
        [
          ...kept.map((group) => async () => {
            const read = await primeResource(
              `match-nav:${group.id}:${season(group)}:${version}`,
              ({ signal } = {}) =>
                loadMatchNav(
                  f,
                  { league: group.id, season: season(group) },
                  { signal },
                ),
            ).catch(missed);
            seasons.set(group.id, read?.matches || []);
          }),
          ...kept
            .filter((group) => open(group).length)
            .map((group) => async () => {
              projections.set(
                group.id,
                await primeResource(
                  ...seasonProjectionResource(group.id, season(group)),
                ).catch(missed),
              );
            }),
          ...kept
            .flatMap((group) => group.entries)
            .filter((e) => e.fixture.status === "finished")
            .map(({ fixture }) => async () => {
              const answer = await primeResource(
                ...winProbabilityResource(fixture.id),
              ).catch(missed);
              const first = answer?.points?.[0];
              if (first && !(first.minute > 1)) before.set(fixture.id, first);
            }),
        ],
        // A day already left asks for nothing more, and is not calculated.
        (read) => signal.aborted || read(),
      );
      const leagues = function* () {
        for (const group of kept)
          for (const [id, list] of yield* stakes(
            group.id,
            seasons.get(group.id),
            projections.get(group.id),
            open(group),
          ))
            changes.set(id, list);
      };
      await inSlices(leagues(), signal);
      const side = (team, score, xg) => ({
        id: team?.id,
        name: team?.name || "",
        imageUrl: team?.image_url ?? team?.imageUrl,
        score: score ?? null,
        xg: xg ?? null,
      });
      return kept.flatMap((group) => {
        const known = new Map(seasons.get(group.id).map((m) => [m.id, m]));
        return group.entries.map(({ fixture, kickoff }) => {
          const row = known.get(fixture.id);
          return {
            id: fixture.id,
            league: group.id,
            season: fixture.season || f.season,
            kickoff,
            finished: fixture.status === "finished",
            home: side(fixture.home_team, fixture.score_home, row?.home.xg),
            away: side(fixture.away_team, fixture.score_away, row?.away.xg),
            outcome: row?.outcome,
            before: before.get(fixture.id) || null,
            forecast: fixture.forecast || null,
            rates: fixture.rates || null,
            stakes: changes.get(fixture.id) || [],
          };
        });
      });
    },
    Boolean(kept.length && f.statusKnown),
  );
  return {
    matches: resource.value || null,
    total: groups.reduce((sum, group) => sum + group.entries.length, 0),
    error: resource.error,
    retry: resource.retry,
  };
}
