"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { loadDetails } from "../i18n/details-registry.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";
import { normalizeText } from "../services/format.js";
import { supportsCompactRead } from "../services/compact-reads.js";
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import ClubDirectoryForm from "./ClubDirectoryForm.jsx";
import useCompactRead from "../hooks/useCompactRead.js";
import { useHydrated } from "../hooks/useStaticRender.js";
import { clubMetric, clubSummary } from "../services/club-analysis.js";
import {
  firstClubsKey,
  firstClubsScript,
  ratedClubs,
  sortClubs,
} from "../services/club-board.js";
import {
  formatMetric,
  useEuropePool,
  useLeagueCohort,
} from "../services/club-scout.js";
import { useClubRanking } from "../services/power-ranking.js";
import { useResourceBootstrap } from "../services/resource-bootstrap.js";
import {
  Banner,
  Facts,
  Panel,
  PageButtons,
  fmt,
  useBoard,
  usePageSize,
} from "./RatingBoard.jsx";
import { BookmarkButton } from "./ResearchUI.jsx";
import { Empty, Media, Skeleton } from "./UI.jsx";

const metrics = [
  "xg",
  "shots",
  "xgot",
  "xgSet",
  "possession",
  "passAccuracy",
  "fieldTilt",
  "duels",
  "ppda",
  "shotsAgainst",
  "xga",
  "xgSetAgainst",
];

function Wheel({ club }) {
  const { td } = useI18n();
  const [chosen, setChosen] = useState("xg");
  const metric =
    club.centiles[chosen] != null
      ? chosen
      : metrics.find((key) => club.centiles[key] != null);
  if (!metric) return <p>{td("club.standings.noDetailedStats")}</p>;
  return (
    <>
      <div className="rb-tools">
        <span>
          {td("club.col.centile")} · {club.league.name}
        </span>
        <b>{club.centiles[metric]} / 100</b>
      </div>
      <svg viewBox="-145 -145 290 290" className="club-wheel">
        {[25, 50, 75, 100].map((r) => (
          <circle key={r} r={r + 19} fill="none" stroke="var(--line)" />
        ))}
        {metrics.map((key, i) => {
          const centile = club.centiles[key];
          if (centile == null) return null;
          const angle = i * 30 + 15;
          const pick = () => setChosen(key);
          // One wedge spans 28° about the vertical axis, with 2° between neighbours.
          const sector = (r) => {
            const x = r * Math.sin((14 * Math.PI) / 180);
            const y = -r * Math.cos((14 * Math.PI) / 180);
            return `M0 0 L${-x} ${y} A${r} ${r} 0 0 1 ${x} ${y}Z`;
          };
          return (
            <g
              key={key}
              data-phase={Math.floor(i / 4)}
              tabIndex={0}
              role="button"
              transform={`rotate(${angle})`}
              aria-label={td(`club.metric.${key}`) + " · " + centile}
              aria-pressed={metric === key}
              onMouseEnter={pick}
              onFocus={pick}
              onKeyDown={(e) => {
                if ([" ", "Enter"].includes(e.key)) {
                  e.preventDefault();
                  pick();
                }
              }}
              onClick={pick}
            >
              <path d={sector(119)} fill="var(--tint)" />
              <path d={sector(19 + centile)} />
              <text
                transform={`translate(0,-133) rotate(${-angle})`}
                y="4"
                textAnchor="middle"
                fill="var(--ink-strong)"
                fontSize="11"
              >
                {centile}
              </text>
            </g>
          );
        })}
        <circle r="19" fill="var(--bg)" />
      </svg>
      <div className="rb-tools club-phases">
        {["attack", "control", "defence"].map((phase) => (
          <span key={phase}>● {td(`club.phase.${phase}`)}</span>
        ))}
      </div>
      <div className="rb-tools" aria-live="polite">
        <strong>{td(`club.metric.${metric}`)}</strong>
        <span>{formatMetric(metric, club.values[metric])}</span>
      </div>
    </>
  );
}

const record = (club) =>
  [club.record.w, club.record.d, club.record.l].join("–");

function directoryRow(club, catalog) {
  const leagueId = Object.keys(club.competitionCounts).sort(
    (a, b) => club.competitionCounts[b] - club.competitionCounts[a],
  )[0];
  const metric = (key) => clubMetric(club, key).value;
  return {
    ...club,
    league: catalog.get(leagueId) || { name: club.league || "–" },
    score: club.power?.score,
    record: {
      matches: club.matches ?? 0,
      w: club.wins ?? 0,
      d: club.draws ?? 0,
      l: club.losses ?? 0,
    },
    values: {
      ppm: metric("pointsPerMatch"),
      xg: metric("xgFor"),
      xga: metric("xgAgainst"),
    },
  };
}

