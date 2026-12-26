"use client";

import { CompetitionPicker } from "./CompetitionPicker.jsx";
/* The nation pages (VI-18, approved mock-up of 16 Nov 2026): the national teams ranked by their
 * Agonetic Elo, and one nation's page built like a club's: its head (§ 86), then its season, its
 * Elo, its matches, the players of its latest tournament and its runs in the major tournaments.
 * Everything comes from /api/nations: a fact the base lacks (a coach, a score of an old final)
 * is left out, never filled in. */
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import BackLink from "./BackLink.jsx";
import NationSkeleton from "./NationSkeleton.jsx";
import IfOld from "./IfOld.jsx";
import Link from "next/link";
import { Empty, Media, Pager, Segments, Skeleton } from "./UI.jsx";
import {
  Banner,
  Facts,
  Panel,
  Nearby,
  PageButtons,
  fmt,
  Delta,
  useBoard,
  useBoardLabels,
} from "./RatingBoard.jsx";
import { loadDetails } from "../i18n/details-registry.js";
import RankingSkeleton from "./RankingSkeleton.jsx";
import { BookmarkButton, ResearchTabs } from "./ResearchUI.jsx";
import { useResearch } from "../hooks/ResearchContext.jsx";
import { nationsOpeningScope } from "../services/preference-effects.js";
import { Card, dateShort, fmtNum } from "./ClubScoutUI.jsx";
import TeamHero from "./TeamHero.jsx";
import TopBarDetailActions from "./TopBarDetailActions.jsx";
import SeasonSelect from "./SeasonSelect.jsx";
import { LineChart, TipBody } from "./PlayerScoutCharts.jsx";
import FillChart from "./FillChart.jsx";
import NationalFlag from "./NationalFlag.jsx";
import { AbsenceMark } from "./Absences.jsx";
import { absenceView, useTeamAbsences } from "../services/team-absences.js";
import { Term } from "./Hint.jsx";
import { useTabParam } from "../hooks/useTabParam.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useStaticTime } from "../hooks/useStaticRender.js";
import { parisDay } from "../services/fixtures.js";
import { normalizeText, number } from "../services/format.js";
import {
  competitionLabel,
  lastTournament,
  nationName,
  roundLabel,
  sideOf,
  sameScale,
  useNation,
  useNations,
} from "../services/nations.js";
import { editionView, tournamentEdition } from "../services/cup-catalog.js";
import {
  RUN_STEPS,
  runDepth,
  runStage,
  runTone,
  runsByTournament,
} from "../services/tournament-runs.js";
import { matchCarousel } from "../services/nation-carousel.js";
import { scorerLine } from "../services/international-scorers.js";
import { trophyArt, trophyArtDimensions } from "../services/trophy-art.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import { localizeCountry } from "../i18n/countries.js";
import {
  formatLocalizedDate,
  formatShortDate,
  localizeNationCompetition,
  localizeResultLetter,
  localizeRoundLabel,
  localizeRunStage,
} from "../i18n/details-client.js";
import s from "./Nations.module.css";

/** An axis date: « 9 juil. », or « juil. 24 » when the points span several years. */
const axisDate = (value, years, locale = "fr-FR") =>
  years
    ? formatLocalizedDate(value, locale, {
        month: "short",
        year: "2-digit",
        timeZone: "UTC",
      })
    : dateShort(value, locale);
const ordinal = (n, lang = "fr") => (n == null ? "—" : formatOrdinal(n, lang));
const signed = (v, digits = 1, locale = "fr-FR") =>
  v == null
    ? "—"
    : `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtNum(Math.abs(v), digits, false, locale)}`;
const displayNation = (name, lang) => {
  const french = nationName(name);
  return localizeCountry(french, lang) || french;
};

/** A national team's crest, else its flag, else its initials. */
function NationMark({ nation }) {
  if (nation.imageUrl)
    return <Media name={nation.name} url={nation.imageUrl} className="crest" />;
  return (
    <span className={s.flag}>
      <NationalFlag name={nation.name} />
    </span>
  );
}

function Record({ wins, draws, losses }) {
  return (
    <span className={s.record}>
      <b data-r="V">{wins}</b>
      <b data-r="N">{draws}</b>
      <b data-r="D">{losses}</b>
    </span>
  );
}

/* ---------------------------------------------------------------- index */

export function NationIndex({ query, onQueryChange, actions }) {
  const f = useFootballData();
  const { t, lang } = useI18n();
  const labels = useBoardLabels();
  const nations = useNations(f.season);
  const research = useResearch();
  const saved = useMemo(
    () =>
      new Set(
        (research?.ready ? research.data.lists : []).flatMap((list) =>
          list.entries
            .filter((entry) => entry.kind === "nations")
            .map((entry) => entry.id),
        ),
      ),
    [research?.ready, research?.data.lists],
  );
  // Effect 8: opens on « Favoris » when a nation is saved (as Clubs on « Mes clubs »), until the visitor picks.
  const [picked, setScope] = useState(null);
  const scope = picked ?? nationsOpeningScope(saved.size);
  const data = nations.value;
  const rows = useMemo(() => {
    const all = data?.nations || [];
    const needle = normalizeText(query.trim());
    return all
      .filter((n) =>
        scope === "saved" ? saved.has(n.id) : scope === "all" || n.ranking,
      )
      .filter(
        (n) =>
          !needle ||
          normalizeText(
            `${nationName(n.name)} ${n.name} ${displayNation(n.name, lang)}`,
          ).includes(needle),
      );
  }, [data, scope, query, saved, lang]);
  if (nations.error || !data) {
    return (
      <>
        <div className="nations-toolbar">{actions}</div>
        {nations.error ? (
          <p role="alert" className="notice notice-warning">
            {t("nations.unavailable")}{" "}
            <button type="button" onClick={nations.retry}>
              {t("errors.retry")}
            </button>
          </p>
        ) : nations.loading ? (
          <RankingSkeleton kind="power" label={t("nations.loading")} />
        ) : (
          <Empty>{t("nations.empty")}</Empty>
        )}
      </>
    );
  }
  const emptyMessage =
    scope === "saved" && !saved.size
      ? t("nations.emptySaved")
      : t("nations.emptyFiltered");
  const countLabel = t("ranking.nationsCount", { count: number(rows.length) });
  return (
    <>
      <div className="nations-toolbar" data-secondary-nav="wrap">
        {actions}
        <div
          className="segmented-control"
          role="group"
          aria-label={t("nations.scopeAria")}
        >
          {[
            [
              "ranked",
              t("nations.rankedSeason", { count: data.ranked }),
              labels.standings,
            ],
            [
              "all",
              t("nations.allTeams", { count: data.nations.length }),
              t("ui.all"),
            ],
            [
              "saved",
              t("nations.myTeams", { count: saved.size }),
              t("research.favorites"),
            ],
          ].map(([key, title, compact]) => (
            <button
              type="button"
              key={key}
              aria-label={title}
              aria-pressed={scope === key}
              onClick={() => setScope(key)}
            >
              <span className="nations-long">{title}</span>
              <span className="nations-short">{compact}</span>
            </button>
          ))}
        </div>
      </div>
      <NationBoard
        rows={rows}
        all={data.nations
          .filter((n) => n.ranking)
          .map((n) => ({ ...n, elo: n.ranking.elo }))}
        scope={[scope, query, f.season].join("|")}
        empty={emptyMessage}
        count={countLabel}
        reveal={() => {
          onQueryChange("");
          setScope("ranked");
        }}
      />
    </>
  );
}

