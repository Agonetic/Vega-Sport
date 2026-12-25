"use client";
import "../home.css";
import "../home-pills.css";
import "../home-overview.css";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import React, {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Layout from "../components/Layout.jsx";
import { useFootball } from "../hooks/FootballContext.jsx";
import { useResearch } from "../hooks/ResearchContext.jsx";
import { useResourceBootstrap } from "../services/resource-bootstrap.js";
import { mirrorHomeState } from "../services/home-bootstrap-preferences.js";
import { AsyncState, Empty } from "../components/UI.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import HomeSkeleton from "../components/HomeSkeleton.jsx";
import { useHydrated } from "../hooks/useStaticRender.js";
import useCompactRead from "../hooks/useCompactRead.js";
import {
  compactGeneration,
  compactScope,
  supportsCompactRead,
} from "../services/compact-reads.js";
import { resolveHomeCountry } from "../services/home-country.js";
import { slimManifestLacks } from "../services/bootstrap-manifest.js";
import { isExplicitPublication } from "../services/publication-change.js";
import {
  fetchVisitorCountry,
  readCachedVisitorCountry,
  writeCachedVisitorCountry,
} from "../services/visitor-country.js";
import {
  localLeagues,
  localMatches,
  priorityOf,
} from "../services/home-priority.js";
import { chooseUpcoming } from "../services/home-upcoming.js";
import {
  favouriteSets,
  titleRaceOpening,
} from "../services/preference-effects.js";
import { fixtureWeek, parisDay } from "../services/fixtures.js";
import HomeSettings from "../components/HomeSettings.jsx";
import PageFeedback from "../components/PageFeedback.jsx";
import {
  HomeTicker,
  MatchOfTheWeek,
  NumberOfTheWeek,
} from "../components/HomeMatchday.jsx";
import { AlsoShone, PlayerOfTheWeek } from "../components/HomePlayers.jsx";
import { BallonDorTeaser, NextMatches } from "../components/HomeSeason.jsx";
import { useBallonDorRanking } from "../services/ballon-dor.js";
import { competitionIndex } from "../services/competition-identity.js";
import { europeFocusIds } from "../../../shared/competition-scope.js";
import {
  archiveSeason,
  leagueOf,
  weekPeriodLabel,
} from "../services/home-insights.js";

const SeasonTables = lazy(() => import("../components/HomeSeasonTables.jsx"));
const TitleRace = lazy(() => import("../components/HomeTitleRace.jsx"));
const YourPlayers = lazy(() => import("../components/HomeYourPlayers.jsx"));
const BallonDorRace = lazy(() => import("../components/HomeAwardRace.jsx"));

// The cached page only knows the season, country and focus. Apply the award
// preview override after hydration so the first render matches the served HTML.
function useAwardOverride(params) {
  const hydrated = useHydrated();
  return hydrated ? params.get("ballondor") : null;
}

function useClock(active) {
  const bootstrap = useResourceBootstrap();
  const [now, setNow] = useState(() => bootstrap?.now || Date.now());
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = active ? window.setInterval(update, 60_000) : null;
    document.addEventListener("visibilitychange", update);
    return () => {
      if (timer != null) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [active]);
  return now;
}

/**
 * The visitor's country (VI-48): their choice (preferences.homeCountry), else the country the
 * hosting detected: on the server with the bootstrap, else from /api/visitor-country.
 */
function useHomeCountry(f) {
  const bootstrap = useResourceBootstrap();
  const choice = f.preferences.homeCountry || "";
  // undefined: not asked yet; null: asked, nothing detected.
  const [detected, setDetected] = useState(bootstrap?.visitorCountry);
  useEffect(() => {
    if (bootstrap?.visitorCountry)
      writeCachedVisitorCountry(bootstrap.visitorCountry);
  }, [bootstrap?.visitorCountry]);
  useEffect(() => {
    if (choice || detected !== undefined) return undefined;
    const cached = readCachedVisitorCountry();
    if (cached.country && cached.fresh) {
      setDetected(cached.country);
      return undefined;
    }
    const controller = new AbortController();
    fetchVisitorCountry({ signal: controller.signal }).then((country) => {
      if (!controller.signal.aborted) setDetected(country);
    });
    return () => {
      controller.abort();
    };
  }, [choice, detected]);
  return resolveHomeCountry(choice, detected);
}

/**
 * The home follows the saved competitions. Without a choice it shows the
 * Top 7 Europe leagues and the European cups; "all competitions" chosen in
 * the filter opens it to every league. `chosen`: the visitor picked these leagues
 * (the default focus is no choice), so the country's matches stay inside them.
 */
function homeScope(f, focusIds) {
  if (f.filters.league !== "all")
    return { ids: new Set([f.filters.league]), chosen: true };
  const favorites = f.preferences.favoriteLeagueIds;
  if (favorites.length) return { ids: new Set(favorites), chosen: true };
  if (f.focus === "all" && f.preferences.onboardingComplete)
    return { ids: null, chosen: true };
  return { ids: focusIds, chosen: false };
}

export default function OverviewPage() {
  const f = useFootball(),
    { t } = useI18n(),
    research = useResearch(),
    params = useSearchParams();
  const isArchivedSeason =
    (f.manifest?.defaultSeason &&
      f.season &&
      f.season < f.manifest.defaultSeason) ||
    Boolean(params.get("v"));
  const now = useClock(!isArchivedSeason);
  const scope = homeScope(f, europeFocusIds(f.manifest)),
    scopeKey = compactScope(scope.ids ? [...scope.ids] : null),
    archived =
      archiveSeason(f.season, f.manifest.defaultSeason, now) ||
      Boolean(params.get("v")),
    entries = (research?.data.lists || []).flatMap(
      (list) => list.entries || [],
    ),
    saved = (kind) =>
      [
        ...new Set(
          entries
            .filter((entry) => entry.kind === kind)
            .map((entry) => entry.id),
        ),
      ]
        .sort()
        .slice(0, 100)
        .join(","),
    generation = compactGeneration(f.manifest),
    versionedHome =
      !isExplicitPublication(generation) &&
      f.manifest.capabilities?.versionedReads?.home === true,
    versionedLocal =
      !isExplicitPublication(generation) &&
      f.manifest.capabilities?.versionedReads?.["home-local"] === true,
    common = {
      season: f.season,
      leagues: scopeKey,
      generation,
      archive: archived ? 1 : undefined,
    },
    favourites = {
      personalTeams: saved("clubs"),
      personalPlayers: saved("players"),
    },
    country = useHomeCountry(f),
    // Doc "Accueil", two reads: the common read is the same for every visitor of a
    // scope and cached as such; the favourites are a small personal read of their own.
    summary = useCompactRead(
      "home",
      versionedHome ? { ...common, versioned: 1 } : common,
      {
        clock: versionedHome ? parisDay(now) : Math.floor(now / 300_000),
        refreshManifest: f.refreshManifest,
      },
    ),
    personal = useCompactRead(
      "home-favourites",
      { ...common, ...favourites },
      {
        enabled: Boolean(
          favourites.personalTeams || favourites.personalPlayers,
        ),
        clock: Math.floor(now / 300_000),
        refreshManifest: f.refreshManifest,
      },
    );
  // Keep SSR hydration key stable on parisDay(now), while letting an open visible tab
  // revalidate via cheap conditional 304s at intraday kickoff / horizon boundaries.
  const revalidateHome = summary.revalidate;
  useEffect(() => {
    if (!versionedHome || archived || !revalidateHome) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden")
        revalidateHome().catch(() => {});
    }, 300_000);
    return () => window.clearInterval(timer);
  }, [versionedHome, archived, revalidateHome]);
  // The visitor's country: a common read per country (same for every visitor of it), today's window
  // only. Its matches enter the existing cards (home-priority.js); no card of its own.
  const local = useCompactRead(
    "home-local",
    {
      season: f.season,
      country,
      generation,
      ...(versionedLocal ? { versioned: 1 } : {}),
    },
    {
      enabled:
        Boolean(country) &&
        !archived &&
        supportsCompactRead(f.manifest, "home-local"),
      clock: versionedLocal ? parisDay(now) : Math.floor(now / 300_000),
      refreshManifest: f.refreshManifest,
    },
  );
  // While a newly chosen country's read loads, « À l'affiche » keeps the last country's choice
  // (no blank, no second reorder); « Aucun pays » applies at once.
  const lastLocal = useRef(null);
  const answered =
    local.value?.data?.country === country ? local.value.data : null;
  if (answered) lastLocal.current = answered;
  else if (!country) lastLocal.current = null;
  const shownLocal = !country
    ? null
    : answered || (local.loading ? lastLocal.current : null);
  // The synthesis refreshes in the background: the last one stays on screen, and a failed
  // refresh is tried again a minute later without a word on the page.
  const retrySummary = summary.retry;
  useEffect(() => {
    if (!summary.refreshError || !retrySummary) return undefined;
    const timer = setTimeout(retrySummary, 60_000);
    return () => clearTimeout(timer);
  }, [summary.refreshError, retrySummary]);
  useEffect(() => {
    if (!f.preferencesReady || !research?.ready) return;
    mirrorHomeState({
      preferences: f.preferences,
      season: f.season,
      personalTeams: saved("clubs").split(",").filter(Boolean),
      personalPlayers: saved("players").split(",").filter(Boolean),
    });
    // The server's home stays masked until the visitor's own is read; a failed read lifts the mask too, so its
    // message and « Réessayer » show (Codex on #268).
    if ((summary.value && !summary.loading) || summary.error)
      delete document.documentElement.dataset.homeBootstrapMismatch;
  }, [
    f.preferencesReady,
    research?.ready,
    f.preferences,
    f.season,
    scopeKey,
    summary.value,
    summary.loading,
    summary.error,
  ]);
  const override = useAwardOverride(params);
  const compactRaceOpen =
    override === "ouvert"
      ? true
      : override === "ferme"
        ? false
        : Boolean(summary.value?.data?.raceOpen);
  const compactRanking = useBallonDorRanking(f.season, compactRaceOpen);
  // Keep a single <Layout> mounted across season/filter loading, error, and ready states
  // so header, navigation, and HomeSettings never unmount on scope changes.
  const renderReady = (value) => {
    const data = value.data,
      currentWeek = fixtureWeek(parisDay(now)),
      hasPeriodContent = Boolean(
        data.results?.length ||
        data.featured ||
        data.potw ||
        data.internationals?.length,
      ),
      pastPeriod = Boolean(
        data.period?.end && data.period.end < currentWeek.start,
      ),
      validPeriod =
        archived ||
        data.period?.start === currentWeek.start ||
        (pastPeriod && (Boolean(data.period?.latest) || hasPeriodContent)),
      matchWeek = !validPeriod
        ? { ...currentWeek, current: true }
        : !archived && pastPeriod && !data.period.latest
          ? { ...data.period, latest: true }
          : data.period,
      results = validPeriod ? data.results || [] : [],
      ranks = new Map(data.ranks || []),
      potw = validPeriod ? data.potw : null,
      others = validPeriod ? data.others || [] : [],
      competitions = competitionIndex(
        f.allCompetitions,
        f.competitions,
        data.competitions || [],
      ),
      mine = personal.value?.data,
      tickerLeagues = localLeagues(
        country,
        competitions.values(),
        answered?.competitions,
      ),
      cardLeagues = localLeagues(
        shownLocal?.country,
        competitions.values(),
        shownLocal?.competitions,
      ),
      localPool = localMatches({
        billboard: data.billboard,
        local: shownLocal,
        window: data.billboardWindow,
        scopeIds: scope.chosen ? scope.ids : null,
        leagues: cardLeagues,
      }),
      highlights = chooseUpcoming({
        editorial: data.highlights || [],
        billboard: data.billboard,
        favourites: mine?.favourites,
        matches: mine?.upcoming,
        rules: data.rules,
        now,
        local: localPool,
        priority: priorityOf(f.preferences?.homePriority),
      }),
      tickerUpcoming = archived
        ? null
        : {
            billboard: data.billboard,
            matches: mine?.upcoming,
            local: localPool,
            window: data.billboardWindow,
          };
    return (
      <OverviewContent
        f={f}
        scope={scope}
        scopeKey={scopeKey}
        competitions={competitions}
        archived={archived}
        now={now}
        country={country}
        countryLeagues={tickerLeagues}
        model={{
          ...data,
          matchWeek,
          results,
          internationals: validPeriod ? data.internationals || [] : [],
          ranks,
          featured: validPeriod ? data.featured : null,
          bestOfFeatured: validPeriod ? data.bestOfFeatured : null,
          potw,
          others,
          performances: [potw, ...others].filter(Boolean),
          matchIndex: new Map(
            [...results, ...(data.otherMatches || [])].map((match) => [
              match.id,
              match,
            ]),
          ),
          win: validPeriod ? data.win : null,
          tables: data.tables || [],
          highlights,
          tickerUpcoming,
          yourPlayers: mine?.yourPlayers || [],
          streakNext: data.streakNext?.time >= now ? data.streakNext : null,
          leaders: data.leaders || {
            goals: [],
            assists: [],
            clinical: [],
            wasteful: [],
          },
          defences: data.defences || [],
          defence: data.defences?.[0],
          progressValue: data.seasonProgress,
          ranking: compactRanking,
          raceOpen: compactRaceOpen,
        }}
      />
    );
  };
  return (
    <Layout
      path="/"
      title={t("nav.home")}
      hideHeading
      className="home-page"
      loader={<HomeSkeleton />}
    >
      {summary.loading || summary.error ? (
        <>
          <h1 className="sr-only">{t("nav.home")}</h1>
          <div className="home-toolbar">
            <div className="home-section-head" aria-hidden="true">
              {summary.loading && (
                <span
                  className="skeleton-line"
                  style={{ width: "min(250px, 60vw)", height: "1.2em" }}
                />
              )}
            </div>
            <div className="home-toolbar-filters">
              <HomeSettings f={f} />
            </div>
          </div>
          <AsyncState
            resource={summary}
            loading={<HomeSkeleton toolbar={false} />}
          >
            {() => null}
          </AsyncState>
        </>
      ) : (
        <AsyncState resource={summary} loading={<HomeSkeleton />}>
          {renderReady}
        </AsyncState>
      )}
    </Layout>
  );
}

