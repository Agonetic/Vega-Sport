"use client";
import "../calendar.css";
import { useSearchParams } from "next/navigation";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import React, { lazy, Suspense, useEffect, useRef } from "react";
import Layout from "../components/Layout.jsx";
import { useFootball } from "../hooks/FootballContext.jsx";
import { AsyncState } from "../components/UI.jsx";
const loadMatchDetail = () => import("../components/MatchDetail.jsx");
const LazyDetail = lazy(loadMatchDetail);
import MatchSkeleton from "../components/MatchSkeleton.jsx";
import { useResource, primeResource, json } from "../services/resources.js";
import { loadMatchNav } from "../services/match-nav.js";
import { loadRemoteMatch } from "../services/remote-match.js";
import {
  matchResourceKey,
  validateMatchPublication,
} from "../services/match-resources.js";
import { matchesLeague } from "../services/preference-effects.js";
import usePreselect from "../hooks/usePreselect.js";
const WorldCupArchiveMatch = lazy(
  () => import("../components/WorldCupArchiveMatch.jsx"),
);
import CalendarPage from "../components/CalendarPage.jsx";
import CalendarSkeleton from "../components/CalendarSkeleton.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
// The calendar and the in-app shell load a match's code when one is opened. A match's own page brings it
// (MatchPage.jsx): loaded apart, it sent the page already drawn back to its skeleton for one to four seconds.
function DeferredDetail(props) {
  return (
    <Suspense fallback={<MatchSkeleton />}>
      <LazyDetail {...props} />
    </Suspense>
  );
}
function RemoteDetail({ id, Detail }) {
  const f = useFootball(),
    search = useSearchParams(),
    competition = search.get("competition") || "",
    sourceSeason = search.get("sourceSeason") || "",
    pubVersion = f.manifest?.publicationVersion || "",
    resource = useResource(
      matchResourceKey(f.manifest || f.client, "summary", id),
      async ({ signal }) => {
        validateMatchPublication(f.manifest || f.client, { id });
        return loadRemoteMatch(id, f.client, json, { signal });
      },
    );
  // GH #394 SP-5: start MatchDetail chunk + MatchNav fetch in parallel with summary when
  // URL already names competition & sourceSeason (eliminates serial waterfall to MatchNav).
  useEffect(() => {
    if (Detail === DeferredDetail) void loadMatchDetail().catch(() => {});
    if (competition && sourceSeason && f.statusKnown && f.manifest) {
      void primeResource(
        `match-nav:${competition}:${sourceSeason}:${pubVersion}`,
        ({ signal }) =>
          loadMatchNav(
            f,
            { league: competition, season: sourceSeason },
            { signal },
          ),
      ).catch(() => {});
    }
  }, [
    competition,
    sourceSeason,
    pubVersion,
    f.statusKnown,
    f.manifest,
    f,
    Detail,
  ]);
  const retained = useRef(null);
  useEffect(() => {
    if (resource.value?.id === id) retained.current = resource.value;
  }, [id, resource.value]);
  const shown =
    !resource.value && resource.loading && retained.current?.id === id
      ? {
          ...resource,
          value: retained.current,
          loading: false,
          refreshing: true,
        }
      : resource;
  return (
    <AsyncState resource={shown} loading={<MatchSkeleton />}>
      {(match) => <Detail key={match.id} match={match} />}
    </AsyncState>
  );
}
export default function MatchesPage({ Detail = DeferredDetail }) {
  const f = useFootball(),
    { t } = useI18n(),
    // The static page's HTML had no query: none while it hydrates, then the real one (GH #439).
    search = useStaticQuery(useSearchParams()),
    // An archived World Cup match (its key in the Fjelstul World Cup Database): its own page.
    archived = search.get("cdm"),
    id = search.get("id") || archived || f.entityId || null,
    tab = search.get("tab"),
    // The calendar (§ 88, the matches read by pages) opens on its day; « Mes matchs » only when asked for.
    saved = tab === "saved",
    selected = f.data.matches.find((m) => m.id === id),
    fixture = f.data.fixtures?.find((m) => m.id === id);
  // Effect 9: the league filter starts on the first followed league (not over the URL's, not after a clear).
  usePreselect("matches", {
    ready: Boolean(
      f.preferencesReady && !id && !saved && f.competitions?.length,
    ),
    candidate: matchesLeague(f.preferences?.favoriteLeagueIds),
    inUrl: Boolean(search.get("league") || search.get("leagues")),
    options: new Set((f.competitions || []).map((c) => c.id)),
    current: f.filters.league,
    apply: (league) =>
      f.setFilters((v) => ({ ...v, league, leagues: [], match: "all" })),
  });
  if (!id)
    return (
      <Layout
        path="/matchs/"
        title={t("nav.calendar")}
        hideHeading
        className="calendar-page"
        loader={<CalendarSkeleton />}
      >
        <CalendarPage saved={saved} record={tab === "record"} />
      </Layout>
    );
  return (
    <Layout
      path={archived ? "/competitions/" : "/matchs/"}
      title={t("nav.calendar")}
      hideHeading
      className="match-workspace"
      loader={archived ? undefined : <MatchSkeleton />}
    >
      {archived ? (
        <Suspense fallback={<MatchSkeleton />}>
          <WorldCupArchiveMatch matchKey={archived} />
        </Suspense>
      ) : selected ? (
        <Detail key={selected.id} match={selected} />
      ) : fixture ? (
        <Detail key={fixture.id} match={f.client.normalizedRemote(fixture)} />
      ) : (
        <RemoteDetail id={id} Detail={Detail} />
      )}
    </Layout>
  );
}