function resultGap(item) {
  return Number.isFinite(item?.results) && Number.isFinite(item.expected)
    ? item.results - item.expected
    : null;
}

function NationBoard({ rows, all, scope, count, empty, reveal }) {
  const { t, td, lang, details } = useI18n();
  const labels = useBoardLabels();
  const f = useFootballData();
  const [sort, setSort] = useState("elo");
  const [direction, setDirection] = useState(-1);
  const [target, setTarget] = useState(null);
  // Match the profile and six peer rows, keeping the chart directly below.
  const size = 12;
  // A directory entry's top-level Elo is the latest known rating, including
  // later seasons. Only the season ranking can be compared on this board.
  const value = (team) =>
    sort === "gap" ? resultGap(team.ranking) : team.ranking?.[sort];
  const ordered = [...rows].sort((a, b) => {
    const x = value(a),
      y = value(b);
    return (
      (x == null) - (y == null) ||
      (x != null && direction * (x - y)) ||
      (a.ranking?.rank ?? Infinity) - (b.ranking?.rank ?? Infinity)
    );
  });
  const preferred =
    ordered.find((n) => n.id === target) ||
    (sort === "elo" &&
      direction === -1 &&
      ordered.slice(0, size).find((n) => n.name === "France"));
  const board = useBoard(ordered, [scope, sort, direction, target].join("|"), {
    size,
    preferred,
  });
  const selected = board.selected;
  const current = useNation(selected?.id, f.season);
  const label = (c) => displayNation(c.name, lang);
  const route = (c) => f.href("/nations/", { id: c.id });
  const heading = (key, title, hint) => (
    <th
      aria-sort={
        sort !== key ? "none" : direction === 1 ? "ascending" : "descending"
      }
    >
      <button
        type="button"
        title={hint}
        onClick={() => {
          setDirection(sort === key ? -direction : -1);
          setSort(key);
          setTarget(null);
        }}
      >
        {title}
        {sort === key && (
          <span aria-hidden="true">{direction === 1 ? " ↑" : " ↓"}</span>
        )}
      </button>
    </th>
  );
  useEffect(() => {
    if (!details) void loadDetails(lang);
  }, [details, lang]);
  if (!selected) return <Empty>{empty}</Empty>;
  const r = selected.ranking;
  const peer = all.find((n) => n.id === selected.id);
  return (
    <div className="rb nations-board">
      <div className="rb-columns">
        <Panel
          title={t("nations.worldRankingTitle")}
          tools={<span className="rb-sub">{count}</span>}
        >
          <table className="rb-table nations-list">
            <thead>
              <tr>
                <th>{t("nations.colTeam")}</th>
                <th className="rb-wide" title={t("home.matchesPlayed")}>
                  {t("competitions.colPlayed")}
                </th>
                <th className="nations-record">{t("nations.recordShort")}</th>
                <th className="rb-wide">{labels.expected}</th>
                <th className="rb-wide">{labels.result}</th>
                {heading(
                  "gap",
                  labels.gap,
                  t("nations.colResultsMinusExpectedHint"),
                )}
                {heading("eloChange", "Δ Elo", t("nations.colEvolutionHint"))}
                {heading("elo", "Elo", t("nations.colElo"))}
              </tr>
            </thead>
            <tbody>
              {board.visible.map((team) => {
                const item = team.ranking;
                return (
                  <tr key={team.id} {...board.rowProps(team)}>
                    <td>
                      <span className="rb-inline">
                        <button
                          {...board.pickProps(team)}
                          aria-label={label(team)}
                        >
                          <span
                            className="rb-number"
                            title={
                              item?.provisional
                                ? t("ranking.provisionalRank")
                                : undefined
                            }
                          >
                            {item?.rank ?? "–"}
                            {item?.provisional ? "*" : ""}
                          </span>
                          <NationalFlag name={team.name} />
                        </button>
                        <Link
                          href={route(team)}
                          title={label(team)}
                          className="rb-name"
                          prefetch={false}
                        >
                          {label(team)}
                        </Link>
                      </span>
                    </td>
                    <td className="rb-wide">{item?.matches ?? "–"}</td>
                    <td
                      className="nations-record"
                      title={t("nations.colRecord")}
                    >
                      {item ? <Record {...item} /> : "–"}
                    </td>
                    <td className="rb-wide">{fmt(item?.expected, 2)}</td>
                    <td className="rb-wide">{fmt(item?.results)}</td>
                    <td>
                      <Delta value={resultGap(item)} digits={2} />
                    </td>
                    <td>
                      <Delta value={item?.eloChange} />
                    </td>
                    <td className="rb-score">{fmt(item?.elo, 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {/* The served HTML links every nation, for the engines that read it without running scripts. A browser
              keeps a noscript as text: the other pages' nations cost it no element. */}
          <noscript>
            {typeof window === "undefined" &&
              ordered
                .filter((team) => !board.visible.includes(team))
                .map((team) => (
                  <Link key={team.id} href={route(team)} prefetch={false}>
                    {label(team)}
                  </Link>
                ))}
          </noscript>
          <PageButtons {...board} />
        </Panel>
        <div className="rb-detail">
          <Panel
            accent
            title={labels.profile}
            detail={board.detail}
            tools={board.back}
          >
            <Banner
              entry={selected}
              title={label(selected)}
              mark={<NationalFlag name={selected.name} />}
              subtitle={[
                r && "#" + r.rank,
                r?.provisional && t("ranking.provisionalRank"),
                f.season,
              ]
                .filter(Boolean)
                .join(" · ")}
              href={route(selected)}
              actions={
                <BookmarkButton
                  kind="nations"
                  id={selected.id}
                  name={label(selected)}
                  imageUrl={selected.imageUrl}
                  season={f.season}
                  compact
                />
              }
            />
            {r ? (
              <>
                <Facts
                  items={[
                    ["Elo", fmt(r.elo, 0)],
                    ["Δ Elo", <Delta value={r.eloChange} />],
                    [
                      t("nations.recordShort"),
                      [r.wins, r.draws, r.losses].join("–"),
                    ],
                  ]}
                />
                <div className="nation-outcome">
                  {[
                    [labels.result, r.results],
                    [labels.expected, r.expected],
                  ].map(([key, v]) => (
                    <div key={key}>
                      <span>{key}</span>
                      <span className="nation-scale">
                        <i
                          style={{
                            width:
                              r.matches && Number.isFinite(v)
                                ? (100 * v) / r.matches + "%"
                                : 0,
                          }}
                        />
                      </span>
                      <strong>{fmt(v, 2)}</strong>
                    </div>
                  ))}
                  <div>
                    <span>
                      <Term hint={t("nations.colResultsMinusExpectedHint")}>
                        {t("nations.colResultsMinusExpected")}
                      </Term>
                    </span>
                    <Delta value={resultGap(r)} digits={2} />
                  </div>
                </div>
              </>
            ) : (
              <p className="rb-sub">
                {details && td("nation.hero.unrankedSeason")}
              </p>
            )}
            <Link href={route(selected)} prefetch={false} className="rb-nav">
              {labels.profile} · {label(selected)} ↗
            </Link>
          </Panel>
          {r && (
            <Nearby
              rows={all}
              selected={peer}
              metric="elo"
              limit={6}
              select={(n) => {
                const row = ordered.find((c) => c.id === n.id);
                if (row) board.select(row);
                else {
                  board.reset();
                  setTarget(n.id);
                  reveal();
                }
              }}
              title={labels.near}
              subject={t("nations.colTeam")}
              render={(team) => (
                <>
                  <NationalFlag name={team.name} />
                  <span className="rb-name">{label(team)}</span>
                </>
              )}
            />
          )}
        </div>
      </div>
      {current.value?.id === selected.id && details ? (
        <DirectoryHistory
          key={selected.id + f.season}
          nation={current.value}
          season={f.season}
        />
      ) : current.error || (!current.loading && !current.value) ? (
        <p role="alert">
          {t("nations.unavailable")}{" "}
          <button type="button" onClick={current.retry}>
            {t("errors.retry")}
          </button>
        </p>
      ) : current.loading ? (
        <p role="status">{t("nations.loading")}</p>
      ) : null}
    </div>
  );
}

// The API sends all seasons. Finals in July can belong to the previous
// season, so include its last played fixture even when it falls after June.
function seasonHistory(nation, season) {
  const matches = nation.matches.filter((m) => m.season === season);
  const end = matches.reduce(
    (date, m) => (m.status === "finished" && m.date > date ? m.date : date),
    season.slice(-4) + "-06-30",
  );
  return {
    ...nation,
    elo: sameScale(nation.elo.filter((p) => p.date && p.date <= end)),
    matches,
    tournaments: (nation.tournaments || []).filter((run) => {
      const final = run.games.at(-1)?.date;
      return final && final <= end;
    }),
  };
}

function DirectoryHistory({ nation, season }) {
  const history = seasonHistory(nation, season);
  return (
    <div className="rb-history">
      <NationHistory nation={history} directory />
    </div>
  );
}

/* ----------------------------------------------------------------- page */

const NationAnalysis = lazy(() => import("./NationAnalysis.jsx"));

const NATION_TAB_SPECS = [
  ["overview", "nation.tab.overview"],
  ["analysis", "analysis.tab"],
  ["matches", "nation.tab.matches"],
  ["players", "nation.tab.players"],
  ["tournaments", "nation.overview.majorTournaments"],
];
const TAB_KEYS = NATION_TAB_SPECS.map(([key]) => key);
/** The Elo card's recent window: the last matches. */
const RECENT_ELO = 16;
/** Rows of the column beside the Elo chart: the coming matches, then the latest results. */
const MATCH_ROWS = 6;

/** A match's day, with its year under it when it is not this year's (the page's HTML may be of last year). */
function MatchDate({ date }) {
  const { locale } = useI18n();
  const now = useStaticTime(Date.now());
  if (!date) return <span className={s.date}>—</span>;
  const year = date.slice(0, 4);
  return (
    <span className={s.date}>
      {dateShort(date, locale)}
      {year !== parisDay(now).slice(0, 4) && <small>{year}</small>}
    </span>
  );
}

function MatchRow({ match, id, withScorers = false, ...rest }) {
  const f = useFootballData();
  const { td, lang, locale } = useI18n();
  const side = sideOf(match, id);
  // International Results' scorers, only when the list is complete (§57).
  const scorers = withScorers ? scorerLine(match.scorers) : null;
  const score =
    match.homeScore == null
      ? match.status === "finished"
        ? "–"
        : td("match.upcomingLower")
      : `${match.homeScore}–${match.awayScore}`;
  const compText = localizeNationCompetition(competitionLabel(match), td);
  const roundText = localizeRoundLabel(roundLabel(match.round), td, locale);
  const body = (
    <>
      <MatchDate date={match.date} />
      <span className={s.teams}>
        <b>
          {displayNation(match.home.name, lang)} –{" "}
          {displayNation(match.away.name, lang)}
        </b>
        <small>
          {[compText, roundText].filter(Boolean).join(" · ")}
          {side.pens
            ? ` · ${td("match.pensAbbr")} ${match.homePenalties}–${match.awayPenalties}`
            : ""}
        </small>
        {scorers && (
          <small className={s.scorers} aria-label={td("cup.scorersAria")}>
            {scorers}
          </small>
        )}
      </span>
      <span className={s.score}>{score}</span>
      {side.result ? (
        <b className={s.result} data-r={side.result}>
          {localizeResultLetter(side.result, lang)}
        </b>
      ) : (
        <span />
      )}
    </>
  );
  return match.id ? (
    <Link
      className={s.match}
      href={f.href("/matchs/", {
        id: match.id,
        season: match.season || f.season,
      })}
      prefetch={false}
      {...rest}
    >
      {body}
    </Link>
  ) : (
    <div className={s.match} {...rest}>
      {body}
    </div>
  );
}

function EloChart({ points, height, wide = false, compact = false }) {
  const { td, locale } = useI18n();
  if (points.length < 2)
    return <p className={s.muted}>{td("nation.eloEmpty")}</p>;
  const values = points.map((p) => p.elo);
  const lo = Math.floor((Math.min(...values) - 10) / 20) * 20,
    hi = Math.ceil((Math.max(...values) + 10) / 20) * 20;
  const step = (hi - lo) / 4;
  const years =
    new Set(points.map((p) => (p.date || "").slice(0, 4)).filter(Boolean))
      .size > 1;
  return (
    <LineChart
      width={compact ? 360 : wide ? 1000 : 640}
      height={height}
      points={points.map((p) => ({
        x: p.date ? axisDate(p.date, years, locale) : "",
        y: p.elo,
        row: p,
      }))}
      domain={[lo, hi]}
      ticks={[0, 1, 2, 3, 4].map((i) => Math.round(lo + i * step))}
      labelEvery={Math.max(1, Math.ceil(points.length / 7))}
      xTicks={
        compact
          ? Array.from({ length: Math.min(points.length, 4) }, (_, i) => {
              const value = Math.round(
                (i * (points.length - 1)) / Math.min(points.length - 1, 3),
              );
              return {
                value,
                label: axisDate(points[value].date, years, locale),
              };
            })
          : undefined
      }
      format={(value) => fmtNum(value, 0, false, locale)}
      leftMargin={44}
      ariaLabel={td("nation.eloAria")}
      tip={(point) => (
        <TipBody
          title={
            point.row.date
              ? formatShortDate(point.row.date, locale)
              : td("nation.eloMatchFallback")
          }
          rows={[
            ["Elo", fmtNum(point.row.elo, 0, false, locale)],
            [
              td("nation.eloResult"),
              point.row.result === 1
                ? td("club.upcoming.win")
                : point.row.result === 0
                  ? td("club.upcoming.loss")
                  : td("club.upcoming.draw"),
            ],
          ]}
        />
      )}
    />
  );
}

function PlayersTable({ nationId, players, limit }) {
  const f = useFootballData();
  const { td, locale, formatNumber } = useI18n();
  // Injured or ill today (the side's own read): most likely not available. A club's suspension does not count here.
  const absences = absenceView(useTeamAbsences(nationId).value, {
    suspensions: false,
  });
  const [sort, setSort] = useState({ key: "minutes", descending: true });
  const ranked = [...players.rows].sort((a, b) => {
    const x = a[sort.key],
      y = b[sort.key];
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return (sort.descending ? y - x : x - y) || b.minutes - a.minutes;
  });
  const rows = limit ? ranked.slice(0, limit) : ranked;
  const clubLink = (club, className) =>
    club && (
      <Link
        href={f.href("/clubs/", { id: club.id })}
        prefetch={false}
        className={className}
      >
        {club.name}
      </Link>
    );
  const hasXg = players.rows.some((p) => p.xg != null);
  const column = (key, label) => {
    const active = sort.key === key;
    return (
      <th
        scope="col"
        aria-sort={
          active ? (sort.descending ? "descending" : "ascending") : "none"
        }
      >
        <button
          type="button"
          className={s.sort}
          onClick={() =>
            setSort({ key, descending: !active || !sort.descending })
          }
        >
          {label}
          {active && (
            <span aria-hidden="true">{sort.descending ? " ↓" : " ↑"}</span>
          )}
        </button>
      </th>
    );
  };
  return (
    <div className="table-scroll">
      <table className={`data-table ${s.table}`}>
        <thead>
          <tr>
            <th scope="col">{td("club.squadTable.player")}</th>
            <th scope="col">{td("club.leagueTable.club")}</th>
            <th scope="col">
              <Term hint={td("nation.players.colMpHint")}>
                {td("club.squadTable.mp")}
              </Term>
            </th>
            {column("minutes", td("nation.players.colMin"))}
            {column("goals", td("club.shots.fig.goals"))}
            {column("assists", td("club.squadTable.assists"))}
            {hasXg && column("xg", "xG")}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <th scope="row">
                <Link
                  className={s.who}
                  href={f.href("/joueurs/", { id: p.id })}
                  prefetch={false}
                >
                  <Media
                    name={p.name}
                    url={p.imageUrl}
                    className={`player-avatar ${s.avatar}`}
                  />
                  <span>
                    {p.name}
                    <AbsenceMark
                      absence={absences?.byPlayer.get(p.id)}
                      asOf={absences?.asOf}
                    />
                  </span>
                </Link>
                {clubLink(p.club, s.clubMobile)}
              </th>
              <td className={s.muted}>{clubLink(p.club) || "—"}</td>
              <td>{p.matches}</td>
              <td>{formatNumber(p.minutes)}</td>
              <td>{p.goals}</td>
              <td>{p.assists}</td>
              {hasXg && (
                <td>{p.xg == null ? "—" : fmtNum(p.xg, 2, false, locale)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const MEDAL_TONES = ["gold", "silver", "bronze"];

function medalWords(tone, count, td) {
  if (tone === "gold")
    return td(pluralKey("nation.medal.gold", count), { count });
  if (tone === "silver") return td("nation.medal.silver", { count });
  return td("nation.medal.bronze", { count });
}

// Use the score before any shootout, as in the API's season record.
function tournamentRecord(run, id) {
  let wins = 0,
    draws = 0,
    losses = 0,
    goalsFor = 0,
    goalsAgainst = 0;
  for (const match of run.games) {
    if (
      match.status !== "finished" ||
      match.homeScore == null ||
      match.awayScore == null
    )
      continue;
    const { own, other } = sideOf(match, id);
    if (own === other) draws++;
    else if (own > other) wins++;
    else losses++;
    goalsFor += own;
    goalsAgainst += other;
  }
  return {
    played: wins + draws + losses,
    wdl: [wins, draws, losses].join("–"),
    goalsFor,
    goalsAgainst,
  };
}

/* The nation's runs (mock-up validated 18 Nov 2026, proposal A): a row per competition with its own medals, a tile per
 * edition with a gauge when its stage is known. A tile opens the edition's available view, with the nation followed. */
function Tournaments({ runs, nation, preview = false }) {
  const f = useFootballData();
  const { td, lang } = useI18n();
  // Count every medal, even when only the last eight editions are in view.
  const recent = preview ? new Set(runs.slice(-8)) : null;
  return (
    <div className={s.tournaments}>
      {runsByTournament(runs).map((group) => {
        const editions = recent
          ? group.runs.filter((run) => recent.has(run))
          : group.runs;
        if (!editions.length) return null;
        const art = trophyArt({
          title: group.label,
          trophyYear: group.runs.at(-1).year,
        });
        const groupLabel = localizeNationCompetition(group.label, td);
        return (
          <div key={group.tournament} className={s.tournament}>
            <div className={s.tournamentName}>
              {art &&
                (() => {
                  const dims = trophyArtDimensions(art);
                  return (
                    <img
                      src={art}
                      width={dims?.width}
                      height={dims?.height}
                      alt=""
                      decoding="async"
                    />
                  );
                })()}
              <div>
                {groupLabel}
                <span className={s.medals}>
                  {MEDAL_TONES.filter((tone) => group.medals[tone]).map(
                    (tone) => {
                      const label = medalWords(tone, group.medals[tone], td);
                      return (
                        <span
                          key={tone}
                          data-tone={tone}
                          title={label}
                          aria-label={label}
                        >
                          {group.medals[tone]}
                        </span>
                      );
                    },
                  )}
                </span>
                <small className={s.runRecord}>
                  {td("club.hero.wdlLegend")}
                </small>
              </div>
            </div>
            <div className={s.runs} data-preview={preview || undefined}>
              {editions.map((run) => {
                const page = tournamentEdition(run.tournament, run.year);
                const stage = localizeRunStage(runStage(run), td, lang);
                const depth = runDepth(run);
                const tone = runTone(run);
                const runLabel = localizeNationCompetition(run.label, td);
                const record = tournamentRecord(run, nation.id);
                const title = td(pluralKey("nation.runTitle", record.played), {
                  label: runLabel,
                  stage,
                  count: record.played,
                });
                const body = (
                  <>
                    <span className={s.runYear}>{run.year}</span>
                    {depth > 0 && (
                      <span className={s.gauge} aria-hidden="true">
                        {Array.from({ length: RUN_STEPS }, (_, step) => (
                          <i
                            key={step}
                            data-on={step < depth ? "" : undefined}
                          />
                        ))}
                      </span>
                    )}
                    <span
                      className={s.runStage}
                      data-unknown={depth === 0 ? "" : undefined}
                    >
                      {stage}
                    </span>
                    {record.played > 0 && (
                      <small
                        className={s.runRecord}
                        aria-label={
                          td("club.hero.wdlLegend") + " " + record.wdl
                        }
                      >
                        {record.wdl}
                      </small>
                    )}
                  </>
                );
                return page ? (
                  <Link
                    key={run.year}
                    className={s.run}
                    data-tone={tone}
                    title={title}
                    prefetch={false}
                    href={f.href("/competitions/", {
                      id: page.id,
                      edition: page.edition,
                      view: editionView(page),
                      team: nation.name,
                    })}
                  >
                    {body}
                  </Link>
                ) : (
                  <div
                    key={run.year}
                    className={s.run}
                    data-tone={tone}
                    title={title}
                  >
                    {body}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** One match of the carousel: round and day, each side with its flag and goals, the winner in bold, the result
 * from the nation's side; the match's page when the base holds it. */
function MatchTile({ match, id }) {
  const f = useFootballData();
  const { td, lang, locale } = useI18n();
  const side = sideOf(match, id);
  const pens = match.homePenalties != null && match.awayPenalties != null;
  const homeWins =
    match.homeScore > match.awayScore ||
    (match.homeScore === match.awayScore &&
      pens &&
      match.homePenalties > match.awayPenalties);
  const awayWins =
    match.awayScore > match.homeScore ||
    (match.homeScore === match.awayScore &&
      pens &&
      match.awayPenalties > match.homePenalties);
  const round = roundLabel(match.round);
  const roundDisplay = round
    ? localizeRoundLabel(round, td, locale)
    : localizeNationCompetition(competitionLabel(match), td);
  const row = (team, goals, wins) => (
    <span
      className={s.tileTeam}
      data-w={wins ? "" : undefined}
      data-d={!homeWins && !awayWins ? "" : undefined}
    >
      <NationalFlag
        name={team.name}
        season={match.date}
        className={s.tileFlag}
      />
      <span className={s.tileName}>{displayNation(team.name, lang)}</span>
      <b>{goals}</b>
    </span>
  );
  const body = (
    <>
      <span className={s.tileTop}>
        <span>{roundDisplay}</span>
        <span>{dateShort(match.date, locale)}</span>
      </span>
      {row(match.home, match.homeScore, homeWins)}
      {row(match.away, match.awayScore, awayWins)}
      <span className={s.tileFoot}>
        <span>
          {pens
            ? `${td("match.pensAbbr")} ${match.homePenalties}–${match.awayPenalties}`
            : ""}
        </span>
        {side.result && (
          <b className={s.result} data-r={side.result}>
            {localizeResultLetter(side.result, lang)}
          </b>
        )}
      </span>
    </>
  );
  const final = round === "Finale" ? "" : undefined;
  return match.id ? (
    <Link
      className={s.tile}
      data-final={final}
      href={f.href("/matchs/", {
        id: match.id,
        season: match.season || f.season,
      })}
      prefetch={false}
    >
      {body}
    </Link>
  ) : (
    <div className={s.tile} data-final={final}>
      {body}
    </div>
  );
}

/** Every played match of the nation, newest first, one group per competition edition (mock-up B, 20 Nov 2026):
 * arrows, swipe, and the row of editions to jump to. */
function MatchCarousel({ nation }) {
  const { td, lang } = useI18n();
  const groups = useMemo(() => matchCarousel(nation), [nation]);
  const track = useRef(null);
  const [at, setAt] = useState({ group: 0, start: true, end: false });
  const update = useCallback(() => {
    const t = track.current;
    if (!t) return;
    const parts = [...t.querySelectorAll("[data-group]")];
    const group = Math.max(
      0,
      parts.findLastIndex(
        (part) => part.offsetLeft - t.offsetLeft <= t.scrollLeft + 8,
      ),
    );
    setAt({
      group,
      start: t.scrollLeft < 4,
      end: t.scrollLeft + t.clientWidth >= t.scrollWidth - 4,
    });
  }, []);
  useEffect(() => {
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [update, groups]);
  if (!groups.length) return null;
  const scroll = (direction) =>
    track.current?.scrollBy({
      left: direction * track.current.clientWidth * 0.8,
      behavior: "smooth",
    });
  const jump = (i) => {
    const t = track.current,
      part = t?.querySelector(`[data-group="${i}"]`);
    if (part)
      t.scrollTo({ left: part.offsetLeft - t.offsetLeft, behavior: "smooth" });
  };
  return (
    <Card
      // An element, not a string: the title is not looked up in the glossary (its « i » said what a match is).
      title={<>{td("nation.tab.matches")}</>}
      action={
        <span className={s.arrows}>
          <button
            type="button"
            aria-label={td("nation.newerMatchesAria")}
            disabled={at.start}
            onClick={() => scroll(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label={td("nation.olderMatchesAria")}
            disabled={at.end}
            onClick={() => scroll(1)}
          >
            ›
          </button>
        </span>
      }
    >
      {groups.length > 1 && (
        <CompetitionPicker
          label={td("club.ref.competitionsAria")}
          value={String(at.group)}
          competitions={groups.map((group, index) => ({
            id: String(index),
            name: localizeNationCompetition(group.label, td),
            detail: group.stage
              ? localizeRunStage(group.stage, td, lang)
              : null,
          }))}
          allLabel={null}
          onChange={(id) => jump(Number(id))}
        />
      )}
      <div className={s.rail}>
        <div className={s.track} ref={track} onScroll={update}>
          {groups.map((group, i) => (
            <div key={group.key} className={s.group} data-group={i}>
              <div className={s.groupLabel}>
                <b>{localizeNationCompetition(group.label, td)}</b>
                {[
                  group.stage ? localizeRunStage(group.stage, td, lang) : null,
                  td(pluralKey("absence.matchesCount", group.matches.length), {
                    count: group.matches.length,
                  }),
                ]
                  .filter(Boolean)
                  .map((part) => ` · ${part}`)
                  .join("")}
              </div>
              <div className={s.tiles}>
                {group.matches.map((match, j) => (
                  <MatchTile
                    key={match.id || `${match.date}-${j}`}
                    match={match}
                    id={nation.id}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

/** A nation's season, chosen in the head's bar: the page reads the nation in it (as a club's, § 86). */
function NationSeasonSelect({ season }) {
  const f = useFootballData();
  const seasons = (f?.manifest?.seasons || []).map((item) => item.id);
  if (!seasons.length || !f.changeSeason) return null;
  return (
    <SeasonSelect
      value={season || f.season}
      seasons={seasons}
      onChange={f.changeSeason}
      bare
    />
  );
}

/**
 * The nation's head (FAILURE_MODES § 86, piste B; the identity column before): the flag, the name, « Sélection
 * nationale » and its latest competition; the season and « Favoris » at the right; under them the Agonetic ranking, the
 * Elo, the record, the goals, the form and the last major tournament. The overview's strip that repeated them goes.
 */
function NationHero({ nation, last }) {
  const { td, lang, locale } = useI18n();
  const played = nation.matches.filter(
    (m) =>
      m.status === "finished" && m.homeScore != null && m.awayScore != null,
  );
  const current = played[0];
  // A shootout decides qualification, but counts as a draw in the season record.
  const form = played
    .slice(0, 6)
    .map((m) => {
      const side = sideOf(m, nation.id);
      return side.pens ? { ...side, result: "N" } : side;
    })
    .reverse();
  const r = nation.ranking,
    rec = nation.record;
  const lastRecord = last && tournamentRecord(last, nation.id);
  const localizedName = displayNation(nation.name, lang);
  return (
    <>
      <TopBarDetailActions
        bookmark={{
          kind: "nations",
          id: nation.id,
          name: localizedName,
          imageUrl: nation.imageUrl,
          season: nation.season,
        }}
      />
      <TeamHero
        label={td("nation.hero.aria")}
        mark={<NationMark nation={nation} />}
        name={localizedName}
        sub={[
          td("nation.hero.subtitle"),
          current &&
            [
              localizeNationCompetition(competitionLabel(current), td),
              localizeRoundLabel(roundLabel(current.round), td, locale),
            ]
              .filter(Boolean)
              .join(" · "),
        ]}
        segments={<NationSeasonSelect season={nation.season} />}
        actions={
          <BookmarkButton
            kind="nations"
            id={nation.id}
            name={localizedName}
            imageUrl={nation.imageUrl}
            season={nation.season}
          />
        }
        figures={[
          {
            key: "rank",
            label: td("nation.hero.vegaRank"),
            value: r ? ordinal(r.rank, lang) : "—",
            note: r
              ? td("nation.hero.ofNations", { count: nation.ranked })
              : td("nation.hero.unrankedSeason"),
            lead: true,
          },
          {
            key: "elo",
            label: td("nation.hero.vegaElo"),
            // Unranked this season (a team of the past): its last known Elo; `nation.elo` is the history.
            value: fmtNum(
              r ? r.elo : nation.elo?.at?.(-1)?.elo,
              0,
              false,
              locale,
            ),
            note:
              r?.eloChange != null
                ? td("nation.hero.thisSeason", {
                    delta: signed(r.eloChange, 1, locale),
                  })
                : null,
            tone:
              r?.eloChange > 0 ? "up" : r?.eloChange < 0 ? "down" : undefined,
            lead: true,
          },
          {
            key: "record",
            label: td("club.hero.record"),
            value: rec.played ? `${rec.wins}-${rec.draws}-${rec.losses}` : "—",
            note: rec.played
              ? td(pluralKey("nation.hero.matchesWdl", rec.played), {
                  count: rec.played,
                  wdl: td("club.hero.wdlLegend"),
                })
              : td("nation.hero.noMatchSeason"),
          },
          {
            key: "goals",
            label: td("club.shots.fig.goals"),
            value: rec.played ? `${rec.goalsFor}–${rec.goalsAgainst}` : "—",
            note: rec.played ? td("club.hero.forAgainst") : null,
          },
          {
            key: "form",
            label: td("club.hero.form"),
            value: form.length ? (
              <span className={s.form} aria-label={td("nation.hero.formAria")}>
                {form.map((side, i) => (
                  <b key={i} data-r={side.result || undefined}>
                    {side.result
                      ? localizeResultLetter(side.result, lang)
                      : "?"}
                  </b>
                ))}
              </span>
            ) : (
              "—"
            ),
            note: form.length
              ? td(pluralKey("club.hero.lastMatches", form.length), {
                  count: form.length,
                })
              : null,
            form: true,
          },
          {
            key: "tournament",
            label: last
              ? localizeNationCompetition(last.label, td)
              : td("nation.hero.majorTournament"),
            value: last ? localizeRunStage(last.stage, td, lang) : "—",
            note: lastRecord?.played
              ? `${td(pluralKey("absence.matchesCount", lastRecord.played), { count: lastRecord.played })} · ${lastRecord.goalsFor}\u2060–\u2060${lastRecord.goalsAgainst}`
              : null,
          },
        ]}
      />
    </>
  );
}

/** The Elo after each ranked match: the recent window, or the whole history. */
function EloCard({ nation, wide, directory }) {
  const { td, locale, lang } = useI18n();
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 500px)");
    const update = () => setCompact(phone.matches);
    update();
    phone.addEventListener("change", update);
    return () => phone.removeEventListener("change", update);
  }, []);
  const last = nation.elo.at(-1);
  const [period, setPeriod] = useState("recent");
  const points =
    period === "all"
      ? nation.elo
      : period === "recent"
        ? nation.elo.slice(-RECENT_ELO)
        : nation.elo.filter((p) => p.date?.slice(0, 4) >= period);
  const first = nation.elo.find((p) => p.date)?.date?.slice(0, 4);
  return (
    <Card
      title={td("nation.elo.title")}
      term="Évolution de l’Elo"
      text={
        directory && last?.date
          ? [
              displayNation(nation.name, lang),
              formatShortDate(last.date, locale),
              fmtNum(last.elo, 0, false, locale),
            ].join(" · ")
          : td("nation.elo.text")
      }
      className={s.fill}
      action={
        nation.elo.length > RECENT_ELO && (
          <Segments
            label={td("nation.elo.periodAria")}
            value={period}
            onChange={setPeriod}
            items={[
              ["recent", td("nation.elo.recent")],
              ...["2020", "2000"]
                .filter(
                  (year) =>
                    first < year &&
                    nation.elo.at(-2)?.date?.slice(0, 4) >= year,
                )
                .map((year) => [year, year + "–"]),
              [
                "all",
                first
                  ? td("nation.elo.sinceYear", { year: first })
                  : td("club.stats.all"),
              ],
            ]}
          />
        )
      }
    >
      <FillChart base={compact ? 200 : 240} cap={640 * 1.3}>
        {(height) => (
          <EloChart
            points={points}
            height={height}
            wide={wide}
            compact={compact}
          />
        )}
      </FillChart>
    </Card>
  );
}

function NationHistory({ nation, directory = false }) {
  const { td } = useI18n();
  const upcoming = nation.matches
    .filter((m) => m.status === "not_started")
    .sort((a, b) => String(a.date || "9").localeCompare(String(b.date || "9")))
    .slice(0, 4);
  // The column beside the chart holds six rows: the coming matches, then the latest results.
  const results = nation.matches
    .filter((m) => m.status === "finished" && m.homeScore != null)
    .slice(0, MATCH_ROWS - upcoming.length);
  return (
    <>
      {upcoming.length || results.length ? (
        <div className={s.grid2}>
          <EloCard nation={nation} directory={directory} />
          <Card
            title={
              upcoming.length ? (
                <>{td("club.upcoming.title")}</>
              ) : (
                <>{td("comp.highlights.recentResults")}</>
              )
            }
          >
            {upcoming.length > 0 && (
              <div className={s.matches}>
                {upcoming.map((m, i) => (
                  <MatchRow
                    key={m.id || `${m.date}:${i}`}
                    match={m}
                    id={nation.id}
                    data-upcoming={m.date || ""}
                  />
                ))}
              </div>
            )}
            {results.length > 0 && (
              <>
                {upcoming.length > 0 && (
                  <h4 className={s.subhead}>
                    {td("comp.highlights.recentResults")}
                  </h4>
                )}
                <div className={s.matches}>
                  {results.map((m, i) => (
                    <MatchRow
                      key={m.id || `${m.date}:${i}`}
                      match={m}
                      id={nation.id}
                      data-result={m.date || ""}
                    />
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      ) : (
        <EloCard nation={nation} directory={directory} wide />
      )}
    </>
  );
}

// Only the latest competition with player data is returned by the API.
function PlayersCard({ nation, onTab }) {
  const { td } = useI18n();
  const players = nation.players;
  if (!players?.rows?.length)
    return <Empty>{td("nation.noPlayerStats")}</Empty>;
  const competition = /\b\d{4}\b/.test(players.competition)
    ? players.competition
    : competitionLabel(players);
  return (
    <Card
      title={td("nation.overview.playersTitle", {
        competition: localizeNationCompetition(competition, td),
      })}
      text={td("nation.overview.playersText")}
      action={
        onTab && (
          <button
            type="button"
            className={s.link}
            onClick={() => onTab("players")}
          >
            {td("comp.hist.allNPlayers", { count: players.rows.length })}
          </button>
        )
      }
    >
      <PlayersTable
        nationId={nation.id}
        players={players}
        limit={onTab ? 5 : undefined}
      />
    </Card>
  );
}

function Overview({ nation, onTab }) {
  const { td } = useI18n();
  return (
    <div className={s.stack}>
      <NationHistory nation={nation} />
      <div
        className={
          nation.tournaments.length && nation.players?.rows?.length
            ? s.grid2
            : s.stack
        }
      >
        {nation.players?.rows?.length > 0 && (
          <PlayersCard nation={nation} onTab={onTab} />
        )}
        {nation.tournaments.length > 0 && (
          <Card
            action={
              <button className={s.link} onClick={() => onTab("tournaments")}>
                {td("club.stats.all")} ↗
              </button>
            }
            title={td("nation.overview.majorTournaments")}
            className={s.fill}
            term="Grands tournois"
          >
            <Tournaments preview runs={nation.tournaments} nation={nation} />
          </Card>
        )}
      </div>
    </div>
  );
}

function TournamentArchive({ nation }) {
  const { t, td } = useI18n();
  const [kind, setKind] = useState("all");
  const groups = runsByTournament(nation.tournaments);
  if (!groups.length) return <Empty>{t("ui.noData")}</Empty>;
  return (
    <div className={s.stack}>
      <div className={s.archiveFilter}>
        <Segments
          label={td("nation.overview.majorTournaments")}
          value={kind}
          onChange={setKind}
          items={[
            ["all", td("club.stats.all")],
            ...groups.map((g) => [
              g.tournament,
              localizeNationCompetition(g.label, td),
            ]),
          ]}
        />
      </div>
      <Tournaments
        runs={
          kind === "all"
            ? nation.tournaments
            : nation.tournaments.filter((run) => run.tournament === kind)
        }
        nation={nation}
      />
    </div>
  );
}
function Matches({ nation }) {
  const { t, td, formatNumber } = useI18n();
  const [competition, setCompetition] = useState("all");
  const [page, setPage] = useState(1);
  const size = 10;
  if (!nation.matches.length) return <Empty>{t("ui.noData")}</Empty>;
  const labels = [...new Set(nation.matches.map(competitionLabel))];
  const rows = nation.matches.filter(
    (m) => competition === "all" || competitionLabel(m) === competition,
  );
  return (
    <Card
      title={td("club.lastMatches.allMatches")}
      text={td("nation.matches.collectedText", {
        count: formatNumber(rows.length),
      })}
    >
      {labels.length > 1 && (
        <div className={s.filters}>
          <CompetitionPicker
            value={competition}
            onChange={(v) => {
              setCompetition(v);
              setPage(1);
            }}
            competitions={labels.map((name) => ({
              id: name,
              name: localizeNationCompetition(name, td),
            }))}
          />
        </div>
      )}
      <div className={s.matches}>
        {rows.slice((page - 1) * size, page * size).map((m, i) => (
          <MatchRow
            key={m.id || `${m.date}:${i}`}
            match={m}
            id={nation.id}
            data-match={m.id || m.date}
            withScorers
          />
        ))}
      </div>
      <Pager
        page={page}
        total={Math.ceil(rows.length / size)}
        onChange={setPage}
      />
    </Card>
  );
}

export function NationProfile({ id }) {
  const f = useFootballData();
  const { td, lang } = useI18n();
  const nation = useNation(id, f.season);
  const [tab, setTab] = useTabParam("nationView", TAB_KEYS);
  const tabsRoot = useRef(null);
  const openTab = (next) => {
    setTab(next);
    // When entering from a preview below the fold, start at the new panel.
    const root = tabsRoot.current;
    if (root && root.getBoundingClientRect().top < 0) {
      root.scrollIntoView({ block: "start", behavior: "instant" });
    }
  };
  const tabs = useMemo(
    () => NATION_TAB_SPECS.map(([key, msgKey]) => [key, td(msgKey)]),
    [td],
  );
  const value = nation.value;
  const backHref = f.href("/nations/", { id: "" });
  // No identity column while reading, after an error or for an unknown nation: the link stays above.
  const back = (
    <BackLink
      className="inline-link competition-back"
      href={backHref}
      label={td("nation.backAll")}
    />
  );
  if (nation.loading && !value) return <NationSkeleton />;
  if (nation.error)
    return (
      <>
        {back}
        <p role="alert" className="notice notice-warning">
          {td("nation.unavailable")}{" "}
          {String(nation.error.message || nation.error)}
        </p>
      </>
    );
  if (!value)
    return (
      <>
        {back}
        <Empty>{td("nation.notFound")}</Empty>
      </>
    );
  const history = seasonHistory(value, value.season || f.season);
  const last = lastTournament(history);
  return (
    <>
      <IfOld resource={`nation:${id}:${f.season}`}>
        <NationSkeleton />
      </IfOld>
      <div className={`team-layout ${s.profile}`}>
        <NationHero nation={history} last={last} />
        <div ref={tabsRoot} className={s.tabsRoot}>
          <ResearchTabs
            animated
            secondaryNav
            label={td("nation.tabsAria")}
            items={tabs}
            value={tab}
            onChange={openTab}
            panelId="nation-panel"
          />
          <div
            id="nation-panel"
            role="tabpanel"
            aria-label={tabs.find(([key]) => key === tab)?.[1]}
            className={s.panel}
          >
            {tab === "overview" && (
              <Overview key={history.season} nation={history} onTab={openTab} />
            )}
            {tab === "analysis" && (
              <Suspense fallback={<Skeleton lines={8} />}>
                <NationAnalysis
                  key={`${value.id}:${history.season}`}
                  nation={history}
                  matches={value.matches}
                  nameOf={(name) => displayNation(name, lang)}
                />
              </Suspense>
            )}
            {tab === "matches" && (
              <div className={s.stack}>
                <MatchCarousel nation={value} />
                <Matches nation={value} />
              </div>
            )}
            {tab === "players" && <PlayersCard nation={value} />}
            {tab === "tournaments" && <TournamentArchive nation={value} />}
          </div>
        </div>
      </div>
    </>
  );
}
