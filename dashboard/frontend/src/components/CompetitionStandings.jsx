import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { Empty, Media, Segments, Skeleton } from "./UI.jsx";
import { StandingsTableSkeleton } from "./CompetitionSkeleton.jsx";
import { PhoneFoldToggle, usePhoneFold } from "./PhoneFold.jsx";
import NationalFlag from "./NationalFlag.jsx";
import { nationalFlagCode } from "../services/national-flags.js";
import {
  normalizeText,
  number,
  date,
  seasonLabel,
} from "../services/format.js";
import { useResource, json } from "../services/resources.js";
import { SPORTSCORE_LEAGUES } from "../services/sportscore-standings.js";
import { hasUefaStandings } from "../services/uefa-standings.js";
import { cupWorkerSnapshot } from "../services/cup-worker-client.js";
import { WORLD_CUP_ID } from "../services/cup-catalog.js";
import {
  FEATURED_EUROPE_IDS,
  competitionCountry,
  isTopFlight,
} from "../services/competition-selector.js";
import { associationRanking } from "../services/catalog-client.js";
import { useResearch } from "../hooks/ResearchContext.jsx";
import {
  ZONES,
  associationRanks,
  europeanPlaces,
  legendZones,
  performanceSpots,
  seasonStartYear,
  standingZones,
} from "../services/standings-zones.js";
import {
  SIMPLE_LEAGUES,
  localizeStandingsGroup,
  localizeStandingsStage,
  plainLeagueTable,
  resultDerived,
  standingsFromFixtures,
  standingsPhaseGroups,
  hasCompleteHomeAwaySchedule,
} from "../services/competition-standings.js";
import { matchStandingsClubs } from "../services/standings-clubs.js";
import { useLeagueFates } from "../services/league-fates.js";
import { Term } from "./Hint.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal } from "../i18n/engine.js";
const zoneLabel = (zone, t) => {
  const key = `competitions.zone.${zone}`;
  const translated = t(key);
  return translated === key ? ZONES[zone]?.label || zone : translated;
};
const teamKey = (name) => normalizeText(name).replace(/[^a-z0-9]/g, "");
const isMatchTeam = (row, club, teams) =>
  teams.some(
    (team) =>
      (team.id && (team.id === row.id || team.id === club?.id)) ||
      (team.name && teamKey(team.name) === teamKey(row.name)),
  );
/** Clubs the visitor saved, from every list. */
function useFollowedClubs() {
  const r = useResearch();
  return useMemo(
    () =>
      (r?.data.lists || []).flatMap((list) =>
        list.entries.filter((entry) => entry.kind === "clubs"),
      ),
    [r?.data],
  );
}
/**
 * European places of the competition's country, from the UEFA association
 * ranking of the season (edition = first year of the season) and the
 * performance spots of the season itself.
 */
