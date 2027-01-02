"use client";
import "../season-profile.css";
import "../player-profile-redesign.css";

import { playerStudyStyles } from "./player-study-styles.js";
import TopBarDetailActions from "./TopBarDetailActions.jsx";
import { CompetitionPicker } from "./CompetitionPicker.jsx";
import { expectPlayerPage } from "../services/player-page-reads.js";
import { playerRecordResource } from "../services/player-prefetch.js";
import React, {
  lazy,
  useCallback,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import { useFootballData, useFootballUI } from "../hooks/FootballContext.jsx";
import useActorRead from "../hooks/useActorRead.js";
import useVisibleIntent from "../hooks/useVisibleIntent.js";
import { actorReadParams } from "../services/actor-reads.js";
import { compactGeneration, readCompact } from "../services/compact-reads.js";
import {
  aggregateSeason,
  MIN_SEASON_MINUTES,
} from "../services/season-player.js";
import { buildCohorts } from "../services/scouting.js";
import { Missing, Segments, Skeleton } from "./UI.jsx";
import {
  BookmarkButton,
  ComparePlayerButton,
  ResearchTabs,
} from "./ResearchUI.jsx";
import Icon from "./Icon.jsx";
import Apart from "./Apart.jsx";
import { codeOf, part } from "../services/part-code.js";
import { ToolLink } from "./ToolLink.jsx";
import PlayerHonours, { usePlayerHonours } from "./PlayerHonours.jsx";
import PlayerOverviewRadar from "./PlayerOverviewRadar.jsx";
import PlayerProfileFilters from "./PlayerProfileFilters.jsx";
import PlayerScoutRail, {
  PlayerScoutExtras,
  PlayerScoutExtrasHonours,
  PlayerScoutExtrasTiles,
  PlayerScoutStrip,
  PlayerScoutTiles,
  usePlayerScoutData,
} from "./PlayerScoutRail.jsx";
import BackLink from "./BackLink.jsx";
import PlayerScoutOverview, {
  PlayerGames,
  PlayerScoutCompare,
  PlayerScoutStats,
} from "./PlayerScoutOverview.jsx";
import SettingsPicker from "./SettingsPicker.jsx";
import PlayerPresenceCard from "./PlayerPresenceCard.jsx";
const PlayerContextCompare = lazy(() => import("./PlayerContextCompare.jsx"));
import PlayerPassPartners from "./PlayerPassPartners.jsx";

import PlayerHalves from "./PlayerHalves.jsx";
import PlayerReturn from "./PlayerReturn.jsx";
const PlayerActionValues = lazy(() => import("./PlayerActionValues.jsx"));
import PlayerFaced from "./PlayerFaced.jsx";
import { ACTION_MIN_MINUTES } from "../services/player-actions.js";
import { MIN_HALF_MINUTES } from "../services/player-halves.js";
import { chartTokens } from "./PlayerScoutCharts.jsx";
import useCrestColours from "../hooks/useCrestColours.js";
import scout from "./PlayerScout.module.css";
import { profilesOfLevel, profileTeam } from "../services/player-cohort.js";
import MessiGoats from "./MessiGoats.jsx";
import {
  isWomensClub,
  levelPeerClubs,
  useEuropeLevels,
} from "../services/club-scout.js";
import { RankingProvider } from "./RankingDialog.jsx";
import {
  PlayerLevelGroup,
  PlayerLevelStatus,
  PlayerRankingDialog,
} from "./PlayerRanking.jsx";
import { MESSI_ID } from "../services/player-honours.js";
import { usePlayerPower } from "../services/ballon-dor.js";
import {
  cachedResource,
  primeResource,
  useResource,
} from "../services/resources.js";
import {
  MESSI_PORTRAIT,
  loadSummaryIdentity,
  resolvePlayerIdentity,
} from "../services/player-identity.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatLocalizedNumber,
  localizeBreakoutSignal,
  localizePeerGroup,
  localizeVegaParts,
} from "../i18n/details-client.js";
import PlanGate, { LockMark, PlanCount } from "./PlanGate.jsx";
import { useTools } from "../i18n/tools.js";
import { useAccess } from "../hooks/useAccess.js";

