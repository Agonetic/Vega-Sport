"use client";
import "../team-pages.css";
import { useSearchParams } from "next/navigation";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import Link from "next/link";
import React, {
  useDeferredValue,
  useState,
  useMemo,
  useEffect,
  lazy,
  Suspense,
} from "react";
import Icon from "../components/Icon.jsx";
import Layout from "../components/Layout.jsx";
import ClubSkeleton from "../components/ClubSkeleton.jsx";
import { CompetitionPicker } from "../components/CompetitionPicker.jsx";
import SeasonSelect from "../components/SeasonSelect.jsx";
import SelectPill from "../components/SelectPill.jsx";
import {
  FootballContext,
  FootballDataContext,
  useFootball,
  useFootballData,
} from "../hooks/FootballContext.jsx";
import { Skeleton } from "../components/UI.jsx";
import ClubDirectoryBoard from "../components/ClubDirectoryBoard.jsx";
const loadClubProfile = () => import("../components/ClubScoutProfile.jsx");
const LazyProfile = lazy(loadClubProfile);
const ClubOpposition = lazy(() => import("../components/ClubOpposition.jsx"));
const StyleAtlas = lazy(() => import("../components/tools/StyleAtlas.jsx"));
const FantasyClubDashboard = lazy(
  () => import("../components/FantasyClubDashboard.jsx"),
);
import StandingsClubProfile from "../components/StandingsClubProfile.jsx";
import { ResearchLists, useHasSaved } from "../components/ResearchUI.jsx";
import useFantasySquads from "../hooks/useFantasySquads.js";
import PageFeedback from "../components/PageFeedback.jsx";
import usePreselect, { isPreselectCleared } from "../hooks/usePreselect.js";
import { clubsCountry } from "../services/preference-effects.js";
import { fixtureClub } from "../services/club-fixtures.js";
import { useResource } from "../services/resources.js";
import { useResourceBootstrap } from "../services/resource-bootstrap.js";
import useCompactRead from "../hooks/useCompactRead.js";
import useDebouncedValue from "../hooks/useDebouncedValue.js";
import {
  compactGeneration,
  compactQuery,
  compactScope,
  directoryScopeIds,
} from "../services/compact-reads.js";
import { isExplicitPublication } from "../services/publication-change.js";
import { normalizeText } from "../services/format.js";
import {
  countryLabel,
  competitionCountry,
  orderedCompetitions,
} from "../services/competition-selector.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeCountry } from "../i18n/countries.js";
const EMPTY_FIXTURES = [];
// The bootstrap directory also supplies the initial opposition suggestions.
const DIRECTORY_PAGE_SIZE = 24;

