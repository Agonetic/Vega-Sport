"use client";
import "../team-pages.css";
/* Club profile: identity rail and tabs, statistics ranked in a referential
 * the user chooses, comparison and similar clubs across every competition. */
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import BackLink from "./BackLink.jsx";
import SeasonSelect from "./SeasonSelect.jsx";
import ClubPicker from "./ClubPicker.jsx";
import OppositionCard from "./OppositionCard.jsx";
import { CompetitionPicker, CompetitionTile } from "./CompetitionPicker.jsx";
import Link from "next/link";
import Icon from "./Icon.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { Skeleton } from "./UI.jsx";
import { ResearchTabs } from "./ResearchUI.jsx";
import { chartTokens, RadarChart } from "./PlayerScoutCharts.jsx";
import useCrestColours from "../hooks/useCrestColours.js";
import { primeTeamAbsences } from "../services/team-absences.js";
import {
  CLUB_CORE,
  METRICS,
  PERFORMANCE_KEYS,
  PHASES,
  clubEarly,
  clubFirstDossiers,
  europeReferential,
  isWomensClub,
  rebase,
  useClubDossier,
  useEuropePool,
  useReferential,
  useSeasonCompetitions,
  useSeasonLeagues,
} from "../services/club-scout.js";
import { compareClubValues, compareGaps } from "../services/club-supported.js";
import {
  neighbourBrief,
  useClubNeighbours,
} from "../services/club-neighbours.js";
import {
  Card,
  ClubEmptySeason,
  ClubLoading,
  Crest,
  loadingLabel,
  Info,
  MatchRows,
  clubStyles as c,
  ordinal,
} from "./ClubScoutUI.jsx";
import { RankingDialog, RankingProvider } from "./RankingDialog.jsx";
import ClubSkeleton, {
  ClubCardsSkeleton,
  TeamSkeletonTabs,
} from "./ClubSkeleton.jsx";
import IfOld from "./IfOld.jsx";
import SettingsPicker from "./SettingsPicker.jsx";
/** The leagues « Styles de jeu » maps. */
import { FIVE_IDS as MAPPED } from "../../../shared/competition-scope.js";
import { ToolLink } from "./ToolLink.jsx";
import { competitionCountryLabel } from "../services/competition-selector.js";
import {
  competitionSearchText,
  normalizeCompetitionQuery,
} from "../services/cup-catalog.js";
import {
  ClubDetails,
  ClubHero,
  ClubHeroWho,
  EarlyFigures,
  Matches,
  Overview,
  Squad,
  Statistics,
  Style,
} from "./ClubScoutTabs.jsx";
import sA from "./ClubScoutTabs.module.css";
import s from "./ClubScoutProfile.module.css";
import { Term } from "./Hint.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  localizeCompetitionCountry,
  localizeCountry as countryOf,
} from "../i18n/countries.js";
import {
  formatClubMetric,
  localizeClubMetricInfo,
  localizeClubMetricLabel,
  localizeClubMetricShortLabel,
  localizeClubPhase,
  localizeReferentialLabel,
} from "../i18n/details-client.js";
import PlanGate, { LockMark, PlanCount } from "./PlanGate.jsx";
import { useAccess } from "../hooks/useAccess.js";
import { useDrawnView } from "../hooks/useDrawnView.js";
import { useHydrated } from "../hooks/useStaticRender.js";
import { clubFirstKey } from "../services/club-resources.js";
import { useResourceBootstrap } from "../services/resource-bootstrap.js";

const ClubAnalysis = lazy(() => import("./ClubAnalysis.jsx"));

const TAB_KEYS = [
  ["overview", "club.tab.overview"],
  ["analysis", "analysis.tab"],
  ["stats", "club.tab.stats"],
  ["style", "club.tab.style"],
  ["matches", "club.tab.matches"],
  ["squad", "club.tab.squad"],
  ["compare", "club.tab.compare"],
  ["similar", "club.tab.similar"],
  ["info", "club.tab.info"],
];

const TAB_LOCKS = {
  analysis: "clubStats",
  style: "clubStats",
  similar: "similar",
};

const ANALYSES = ["evolution", "signing"];

/** Says, in the page's HTML, that its address asks for another tab than the first (IfOld.jsx). */
const ASKS_TAB = "/[?&]clubView=/.test(location.search)";