export function useEuropeanPlaces(competition, season) {
  const f = useFootballData();
  const year = seasonStartYear(season),
    country = competitionCountry(competition),
    top = isTopFlight(competition, f.allCatalog || f.catalog || []),
    enabled = Boolean(top && year && country);
  const edition = (value) => () => associationRanking(value);
  const ranking = useResource(
    `uefa-associations:${year}`,
    edition(year),
    enabled,
  );
  const running = useResource(
    `uefa-associations:${year + 1}`,
    edition(year + 1),
    enabled,
  );
  return useMemo(() => {
    const rank = associationRanks(ranking.value).get(country);
    if (!rank) return { places: [] };
    const spots = running.value
      ? performanceSpots(running.value, year + 1)
      : null;
    return {
      places: europeanPlaces(rank, { eps: Boolean(spots?.has(country)) }),
      rank,
      performanceSpot: Boolean(spots?.has(country)),
      provisional: running.value?.rows?.some(
        (row) => row.sourceRow?.overallRanking?.numberOfTeamsStillInPlaying > 0,
      ),
    };
  }, [ranking.value, running.value, country, year]);
}
export function ZoneLegend({ zones, places, observed = false }) {
  const { lang, t } = useI18n();
  // On a phone the legend opens on demand, under the table.
  const legend = usePhoneFold();
  const items = legendZones(zones);
  if (!items.length) return null;
  return (
    <div className="standings-legend-fold" {...legend.fold}>
      <PhoneFoldToggle
        {...legend.toggle}
        label={t("competitions.legendToggle")}
      />
      <div
        className="standings-legend phone-fold-part"
        aria-label={t("competitions.legendToggle")}
      >
        {items.map((zone) => (
          <span key={zone} data-zone={zone}>
            <i aria-hidden="true" />
            {zoneLabel(zone, t)}
          </span>
        ))}
        {observed ? (
          <small>{t("competitions.legendObserved")}</small>
        ) : (
          places?.rank && (
            <small>
              {lang === "fr" ? (
                <>
                  Places européennes selon le classement UEFA des pays (
                  {places.rank}
                  <sup>{places.rank === 1 ? "er" : "e"}</sup>
                  {places.performanceSpot
                    ? ", place de performance européenne"
                    : ""}
                  {places.provisional ? ", provisoire" : ""}), hors vainqueurs
                  de coupe.
                </>
              ) : (
                t("competitions.legendUefa", {
                  rank: formatOrdinal(places.rank, lang),
                  perf: places.performanceSpot
                    ? t("competitions.legendPerfSpot")
                    : "",
                  prov: places.provisional
                    ? t("competitions.legendProvisional")
                    : "",
                })
              )}
            </small>
          )
        )}
      </div>
    </div>
  );
}
const followedTeam = (row, club, followed) =>
  followed.length > 0 && isMatchTeam(row, club, followed);
function clubHref(f, competition, season, cup, row, club) {
  const bucket = seasonLabel(season);
  return f.href("/clubs/", {
    id: club?.id || "",
    clubLeague: competition.id,
    clubLeagueName: competition.name || "",
    clubSeason: String(season),
    clubTeam: row.name,
    clubCup: cup ? "1" : "",
    season: f.manifest?.seasons?.some((item) => item.id === bucket)
      ? bucket
      : f.season,
  });
}
// Keep the full table for rank, zones and qualification calculations. Scope
// only the displayed rows, and only if both clubs resolve unambiguously.
function useMatchRange(compact, teams, rows = [], clubs = []) {
  const { td } = useI18n();
  const [all, setAll] = useState(false);
  const positions =
    compact && teams.length === 2 && rows.length > 12
      ? teams.map((team) =>
          rows.flatMap((row, i) =>
            isMatchTeam(row, clubs[i], [team]) ? [i] : [],
          ),
        )
      : [];
  const enabled =
    positions.length === 2 &&
    positions.every((p) => p.length === 1) &&
    positions[0][0] !== positions[1][0];
  const visible = (i) =>
    !enabled ||
    all ||
    i === 0 ||
    positions.some(([index]) => Math.abs(index - i) <= 2);
  return {
    visible,
    gap: (i) => (i > 0 && !visible(i - 1)) || undefined,
    controls: enabled && (
      <div
        className="ma-topics"
        role="group"
        aria-label={td("match.tab.standings")}
      >
        {["nearby", "all"].map((key) => (
          <button
            type="button"
            key={key}
            data-table-scope={key}
            aria-pressed={all === (key === "all")}
            onClick={() => setAll(key === "all")}
          >
            {td(
              key === "all" ? "match.review.allTable" : "match.review.nearby",
            )}
          </button>
        ))}
      </div>
    ),
  };
}