const TAB_CODE = {
  analysis: codeOf(() => import("./PlayerAnalysis.jsx")),
  scouting: codeOf(() => import("./PlayerScouting.jsx")),
  advanced: codeOf(() => import("./PlayerAdvancedStats.jsx")),
  similar: codeOf(() => import("./PlayerSimilarity.jsx")),
  evolution: codeOf(() => import("./PlayerScoutCareer.jsx")),
  physical: codeOf(() => import("./PlayerPhysical.jsx")),
};
const PlayerAnalysis = part(TAB_CODE.analysis);
const PlayerScouting = part(TAB_CODE.scouting);
const PlayerAdvancedStats = part(TAB_CODE.advanced);
const Similarity = part(TAB_CODE.similar);
const PlayerScoutCareer = part(TAB_CODE.evolution);
const PlayerPhysical = part(TAB_CODE.physical);
const SeasonShots = lazy(() => import("./SeasonShots.jsx"));
const SeasonStats = lazy(() => import("./PlayerSeasonStats.jsx"));
const CareerStats = lazy(() => import("./PlayerCareerStats.jsx"));
const PerformanceStats = lazy(() =>
  import("./PlayerSeasonStats.jsx").then(({ PlayerPerformanceStats }) => ({
    default: PlayerPerformanceStats,
  })),
);
// Keep match navigation next to the overview, ahead of the analytical tabs.
const TAB_KEYS = [
  ["overview", "player.tab.overview"],
  ["analysis", "analysis.tab"],
  ["games", "player.tab.games"],
  ["stats", "player.tab.stats"],
  ["scouting", "player.tab.scouting"],
  ["advanced", "player.tab.advanced"],
  ["physical", "player.tab.physical"],
  ["compare", "player.tab.compare"],
  ["similar", "player.tab.similar"],
  ["evolution", "player.tab.evolution"],
];
// Why a player's rank in Agonetic's ranking is provisional (the API's provisionalReason).
const PROVISIONAL_KEYS = {
  minutes: "player.provisional.minutes",
  league: "player.provisional.league",
  no_league: "player.provisional.no_league",
  national: "player.provisional.national",
  keeper_data: "player.provisional.keeper_data",
};
const STAT_MODE_KEYS = [
  ["total", "player.mode.total"],
  ["per90", "player.mode.per90"],
  ["perMatch", "player.mode.perMatch"],
];

/** The player's page (§ 87, piste B): « ← Joueurs » and the bar of choices on the title's line, the head card across
 *  the page (no identity column any more), then the tabbed analysis; the tiles and the honours go to the overview. */
function ProfileLayout({
  id,
  backHref,
  identity,
  profile,
  record,
  season,
  team,
  playingTime,
  vega,
  honours,
  actions,
  stripActions,
  onTab,
  bar,
  children,
}) {
  const { t } = useI18n();
  const railRef = useRef(null);
  const colour = useCrestColours(team);
  const fallbackUrl = id === MESSI_ID ? MESSI_PORTRAIT : undefined;
  const showIdentity = Boolean(identity.name);
  const data = usePlayerScoutData({
    id,
    profile,
    record,
    season,
    team,
    playingTime,
  });
  const extras = {
    fixtures: data.fixtures,
    tiles: (
      <PlayerScoutTiles
        data={data}
        vega={vega}
        season={season}
        profile={profile}
        onTab={onTab}
      />
    ),
    honours: honours ? (
      <section className="player-honours-band">
        <PlayerHonours name={identity.name || undefined} result={honours} />
      </section>
    ) : null,
  };
  return (
    <>
      {showIdentity && (
        <PlayerScoutStrip
          railRef={railRef}
          identity={identity}
          profile={profile}
          team={team}
          vega={vega}
          actions={stripActions}
        />
      )}
      <div className="player-page-stack ps-page" style={colour}>
        <style href="vega-player-report" precedence="profile">
          {playerStudyStyles}
        </style>
        <div className="player-top">
          {backHref && (
            <BackLink
              className="player-back"
              href={backHref}
              label={t("nav.players")}
            />
          )}
          {bar}
        </div>
        <div className="player-rail-wrap" ref={railRef}>
          <PlayerScoutRail
            data={data}
            identity={identity}
            fallbackUrl={fallbackUrl}
            showIdentity={showIdentity}
            team={team}
            actions={actions}
          />
        </div>
        <PlayerScoutExtras value={extras}>
          <div className="player-main">{children}</div>
        </PlayerScoutExtras>
      </div>
    </>
  );
}