/** Tab mirrored in `?clubView=` without a navigation, as before: `[chosen, drawn, change]` (useDrawnView.js). */
function useClubTab() {
  const { chosen, drawn, choose, place } = useDrawnView("overview");
  // Before the first paint: the page's HTML keeps the place of another tab in grey.
  useLayoutEffect(() => {
    const asked = new URL(window.location.href).searchParams.get("clubView");
    // « Stats avancées » was a tab of its own: an address kept from then opens « Statistiques », which has its charts.
    const requested = asked === "advanced" ? "stats" : asked;
    if (
      ANALYSES.includes(requested) ||
      TAB_KEYS.some(([key]) => key === requested)
    )
      place(requested);
  }, []);
  const change = useCallback((next) => {
    choose(next);
    const url = new URL(window.location.href);
    if (next === "overview") url.searchParams.delete("clubView");
    else url.searchParams.set("clubView", next);
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);
  return [chosen, drawn, change];
}
const tabOf = (view) => (ANALYSES.includes(view) ? "analysis" : view);

export default function ClubScoutProfile({ clubId, backHref, club }) {
  const { td } = useI18n();
  // Build the initial profile from the summary club read (reusing SSR bootstrap data) +
  // league cohort; heavy shots + appearances are loaded on demand only for detail tabs.
  const state = useClubDossier(clubId, { detail: false });
  // Render dossier immediately on state.status === "ready"; Profile's useComparison
  // hydrates Europe-pool percentiles and badges progressively without blocking paint.
  const read = state.status === "ready" ? state.dossier : null;
  // A season without any match of the club names nobody: the page's club does.
  const dossier =
    read && !read.allRows.length && club?.name
      ? { ...read, name: club.name, imageUrl: read.imageUrl || club.imageUrl }
      : read;
  // What the page brought is drawn by the profile itself, which keeps it when the dossier comes: nothing is drawn twice.
  // Once read, it is older than what was shown: a publication that comes later draws nothing of it again.
  const first = useClubFirst(clubId);
  const seen = useRef({});
  if (dossier) seen.current.club = true;
  const early =
    dossier || seen.current.club || (first?.old && state.status === "error")
      ? null
      : first;
  const shown = dossier && !dossier.coverage.empty ? dossier : early?.base;
  const colour = useCrestColours(shown || club);
  const backAbove =
    backHref && !shown && (state.status === "error" || dossier?.coverage.empty);
  return (
    <div className={`${chartTokens} ${c.shell}`} style={colour}>
      {backAbove && (
        <BackLink
          className="inline-link competition-back"
          href={backHref}
          label={td("club.backAllClubs")}
        />
      )}
      {shown ? (
        <Profile
          key={shown.id}
          dossier={shown}
          first={first}
          seen={seen}
          state={state}
        />
      ) : !dossier && state.status !== "error" ? (
        <ClubEarly clubId={clubId} state={state} />
      ) : !dossier ? (
        <ClubLoading state={state}>
          {club?.name && <strong>{club.name}</strong>}
          <ClubSeasonSelect />
        </ClubLoading>
      ) : (
        <ClubEmptySeason dossier={dossier} played={dossier.coverage.played}>
          <ClubSeasonSelect season={dossier.season} />
        </ClubEmptySeason>
      )}
    </div>
  );
}

/**
 * The first view the page brought (server/club-first.js), for the season shown. `old`: the page was kept past the time
 * its ranks may be shown. Null without one: the page starts as ClubEarly draws it.
 */
function useClubFirst(clubId) {
  const f = useFootballData();
  const bootstrap = useResourceBootstrap();
  const hydrated = useHydrated();
  const key = clubFirstKey(f.season, clubId);
  const sent = bootstrap?.resources?.[key];
  const first = useMemo(
    () => clubFirstDossiers(sent, f.data, clubId, f.season, bootstrap?.now),
    [sent, f.data, clubId, f.season, bootstrap?.now],
  );
  return (
    first && {
      ...first,
      old: hydrated && Date.now() > bootstrap.resourceUntil?.[key],
    }
  );
}

/**
 * While the dossier is read (the club's shots and appearances, its league's matches): the
 * head with the club's own figures and the last matches from the page's read of the club,
 * already in memory, the rest in grey. The page is revealed then; nothing ranked is shown
 * before the league's cohort. Without that read (another club's, or none), the whole skeleton.
 */
function ClubEarly({ clubId, state }) {
  const f = useFootballData();
  const { td } = useI18n();
  const club = useMemo(
    () => clubEarly(f.data, clubId, f.season),
    [f.data, clubId, f.season],
  );
  const label = loadingLabel(state, td);
  if (!club) return <ClubLoading state={state} />;
  return (
    <ClubSkeleton
      live
      label={label}
      head={<ClubHeroWho club={club} />}
      figures={club.self && <EarlyFigures club={club} />}
      after={<EarlyMatches club={club} />}
    />
  );
}

function EarlyMatches({ club }) {
  const { td } = useI18n();
  return (
    <Card
      title={td("club.lastMatches.title")}
      term="Derniers matchs"
      text={td("club.lastMatches.text")}
    >
      <MatchRows rows={club.allRows} limit={6} />
    </Card>
  );
}

/** The first tab while its figures are read, or too old to be shown: the same as ClubEarly under the head. */
const EarlyPanel = ({ club }) => (
  <div className="club-skeleton team-skeleton">
    <ClubCardsSkeleton />
    <EarlyMatches club={club} />
  </div>
);

/** The club's season, chosen where the club is shown: the page reads the club in it. */
function ClubSeasonSelect({ season, bare = false }) {
  const f = useFootballData();
  const seasons = (f?.manifest?.seasons || []).map((item) => item.id);
  if (!seasons.length || !f.changeSeason) return null;
  return (
    <SeasonSelect
      value={season || f.season}
      seasons={seasons}
      onChange={f.changeSeason}
      className={bare ? "" : sA.season}
      bare={bare}
    />
  );
}

/**
 * `first`: what the page brought (useClubFirst), `dossier` its own until the reads give one; `seen`: what they have given
 * since the page was opened; `state`: of these reads.
 */
function Profile({ dossier: baseDossier, first, seen, state }) {
  const { td } = useI18n();
  // The bar answers the click at once; the panel, long to draw, follows (RD-1). All below is of the panel drawn.
  const [chosenView, tabView, setTab] = useClubTab();
  const tab = tabOf(tabView);
  const everyFigure = useAccess("clubStats") === "open";
  const needsDetail =
    tab === "squad" ||
    tab === "matches" ||
    // Locked, these tabs draw nothing: their matches are not read.
    (everyFigure &&
      ((tab === "analysis" && tabView !== "signing") || tab === "style"));
  const detailState = useClubDossier(
    needsDetail && baseDossier.detailed === false ? baseDossier.id : null,
    { detail: true },
  );
  // Prime squad absences only when the squad tab opens (runs in parallel with appearances).
  useEffect(() => {
    if (tab === "squad") primeTeamAbsences(baseDossier.id);
  }, [tab, baseDossier.id]);
  const dossier =
    detailState.status === "ready" ? detailState.dossier : baseDossier;
  const tabs = useMemo(
    () =>
      TAB_KEYS.map(([key, msgKey]) => [
        key,
        td(msgKey),
        TAB_LOCKS[key] && <LockMark feature={TAB_LOCKS[key]} />,
      ]),
    [td],
  );
  const [ranking, setRanking] = useState(null);
  // Asked for before the reads end, it opens with them: not over another tab, chosen meanwhile.
  useEffect(() => setRanking(null), [chosenView]);
  const cmp = useComparison(dossier, first, seen, tab === "overview");
  const view = cmp.view;
  const open = dossier.first ? null : tab;
  const overview = tab === "overview" && !(view.first && !view.self.centiles);
  const ranked = ranking && (ranking.base ? dossier : view);
  const referentialTab = REFERENTIAL_TABS.has(tab);
  const [chosen, setRival] = useState(null);
  const compare = (club) => {
    setRival(club);
    setTab("compare");
  };
  return (
    <RankingProvider value={setRanking}>
      <div className="team-layout">
        <ClubHero
          dossier={dossier}
          ranked={first?.old === false}
          segments={
            <>
              <ClubSeasonSelect season={dossier.season} bare />
              {referentialTab && (
                <ComparisonPicker dossier={dossier} cmp={cmp} />
              )}
            </>
          }
        />
        {first && (
          <IfOld name="tabs" asks={ASKS_TAB} over>
            <TeamSkeletonTabs />
          </IfOld>
        )}
        <ResearchTabs
          animated
          secondaryNav
          label={td("club.tabsAria")}
          items={tabs}
          value={tabOf(chosenView)}
          onChange={setTab}
          panelId="club-profile-panel"
        />
        <div
          id="club-profile-panel"
          role="tabpanel"
          aria-label={tabs.find(([key]) => key === tab)?.[1]}
          className={s.panel}
        >
          {first && overview && (
            <IfOld
              resource={clubFirstKey(dossier.season, dossier.id)}
              name="profile"
              asks={`location.hash[1]||${ASKS_TAB}`}
            >
              <EarlyPanel club={dossier} />
            </IfOld>
          )}
          {overview && (
            <Overview
              dossier={view}
              base={dossier}
              onTab={setTab}
              levels={first?.levels}
            />
          )}
          {dossier.first &&
            !overview &&
            (tab === "overview" ? (
              <EarlyPanel club={dossier} />
            ) : (
              <ClubLoading state={state} compact />
            ))}
          {open === "analysis" && (
            <Suspense
              fallback={<Skeleton label={td("club.tabsAria")} lines={8} />}
            >
              <ClubAnalysis
                dossier={dossier}
                detailState={detailState}
                view={tabView}
                onView={setTab}
              />
            </Suspense>
          )}
          {open === "stats" && <Statistics dossier={view} base={dossier} />}
          {open === "info" && <ClubDetails dossier={dossier} />}
          {open === "style" && (
            <PlanGate
              feature="clubStats"
              title={td("club.tab.style")}
              says="style"
              art="network"
            >
              <Style dossier={view} detailState={detailState} />
              {MAPPED.has(dossier.league?.id) && (
                <ToolLink
                  to="/clubs/"
                  text="link.atlas"
                  clubsView="styles"
                  equipe={dossier.id}
                />
              )}
            </PlanGate>
          )}
          {open === "matches" && (
            <Matches dossier={dossier} detailState={detailState} />
          )}
          {open === "squad" && (
            <Squad dossier={dossier} detailState={detailState} />
          )}
          {open === "compare" && (
            <Comparison dossier={dossier} chosen={chosen} onRival={setRival} />
          )}
          {open === "similar" && (
            <PlanGate
              feature="similar"
              title={td("club.tab.similar")}
              says="clubsAlike"
              art="orbit"
            >
              <Similar dossier={dossier} onCompare={compare} />
            </PlanGate>
          )}
        </div>
        <PlanCount features={TAB_KEYS.map(([key]) => TAB_LOCKS[key])} />
      </div>
      {ranked && !ranked.first && (
        <ClubRankingDialog
          dossier={ranked}
          target={ranking}
          onClose={() => setRanking(null)}
        />
      )}
    </RankingProvider>
  );
}

/* --------------------------------------------------------- referential */

const REFERENTIAL_TABS = new Set(["overview", "stats", "style"]);

/**
 * Which clubs every centile, rank and median is computed against: Europe
 * (every club of the Top 7 leagues, or only those of a comparable level),
 * the club's league, or any competition the user picks. `first`: what the page
 * brought of the opening tab's reference, kept until Europe has been read once.
 */
function useComparison(dossier, first, seen, overview) {
  const [chosen, setScope] = useState("europe");
  const [level, setLevel] = useState(true);
  // The women's club classification also controls the picker outside the Europe view.
  const pool = useEuropePool();
  // Without the dossier, nothing can be ranked but what the page brought.
  const waiting =
    dossier.first || (pool.status !== "ready" && pool.status !== "error");
  if (!waiting) seen.current.europe = true;
  const brought =
    overview &&
    chosen === "europe" &&
    level &&
    !first?.old &&
    !seen.current.europe
      ? first
      : null;
  // Europe's pool is men's clubs: a women's club is read against its own league.
  const apart = pool.value
    ? isWomensClub(pool.value, dossier.id)
    : Boolean(first?.apart);
  // The club's competitions first, with current names from this season's catalogue.
  const competitions = useSeasonCompetitions();
  const options = [
    ...new Map(
      [...(dossier.competitions || []), ...competitions]
        .filter((item) => item.id && item.id !== dossier.league?.id)
        .map((item) => [item.id, item]),
    ).values(),
  ];
  const competition = options.find((item) => item.id === chosen);
  const refState = useReferential(competition ? [competition] : null);
  const hasPeers =
    refState.status !== "ready" ||
    refState.value.some((entry) =>
      entry.clubs.some((club) => club.id !== dossier.id),
    );
  const scope =
    chosen === "europe" && !apart
      ? "europe"
      : competition && hasPeers
        ? "competition"
        : "league";
  const view = useMemo(() => {
    // In its league, the dossier says it all once it is read.
    if (brought && (dossier.first || !apart)) return brought.view;
    if (dossier.first) return dossier;
    if (scope === "europe" && pool.status === "ready")
      return europeReferential(dossier, pool.value, { level });
    if (scope === "competition" && refState.status === "ready")
      return rebase(dossier, refState.value, competition.name);
    return dossier;
  }, [
    dossier,
    scope,
    level,
    competition,
    pool.status,
    pool.value,
    refState.status,
    refState.value,
    brought,
    apart,
  ]);
  // Said as read where no other figure is shown: those the page brought are Europe's, and before the dossier all is grey.
  const state =
    scope === "europe" && !brought && !dossier.first
      ? pool
      : scope === "competition"
        ? refState
        : { status: "ready" };
  // When Europe has no other club to compare, both reads keep the club's own league.
  const leagueOnly =
    brought?.level === null ||
    (!dossier.first && pool.status === "ready" && view === dossier);
  return {
    scope: scope === "europe" && leagueOnly ? "league" : scope,
    level: view.referential?.level ?? brought?.level ?? level,
    competition,
    options,
    apart,
    view,
    state,
    setScope,
    setLevel,
  };
}

/**
 * « Comparer à » in the head's bar (FAILURE_MODES § 86; the row of boxes above the tabs before): the home's panel,
 * with Europe at a comparable level, Europe whole and the club's league in its track, then every competition as a
 * tile (a search across them). A choice applies at once. While the referential is read the segment says so, in its
 * place: nothing is inserted above the tabs.
 */
function ComparisonPicker({ dossier, cmp }) {
  const { td } = useI18n();
  const { scope, level, state, options } = cmp;
  const leagueName = dossier.league?.name || td("club.ref.leagueFallback");
  const text =
    state.status === "error"
      ? td("club.ref.unavailable")
      : state.status !== "ready"
        ? scope === "europe"
          ? td("club.ref.loadingEurope")
          : td("club.ref.loadingClubs", {
              done: state.progress?.done ?? 0,
              total: state.progress?.total || "…",
            })
        : scope === "europe"
          ? `${td("club.ref.europe")} · ${level ? td("club.ref.comparableLevel") : td("club.ref.allClubs")}`
          : scope === "league"
            ? leagueName
            : cmp.competition?.name || td("club.ref.otherComp");
  return (
    <SettingsPicker
      pane="competitions"
      icon="filters"
      label={td("club.ref.compareTo")}
      text={text}
      display={
        scope === "europe" && state.status === "ready" ? (
          <>
            {td("club.ref.europe")}
            <span className="team-wide">
              {" "}
              ·{" "}
              {level ? td("club.ref.comparableLevel") : td("club.ref.allClubs")}
            </span>
          </>
        ) : (
          text
        )
      }
      value={scope === "competition" ? cmp.competition?.id : scope}
      bare
    >
      {(close) => (
        <ComparisonPane
          leagueName={leagueName}
          options={options}
          scope={scope}
          level={level}
          current={scope === "competition" ? cmp.competition?.id : null}
          onEurope={
            cmp.apart
              ? null
              : (comparable) => {
                  cmp.setScope("europe");
                  cmp.setLevel(comparable);
                  close();
                }
          }
          onLeague={() => {
            cmp.setScope("league");
            close();
          }}
          onPick={(item) => {
            cmp.setScope(item.id);
            close();
          }}
          error={state.status === "error" ? state.error : null}
        />
      )}
    </SettingsPicker>
  );
}

function ComparisonPane({
  leagueName,
  options,
  scope,
  level,
  current,
  onEurope,
  onLeague,
  onPick,
  error,
}) {
  const { td, lang } = useI18n();
  const [query, setQuery] = useState("");
  const search = normalizeCompetitionQuery(query).trim();
  const shown = useMemo(
    () =>
      search
        ? options.filter((competition) => {
            const countryText = `${competitionCountryLabel(competition)} ${localizeCompetitionCountry(competition, lang)}`;
            return competitionSearchText(competition, countryText).includes(
              search,
            );
          })
        : options,
    [options, search, lang],
  );
  return (
    <div className="competition-switcher">
      <div className="home-settings-tools">
        <div
          className="home-settings-presets"
          role="group"
          aria-label={td("club.ref.comparedClubsAria")}
        >
          {onEurope && (
            <>
              <button
                type="button"
                aria-pressed={scope === "europe" && level}
                onClick={() => onEurope(true)}
              >
                {td("club.ref.europe")} · {td("club.ref.comparableLevel")}
              </button>
              <button
                type="button"
                aria-pressed={scope === "europe" && !level}
                onClick={() => onEurope(false)}
              >
                {td("club.ref.europe")} · {td("club.ref.allClubs")}
              </button>
            </>
          )}
          <button
            type="button"
            aria-pressed={scope === "league"}
            onClick={onLeague}
          >
            {leagueName}
          </button>
        </div>
        <label className="home-settings-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label={td("club.ref.searchAria")}
            placeholder={td("club.ref.searchPlaceholder")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      {error && (
        <p className="home-settings-empty" role="status">
          {error}
        </p>
      )}
      <div
        className="home-settings-tiles"
        role="group"
        aria-label={td("club.ref.competitionsAria")}
      >
        {shown.map((competition) => (
          <CompetitionTile
            key={competition.id}
            competition={competition}
            lang={lang}
            pressed={competition.id === current}
            onClick={() => onPick(competition)}
          />
        ))}
        {!shown.length && (
          <p className="home-settings-empty">{td("club.ref.emptySearch")}</p>
        )}
      </div>
    </div>
  );
}

/** Every club of the referential behind one indicator or phase index. */
function ClubRankingDialog({ dossier, target, onClose }) {
  const f = useFootballData();
  const { t, td, locale } = useI18n();
  const ref = dossier.referential;
  const mixed = Boolean(ref?.multi || ref?.inserted);
  const identity = ({ id, name, imageUrl, league }) => ({
    id,
    name,
    imageUrl,
    href: f.href("/clubs/", { id, clubView: "" }),
    meta: mixed ? league?.name || "" : "",
  });
  const scope = td("club.dialog.scope", {
    count: dossier.clubs.length,
    league: localizeReferentialLabel(dossier.league?.name, td, t),
  });
  let title, note, rows;
  if (target.type === "metric") {
    const metric = METRICS[target.key];
    title = localizeClubMetricLabel(target.key, td, metric.label);
    note =
      metric.better === -1
        ? td("club.dialog.lowerBetter")
        : metric.better === 0
          ? td("club.dialog.styleMetric")
          : td("club.dialog.bestToWorst");
    rows = [...dossier.clubs]
      .sort((a, b) =>
        compareClubValues(
          a.values[target.key],
          b.values[target.key],
          metric.better,
        ),
      )
      .map((club) => ({
        ...identity(club),
        rank: club.ranks?.[target.key] ?? null,
        value: formatClubMetric(metric, club.values[target.key], locale, {
          total: metric.total,
        }),
        centile: metric.better === 0 ? null : club.centiles?.[target.key],
      }));
  } else {
    const phase = PHASES.find((p) => p.key === target.key);
    const phaseLabel = localizeClubPhase(phase.key, td, phase.label);
    title = td("club.dialog.phaseTitle", { phase: phaseLabel.toLowerCase() });
    note = td("club.dialog.phaseNote", {
      metrics: phase.keys
        .map((k) =>
          localizeClubMetricLabel(k, td, METRICS[k].label).toLowerCase(),
        )
        .join(", "),
    });
    const sorted = [...dossier.clubs].sort((a, b) =>
      compareClubValues(a.phases[target.key], b.phases[target.key]),
    );
    rows = sorted.map((club) => {
      const v = club.phases[target.key];
      return {
        ...identity(club),
        rank:
          v == null
            ? null
            : 1 + sorted.filter((c) => (c.phases[target.key] ?? -1) > v).length,
        value: v == null ? "—" : `${v} / 100`,
        centile: v,
      };
    });
  }
  return (
    <RankingDialog
      title={title}
      subtitle={scope}
      note={note}
      rows={rows}
      selfId={dossier.id}
      onClose={onClose}
    />
  );
}

/* ---------------------------------------------------------- comparison */

const COMPARE_KEYS = [
  "ppm",
  "xpts",
  "xg",
  "xga",
  "bigChances",
  "bigChancesAgainst",
  "xgPerShot",
  "possession",
  "fieldTilt",
  "passAccuracy",
  "duels",
  "xgSet",
  "xgSetAgainst",
  "finishing",
  "keeper",
];

/**
 * The club's closest neighbours in its own league, from the API; without the plan, those next to it in the table.
 * None while they load.
 */
function useLeagueNeighbours(dossier, access) {
  const state = useClubNeighbours(
    dossier.season,
    dossier.id,
    dossier.league?.id || null,
    access === "open",
  );
  return useMemo(() => {
    if (access === "open" || access === "pending") return state.value || [];
    const gap = (club) => Math.abs(club.position - dossier.self.position);
    return dossier.clubs
      .filter((club) => club.id !== dossier.id)
      .sort((a, b) => gap(a) - gap(b))
      .map(({ id, name, imageUrl }) => ({
        id,
        name,
        imageUrl,
        league: dossier.league,
      }));
  }, [access, state.value, dossier]);
}

/** The three axes where each club leads the other by the most centiles (measured on both sides). */
function Gaps({ self, other, diffs }) {
  const { td } = useI18n();
  const side = (sign) =>
    diffs
      .filter((d) => d.diff * sign > 0)
      .sort((a, b) => (b.diff - a.diff) * sign)
      .slice(0, 3);
  return (
    <div className={s.gaps}>
      {[
        [self, side(1), 1],
        [other, side(-1), -1],
      ].map(([club, list, sign]) => (
        <div key={club.id} data-side={sign > 0 ? "self" : "rival"}>
          <h4>{td("club.compare.ahead", { name: club.name })}</h4>
          {list.length ? (
            <ul>
              {list.map(({ key, diff }) => (
                <li key={key}>
                  <span>
                    {localizeClubMetricShortLabel(key, td, METRICS[key].label)}
                  </span>
                  <b>+{Math.abs(diff)}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className={c.muted}>{td("club.compare.noAxis")}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function Comparison({ dossier, chosen, onRival }) {
  const { td, lang, locale } = useI18n();
  const access = useAccess("similar");
  const neighbours = useLeagueNeighbours(dossier, access);
  const suggestions = useMemo(
    () =>
      neighbours
        .slice(0, 6)
        .map((club) => neighbourBrief(club, (code) => countryOf(code, lang))),
    [neighbours, lang],
  );
  // The closest club opens the comparison until the visitor picks a rival.
  const rival = chosen ?? suggestions[0] ?? null;
  const everyFigure = useAccess("clubStats") === "open";
  const compared = everyFigure
    ? COMPARE_KEYS
    : COMPARE_KEYS.filter((key) => CLUB_CORE.includes(key));
  const state = useClubDossier(rival?.id || null, { detail: false });
  const other = state.status === "ready" ? state.dossier : null;
  const self = dossier.self;
  const sameLeague = other && other.league?.id === dossier.league?.id;
  const diffs = other ? compareGaps(self, other.self, PERFORMANCE_KEYS) : [];
  const radarKeys =
    diffs.length >= 3 ? diffs.map((d) => d.key) : PERFORMANCE_KEYS;
  const meetings = other
    ? dossier.allRows.filter((row) => row.opponent.id === other.id)
    : [];
  return (
    <div className={c.stack}>
      <div className={s.toolbar}>
        <ClubPicker
          label={td("club.compare.label")}
          value={rival}
          exclude={dossier.id}
          suggestionsLabel={
            access === "open"
              ? td("club.compare.suggestions", {
                  league: dossier.league?.name || td("club.compare.leagueWord"),
                })
              : dossier.league?.name
          }
          suggestions={suggestions}
          onSelect={onRival}
        />
      </div>
      {!rival ? (
        <p className={c.muted}>{td("club.compare.pickPrompt")}</p>
      ) : !other ? (
        <ClubLoading state={state} compact />
      ) : (
        <>
          <div className={sA.versus}>
            {[
              [dossier, self],
              [other, other.self],
            ].map(([club, row], i) => (
              <div key={club.id} data-side={i ? "rival" : "self"}>
                <Crest club={club} />
                <span>
                  <strong>{club.name}</strong>
                  <small>
                    {td("club.compare.versusMeta", {
                      rank: ordinal(row.position, lang),
                      league: club.league?.name || "",
                      pts: row.record.points,
                      w: row.record.w,
                      d: row.record.d,
                      l: row.record.l,
                      index: row.vegaIndex ?? "—",
                    })}
                  </small>
                </span>
              </div>
            ))}
          </div>
          {!sameLeague && (
            <p className={s.notice}>
              {td("club.compare.diffLeagueNotice", {
                leagueA: dossier.league?.name || "",
                clubA: dossier.name,
                leagueB: other.league?.name || "",
                clubB: other.name,
              })}
            </p>
          )}
          <OppositionCard
            key={other.id}
            home={dossier.summary}
            away={other.summary}
            season={dossier.season}
          />
          <div className={c.grid2}>
            <Card
              className={c.grow}
              title={td("club.compare.overlayTitle")}
              term="Profils superposés"
              text={td("club.compare.overlayText")}
            >
              <div className={s.radarBox}>
                <RadarChart
                  size={440}
                  axes={radarKeys.map((key) => ({
                    key,
                    label: localizeClubMetricShortLabel(
                      key,
                      td,
                      METRICS[key].label,
                    ),
                  }))}
                  series={[self, other.self].map((club, i) => ({
                    name: club.name,
                    color: i ? "var(--chart-other)" : "var(--club)",
                    values: club.centiles,
                  }))}
                />
              </div>
              <Gaps self={self} other={other.self} diffs={diffs} />
            </Card>
            <Card
              title={td("club.compare.sideBySideTitle")}
              term="Côte à côte"
              text={td("club.compare.sideBySideText")}
            >
              <div className={c.tableScroll}>
                <table className={c.table}>
                  <thead>
                    <tr>
                      <th scope="col">
                        <Term label="Indicateur">
                          {td("club.col.indicator")}
                        </Term>
                      </th>
                      <th scope="col">{dossier.name}</th>
                      <th scope="col">{other.name}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compared.map((key) => {
                      const a = self.values[key],
                        b = other.self.values[key],
                        better = METRICS[key].better;
                      const name = localizeClubMetricLabel(
                        key,
                        td,
                        METRICS[key].label,
                      );
                      const best =
                        better && a != null && b != null && a !== b
                          ? a > b === better > 0
                            ? 0
                            : 1
                          : null;
                      return (
                        <tr key={key}>
                          <th scope="row">
                            {name}
                            <Info
                              text={localizeClubMetricInfo(
                                key,
                                td,
                                METRICS[key].info,
                              )}
                              label={METRICS[key].label}
                              name={name}
                            />
                          </th>
                          {[self, other.self].map((club, i) => (
                            <td
                              key={club.id}
                              className={best === i ? s.best : undefined}
                            >
                              {formatClubMetric(
                                METRICS[key],
                                club.values[key],
                                locale,
                              )}
                              <small className={s.centile}>
                                P{club.centiles[key] ?? "—"}
                              </small>
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!everyFigure && (
                <PlanGate
                  row
                  feature="clubStats"
                  title={COMPARE_KEYS.filter((key) => !compared.includes(key))
                    .map((key) =>
                      localizeClubMetricShortLabel(key, td, METRICS[key].label),
                    )
                    .join(", ")}
                />
              )}
            </Card>
          </div>
          <Card
            title={td("club.compare.meetingsTitle")}
            term="Confrontations cette saison"
            text={td("club.matches.allComps")}
          >
            {meetings.length ? (
              <MatchRows rows={meetings} />
            ) : (
              <p className={c.muted}>{td("club.compare.noMeetings")}</p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------- similar clubs */

const ALL_LEAGUES = { id: "all", all: true };

const neighbourMeta = (club, lang) =>
  [
    club.position != null && ordinal(club.position, lang),
    club.league &&
      [club.league.name, countryOf(club.league.country, lang)]
        .filter(Boolean)
        .join(", "),
    club.record &&
      `${club.record.won}-${club.record.drawn}-${club.record.lost}`,
  ]
    .filter(Boolean)
    .join(" · ");

function Similar({ dossier, onCompare }) {
  const f = useFootballData();
  const { td, lang } = useI18n();
  const leagues = useSeasonLeagues();
  const [league, setLeague] = useState(ALL_LEAGUES);
  const countryFn = useCallback((code) => countryOf(code, lang), [lang]);
  const state = useClubNeighbours(
    dossier.season,
    dossier.id,
    league.all ? null : league.id,
  );
  const list = state.value || [];
  const allLeaguesLabel = td("club.similar.allLeagues");
  return (
    <div className={c.stack}>
      <div className={s.toolbar}>
        <CompetitionPicker
          label={td("club.similar.leagueLabel")}
          value={league.id}
          summary={league.all ? allLeaguesLabel : league.name}
          competitions={leagues}
          allLabel={allLeaguesLabel}
          onChange={(id) =>
            setLeague(leagues.find((item) => item.id === id) || ALL_LEAGUES)
          }
        />
        <Info
          label={td("club.similar.infoLabel")}
          text={td("club.similar.infoText")}
        />
      </div>
      {state.error && !state.value ? (
        <ClubLoading state={{ status: "error", retry: state.retry }} compact />
      ) : state.value === undefined ? (
        <Skeleton label={td("club.similar.loading")} kind="table" lines={4} />
      ) : !list.length ? (
        <p className={c.muted}>
          {league.all
            ? td("club.similar.notEnoughStyle")
            : td("club.similar.noneInLeague", { league: league.name })}
        </p>
      ) : (
        <div className={sA.similar}>
          {list.map((club) => (
            <article key={club.id} className={c.card}>
              <div className={sA.similarHead}>
                <Crest club={club} />
                <span>
                  <strong>{club.name}</strong>
                  <small>{neighbourMeta(club, lang)}</small>
                </span>
                <b>
                  {club.similarity}
                  <small>/100</small>
                </b>
              </div>
              <p className={c.note}>
                {td("club.similar.closest")}{" "}
                {club.closest
                  .filter((key) => METRICS[key])
                  .map((key) =>
                    localizeClubMetricShortLabel(key, td, METRICS[key].label),
                  )
                  .join(" · ")}
              </p>
              <div className={sA.similarActions}>
                <button
                  className="button button-secondary"
                  onClick={() => onCompare(neighbourBrief(club, countryFn))}
                >
                  {td("club.similar.compareBtn")}
                </button>
                <Link
                  prefetch={false}
                  className="inline-link"
                  href={f.href("/clubs/", { id: club.id, clubView: "" })}
                >
                  {td("club.similar.openProfile")}
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