function ResultStandings({
  compact,
  matches,
  split = "all",
  source,
  highlightTeams = [],
  competition,
  season,
}) {
  const f = useFootballData();
  const { t, formatDate } = useI18n();
  const scoped = split !== "all";
  const table = useMemo(
    () =>
      standingsFromFixtures(matches, {
        venue: split,
        last: split === "five" ? 5 : split === "ten" ? 10 : undefined,
      }),
    [matches, split],
  );
  const followed = useFollowedClubs();
  const places = useEuropeanPlaces(competition, season);
  const fates = useLeagueFates(competition?.id, seasonLabel(season)).value;
  const { zones, observed } = scoped
    ? { zones: [] }
    : standingZones(table.rows || [], {
        european: places.places,
        competitionId: competition?.id,
        fates,
      });
  const range = useMatchRange(compact, highlightTeams, table.rows);
  if (table.complexSchedule)
    return <Empty>{t("competitions.complexFormat")}</Empty>;
  if (!table.played)
    return <Empty>{t("competitions.noResultsForStandings")}</Empty>;
  return (
    <div className="competition-standings">
      {range.controls}
      {!scoped && (
        <div className="standings-meta">
          <span>
            {t("competitions.matchesCounted", { count: number(table.played) })}
            {table.lastDate
              ? t("competitions.lastMatchOn", {
                  date: formatDate
                    ? formatDate(table.lastDate)
                    : date(table.lastDate),
                })
              : ""}
          </span>
        </div>
      )}
      <div
        className="table-scroll standings-scroll"
        role="region"
        aria-label={t("competitions.standingsRegionAria")}
        tabIndex={0}
      >
        <table className="data-table standings-table">
          <caption className="sr-only">
            {t("competitions.standingsDerivedCaption")}
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">
                <Term label="Équipe">{t("calendar.team")}</Term>
              </th>
              <th scope="col">
                <Term label="Pts">{t("competitions.colPts")}</Term>
              </th>
              <th scope="col">
                <Term label="J">{t("competitions.colPlayed")}</Term>
              </th>
              <th scope="col">
                <Term label="G">{t("competitions.colWon")}</Term>
              </th>
              <th scope="col">
                <Term label="N">{t("competitions.colDrawn")}</Term>
              </th>
              <th scope="col">
                <Term label="D">{t("competitions.colLost")}</Term>
              </th>
              <th scope="col">
                <Term label="BP">{t("competitions.colGF")}</Term>
              </th>
              <th scope="col">
                <Term label="BC">{t("competitions.colGA")}</Term>
              </th>
              <th scope="col">
                <Term label="Diff.">{t("competitions.colGD")}</Term>
              </th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map(
              (row, index) =>
                range.visible(index) && (
                  <tr
                    data-rank-gap={range.gap(index)}
                    key={row.id}
                    data-match-team={
                      isMatchTeam(row, null, highlightTeams) || undefined
                    }
                    data-followed={
                      followedTeam(row, null, followed) || undefined
                    }
                    data-zone={zones[index] || undefined}
                    title={
                      zones[index] ? zoneLabel(zones[index], t) : undefined
                    }
                  >
                    <td>{index + 1}</td>
                    <th scope="row">
                      <Link
                        prefetch={false}
                        className="standings-team"
                        href={clubHref(f, competition, season, false, row, row)}
                      >
                        {competition.id === WORLD_CUP_ID &&
                        nationalFlagCode(row.name, season) ? (
                          <NationalFlag name={row.name} season={season} />
                        ) : (
                          <Media name={row.name} url={row.imageUrl} />
                        )}{" "}
                        <span>{row.name}</span>
                      </Link>
                    </th>
                    <td className="standings-points">{row.points}</td>
                    <td>{row.played}</td>
                    <td>{row.wins}</td>
                    <td>{row.draws}</td>
                    <td>{row.losses}</td>
                    <td>{row.goalsFor}</td>
                    <td>{row.goalsAgainst}</td>
                    <td>
                      {row.difference > 0 ? "+" : ""}
                      {row.difference}
                    </td>
                  </tr>
                ),
            )}
          </tbody>
        </table>
      </div>
      {!scoped && (
        <ZoneLegend zones={zones} places={places} observed={observed} />
      )}
      <p className="standings-note">
        {t("competitions.derivedDisclaimer")}
        {table.excluded
          ? t("competitions.excludedMatches", { count: table.excluded })
          : ""}
      </p>
    </div>
  );
}
function SportscoreTable({
  compact,
  table,
  index,
  multiple,
  matches,
  highlightTeams,
  places,
  fates,
  competition,
  season,
  cup,
  derived = false,
}) {
  const f = useFootballData();
  const { t } = useI18n();
  const followed = useFollowedClubs();
  // European places only apply to a single league table.
  const { zones, observed } = multiple
    ? { zones: [], observed: false }
    : standingZones(table.rows, {
        european: places?.places || [],
        competitionId: competition.id,
        fates,
      });
  const clubs = useMemo(() => {
    const resolved = matchStandingsClubs(table.rows, matches);
    const indexed = new Map();
    for (const match of matches || [])
      for (const team of [match.home_team, match.away_team])
        if (team?.id) indexed.set(team.id, team);
    // A row that names its club by id is that club, with or without a fixture of it.
    return table.rows.map(
      (row, i) =>
        indexed.get(row.id) ||
        resolved[i] ||
        (row.id
          ? { id: row.id, name: row.name, image_url: row.imageUrl }
          : undefined),
    );
  }, [table.rows, matches]);
  const display = (value) => (value == null ? "—" : number(value));
  const range = useMatchRange(
    compact && !multiple,
    highlightTeams,
    table.rows,
    clubs,
  );
  const tableTitle = table.name ? localizeStandingsGroup(table.name, t) : "";
  return (
    <section className="standings-group">
      {range.controls}
      {/* The base names its own single table after the league: the card already does. */}
      {(multiple || (tableTitle && !derived)) && (
        <h3>
          {tableTitle || t("competitions.tableIndex", { index: index + 1 })}
        </h3>
      )}
      <div
        className="table-scroll standings-scroll"
        role="region"
        aria-label={
          tableTitle
            ? t("competitions.standingsNamedAria", { name: tableTitle })
            : t("competitions.standingsRegionAria")
        }
        tabIndex={0}
      >
        <table className="data-table standings-table">
          <caption className="sr-only">
            {derived
              ? t("competitions.standingsDerivedCaption")
              : tableTitle
                ? t("competitions.standingsNamedCaption", { name: tableTitle })
                : t("competitions.standingsTab")}
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">
                <Term label="Équipe">{t("calendar.team")}</Term>
              </th>
              <th scope="col">
                <Term label="Pts">{t("competitions.colPts")}</Term>
              </th>
              <th scope="col">
                <Term label="J">{t("competitions.colPlayed")}</Term>
              </th>
              <th scope="col">
                <Term label="G">{t("competitions.colWon")}</Term>
              </th>
              <th scope="col">
                <Term label="N">{t("competitions.colDrawn")}</Term>
              </th>
              <th scope="col">
                <Term label="D">{t("competitions.colLost")}</Term>
              </th>
              <th scope="col">
                <Term label="BP">{t("competitions.colGF")}</Term>
              </th>
              <th scope="col">
                <Term label="BC">{t("competitions.colGA")}</Term>
              </th>
              <th scope="col">
                <Term label="Diff.">{t("competitions.colGD")}</Term>
              </th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => {
              if (!range.visible(i)) return null;
              const key = normalizeText(row.name).replace(/[^a-z0-9]/g, "");
              const club = clubs[i];
              const identity = (
                <>
                  {competition.id === WORLD_CUP_ID &&
                  nationalFlagCode(row.name, season) ? (
                    <NationalFlag name={row.name} season={season} />
                  ) : (
                    <Media
                      name={row.name}
                      url={row.imageUrl}
                      fallbackUrl={club?.image_url || club?.imageUrl}
                    />
                  )}
                  <span>{row.name}</span>
                </>
              );
              return (
                <tr
                  key={key + ":" + i}
                  data-rank-gap={range.gap(i)}
                  data-match-team={
                    isMatchTeam(row, club, highlightTeams) || undefined
                  }
                  data-followed={followedTeam(row, club, followed) || undefined}
                  data-zone={zones[i] || undefined}
                  title={zones[i] ? zoneLabel(zones[i], t) : undefined}
                >
                  <td>{display(row.position)}</td>
                  <th scope="row">
                    <Link
                      prefetch={false}
                      className="standings-team"
                      href={clubHref(f, competition, season, cup, row, club)}
                    >
                      {identity}
                    </Link>
                  </th>
                  <td className="standings-points">{display(row.points)}</td>
                  <td>{display(row.played)}</td>
                  <td>{display(row.wins)}</td>
                  <td>{display(row.draws)}</td>
                  <td>{display(row.losses)}</td>
                  <td>{display(row.goalsFor)}</td>
                  <td>{display(row.goalsAgainst)}</td>
                  <td>
                    {row.difference == null
                      ? "—"
                      : (row.difference > 0 ? "+" : "") +
                        number(row.difference)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ZoneLegend
        zones={zones}
        places={multiple ? null : places}
        observed={observed}
      />
    </section>
  );
}

// The league opens on the published standings. A venue or recent-form
// selection requests full fixtures once, independently of the match list.
export default function CompetitionStandings(props) {
  const { competition, season, showSplits } = props;
  if (!showSplits || !SIMPLE_LEAGUES.has(competition.id))
    return <SeasonTable {...props} />;
  return <LeagueTable key={`${competition.id}:${season}`} {...props} />;
}

function LeagueTable(props) {
  const { t, td } = useI18n();
  const [split, setSplit] = useState("all");
  const filters = useRef(null);
  const { onNeedFixtures } = props;
  useEffect(() => {
    const sync = () => {
      const key = window.location.hash.slice(1);
      const next = ["home", "away", "five", "ten"].includes(key) ? key : "all";
      if (next !== "all") onNeedFixtures?.();
      setSplit(next);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [onNeedFixtures]);
  // Restore deep links without scrolling the document or moving focus.
  useEffect(() => {
    const active = filters.current.querySelector('[aria-pressed="true"]');
    const bar = active?.parentElement;
    if (!bar || bar.scrollWidth <= bar.clientWidth) return;
    const item = active.getBoundingClientRect();
    const bounds = bar.getBoundingClientRect();
    if (item.left < bounds.left || item.right > bounds.right)
      bar.scrollLeft +=
        item.left - bounds.left + (item.width - bounds.width) / 2;
  }, [split]);
  return (
    <div data-table-split={split}>
      <div className="standings-split" ref={filters}>
        <Segments
          label={t("competitions.standingsTab")}
          value={split}
          onChange={(value) => {
            if (value !== "all") onNeedFixtures?.();
            setSplit(value);
            const url = new URL(window.location.href);
            url.hash = value === "all" ? "" : value;
            window.history.replaceState(window.history.state, "", url);
          }}
          items={[
            ["all", t("ui.allMasculine")],
            ["home", t("filters.venue.home")],
            ["away", t("filters.venue.away")],
            ["five", td("club.hero.lastMatches_other", { count: 5 })],
            ["ten", td("club.hero.lastMatches_other", { count: 10 })],
          ]}
        />
      </div>
      <SeasonTable {...props} split={split} />
    </div>
  );
}

function SeasonTable({
  split = "all",
  competition,
  season,
  matches,
  source,
  fixturesLoading = false,
  fixturesError,
  onRetry,
  onNeedFixtures,
  onStandings,
  highlightTeams = [],
  compact = false,
  // Read the table the API serves for this season, whichever it is (the official one,
  // else the one the base computes from the results), before any fixture is loaded.
  served = false,
}) {
  const f = useFootballData();
  const { t } = useI18n();
  const latest = competition?.seasons?.[0];
  const current = Boolean(latest) && String(latest) === String(season);
  const historicUefa = !current && hasUefaStandings(competition.id, season);
  const cup =
    competition.id === WORLD_CUP_ID ||
    FEATURED_EUROPE_IDS.includes(competition.id) ||
    competition.cupWorker;
  const servedSeason = served && !cup;
  const expectTable =
    servedSeason &&
    (Boolean(SPORTSCORE_LEAGUES[competition.id]) ||
      SIMPLE_LEAGUES.has(competition.id));
  const enabled =
    historicUefa ||
    (current && Boolean(SPORTSCORE_LEAGUES[competition.id])) ||
    servedSeason;
  const places = useEuropeanPlaces(competition, season);
  const fates = useLeagueFates(competition.id, seasonLabel(season)).value;
  const external = useResource(
    "sportscore-standings:" +
      competition.id +
      ":" +
      season +
      ":" +
      (f.manifest?.publicationVersion ||
        f.manifest?.scouting?.sourceDigest ||
        ""),
    () => {
      const url =
        "/api/standings?competition=" +
        encodeURIComponent(competition.id) +
        (historicUefa || (servedSeason && !current)
          ? "&season=" + encodeURIComponent(season)
          : "");
      return cup && !historicUefa
        ? cupWorkerSnapshot("standings", competition.id, String(season), url)
        : json(url);
    },
    enabled,
  );
  const [selectedStage, setSelectedStage] = useState(null);
  useEffect(() => {
    setSelectedStage(null);
  }, [competition.id, season]);
  const phaseLayout = useMemo(
    () => standingsPhaseGroups(external.value?.tables),
    [external.value?.tables],
  );
  const derived = resultDerived(external.value);
  const readable =
    Boolean(external.value?.tables?.length) &&
    (!derived || plainLeagueTable(competition, external.value.tables, season));
  useEffect(() => {
    if (!enabled || (!external.loading && !readable)) onNeedFixtures?.();
  }, [enabled, external.loading, readable, onNeedFixtures]);
  useEffect(() => {
    if (external.value) onStandings?.(external.value);
  }, [external.value, onStandings]);
  if (split === "all" && enabled && external.loading)
    return expectTable ? (
      <StandingsTableSkeleton label={t("competitions.loadingStandings")} />
    ) : (
      <Skeleton
        data-page-loading=""
        label={t("competitions.loadingStandings")}
        kind="table"
        lines={8}
      />
    );
  if (split === "all" && enabled && readable) {
    const activePhase =
      (phaseLayout.hasPhases &&
        phaseLayout.phases.find((phase) => phase.stage === selectedStage)) ||
      phaseLayout.phases[0];
    const tables = activePhase?.tables || [];
    const counted =
      tables.reduce(
        (sum, table) =>
          sum + table.rows.reduce((n, row) => n + (row.played || 0), 0),
        0,
      ) / 2;
    return (
      <div className="competition-standings">
        {phaseLayout.hasPhases && (
          <div
            className="segmented-control standings-phases"
            role="group"
            aria-label={t("competitions.phaseAria")}
          >
            {phaseLayout.phases.map((phase) => (
              <button
                key={phase.stage}
                type="button"
                aria-pressed={phase.stage === activePhase.stage}
                onClick={() => setSelectedStage(phase.stage)}
              >
                {localizeStandingsStage(phase.stage, t)}
              </button>
            ))}
          </div>
        )}
        {derived && (
          <div className="standings-meta">
            <span>
              {t("competitions.matchesCounted", { count: number(counted) })}
            </span>
          </div>
        )}
        {tables.map((table, index) => (
          <SportscoreTable
            compact={compact}
            key={(activePhase?.stage || "single") + ":" + (table.name || index)}
            table={table}
            index={index}
            multiple={tables.length > 1}
            matches={matches}
            highlightTeams={highlightTeams}
            places={places}
            fates={fates}
            competition={competition}
            season={season}
            cup={cup}
            derived={derived}
          />
        ))}
        {!phaseLayout.hasPhases &&
          tables.length > 1 &&
          tables.some((table) => !table.name) && (
            <p className="standings-note">{t("competitions.unnamedPhases")}</p>
          )}
      </div>
    );
  }
  if (fixturesLoading && !fixturesError)
    return expectTable ? (
      <StandingsTableSkeleton label={t("competitions.loadingStandings")} />
    ) : (
      <Skeleton
        data-page-loading=""
        label={t("competitions.loadingStandings")}
        kind="table"
        lines={8}
      />
    );
  if (fixturesError)
    return (
      <div className="standings-unavailable">
        <p role="status">{fixturesError}</p>
        <button className="button button-secondary" onClick={onRetry}>
          {t("errors.retry")}
        </button>
      </div>
    );
  if (
    SIMPLE_LEAGUES.has(competition.id) ||
    hasCompleteHomeAwaySchedule(matches)
  )
    return (
      <ResultStandings
        split={split}
        compact={compact}
        matches={matches}
        source={source}
        highlightTeams={highlightTeams}
        competition={competition}
        season={season}
      />
    );
  if (enabled && external.error)
    return (
      <div className="standings-unavailable">
        <p role="status">{t("competitions.standingsTempUnavailable")}</p>
        <button className="button button-secondary" onClick={external.retry}>
          {t("errors.retry")}
        </button>
      </div>
    );
  return (
    <Empty>
      {!current
        ? t("competitions.noSeasonStandings")
        : t("competitions.standingsUnavailableNow")}
    </Empty>
  );
}
