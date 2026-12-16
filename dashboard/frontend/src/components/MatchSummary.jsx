"use client";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatShortDate } from "../i18n/formatters.js";
import useMatchSection from "../hooks/useMatchSection.js";
import useMatchPlayerStats from "../hooks/useMatchPlayerStats.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import { playerOf } from "../services/match-grades.js";
import { matchGradeForDisplay } from "../services/grades.js";
import { boardRows, sortRows } from "../services/match-tabs.js";
import { probabilityLines } from "../services/forecasts.js";
import {
  goalChanges,
  reviewShots,
  shotWindow,
} from "../services/match-summary.js";
import { shotPeriod, SHOOTOUT } from "../services/match-shots.js";
import Icon from "./Icon.jsx";
import { Media, Modal, Skeleton } from "./UI.jsx";
import { normalizeShots } from "./MatchSections.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import MatchFlow from "./MatchFlow.jsx";
import MatchShotMap from "./MatchShotMap.jsx";
import {
  Periods,
  ShotCurve,
  ShotList,
  ChanceMaps,
  ScoringMoments,
  scoringSide,
  minute,
} from "./MatchSummaryShots.jsx";
import { KeyStats, Origins, Standouts } from "./MatchSummaryBoard.jsx";
import { Activity, Pressure } from "./MatchSummaryTrends.jsx";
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
    const review = reviewShots(
      attempts.length ? { ...match, shots: attempts } : match,
      t,
      td,
    );
    return {
      ...review,
      loadingShots: resource.loading && !!match.summaryVersion,
    };
  }, [enabled, match, resource.data, resource.loading, t, td]);
}

function scorers(goals, side, td) {
  const groups = new Map();
  for (const goal of goals) {
    if (scoringSide(goal) !== side) continue;
    const key = goal.playerId || goal.player || goal.id;
    if (!groups.has(key))
      groups.set(key, { name: goal.player?.split(" ").at(-1), minutes: [] });
    groups
      .get(key)
      .minutes.push(
        [minute(goal), goal.ownGoal && td("match.wcm.ownGoal")]
          .filter(Boolean)
          .join(" "),
      );
  }
  return Array.from(groups, ([id, group]) => (
    <span key={id}>
      {group.name} {group.minutes.join(", ")}
    </span>
  ));
}