function ClubChart({ club }) {
  const { manifest } = useFootballData();
  const { td, t } = useI18n();
  const cohort = useLeagueCohort(
    !club.centiles &&
      club.record.matches &&
      supportsCompactRead(manifest, "league")
      ? club.league
      : null,
  );
  const peer = club.centiles
    ? club
    : cohort.value?.clubs.find((c) => c.id === club.id);
  if (!club.record.matches) return null;
  if (peer) return <Wheel club={{ ...peer, league: club.league }} />;
  if (cohort.status === "loading")
    return (
      <Skeleton
        className="club-chart-loading"
        lines={6}
        label={t("ui.loading")}
      />
    );
  return <p className="rb-sub">{td("club.standings.noDetailedStats")}</p>;
}

// The analysis feed has one row per club with a finished match. Both feeds
// order by matches played, then name, so only the tail needs the fixture list.
function useDirectoryPage(params, enabled, total, page, limit) {
  const { refreshManifest } = useFootballData();
  const query = {
    ...params,
    leagues: params.competition || "all",
    page,
    limit,
    sort: "matches",
    direction: "desc",
  };
  const stats = useCompactRead(
    "clubs",
    { ...query, analysis: 1 },
    { enabled, refreshManifest },
  );
  const played = stats.value?.pagination.total;
  const tail = enabled && played < total && page * limit > played;
  const fixtures = useCompactRead("clubs", query, {
    enabled: tail,
    refreshManifest,
  });
  if (!enabled) return {};
  const clubs = stats.value?.data.clubs;
  return {
    failure: stats.error ? stats : tail && fixtures.error ? fixtures : null,
    clubs: tail
      ? fixtures.value?.data.clubs.map(
          (c) => clubs.find((row) => c.id === row.id) ?? c,
        )
      : clubs,
  };
}

/**
 * Before the page's code, a club's name in the first rows opens its page: its button sends this form. Then, the rows of
 * a visitor who sees another board give way to the skeleton (firstClubsScript), in the server's HTML only: a script
 * React renders itself never runs.
 */
const FIRST_FORM = "first-clubs";
function FirstClubs({ season, until }) {
  return (
    <>
      <form id={FIRST_FORM} action="/clubs" hidden />
      <div
        hidden
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html:
            typeof window === "undefined"
              ? `<script>${firstClubsScript(season, until)}</script>`
              : "",
        }}
      />
    </>
  );
}