function OverviewContent({
  f,
  scope,
  scopeKey,
  competitions,
  archived,
  now,
  model,
  country = null,
  countryLeagues = null,
}) {
  const { lang, t } = useI18n();
  // The visitor's favourites (every list; on the server, the home cookie's): effects 1, 2, 5.
  const research = useResearch();
  const favourites = useMemo(
    () => favouriteSets(research?.data.lists),
    [research?.data.lists],
  );
  // « Course au titre » can open on a followed club's country, which the page's first manifest may leave out.
  const { refreshManifest } = f;
  const lacksCountry = slimManifestLacks(f.manifest, {
    clubs: favourites.order.clubs,
  });
  useEffect(() => {
    if (!lacksCountry) return undefined;
    const read = () => void refreshManifest().catch(() => {});
    if (typeof window.requestIdleCallback !== "function") {
      const timer = setTimeout(read, 1500);
      return () => clearTimeout(timer);
    }
    const id = window.requestIdleCallback(read, { timeout: 2500 });
    return () => window.cancelIdleCallback(id);
  }, [lacksCountry, refreshManifest]);
  const {
    matchWeek,
    results,
    internationals = [],
    tables,
    highlights,
    ranks,
    featured,
    bestOfFeatured,
    potw,
    potwMatch,
    potwSeason,
    potwRecent,
    others,
    matchIndex,
    performances,
    leaders,
    streak,
    defences,
    defence,
    win,
    streakNext,
    raceOpen,
    ranking,
    progressValue,
    hasSeasonPlayers,
    yourPlayers,
    tickerUpcoming = null,
  } = model;
  if (
    !results.length &&
    !featured &&
    !potw &&
    !tables.length &&
    !highlights.length &&
    !hasSeasonPlayers
  ) {
    return (
      <>
        <div className="home-toolbar">
          <h1 className="sr-only">{t("nav.home")}</h1>
          <div className="home-toolbar-filters">
            <HomeSettings f={f} />
          </div>
        </div>
        <Empty>
          {archived ? t("home.emptyArchived") : t("home.emptyCurrent")}{" "}
          {f.season !== f.manifest.defaultSeason && (
            <Link
              className="inline-link"
              href={f.href("/", {
                season: f.manifest.defaultSeason,
                league: "",
              })}
              prefetch={false}
            >
              {t("home.viewCurrentSeason")}
            </Link>
          )}
        </Empty>
        <PageFeedback entityType="overview" fallbackPath="/" />
      </>
    );
  }
  // « Course au titre » (effect 2): the first favourite club's league, else the country's, else Ligue 1.
  const initialTable = titleRaceOpening(tables, competitions, {
    favouriteClubs: favourites.order.clubs,
    matches: [...results, ...(highlights || [])],
    clubCountries: f.manifest?.clubCountries,
    country,
  });
  const hasWeekSummary = Boolean(potw || win);
  const hasFinishing =
    leaders.clinical.length > 0 || leaders.wasteful.length > 0;
  const hasScorers = leaders.goals.length > 0 || leaders.assists.length > 0;
  return (
    <>
      <h1 className="sr-only">{t("nav.home")}</h1>
      {/* The week's title and the season/competition filters share one row. */}
      <div className="home-toolbar">
        {matchWeek && (
          <div className="home-section-head">
            <h2>
              {archived
                ? t("home.archivesSeason", { season: f.season })
                : matchWeek.latest
                  ? t("home.latestWeek")
                  : t("home.currentWeek")}
              <span>{weekPeriodLabel(matchWeek, lang)}</span>
            </h2>
          </div>
        )}
        <div className="home-toolbar-filters">
          <HomeSettings f={f} />
        </div>
      </div>
      {!results.length &&
        !internationals.length &&
        !featured &&
        !potw &&
        !archived && (
          <p className="home-meta" role="status">
            {t("home.noMatchesWeek")}
          </p>
        )}
      {results.length > 0 && !performances.length && (
        <p className="home-meta" role="status">
          {t("home.noEligibleGrade")}
        </p>
      )}
      <HomeTicker
        results={results}
        internationals={internationals}
        ranks={ranks}
        competitions={competitions}
        period={matchWeek}
        localLeagues={countryLeagues}
        priority={priorityOf(f.preferences?.homePriority)}
        favourites={favourites.clubs}
        upcoming={tickerUpcoming}
        now={now}
      />
      <div className="home-bento">
        {featured && (
          <div className={hasWeekSummary ? "home-span-8" : "home-span-12"}>
            <MatchOfTheWeek
              key={featured.id}
              match={featured}
              ranks={ranks}
              competition={competitions.get(leagueOf(featured))}
              bestPlayer={bestOfFeatured}
              period={matchWeek}
            />
          </div>
        )}
        {hasWeekSummary && (
          <div
            className={`home-stack ${featured ? "home-span-4" : "home-span-12"}`}
          >
            <PlayerOfTheWeek
              performance={potw}
              competition={potwMatch && competitions.get(leagueOf(potwMatch))}
              matchIndex={matchIndex}
              match={potwMatch}
              season={potwSeason}
              recent={potwRecent}
              period={matchWeek}
            />
            <NumberOfTheWeek
              win={win}
              competition={win && competitions.get(leagueOf(win.match))}
              period={matchWeek}
            />
          </div>
        )}
        {tables.length > 0 && (
          <div className={highlights.length ? "home-span-7" : "home-span-12"}>
            <Suspense
              fallback={
                <div className="home-skeleton-race" aria-hidden="true" />
              }
            >
              <TitleRace
                key={`${scopeKey}:${f.season}:${country || ""}:${initialTable || ""}`}
                tables={tables}
                competitions={competitions}
                initial={initialTable}
              />
            </Suspense>
          </div>
        )}
        {highlights.length > 0 && (
          <div className={tables.length ? "home-span-5" : "home-span-12"}>
            <NextMatches
              highlights={highlights}
              ranks={ranks}
              competitions={competitions}
              now={now}
            />
          </div>
        )}

        {(hasFinishing || hasScorers || streak || defence) && (
          <Suspense
            fallback={<div className="home-span-12" aria-hidden="true" />}
          >
            <SeasonTables
              hasFinishing={hasFinishing}
              hasScorers={hasScorers}
              leaders={leaders}
              favourites={favourites.players}
              scopeIds={scope.ids ? [...scope.ids] : null}
              streak={streak}
              streakNext={streakNext}
              defence={defence}
              defences={defences}
              competitions={competitions}
              now={now}
            />
          </Suspense>
        )}
        <div className="home-span-12">
          {raceOpen && ranking?.length >= 3 ? (
            <Suspense fallback={null}>
              <BallonDorRace ranking={ranking} />
            </Suspense>
          ) : (
            <BallonDorTeaser progress={progressValue} raceOpen={raceOpen} />
          )}
        </div>
        {yourPlayers?.length > 0 && (
          <div className={others.length > 0 ? "home-span-6" : "home-span-12"}>
            <Suspense fallback={null}>
              <YourPlayers players={yourPlayers} period={matchWeek} now={now} />
            </Suspense>
          </div>
        )}
        {others.length > 0 && (
          <div
            className={yourPlayers?.length > 0 ? "home-span-6" : "home-span-12"}
          >
            <AlsoShone
              performances={others}
              matches={matchIndex}
              period={matchWeek}
            />
          </div>
        )}
      </div>
      <PageFeedback entityType="overview" fallbackPath="/" />
    </>
  );
}