export function SummaryBanner({ review, afterNote, phoneTitle, href, picker }) {
  const { t, td, locale } = useI18n();
  const { match, halfTime } = review;
  const stadium =
    typeof match.stadium === "string" ? match.stadium : match.stadium?.name;
  const date = match.timeUtc || match.date;
  const byClub = Object.fromEntries(
    sides.map((side) => [side, scorers(review.goals, side, td)]),
  );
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
            <span className="ms-team-name">
              <strong title={name}>{clubLabel(name)}</strong>
              {byClub[side].length > 0 && <small>{byClub[side]}</small>}
            </span>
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
      {review.goals.length > 0 && (
        <div className="ms-mobile-scorers">
          {sides.map((side) => (
            <small key={side}>{byClub[side]}</small>
          ))}
        </div>
      )}
      <div className="ms-venue">
        {[stadium, date && formatShortDate(date, locale)]
          .filter(Boolean)
          .join(" · ")}
      </div>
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
    <section className="ms-grades">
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

function MatchTrends({
  match,
  windowed,
  period,
  active,
  pick,
  goals,
  changes,
  mode,
  setMode,
  hasVega,
}) {
  const { td } = useI18n();
  const [expanded, expand] = useState(null);
  return (
    <div className="ms-trends">
      <MatchFlow
        match={match}
        summaryView={expanded ?? mode}
        hasVega={hasVega}
        renderSummary={({ offered, alternate }) => {
          const models = offered.filter(
            ([key]) => key === "vega" || key === "xg",
          );
          const has = (key) => offered.some(([k]) => k === key);
          const odds = has("probability") && (
            <button
              type="button"
              className="ms-odds"
              onClick={() => expand("probability")}
            >
              {td("match.flowWinProb")} <Icon name="arrow" />
            </button>
          );
          return (
            <>
              {models.length ? (
                <section className="ms-flow">
                  <header>
                    <h2>
                      {models.length > 1 ? (
                        <label className="ms-chart-choice">
                          <span>
                            {models.find(([key]) => key === mode)?.[1]}
                          </span>
                          <select
                            className="ms-chart-select"
                            aria-label={td("match.flowAria")}
                            value={mode}
                            onChange={(e) => setMode(e.target.value)}
                          >
                            {models.map(([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ))}
                          </select>
                          <Icon name="chevron" />
                        </label>
                      ) : (
                        models[0][1]
                      )}
                    </h2>
                    {odds}
                  </header>
                  <ShotCurve
                    match={match}
                    windowed={windowed}
                    active={active}
                    pick={pick}
                  />
                  <ScoringMoments
                    goals={goals}
                    active={active}
                    changes={changes}
                    pick={pick}
                  />
                </section>
              ) : has("probability") ? (
                <section className="ms-flow">
                  <header>
                    <h2>{td("match.flowWinProb")}</h2>
                  </header>
                  {!expanded && (
                    <div className="match-flow-card">{alternate}</div>
                  )}
                </section>
              ) : null}
              {has("momentum") && (
                <Pressure
                  key={active?.id}
                  match={match}
                  period={period}
                  shot={active}
                  onExpand={() => expand("momentum")}
                />
              )}
              {expanded && alternate && (
                <Modal
                  title={offered.find(([k]) => k === expanded)?.[1]}
                  onClose={() => expand(null)}
                  className="ms-zoom"
                >
                  <div className="match-flow-card">{alternate}</div>
                </Modal>
              )}
            </>
          );
        }}
      />
      <Activity match={match} period={period} />
    </div>
  );
}

export default function MatchSummary({
  review,
  probabilities,
  grades,
  leading,
  onNetwork,
  onStats,
  video,
  details,
}) {
  const { t, td } = useI18n();
  const f = useFootballData();
  const { match, goals } = review;
  const [period, change] = useState("all");
  const [picked, setPicked] = useState(null);
  const [choice, setMode] = useState(null);
  const model = review.hasVega && choice !== "xg" ? "vega" : "xg";
  const changes = useMemo(
    () => goalChanges(goals, probabilityLines(probabilities)),
    [goals, probabilities],
  );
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
  const windowed = useMemo(
    () => shotWindow(review, period, model),
    [review, period, model],
  );
  const { rows } = windowed;
  const active =
    rows.find((row) => row.id === picked) ||
    rows
      .filter((row) => row.goal && row.point)
      .sort((a, b) => (windowed.vega ? b.vegaXg - a.vegaXg : b.xg - a.xg))[0] ||
    rows.find((row) => row.point) ||
    rows[0];
  function pick(row) {
    if (period !== "all" && row.period !== period) change("all");
    setPicked(row.id);
  }
  const onPlayer = (id) => {
    if (id) f.setPlayer(`${match.id}:${id}`);
  };
  const synced = { active, pick, vega: windowed.vega };
  const periods = (
    <Periods periods={review.periods} period={period} change={change} />
  );
  const hasMap = review.rows.some((row) => row.point);
  const hasShootout = match.shots?.some((s) => shotPeriod(s) === SHOOTOUT);
  return (
    <div className="ms-summary">
      <div className="ms-deck" data-mapped={!!review.rows.length}>
        {review.rows.length > 0 && (
          <ChanceMaps
            review={review}
            windowed={windowed}
            periods={periods}
            onPlayer={onPlayer}
            onNetwork={onNetwork}
            {...synced}
          />
        )}
        <KeyStats
          review={review}
          period={period}
          windowed={windowed}
          onStats={onStats}
          onNetwork={!review.rows.length ? onNetwork : null}
        />
        <div className="ms-impact">
          <Origins windowed={windowed} />
          <Standouts
            match={match}
            period={period}
            board={board}
            onPlayer={onPlayer}
          />
        </div>
      </div>
      <MatchTrends
        match={match}
        windowed={windowed}
        period={period}
        mode={model}
        hasVega={review.hasVega}
        setMode={setMode}
        goals={goals}
        changes={changes}
        {...synced}
      />
      {hasShootout && <MatchShotMap match={match} initialPeriod={SHOOTOUT} />}
      <details className="ms-details">
        <summary>
          {rows.length && board.length
            ? td("match.review.details")
            : t("home.matchDetailToggle")}{" "}
          <Icon name="chevron" />
        </summary>
        <ShotList
          goals
          match={match}
          rows={goals}
          changes={changes}
          {...synced}
        />
        <ShotList rows={rows} {...synced} />
        {players.loading && !board.length ? (
          <Skeleton label={t("players.loadingPlayers")} lines={5} />
        ) : (
          <GradeTable rows={board} match={match} onPlayer={onPlayer} />
        )}
        {details}
        {!hasShootout && hasMap && <MatchShotMap match={match} />}
      </details>
      {video}
    </div>
  );
}
