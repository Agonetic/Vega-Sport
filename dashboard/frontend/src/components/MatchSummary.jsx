"use client";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeMatchStatLabel } from "../i18n/details-client.js";
import { formatShortDate } from "../i18n/formatters.js";
import useMatchSection from "../hooks/useMatchSection.js";
import useMatchPlayerStats from "../hooks/useMatchPlayerStats.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import { playerOf } from "../services/match-grades.js";
import { matchGrade10, matchGradeForDisplay } from "../services/grades.js";
import { matchStat, overviewStats, statValue } from "../services/match-data.js";
import {
  teamStatsByPeriod,
  boardRows,
  leaders,
  sortRows,
} from "../services/match-tabs.js";
import { reviewShots, shotWindow } from "../services/match-summary.js";
import { shotPeriod, SHOOTOUT } from "../services/match-shots.js";
import Icon from "./Icon.jsx";
import { Media, Skeleton } from "./UI.jsx";
import { normalizeShots } from "./MatchSections.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import MatchFlow from "./MatchFlow.jsx";
import MatchShotMap from "./MatchShotMap.jsx";
import {
  Periods,
  ShotCurve,
  ShotList,
  ShotPitch,
  ShotReadout,
  shotCount,
} from "./MatchSummaryShots.jsx";
import { summaryStyles } from "./match-summary-styles.js";

const sides = ["home", "away"];
const show = (v, digits = 0) => (Number.isFinite(v) ? number(v, digits) : "—");

export function useSummaryReview(match, enabled) {
  const { t, td } = useI18n();
  const resource = useMatchSection(
    match,
    "shots",
    enabled && Boolean(match.summaryVersion),
  );
  return useMemo(() => {
    if (!enabled) return null;
    const attempts = resource.data ? normalizeShots(resource.data) : [];
    return reviewShots(
      attempts.length ? { ...match, shots: attempts } : match,
      t,
      td,
    );
  }, [enabled, match, resource.data, t, td]);
}