/** The chosen season is being read, or could not be: a new read of the publication asks for it again. */
function SeasonOnItsWay({ children }) {
  const { refreshError, refreshManifest } = useFootballUI();
  if (!refreshError) return children;
  return <Missing read={{ error: refreshError, retry: refreshManifest }} />;
}
export default function PlayerSeasonProfile({
  id,
  backHref,
  rows,
  summaryProfile: profile,
  profiles,
  comparisonsReady: cohortReady = true,
  first,
  onNeedComparisons,
  onCohortHints,
  radarComparison,
}) {
  const f = useFootballData(),
    { t, td, locale } = useI18n(),
    { tl } = useTools(),
    params = useStaticQuery(useSearchParams());
  // Before its parts read: they take theirs from the page's one answer.
  expectPlayerPage(f.manifest, id, f.season);
  const allTabs = useMemo(
    () =>
      TAB_KEYS.map(([key, msgKey]) => [
        key,
        td(msgKey),
        TAB_FEATURES[key] && <LockMark feature={TAB_FEATURES[key]} />,
      ]),
    [td],
  );
  const historyTabs = useMemo(
    () => allTabs.filter(([key]) => key === "overview" || key === "stats"),
    [allTabs],
  );
  const statModes = useMemo(
    () =>
      STAT_MODE_KEYS.map(([value, msgKey]) => ({ value, label: td(msgKey) })),
    [td],
  );
  // Every played observation, whatever the match's status: the match log (VI-23 stage 6, §15).
  const logProfile = useMemo(() => aggregateSeason(rows, id), [rows, id]);
  // Of the whole season, whatever the filters: under these minutes, some reserved blocks do not exist.
  const seasonMinutes = useMemo(
    () =>
      (f.data?.appearances || []).reduce(
        (sum, row) => sum + ((row.playerId === id && row.minutes) || 0),
        0,
      ),
    [f.data?.appearances, id],
  );
  // Scouting reads a player's shots, chances and passes: a goalkeeper has none.
  const isKeeper = profile?.role?.group === "G";
  const tabs = useMemo(
    () => (isKeeper ? allTabs.filter(([key]) => key !== "scouting") : allTabs),
    [allTabs, isKeeper],
  );
  const knownIdentity = useMemo(
    () => resolvePlayerIdentity(id, profile, f.data?.appearances),
    [id, profile, f.data?.appearances],
  );
  const identityKey = `player-identity:${id}`;
  useEffect(() => {
    // Changing competitions can remount the profile with a different dataset.
    if (knownIdentity.name)
      void primeResource(identityKey, () => knownIdentity);
  }, [identityKey, knownIdentity]);
  const publishedProfile = useResource(
    ...playerRecordResource(id),
    Boolean(f.client && /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(id)),
  );
  const record = publishedProfile.value;
  const storedIdentity = cachedResource(identityKey);
  const generation = compactGeneration(f.manifest);
  const seasons = [
    f.season,
    ...(f.manifest?.seasons || []).map((s) => s.id),
  ].filter((season, index, all) => season && all.indexOf(season) === index);
  const relationalIdentity = useResource(
    `player-summary-identity:${id}:${seasons.join(",")}:${generation}`,
    ({ signal }) =>
      loadSummaryIdentity(id, seasons, generation, readCompact, signal),
    Boolean(
      !knownIdentity.name &&
      !record?.name &&
      !storedIdentity?.name &&
      seasons.length &&
      /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(id || ""),
    ),
  );
  const summaryIdentity = relationalIdentity.value;
  useEffect(() => {
    if (summaryIdentity?.name)
      void primeResource(identityKey, () => summaryIdentity);
  }, [identityKey, summaryIdentity]);
  const identity = useMemo(
    () =>
      resolvePlayerIdentity(id, profile, f.data?.appearances, {
        name: record?.name || storedIdentity?.name || summaryIdentity?.name,
        image_url:
          record?.image_url ||
          record?.imageUrl ||
          storedIdentity?.imageUrl ||
          summaryIdentity?.imageUrl,
      }),
    [id, profile, f.data?.appearances, record, storedIdentity, summaryIdentity],
  );
  const honours = usePlayerHonours(id);
  // The club of the finished matches; without one, of the observed ones.
  const team = useMemo(
    () =>
      profileTeam(
        profile.rows.length ? profile.rows : logProfile.rows,
        f.data?.teams,
        f.season,
      ),
    [profile.rows, logProfile.rows, f.data?.teams, f.season],
  );
  const [statsPane, setStatsPane] = useState("metrics");
  const [mode, setMode] = useState("per90"),
    [minMinutes, setMinMinutes] = useState(450);
  const requestedView = params?.get("playerView");
  // « Analyse » holds two views under one tab.
  const reliability = requestedView === "reliability";
  const view = reliability
    ? "analysis"
    : tabs.some(([key]) => key === requestedView)
      ? requestedView
      : "overview";
  const [overviewScope, setOverviewScope] = useState(null);
  const [matchChoice, setMatchChoice] = useState(null);
  const scopeKey = `${id}:${f.season}`;
  const selectedMatch = matchChoice?.scope === scopeKey ? matchChoice.id : null;
  const chooseMatch = (id) => setMatchChoice({ scope: scopeKey, id });
  const canSplit = view === "overview" || view === "games";
  const competition =
    canSplit &&
    overviewScope?.key === scopeKey &&
    profile.rows.some((row) => row.league === overviewScope.competition)
      ? overviewScope.competition
      : "all";
  // The competitions he played this season, most matches first: the bar's pills.
  const competitions = useMemo(() => {
    const names = new Map();
    for (const row of profile.rows)
      if (row.league) names.set(row.league, (names.get(row.league) || 0) + 1);
    return [...names].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [profile.rows]);
  const timeRows = useMemo(
    () =>
      competition === "all"
        ? rows
        : rows.filter((row) => row.league === competition),
    [rows, competition],
  );
  const timeTeam = useMemo(() => {
    if (competition === "all" && team) return team;
    return (
      profileTeam(timeRows, f.data?.teams, f.season, true) ||
      profileTeam(
        (f.data?.appearances || []).filter((row) => row.playerId === id),
        f.data?.teams,
        f.season,
        true,
      )
    );
  }, [
    competition,
    team,
    timeRows,
    f.data?.teams,
    f.data?.appearances,
    f.season,
    id,
  ]);
  const playingTime = { rows: timeRows, team: timeTeam, competition };
  const comparisonMinutes =
    view === "overview" ? MIN_SEASON_MINUTES : minMinutes;
  // Peers restricted to the clubs closest to the player's club in level.
  const [level, setLevel] = useState(true);
  const splitStats = view === "stats" && statsPane !== "metrics";
  // A locked tab compares him with nobody: its bar has no such choice.
  const viewLocked =
    useAccess(TAB_FEATURES[view] || "playerStats") !== "open" &&
    view in TAB_FEATURES;
  const everyFigure = useAccess("playerStats") === "open";
  const cohortView = COHORT_VIEWS.has(view) && !splitStats && !viewLocked;
  const europe = useEuropeLevels(level && cohortView);
  const levelPeers = useMemo(
    () =>
      level && europe.status === "ready" && team
        ? levelPeerClubs(europe.value, team.id)
        : null,
    [level, europe, team],
  );
  const levelOut = europe.status === "ready" && !levelPeers;
  // Until the levels are read, the page's HTML says whether his club has one (server/player-first.js).
  const brought = Boolean(first) && europe.status === "loading";
  const apart = isWomensClub(europe.value, team?.id);
  // GH #394 SP-7: narrow server cohort query to the active minTotalMinutes & levelPeers clubs
  // on COHORT_VIEWS only.
  const cohortTeamIds = useMemo(
    () =>
      cohortView && level && levelPeers ? [...levelPeers.ids].sort() : null,
    [cohortView, level, levelPeers],
  );
  const reqMinTotalMinutes = Math.min(MIN_SEASON_MINUTES, comparisonMinutes);
  const waitingLevel = Boolean(
    splitStats || (cohortView && level && team && europe.status === "loading"),
  );
  // Do not briefly rank against all clubs while the selected level loads.
  const comparisonsReady = cohortReady && !waitingLevel;
  const hintsKey = `${id}:${f.season}:${view}`;
  useEffect(() => {
    onCohortHints?.({
      key: hintsKey,
      minTotalMinutes: reqMinTotalMinutes,
      teams: cohortTeamIds,
      apart,
      waitingLevel,
    });
  }, [
    onCohortHints,
    hintsKey,
    reqMinTotalMinutes,
    cohortTeamIds,
    apart,
    waitingLevel,
  ]);
  const scopedProfiles = useMemo(
    () => profilesOfLevel(profiles, levelPeers, profile.id),
    [profiles, levelPeers, profile.id],
  );
  const cohorts = useMemo(
    () => buildCohorts(scopedProfiles, comparisonMinutes),
    [scopedProfiles, comparisonMinutes],
  );
  const [rankingKey, setRankingKey] = useState(null);
  const openRanking = useCallback(
    (target) => target?.type === "metric" && setRankingKey(target.key),
    [],
  );
  const change = (next) => {
    const url = new URL(window.location.href);
    url.searchParams.set("playerView", next);

    if (next === "stats") {
      setStatsPane("metrics");
      url.searchParams.delete("performanceCompetition");
      url.searchParams.delete("performanceSeason");
    }
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  const cohort = cohorts.groups.get(profile.role?.group);
  // Rail « Score Agonetic »: the player's official Score Agonetic of the season and
  // his rank among the ranked players of his position; never synthesized client-side when absent.
  const power = usePlayerPower(f.season, id);
  const vega = useMemo(() => {
    if (power === undefined) return null;
    if (power?.score != null) {
      const rank = power.roleRank ?? power.positionRank ?? null;
      const of = rank ? (power.roleCount ?? power.positionCount ?? null) : null;
      return {
        value: Math.round(power.score),
        rank,
        of,
        parts: localizeVegaParts(power, td, locale),
        women: power.universe === "women",
        // A provisional rank, and why (the API's provisionalReason).
        provisional: PROVISIONAL_KEYS[power.provisionalReason]
          ? td(PROVISIONAL_KEYS[power.provisionalReason])
          : null,
        signal: localizeBreakoutSignal(power.breakout, td, locale),
      };
    }
    // Below the ranking's minutes: no official Score Agonetic, but he may be flagged as a breakout.
    const signal = localizeBreakoutSignal(power?.breakout, td, locale);
    return signal ? { signal } : null;
  }, [power, td, locale]);
  // performanceSeason belongs to the history selector. This map uses the profile's rows.
  const showCurrentShots = view === "stats" && statsPane === "maps";
  const [comparisonRef, comparisonVisible] = useVisibleIntent(
    `${id}:${f.season}:${view}`,
    view === "overview" || (view === "stats" && !splitStats),
  );
  useEffect(() => {
    if (comparisonVisible) onNeedComparisons?.();
  }, [comparisonVisible, onNeedComparisons]);
  const [shotsRef, shotsVisible] = useVisibleIntent(
    `${id}:${f.season}:shots`,
    showCurrentShots,
  );
  const deferredShots = f.manifest?.capabilities?.actorSummary === true;
  const shotDetails = useActorRead(
    f.manifest,
    "player",
    actorReadParams(f.manifest, "player", {
      id,
      season: f.season,
      leagues: f.actorScope || "all",
      include: "shots",
    }),
    {
      enabled:
        deferredShots &&
        ((!viewLocked && (view === "analysis" || view === "scouting")) ||
          (showCurrentShots && shotsVisible)),
      refreshManifest: f.refreshManifest,
    },
  );
  const shotMatches = deferredShots
    ? shotDetails.value?.matches || []
    : f.data.matches;
  const matchIds = useMemo(
    () => new Set(profile.rows.map((row) => row.matchId)),
    [profile.rows],
  );
  const shots = useMemo(
    () =>
      showCurrentShots || view === "analysis"
        ? shotMatches
            .filter((m) => matchIds.has(m.id))
            .flatMap((m) =>
              (m.shots || [])
                .filter((s) => s.playerId === id)
                .map((s) => ({
                  ...s,
                  matchId: m.id,
                  date: m.date,
                  leagueId: m.leagueId,
                  season: m.season,
                })),
            )
        : [],
    [showCurrentShots, view, shotMatches, matchIds, id],
  );
  const historyLoading = (
    <Skeleton data-page-loading="" label={td("player.loadingSeasons")} />
  );
  const historyOverview = (
    <div className="player-overview">
      <PlayerScoutExtrasTiles />
      <Suspense fallback={historyLoading}>
        <SeasonStats id={id} season={f.season} />
      </Suspense>
      <div className="player-overview-comparison">
        <div ref={comparisonRef}>
          <PlayerOverviewRadar
            profile={profile}
            cohorts={cohorts}
            comparison={
              radarComparison || (!comparisonsReady ? { loading: true } : null)
            }
          />
        </div>
        <Suspense fallback={historyLoading}>
          <CareerStats id={id} season={f.season} />
        </Suspense>
      </div>
      <PlayerScoutExtrasHonours />
    </div>
  );
  const overview = (
    <PlayerScoutOverview
      profile={profile}
      cohorts={cohorts}
      ready={comparisonsReady}
      first={level ? first : null}
      season={f.season}
      matches={f.data?.matches}
      fixtures={f.data?.fixtures}
      comparisonRef={comparisonRef}
      onTab={change}
      chosen={selectedMatch}
      onChoose={chooseMatch}
      competition={competition}
    />
  );
  // A player observed this season keeps the tabs and his match log, even without a finished match.
  if (!logProfile.matches) {
    // The season before, kept while the chosen one is read: neither an empty season nor its figures.
    const readSeason = f.data?.meta?.currentSeason;
    const held = Boolean(readSeason && readSeason !== f.season);
    const historyView = held ? view : view === "stats" ? "stats" : "overview";
    return (
      <article
        className={`research-player-profile player-profile-flat ${chartTokens}`}
      >
        {view === "overview" && <MessiGoats id={id} />}
        <ProfileLayout
          id={id}
          backHref={backHref}
          identity={identity}
          profile={profile}
          record={record}
          season={f.season}
          team={team}
          playingTime={playingTime}
          honours={honours}
          onTab={change}
          bar={<PlayerProfileFilters />}
        >
          <ResearchTabs
            animated
            secondaryNav
            label={td("player.analysisAria")}
            value={historyView}
            items={held ? tabs : historyTabs}
            onChange={change}
            panelId="player-profile-panel"
          />
          <div
            id="player-profile-panel"
            role="tabpanel"
            aria-label={
              historyView === "stats"
                ? td("player.tab.stats")
                : td("player.tab.overview")
            }
          >
            {held ? (
              <SeasonOnItsWay>{historyLoading}</SeasonOnItsWay>
            ) : historyView === "stats" ? (
              <>
                <Suspense fallback={historyLoading}>
                  <PerformanceStats id={id} />
                </Suspense>
                {rows.length > 0 && <PlayerPresenceCard id={id} rows={rows} />}
              </>
            ) : (
              historyOverview
            )}
          </div>
        </ProfileLayout>
      </article>
    );
  }
  const sample = (
    <span className={scout.context}>
      {!comparisonsReady
        ? td("player.loadingPeers")
        : td("player.adv.samplePlayers", {
            count: formatLocalizedNumber(
              cohort?.profiles.length || 0,
              0,
              locale,
            ),
          }) +
          (profile.role?.peers
            ? " · " + localizePeerGroup(profile.role, td)
            : "")}
    </span>
  );
  // The actions name the resolved identity: a summary without a finished match is « Joueur ».
  const actionProfile = {
    ...profile,
    name: identity.name || profile.name,
    imageUrl: identity.imageUrl || profile.imageUrl,
  };
  const bookmark = {
    kind: "players",
    id,
    name: actionProfile.name,
    imageUrl: actionProfile.imageUrl,
    season: f.season,
  };
  // The Matchs tab: the season's competitions finished-only, its log every observation.
  const games = (
    <PlayerGames
      profile={profile}
      chosen={selectedMatch}
      onChoose={chooseMatch}
      competition={competition}
      logRows={logProfile.rows}
      matches={f.data?.matches}
    />
  );
  const playerActions = (
    <div className="research-toolbar player-actions">
      <BookmarkButton {...bookmark} />
      <ComparePlayerButton profile={actionProfile} season={f.season} />
      <Link
        prefetch={false}
        className="button button-secondary"
        href={f.href("/rapport/", { id })}
      >
        <Icon name="eye" />
        {t("research.report")}
      </Link>
    </div>
  );
  // The player's bar on the title's line, beside « ← Joueurs » (§ 87: never a second line under the tabs).
  const profileBar = (
    <PlayerProfileFilters
      period={view !== "evolution"}
      levels={level && cohortView}
      after={
        (canSplit && competitions.length > 1) || cohortView ? (
          <>
            {canSplit && competitions.length > 1 && (
              <CompetitionPicker
                bare
                value={competition}
                onChange={(value) =>
                  setOverviewScope({ key: scopeKey, competition: value })
                }
                competitions={competitions.map((name) => ({
                  id: name,
                  name,
                }))}
              />
            )}
            {/* « Every club » is the men's leagues: a women's club player has her comparable level alone. */}
            {cohortView && !apart && (
              <PlayerLevelGroup
                level={level}
                onLevel={setLevel}
                outside={brought ? first.outside : levelOut}
                state={level && !brought ? europe : { status: "ready" }}
              />
            )}
            {cohortView && view !== "overview" && everyFigure && (
              <SettingsPicker
                bare
                pane="minutes"
                label={td("player.cohort.minMinutes")}
                text={minMinutes + "+ min"}
                value={minMinutes}
              >
                {(close) => (
                  <form
                    className="home-settings-seasons"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setMinMinutes(
                        event.currentTarget.elements.minimum.valueAsNumber,
                      );
                      close();
                    }}
                  >
                    {[0, 270, 450, 900, 1350, 1800].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className="home-settings-season"
                        aria-pressed={n === minMinutes}
                        onClick={() => {
                          setMinMinutes(n);
                          close();
                        }}
                      >
                        {n}+ min
                      </button>
                    ))}
                    <label className={scout.custom}>
                      {td("player.cohort.minMinutes")}
                      <input
                        name="minimum"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        max="9000"
                        required
                        defaultValue={minMinutes}
                      />
                      <button type="submit" className="home-settings-action">
                        OK
                      </button>
                    </label>
                  </form>
                )}
              </SettingsPicker>
            )}
          </>
        ) : null
      }
      status={
        cohortView && (
          <PlayerLevelStatus
            level={level}
            state={level ? europe : { status: "ready" }}
            peers={levelPeers}
            team={team}
          />
        )
      }
    />
  );
  return (
    <RankingProvider value={comparisonsReady ? openRanking : null}>
      <article
        className={`research-player-profile player-profile-flat ${chartTokens}`}
      >
        <MessiGoats id={id} />
        <TopBarDetailActions
          bookmark={bookmark}
          compare={{ profile: actionProfile, season: f.season }}
          report={{
            href: f.href("/rapport/", { id }),
            label: t("research.report"),
          }}
        />
        <ProfileLayout
          id={id}
          backHref={backHref}
          identity={identity}
          profile={profile}
          record={record}
          season={f.season}
          team={team}
          playingTime={playingTime}
          vega={vega}
          honours={honours}
          onTab={change}
          bar={profileBar}
          actions={playerActions}
          stripActions={
            <div className="research-toolbar player-actions">
              <ComparePlayerButton profile={actionProfile} season={f.season} />
            </div>
          }
        >
          <ResearchTabs
            animated
            secondaryNav
            label={td("player.analysisAria")}
            value={view}
            items={tabs}
            onChange={change}
            panelId="player-profile-panel"
          />
          <div
            id="player-profile-panel"
            role="tabpanel"
            aria-label={tabs.find(([key]) => key === view)[1]}
          >
            {view === "similar" && !viewLocked && sample}
            <Apart
              code={TAB_CODE[view]}
              fallback={
                <Skeleton
                  data-page-loading=""
                  label={td("player.loadingAnalysis")}
                />
              }
            >
              {view === "overview" && overview}
              {view === "analysis" && (
                <PlanGate
                  feature="playerStats"
                  title={td("analysis.player.age")}
                  says="level"
                  parts={[tl("truth.tab")]}
                >
                  <PlayerAnalysis
                    key={`${id}:${f.season}`}
                    view={reliability ? "reliability" : "analysis"}
                    onView={change}
                    id={id}
                    name={identity.name}
                    profile={profile}
                    power={power}
                    team={team}
                    shots={shots}
                    shotsPending={
                      deferredShots && !shotDetails.value && !shotDetails.error
                    }
                  />
                </PlanGate>
              )}
              {view === "scouting" && (
                <PlanGate
                  feature="playerStats"
                  title={td("player.tab.scouting")}
                  says="scouting"
                  art="network"
                >
                  {deferredShots && !shotDetails.value && shotDetails.error ? (
                    <Missing read={shotDetails} />
                  ) : (
                    <PlayerScouting
                      key={`${id}:${f.season}`}
                      id={id}
                      profile={profile}
                      cohorts={cohorts}
                      ready={comparisonsReady}
                      matches={shotMatches}
                      pending={deferredShots && !shotDetails.value}
                      zones={(row) => (
                        <PlayerPresenceCard id={id} rows={row ? [row] : rows} />
                      )}
                    />
                  )}
                </PlanGate>
              )}
              {view === "advanced" && (
                <PlanGate
                  feature="playerStats"
                  title={td("player.tab.advanced")}
                  says="advanced"
                  art="orbit"
                  parts={[
                    td("player.actions.title"),
                    td("player.partners.title"),
                  ]}
                >
                  <PlayerAdvancedStats
                    profile={profile}
                    cohorts={cohorts}
                    minMinutes={minMinutes}
                    sample={sample}
                    ready={comparisonsReady}
                  />
                  <PlanGate
                    feature="playerDepth"
                    title={td("player.actions.title")}
                    says="actions"
                    none={seasonMinutes < ACTION_MIN_MINUTES}
                    parts={[td("player.partners.title")]}
                  >
                    <PlayerActionValues id={id} />
                    <PlayerPassPartners id={id} />
                  </PlanGate>
                </PlanGate>
              )}
              {view === "stats" && (
                <>
                  <div className={scout.viewSwitch} ref={comparisonRef}>
                    <div className="ps-stat-views ps-adv-tabs">
                      <Segments
                        label={td("player.tab.stats")}
                        value={statsPane}
                        onChange={setStatsPane}
                        items={[
                          ["metrics", td("player.x.paneMetrics")],
                          ["maps", td("player.x.paneMaps")],
                          ["context", td("player.x.paneContext")],
                        ]}
                      />
                    </div>
                    {statsPane === "metrics" && sample}
                    {statsPane === "metrics" && (
                      <SettingsPicker
                        pane="stat-unit"
                        label={td("player.stats.modeAria")}
                        text={statModes.find((m) => m.value === mode).label}
                        value={mode}
                      >
                        {(close) => (
                          <div className="home-settings-seasons">
                            {statModes.map(({ value, label }) => (
                              <button
                                type="button"
                                className="home-settings-season"
                                key={value}
                                data-value={value}
                                aria-pressed={mode === value}
                                onClick={() => {
                                  setMode(value);
                                  close();
                                }}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        )}
                      </SettingsPicker>
                    )}
                  </div>
                  {statsPane === "metrics" ? (
                    <PlayerScoutStats
                      profile={profile}
                      cohorts={cohorts}
                      mode={mode}
                      ready={comparisonsReady}
                    />
                  ) : statsPane === "context" ? (
                    <div className={scout.grid2 + " ps-splits"}>
                      <PlanGate
                        feature="playerStats"
                        title={td("player.x.paneContext")}
                        says="contexts"
                      >
                        <PlayerContextCompare
                          key={scopeKey}
                          profile={profile}
                        />
                      </PlanGate>
                      <PlanGate
                        feature="playerDepth"
                        title={td("player.halves.title")}
                        says="halves"
                        none={seasonMinutes < 2 * MIN_HALF_MINUTES}
                      >
                        <PlayerHalves id={id} />
                      </PlanGate>
                    </div>
                  ) : (
                    <>
                      <div
                        className={`${scout.block} ${scout.grid2} ps-shots-split`}
                      >
                        <section className={scout.card} ref={shotsRef}>
                          {deferredShots && !shotDetails.value ? (
                            shotDetails.error ? (
                              <p role="alert">
                                {shotDetails.error}{" "}
                                <button onClick={shotDetails.retry}>
                                  {t("errors.retry")}
                                </button>
                              </p>
                            ) : (
                              <Skeleton
                                data-page-loading=""
                                label={td("player.loadingShots")}
                                lines={2}
                              />
                            )
                          ) : (
                            <Suspense fallback={historyLoading}>
                              <SeasonShots
                                key={id}
                                title={td("player.stats.shotMapTitle")}
                                shots={shots}
                                rows={profile.rows}
                                legacyPitchApi={
                                  f.manifest?.storage === "aws-relational"
                                }
                              />
                            </Suspense>
                          )}
                        </section>
                        <PlayerPresenceCard id={id} rows={rows} />
                      </div>
                      {profile.role?.group === "G" && (
                        <PlanGate
                          feature="playerDepth"
                          title={td("player.faced.title")}
                          says="faced"
                          art="network"
                        >
                          <PlayerFaced id={id} />
                        </PlanGate>
                      )}
                    </>
                  )}
                </>
              )}
              {view === "similar" && (
                <PlanGate
                  feature="similar"
                  title={td("player.tab.similar")}
                  says="alike"
                  art="orbit"
                >
                  {comparisonsReady ? (
                    <>
                      <Similarity profile={profile} cohorts={cohorts} />
                      <p style={{ margin: "14px 0 0" }}>
                        <ToolLink
                          to="/joueurs/"
                          text="link.replace"
                          id=""
                          playerView=""
                          playersView="replace"
                          replace={id}
                        />
                      </p>
                    </>
                  ) : (
                    <Skeleton label={td("player.loadingPeers")} lines={2} />
                  )}
                </PlanGate>
              )}
              {view === "evolution" && (
                <PlayerScoutCareer
                  key={id}
                  id={id}
                  record={record}
                  team={team}
                  season={f.season}
                />
              )}
              {view === "physical" && (
                <>
                  <PlayerReturn id={id} />
                  <PlanGate
                    feature="playerDepth"
                    title={td("player.tab.physical")}
                    says="physical"
                  >
                    <PlayerPhysical
                      id={id}
                      season={f.season}
                      group={profile.role?.group}
                      rows={profile.rows}
                    />
                  </PlanGate>
                </>
              )}
              {view === "games" && games}
              {view === "compare" && (
                <PlayerScoutCompare
                  sample={sample}
                  profile={profile}
                  cohorts={cohorts}
                  ready={comparisonsReady}
                />
              )}
            </Apart>
          </div>
          <PlanCount features={tabs.map(([key]) => TAB_FEATURES[key])} />
        </ProfileLayout>
        {rankingKey && (
          <PlayerRankingDialog
            profile={profile}
            cohorts={cohorts}
            metricKey={rankingKey}
            onClose={() => setRankingKey(null)}
          />
        )}
      </article>
    </RankingProvider>
  );
}
/** The tabs the visitor's plan may not open (dashboard/shared/plan-access.js). */
const TAB_FEATURES = {
  analysis: "playerStats",
  scouting: "playerStats",
  advanced: "playerStats",
  physical: "playerDepth",
  similar: "similar",
};
const COHORT_VIEWS = new Set([
  "scouting",
  "overview",
  "advanced",
  "stats",
  "similar",
  "compare",
]);