function ClubsViewSwitch({
  activeView = "explore",
  savedFirst = false,
  hasFantasy = false,
  sticky = true,
  href,
}) {
  const { t } = useI18n();
  const tabs = [
    ["explore", t("clubs.explore"), activeView === "explore"],
    ["saved", t("clubs.myClubs"), activeView === "saved"],
  ];
  if (savedFirst) tabs.reverse();
  tabs.push(
    ["opposition", t("research.compare"), activeView === "opposition"],
    ["styles", t("nav.styles"), activeView === "styles"],
  );
  if (hasFantasy) {
    tabs.push([
      "fantasy",
      t("account.fantasy.filterMySquad"),
      activeView === "fantasy",
    ]);
  }
  return (
    <nav
      className="matches-view-switch"
      data-secondary-nav={sticky ? "" : undefined}
      aria-label={t("clubs.viewAria")}
    >
      {tabs.map(([view, label, current]) => (
        <Link
          prefetch={false}
          key={view}
          href={href("/clubs/", { clubsView: view })}
          aria-current={current ? "page" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

// The directory and the in-app shell load a club's code when one is opened; its own page brings it (ClubPage.jsx).
function DeferredProfile(props) {
  const { t } = useI18n();
  return (
    <Suspense fallback={<ClubSkeleton label={t("clubs.loadingProfile")} />}>
      <LazyProfile {...props} />
    </Suspense>
  );
}

function ClubProfileScope({ profileData, children }) {
  const dataCtx = useFootballData();
  const fullCtx = useFootball();
  const nextData = useMemo(
    () =>
      profileData === dataCtx.data
        ? dataCtx
        : Object.assign(Object.create(dataCtx), { data: profileData }),
    [dataCtx, profileData],
  );
  const nextFull = useMemo(
    () =>
      profileData === fullCtx.data
        ? fullCtx
        : Object.assign(Object.create(fullCtx), { data: profileData }),
    [fullCtx, profileData],
  );
  return (
    <FootballDataContext.Provider value={nextData}>
      <FootballContext.Provider value={nextFull}>
        {children}
      </FootballContext.Provider>
    </FootballDataContext.Provider>
  );
}

export default function ClubsPage({ Profile = DeferredProfile }) {
  const f = useFootballData(),
    { lang, locale, t } = useI18n(),
    [query, setQuery] = useState(""),
    [competitionId, setCompetitionId] = useState("all");
  const params = useStaticQuery(useSearchParams()),
    id = params.get("id") || f.entityId || null,
    hasSavedClubs = useHasSaved("clubs"),
    hasFantasy = useFantasySquads().hasFantasyPlayers;
  // The profile's code starts with the club's reads (FootballContext.jsx), not after them.
  useEffect(() => {
    if (id && Profile === DeferredProfile)
      void loadClubProfile().catch(() => {});
  }, [id, Profile]);
  const opposition = !id && params.get("clubsView") === "opposition";
  const clubId = (key) => {
    const value = params.get(key);
    return /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(value || "") ? value : null;
  };
  const teamA = clubId("teamA");
  const second = clubId("teamB");
  const teamB = second !== teamA ? second : null;
  const manifestCountries = useMemo(() => {
    const scopeIds = directoryScopeIds(f.manifest, f.season, f.focus);
    const scopeSet = scopeIds ? new Set(scopeIds) : null;
    const set = new Set();
    for (const c of f.manifest?.competitions || []) {
      if (scopeSet && !scopeSet.has(c.id)) continue;
      if (c.country && !["UEFA", "INT", "INT-2", "FIFA"].includes(c.country)) {
        set.add(c.country);
      }
    }
    return set;
  }, [f.manifest, f.season, f.focus]);
  // Apply homeCountry preselection synchronously before the first /api/read/clubs fetch
  // whenever manifest countries already confirm the visitor's country is in scope, unless
  // the visitor deliberately cleared preselection earlier in this session.
  const initialCountry = (() => {
    if (isPreselectCleared("clubs")) return "all";
    const candidate = clubsCountry(f.preferences?.homeCountry);
    return candidate && manifestCountries.has(candidate) ? candidate : "all";
  })();
  const [country, setCountry] = useState(initialCountry);
  const clubLeague = params.get("clubLeague") || "",
    clubLeagueName = params.get("clubLeagueName") || "",
    clubSeason = params.get("clubSeason") || "",
    clubTeam = params.get("clubTeam") || "";
  const fromStandings = Boolean(clubLeague && clubSeason && clubTeam);
  const search = normalizeText(useDeferredValue(query)).trim(),
    remoteQuery = useDebouncedValue(search),
    fantasyView = params.get("clubsView") === "fantasy",
    stylesView = params.get("clubsView") === "styles",
    savedView =
      !fantasyView &&
      (params.get("clubsView") === "saved" ||
        (!params.get("clubsView") && hasSavedClubs)),
    directoryView =
      !id &&
      !savedView &&
      !fantasyView &&
      !stylesView &&
      !fromStandings &&
      !(opposition && teamA && teamB),
    generation = compactGeneration(f.manifest),
    versionedClubs =
      !isExplicitPublication(generation) &&
      f.manifest?.capabilities?.versionedReads?.clubs === true,
    preselectionReady = f.preferencesReady !== false,
    bootstrap = useResourceBootstrap(),
    clubsParams = {
      season: f.season,
      leagues: opposition
        ? compactScope(directoryScopeIds(f.manifest, f.season, f.focus))
        : "all",
      generation,
      ...(versionedClubs ? { versioned: 1 } : {}),
      q: remoteQuery,
      country: country === "all" ? undefined : country,
      competition: competitionId === "all" ? undefined : competitionId,
      page: 1,
      limit: DIRECTORY_PAGE_SIZE,
    },
    hasBootstrappedDirectory = Boolean(
      bootstrap?.resources &&
      Object.hasOwn(
        bootstrap.resources,
        `compact:clubs:${compactQuery(clubsParams)}:`,
      ),
    ),
    directory = useCompactRead("clubs", clubsParams, {
      enabled:
        f.compactMode &&
        directoryView &&
        (preselectionReady || hasBootstrappedDirectory),
      refreshManifest: f.refreshManifest,
    });
  const localClubs = useMemo(() => {
    const map = new Map();
    const competitions = new Map(f.data.competitions.map((c) => [c.id, c]));
    for (const m of f.data.matches)
      for (const side of ["home", "away"]) {
        const t = m[side];
        const leagueCountry = competitions.get(m.leagueId)?.country;
        const domestic =
          leagueCountry &&
          !["UEFA", "INT", "INT-2", "FIFA"].includes(leagueCountry);
        if (!map.has(t.id))
          map.set(t.id, {
            ...t,
            league: m.league,
            count: 0,
            competitionCounts: {},
            country:
              f.manifest?.clubCountries?.[t.id] ||
              (domestic ? leagueCountry : "unknown"),
          });
        if (domestic && map.get(t.id).country === "unknown")
          map.get(t.id).country = leagueCountry;
        map.get(t.id).count++;
        const counts = map.get(t.id).competitionCounts;
        counts[m.leagueId] = (counts[m.leagueId] || 0) + 1;
      }
    return [...map.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((club) => ({ ...club, search: normalizeText(club.name) }));
  }, [f.data, f.manifest?.clubCountries]);
  const remoteDirectory = f.compactMode && !id,
    clubs = remoteDirectory ? directory.value?.data.clubs || [] : localClubs;
  const countries = useMemo(
    () =>
      [
        ...new Set(
          remoteDirectory
            ? directory.value?.data.facets.countries || []
            : clubs.map((c) => c.country),
        ),
      ].sort((a, b) =>
        a === "unknown"
          ? 1
          : b === "unknown"
            ? -1
            : localizeCountry(countryLabel(a), lang).localeCompare(
                localizeCountry(countryLabel(b), lang),
                locale,
              ),
      ),
    [clubs, remoteDirectory, directory.value, lang, locale],
  );
  const activeCountry = countries.includes(country) ? country : "all";
  // Effect 12: the directory's country filter starts on the visitor's country (not « Aucun pays »).
  const preselectOptions = useMemo(
    () => (countries.length ? new Set(countries) : manifestCountries),
    [countries, manifestCountries],
  );
  usePreselect("clubs", {
    ready: Boolean(
      f.preferencesReady && directoryView && preselectOptions.size,
    ),
    candidate: clubsCountry(f.preferences?.homeCountry),
    inUrl: false,
    options: preselectOptions,
    current: country,
    apply: setCountry,
  });
  const competitions = useMemo(() => {
    const represented = new Set(
      remoteDirectory
        ? directory.value?.data.facets.competitionIds || []
        : clubs.flatMap((club) => Object.keys(club.competitionCounts)),
    );
    return orderedCompetitions(
      (f.manifest?.competitions || f.data.competitions).filter(
        (competition) =>
          represented.has(competition.id) &&
          (activeCountry === "all" ||
            competitionCountry(competition) === activeCountry),
      ),
    );
  }, [
    clubs,
    f.data.competitions,
    f.manifest,
    activeCountry,
    remoteDirectory,
    directory.value,
  ]);
  const activeCompetition = competitions.find((c) => c.id === competitionId);
  const activeCompetitionId = activeCompetition?.id || "all";
  const localSelected = useMemo(
    () =>
      clubs.find((club) => club.id === id) ||
      fixtureClub(f.data.fixtures, id, f.manifest?.clubCountries, f.allCatalog),
    [clubs, f.data.fixtures, f.manifest?.clubCountries, f.allCatalog, id],
  );
  const hasLeagueFixtures = useMemo(
    () =>
      (f.data.fixtures || []).some(
        (match) =>
          (match.league?.id || match.leagueId) === clubLeague &&
          (match.home_team?.id === id || match.away_team?.id === id),
      ),
    [f.data.fixtures, id, clubLeague],
  );
  const loadFixtures = Boolean(
    id &&
    !hasLeagueFixtures &&
    fromStandings &&
    /^l_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(clubLeague),
  );
  const additional = useResource(
    `club-fixtures:${clubLeague}:${clubSeason}`,
    async () => {
      const query = new URLSearchParams({ season: clubSeason, status: "all" });
      const response = await f.client.request(
        `leagues/${clubLeague}/matches?${query}`,
      );
      return (response.data?.matches || []).map((match) => ({
        ...match,
        season: match.season || clubSeason,
        league: match.league || { id: clubLeague, name: clubLeagueName },
      }));
    },
    loadFixtures,
  );
  const extraFixtures = additional.value || EMPTY_FIXTURES;
  const found =
    localSelected ||
    fixtureClub(extraFixtures, id, f.manifest?.clubCountries, f.allCatalog);
  // A season where the club played no match keeps its page (its profile says the season is
  // empty), never the directory: named as it was in the season the visitor came from.
  const [lastClub, setLastClub] = useState(null);
  useEffect(() => {
    if (found)
      setLastClub((last) =>
        last?.id === found.id && last.name === found.name ? last : found,
      );
  }, [found]);
  const selected =
    found ||
    (!fromStandings && /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(id || "")
      ? lastClub?.id === id
        ? lastClub
        : { id }
      : null);
  const profileData = useMemo(
    () =>
      extraFixtures.length
        ? {
            ...f.data,
            fixtures: [...(f.data.fixtures || []), ...extraFixtures],
          }
        : f.data,
    [f.data, extraFixtures],
  );
  const visible = useMemo(
    () =>
      remoteDirectory
        ? null
        : clubs.filter(
            (c) =>
              c.search.includes(search) &&
              (activeCountry === "all" || c.country === activeCountry) &&
              (activeCompetitionId === "all" ||
                c.competitionCounts[activeCompetitionId] > 0),
          ),
    [clubs, search, activeCountry, activeCompetitionId, remoteDirectory],
  );
  function resetFilters() {
    setQuery("");
    setCountry("all");
    setCompetitionId("all");
  }
  return (
    <Layout
      path="/clubs/"
      title={t("nav.clubs")}
      hideHeading={Boolean(selected)}
      className={selected || fantasyView ? "team-page club-page" : ""}
      loader={id ? <ClubSkeleton /> : undefined}
    >
      {selected ? (
        <>
          <ClubProfileScope profileData={profileData}>
            <Profile
              key={selected.id}
              clubId={selected.id}
              club={selected}
              backHref={f.href("/clubs/", {
                clubView: "",
                clubScope: "",
                vs: "",
              })}
            />
          </ClubProfileScope>
        </>
      ) : fromStandings ? (
        loadFixtures && additional.loading ? (
          <Skeleton data-page-loading="" label={t("clubs.loadingTeam")} />
        ) : (
          <StandingsClubProfile
            leagueId={clubLeague}
            leagueName={clubLeagueName}
            season={clubSeason}
            name={clubTeam}
            cup={params.get("clubCup") === "1"}
          />
        )
      ) : opposition ? (
        <>
          <ClubsViewSwitch
            activeView="opposition"
            savedFirst={hasSavedClubs}
            hasFantasy={hasFantasy}
            href={f.href}
          />
          <Suspense
            fallback={
              <Skeleton label={t("research.loadingComparison")} lines={6} />
            }
          >
            <ClubOpposition
              teamA={teamA}
              teamB={teamB}
              suggestions={clubs.slice(0, DIRECTORY_PAGE_SIZE)}
              loading={remoteDirectory && directory.loading}
            />
          </Suspense>
        </>
      ) : stylesView ? (
        <>
          <ClubsViewSwitch
            activeView="styles"
            savedFirst={hasSavedClubs}
            hasFantasy={hasFantasy}
            href={f.href}
          />
          <Suspense fallback={<Skeleton data-page-loading="" lines={12} />}>
            <StyleAtlas />
          </Suspense>
        </>
      ) : fantasyView ? (
        <>
          <ClubsViewSwitch
            activeView="fantasy"
            savedFirst={hasSavedClubs}
            hasFantasy
            sticky={false}
            href={f.href}
          />
          <Suspense
            fallback={
              <Skeleton
                data-page-loading=""
                kind="table"
                lines={8}
                label={t("fantasyClub.loading")}
              />
            }
          >
            <FantasyClubDashboard />
          </Suspense>
        </>
      ) : savedView ? (
        <>
          <ClubsViewSwitch
            activeView="saved"
            savedFirst={hasSavedClubs}
            hasFantasy={hasFantasy}
            href={f.href}
          />
          <ResearchLists kind="clubs" />
        </>
      ) : (
        <>
          <ClubsViewSwitch
            activeView="explore"
            savedFirst={hasSavedClubs}
            hasFantasy={hasFantasy}
            href={f.href}
          />
          <div className="clubs-toolbar club-directory-toolbar">
            <div className="home-settings-search club-directory-search">
              <Icon name="search" />
              <input
                placeholder={t("clubs.searchPlaceholder")}
                type="search"
                aria-label={t("clubs.searchAria")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {(query ||
                activeCountry !== "all" ||
                activeCompetitionId !== "all") && (
                <button
                  className="filter-reset-button"
                  aria-label={t("ui.reset")}
                  onClick={resetFilters}
                >
                  <Icon name="reset" />
                </button>
              )}
            </div>
            <div className="filter-rail">
              <SelectPill
                className="club-directory-select"
                icon="globe"
                label={t("clubs.countryAria")}
                display={
                  activeCountry === "all" ? t("ranking.country") : undefined
                }
                value={activeCountry}
                searchable
                options={[
                  { value: "all", label: t("clubs.allCountries") },
                  ...countries.map((value) => ({
                    value,
                    label:
                      value === "unknown"
                        ? t("clubs.unknownCountry")
                        : localizeCountry(countryLabel(value), lang),
                  })),
                ]}
                onChange={(val) => {
                  setCountry(val);
                  setCompetitionId("all");
                }}
              />
              <CompetitionPicker
                label={t("clubs.competitionAria")}
                display={
                  activeCompetitionId === "all"
                    ? t("ui.competition")
                    : undefined
                }
                competitions={competitions}
                value={activeCompetitionId}
                onChange={setCompetitionId}
              />
              <SeasonSelect
                value={f.season}
                seasons={f.manifest.seasons.map(({ id }) => id)}
                onChange={(season) => {
                  setQuery("");
                  setCountry("all");
                  setCompetitionId("all");
                  f.changeSeason(season);
                }}
              />
            </div>
          </div>
          <ClubDirectoryBoard
            search={search}
            country={country}
            competition={competitionId}
            directory={directory}
            params={clubsParams}
            local={visible}
            resetFilters={resetFilters}
          />
        </>
      )}
      {(selected || fromStandings) && (
        <PageFeedback
          entityType="club"
          entityName={selected?.name || (fromStandings ? clubTeam : "") || ""}
          entityId={selected?.id || ""}
          fallbackPath="/clubs"
        />
      )}
    </Layout>
  );
}