export function SummaryBanner({ review, afterNote, phoneTitle, href, picker }) {
  const { t, td, locale } = useI18n();
  const { match, halfTime } = review;
  const stadium =
    typeof match.stadium === "string" ? match.stadium : match.stadium?.name;
  const date = match.timeUtc || match.date;
  return (
    <section
      className="ms-banner scoreboard-main"
      aria-label={td("match.scoreboardAria")}
    >
      <style href="vega-match-summary" precedence="match-summary">
        {summaryStyles}
      </style>
      <h1
        className="sr-only"
        data-phone-title={phoneTitle}
        data-phone-anchor=".scoreboard-main"
      >
        {match.home.name} — {match.away.name}
      </h1>
      <div className="ms-round">{picker}</div>
      {sides.map((side) => {
        const team = match[side],
          name = team.name || td("match.teamUnknown");
        return (
          <Link
            key={side}
            className={`ms-team ms-${side}`}
            prefetch={false}
            href={href(team)}
          >
            <Media
              url={team.imageUrl}
              name={name}
              kind="club"
              className="ms-ghost"
              initials={false}
            />
            <Media
              url={team.imageUrl}
              name={name}
              kind="club"
              className="ms-badge"
              priority
            />
            <strong title={name}>{clubLabel(name)}</strong>
          </Link>
        );
      })}
      <div className="ms-score">
        <b>
          {show(match.home.score)}–{show(match.away.score)}
        </b>
        <span>
          {afterNote || t("home.fullTime")}
          {halfTime && (
            <span className="ms-ht">
              {t("common.halfTime")} {halfTime}
            </span>
          )}
        </span>
      </div>
      <div className="ms-venue">
        {[stadium, date && formatShortDate(date, locale)]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </section>
  );
}

function StatBar({ stat, side }) {
  const total = stat.home + stat.away;
  const ratio =
    Number.isFinite(stat.home) && Number.isFinite(stat.away) && total > 0
      ? stat[side] / total
      : 0;
  return (
    <span data-side={side}>
      <b>{statValue(stat, side)}</b>
      <i>
        <i style={{ width: `${ratio * 100}%` }} />
      </i>
    </span>
  );
}

function TeamStats({ match, best, onPlayer, onNetwork }) {
  const { t, td } = useI18n();
  const resource = useMatchSection(match, "stats");
  const totals = teamStatsByPeriod(resource.data).All || {};
  const index = new Map(overviewStats(match).map((s) => [s.key, s]));
  // The team's published xG figure can differ from the sum of the shot feed.
  const stats = [
    "BallPossesion",
    "total_shots",
    "ShotsOnTarget",
    "expected_goals",
    "big_chance",
    "corners",
    "duel_won",
    "keeper_saves",
  ]
    .map((key) => ({
      ...(index.get(key) || matchStat(match, key)),
      ...totals[key],
    }))
    .filter((s) => Number.isFinite(s.home) || Number.isFinite(s.away));
  if (!stats.length && !best && !onNetwork && !resource.loading) return null;
  return (
    <section className="ms-stats">
      <header>
        <h2>{td("match.teamStatsTitle")}</h2>
        <span className="ms-crests">
          {sides.map((side) => (
            <Media
              key={side}
              kind="club"
              label
              name={match[side].name}
              url={match[side].imageUrl}
            />
          ))}
        </span>
      </header>
      <div className="ms-statbars">
        {!stats.length &&
          (resource.loading ? (
            <Skeleton lines={5} />
          ) : (
            <p className="ms-empty">{td("match.teamStatsEmpty")}</p>
          ))}
        {stats.map((stat) => (
          <div key={stat.key} data-stat={stat.key}>
            <StatBar stat={stat} side="home" />
            <span>
              {stat.key === "expected_goals"
                ? t("home.teamXg")
                : localizeMatchStatLabel(stat.label, t, td)}
            </span>
            <StatBar stat={stat} side="away" />
          </div>
        ))}
      </div>
      {best && (
        <div className="ms-best">
          <small>{t("home.bestMatchGrade")}</small>
          <button type="button" onClick={() => onPlayer(best.id)}>
            <Media name={best.name} kind="player" url={best.imageUrl} />
            <span>{best.name}</span>
            <b>{show(matchGrade10(best.displayGrade), 1)}</b>
          </button>
        </div>
      )}
      {onNetwork && (
        <button type="button" className="ms-network" onClick={onNetwork}>
          {td("match.passNetworksTitle")} <Icon name="arrow" />
        </button>
      )}
    </section>
  );
}

function GradeTable({ match, rows, onPlayer }) {
  const { t, td } = useI18n();
  const [team, setTeam] = useState("all");
  if (!rows.length) return null;
  const filtered =
    team === "all" ? rows : rows.filter((r) => r.teamId === match[team].id);
  const columns = [
    ["minutes", t("report.minShort")],
    ["goals", t("report.goalsShort")],
    ["xg", "xG", 2],
    ["assists", t("report.assistsShort")],
    ["xa", "xA", 2],
    ["chancesCreated", t("report.chancesShort")],
    ["passes", t("report.passesCol")],
    ["recovered", td("match.tacklesIntercShort")],
    ["displayGrade", t("home.seasonSummaryGrade"), 1],
  ];
  return (
    <section className="ms-grades" id="ms-grades" tabIndex={-1}>
      <header>
        <h2>{t("report.gradesCaption")}</h2>
        <div className="ms-pills" role="group" aria-label={t("report.teamCol")}>
          {["all", ...sides].map((side) => (
            <button
              type="button"
              key={side}
              aria-pressed={side === team}
              data-team={side}
              onClick={() => setTeam(side)}
            >
              {side === "all"
                ? t("ui.allMasculine")
                : side === "home"
                  ? t("filters.venue.home")
                  : t("filters.venue.away")}
            </button>
          ))}
        </div>
      </header>
      <div className="ms-players" key={team}>
        <table>
          <thead>
            <tr>
              <th>{t("home.colPlayer")}</th>
              <th data-col="team">{t("report.teamCol")}</th>
              {columns.map(([key, title]) => (
                <th
                  key={key}
                  data-col={key}
                  title={
                    key === "displayGrade"
                      ? t("ui.vegaGradeOutOf100")
                      : undefined
                  }
                >
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const club = sides
                .map((side) => match[side])
                .find((team) => team.id === row.teamId);
              return (
                <tr className="ms-grade-row" key={row.id}>
                  <th scope="row">
                    <button
                      type="button"
                      title={row.name}
                      onClick={() => onPlayer(row.id)}
                    >
                      <Media name={row.name} url={row.imageUrl} kind="player" />
                      <span>{row.name}</span>
                    </button>
                  </th>
                  <td data-col="team">
                    {club && (
                      <span>
                        <Media
                          name={club.name}
                          url={club.imageUrl}
                          kind="club"
                        />
                        {club.name}
                      </span>
                    )}
                  </td>
                  {columns.map(([key, , digits]) => (
                    <td
                      key={key}
                      data-col={key}
                      className={
                        key === "displayGrade" && row.displayGrade >= 65
                          ? "ms-high"
                          : undefined
                      }
                    >
                      {show(row[key], digits)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SummaryFlow({
  match,
  windowed,
  active,
  pick,
  periods,
  change,
  mode,
  setMode,
  readout,
}) {
  const { td } = useI18n();
  return (
    <MatchFlow
      match={match}
      summaryView={mode}
      renderSummary={({ view, offered, alternate }) => (
        <section className="ms-flow">
          <header>
            <h2>
              {offered.length > 1 ? (
                <label className="ms-chart-choice">
                  <span>{offered.find(([key]) => key === view)?.[1]}</span>
                  <select
                    aria-label={td("match.flowAria")}
                    className="ms-chart-select"
                    value={view}
                    onChange={(e) => {
                      setMode(e.target.value);
                      if (e.target.value !== "xg") change("all");
                    }}
                  >
                    {offered.map(([key, caption]) => (
                      <option key={key} value={key}>
                        {caption}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevron" />
                </label>
              ) : (
                offered[0][1]
              )}
            </h2>
            {view === "xg" && periods}
          </header>
          {alternate ? (
            <div className="match-flow-card">{alternate}</div>
          ) : (
            <>
              <ShotCurve
                match={match}
                windowed={windowed}
                active={active}
                pick={pick}
              />
              {readout}
            </>
          )}
        </section>
      )}
    />
  );
}

export default function MatchSummary({
  review,
  grades,
  leading,
  onNetwork,
  details,
}) {
  const { t, td } = useI18n();
  const f = useFootballData();
  const { match, goals } = review;
  const [period, change] = useState("all");
  const [picked, setPicked] = useState(null);
  const [mode, setMode] = useState("xg");
  const players = useMatchPlayerStats(match);
  const events = useMatchSection(match, "events");
  const performances = useMemo(
    () =>
      sortRows(boardRows(players.data, events.data?.events, grades), {
        key: "grade",
        direction: "desc",
      }),
    [players.data, events.data, grades],
  );
  // Archived matches can have the summary's leaders without a full players feed.
  const board = performances.length
    ? performances
    : leading.map((row) => ({
        ...row,
        id: playerOf(row),
        displayGrade: matchGradeForDisplay(
          grades.get(playerOf(row)),
          row.grade,
        ),
      }));
  const windowed = useMemo(() => shotWindow(review, period), [review, period]);
  const { rows } = windowed;
  const active =
    rows.find((row) => row.id === picked) ||
    rows.find((row) => row.goal && row.point) ||
    rows.find((row) => row.point) ||
    rows[0];
  function pick(row) {
    if (period !== "all" && row.period !== period) change("all");
    setPicked(row.id);
  }
  const onPlayer = (id) => {
    if (id) f.setPlayer(`${match.id}:${id}`);
  };
  const synced = { active, pick };
  const readout = <ShotReadout shot={active} onPlayer={onPlayer} />;
  const periods = (
    <Periods periods={review.periods} period={period} change={change} />
  );
  const hasMap = review.rows.some((row) => row.point);
  const hasCurve = review.rows.some(
    (row) => row.xg != null && row.minute != null,
  );
  const hasShootout = match.shots?.some((s) => shotPeriod(s) === SHOOTOUT);
  return (
    <div className="ms-summary">
      <nav className="ms-jumps" aria-label={td("match.tab.summary")}>
        {[
          hasCurve && ["ms-flow", td("match.flowXg")],
          goals.length && ["ms-goals", t("home.goals")],
          rows.length && [hasMap ? "ms-map" : "ms-shots", t("home.statShots")],
          board.length && ["ms-grades", t("report.gradesCaption")],
        ]
          .filter(Boolean)
          .map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-controls={id}
              onClick={() => {
                if (id === "ms-flow") setMode("xg");
                const target = document.getElementById(id);
                target?.focus({ preventScroll: true });
                target?.scrollIntoView({ block: "start" });
              }}
            >
              {label}
            </button>
          ))}
      </nav>
      <div className="ms-pair ms-top" id="ms-flow" tabIndex={-1}>
        <SummaryFlow
          match={match}
          windowed={windowed}
          periods={periods}
          mode={mode}
          setMode={setMode}
          change={change}
          readout={readout}
          {...synced}
        />
        <TeamStats
          match={match}
          best={leaders(board).grade}
          onPlayer={onPlayer}
          onNetwork={onNetwork}
        />
      </div>
      {(goals.length > 0 || hasMap) && (
        <div className="ms-pair">
          <ShotList goals rows={goals} {...synced} />
          {hasMap && (
            <section className="ms-map" id="ms-map" tabIndex={-1}>
              <header>
                <h2>{t("home.shotMap")}</h2>
                <small>
                  {shotCount(rows.filter((row) => row.point).length, t)}
                </small>
              </header>
              {!hasCurve && periods}
              <ShotPitch rows={rows} {...synced} />
              {readout}
            </section>
          )}
        </div>
      )}
      <ShotList rows={rows} {...synced} />
      {players.loading && !board.length ? (
        <Skeleton label={t("players.loadingPlayers")} lines={5} />
      ) : (
        <GradeTable rows={board} match={match} onPlayer={onPlayer} />
      )}
      {hasShootout && <MatchShotMap match={match} initialPeriod={SHOOTOUT} />}
      <details className="ms-details">
        <summary>
          {t("home.matchDetailToggle")} <Icon name="chevron" />
        </summary>
        {details}
        {!hasShootout && hasMap && <MatchShotMap match={match} />}
      </details>
    </div>
  );
}