export default function ClubDirectoryBoard({
  search,
  country,
  competition,
  directory,
  params,
  local,
  resetFilters,
}) {
  const f = useFootballData(),
    { t, td, lang, details } = useI18n();
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState("score");
  const [direction, setDirection] = useState(-1);
  const [cursor, setCursor] = useState(null);
  const [detailError, setDetailError] = useState(null);
  useEffect(() => {
    if (details?.["club.col.centile"] || detailError === lang) return;
    let active = true;
    loadDetails(lang).then((messages) => {
      if (active && !messages?.["club.col.centile"]) setDetailError(lang);
    });
    return () => {
      active = false;
    };
  }, [details, lang, detailError]);

  const eligible =
    supportsCompactRead(f.manifest, "league") &&
    EUROPE_FOCUS.some(
      (league) =>
        league.country !== "UEFA" &&
        (country === "all" || league.country === country) &&
        (competition === "all" || league.id === competition),
    );
  const pool = useEuropePool(eligible);
  const top = (pool.value?.clubs || []).filter(
    (c) =>
      (country === "all" || c.league.country === country) &&
      (competition === "all" || c.league.id === competition) &&
      normalizeText(c.name).includes(search),
  );
  const full =
    all ||
    !eligible ||
    pool.status === "error" ||
    (pool.status === "ready" && !top.length);
  const rating = useClubRanking(full ? "" : f.season);
  const failed = detailError === lang && !details?.["club.col.centile"];
  const unread =
    !details?.["club.col.centile"] || pool.status !== "ready" || rating.loading;
  // The rows the page's HTML brings stand for the board as it opens, until the browser has read the whole of it.
  const seeded = useResourceBootstrap()?.resources?.[firstClubsKey(f.season)];
  // Drawn as the page's HTML has them, then left out when it is too old (server/first-clubs.js).
  const hydrated = useHydrated();
  const first =
    seeded?.lang === lang &&
    !(hydrated && Date.now() > seeded.until) &&
    !full &&
    unread &&
    !failed &&
    country === "all" &&
    competition === "all" &&
    !search &&
    sort === "score" &&
    direction === -1
      ? seeded
      : null;
  const text = (key) => first?.texts[key] ?? td(key);
  const total = first
    ? first.total
    : full
      ? (local?.length ?? directory.value?.pagination.total)
      : top.length;
  const paged = full && !local && total > 100;
  const scope = [
    f.season,
    country,
    competition,
    search,
    full,
    sort,
    direction,
  ].join("|");
  const index =
    cursor?.scope === scope && cursor.index < total ? cursor.index : 0;
  const waiting =
    full && !local && (search !== normalizeText(params.q) || total == null);
  const [mounted, setMounted] = useState(false);
  const { head, size: capacity } = usePageSize(mounted, 14);
  const trackHeader = useCallback(
    (node) => {
      head.current = node;
      setMounted(Boolean(node));
    },
    [head],
  );
  const size = Math.min(capacity, 100);
  const page = paged ? Math.floor(index / size) + 1 : 1;
  const read = useDirectoryPage(
    params,
    Boolean(full && !local && !waiting && total),
    total,
    page,
    paged ? size : 100,
  );
  let rows;
  if (full) {
    const catalog = new Map(f.manifest?.competitions?.map((c) => [c.id, c]));
    const stats = local
      ? local.map((c) => ({
          ...c,
          ...clubSummary(f.data, c.id, { competition }),
        }))
      : read.clubs;
    rows = (stats || []).map((c) => directoryRow(c, catalog));
  } else rows = first ? first.rows : ratedClubs(top, rating.value);
  if (!paged && !first) sortClubs(rows, sort, direction);
  const board = useBoard(rows, scope, {
    size,
    remote: paged
      ? {
          index,
          total,
          offset: (page - 1) * size,
          seek: (next) => setCursor({ scope, index: next }),
        }
      : first
        ? { total, offset: 0, seek: () => {} }
        : null,
  });
  const chosen = useRef(null);
  // Clearing a query or a filter must not restore a previous page.
  useEffect(() => {
    chosen.current = null;
    setCursor(null);
    board.reset();
  }, [scope]);
  const r = board.selected;
  const selector = (
    <div className="rb-pills">
      <button
        aria-pressed={!full}
        onClick={() => {
          if (!eligible || (search && !top.length)) resetFilters();
          setAll(false);
          if (pool.status === "error") pool.retry?.();
        }}
      >
        {t("home.top7Europe")}
      </button>
      <button aria-pressed={full} onClick={() => setAll(true)}>
        {t("ui.allMasculine")}
      </button>
    </div>
  );
  const failure = failed
    ? { retry: () => setDetailError(null) }
    : full && !local && (directory.error ? directory : read.failure);
  const loading = first
    ? board.page > 0
    : !details?.["club.col.centile"] ||
      waiting ||
      (full ? total && !r : unread);
  const column = (key, label, klass) =>
    paged ? (
      <th className={klass}>{label}</th>
    ) : (
      <th
        className={klass}
        aria-sort={
          sort !== key ? "none" : direction === 1 ? "ascending" : "descending"
        }
      >
        <button
          title={key === "score" ? label : text(`club.metric.${key}`)}
          onClick={() => {
            setDirection(sort === key ? -direction : key === "xga" ? 1 : -1);
            setSort(key);
          }}
        >
          {label}
          {sort === key ? (direction === 1 ? " ↑" : " ↓") : ""}
        </button>
      </th>
    );
  const href = r && f.href("/clubs/", { id: r.id });
  const ready = !failure && !loading && !first && r;
  // A club chosen among the first rows is the one shown once the board is read.
  useEffect(() => {
    const club = ready && rows.find((c) => c.id === chosen.current);
    if (ready) chosen.current = null;
    if (club) board.select(club);
  }, [Boolean(ready)]);
  const choose = (club) => {
    chosen.current = club.id;
    board.select(club);
  };
  const openRow = (club) => ({
    onClick: (event) => {
      if (!event.target.closest("a,button")) choose(club);
    },
  });
  const open = (club) => ({
    type: "submit",
    form: FIRST_FORM,
    name: "id",
    value: club.id,
    onClick: (event) => {
      event.preventDefault();
      choose(club);
    },
  });
  return (
    <div
      className="rb club-board"
      data-first={first && !loading ? "" : undefined}
    >
      <div className="rb-columns">
        <Panel
          title={
            waiting || (!full && !total)
              ? t("nav.clubs")
              : t(pluralKey("clubs.clubCount", total), { count: fmt(total, 0) })
          }
          tools={selector}
        >
          {failure ? (
            <Empty>
              {t("errors.dataTempUnavailable")}{" "}
              <button onClick={failure.retry}>{t("errors.retry")}</button>
            </Empty>
          ) : loading ? (
            <Skeleton kind="table" lines={8} label={t("clubs.loadingClubs")} />
          ) : !r ? (
            <Empty>{t("clubs.emptyFiltered")}</Empty>
          ) : (
            <>
              {first && <FirstClubs season={f.season} until={first.until} />}
              <table className="rb-table">
                <thead ref={trackHeader}>
                  <tr>
                    <th>{t("ranking.club")}</th>
                    <th className="rb-left rb-extra">
                      {text("club.standings.compFallback")}
                    </th>
                    {!full && <th title={text("club.standings.colPos")}>#</th>}
                    <th
                      className={full ? undefined : "rb-wide"}
                      aria-sort={paged ? "descending" : undefined}
                    >
                      {text("club.standings.colPlayed")}
                      {paged && " ↓"}
                    </th>
                    {column("ppm", text("club.metric.ppm"), "rb-extra")}
                    <th className="rb-extra">{text("club.style.colWdl")}</th>
                    {column("xg", "xG")}
                    {column("xga", "xGA")}
                    {column("score", t("ranking.colClubForce"))}
                  </tr>
                </thead>
                <tbody>
                  {board.visible.map((c) => (
                    <tr
                      key={c.id}
                      {...board.rowProps(c)}
                      {...(first && openRow(c))}
                    >
                      <td>
                        <button {...board.pickProps(c)} {...(first && open(c))}>
                          {first ? (
                            // Its place: asked for with the board, the crests made it, and the profile, come later.
                            <span className="crest" aria-hidden="true" />
                          ) : (
                            <Media name={c.name} url={c.imageUrl} kind="club" />
                          )}
                          <span className="rb-name">
                            {c.name}
                            <span className="rb-phone rb-sub">
                              {c.league.name}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className="rb-left rb-extra">
                        <span
                          className="club-competition"
                          title={c.league.name}
                        >
                          {c.league.name}
                        </span>
                      </td>
                      {!full && <td>{c.leaguePosition ?? "–"}</td>}
                      <td className={full ? undefined : "rb-wide"}>
                        {c.record.matches}
                      </td>
                      <td className="rb-extra">{fmt(c.values.ppm, 2)}</td>
                      <td className="rb-extra">{record(c)}</td>
                      <td>{fmt(c.values.xg, 2)}</td>
                      <td>{fmt(c.values.xga, 2)}</td>
                      <td className="rb-score">{fmt(c.score)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <PageButtons {...board} />
              {first && (
                <Skeleton
                  kind="table"
                  lines={8}
                  label={t("clubs.loadingClubs")}
                />
              )}
            </>
          )}
        </Panel>
        {ready && (
          <div className="rb-detail">
            <Panel
              accent
              title={td("club.perf.profile")}
              tools={board.back}
              detail={board.detail}
            >
              <Banner
                entry={r}
                href={href}
                subtitle={[
                  full && competition === "all"
                    ? t("nav.allCompetitions")
                    : r.league.name,
                  r.leaguePosition && "#" + r.leaguePosition,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                actions={
                  <BookmarkButton
                    kind="clubs"
                    id={r.id}
                    name={r.name}
                    imageUrl={r.imageUrl}
                    season={f.season}
                    compact
                  />
                }
              />
              <Facts
                items={[
                  [td("club.style.colWdl"), record(r)],
                  [t("calendar.xgRate"), fmt(r.values.xg, 2)],
                  [t("calendar.xgaRate"), fmt(r.values.xga, 2)],
                ]}
              />
              <ClubChart club={r} />
              <ClubDirectoryForm
                club={r}
                competition={full ? competition : "all"}
              />
              <Link className="rb-nav" href={href} prefetch={false}>
                {td("club.perf.profile")} · {r.name} ↗
              </Link>
            </Panel>
          </div>
        )}
      </div>
    </div>
  );
}
