"use client";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatShortDate, useVisitorTimeZone } from "../i18n/formatters.js";
import useMatchSection from "../hooks/useMatchSection.js";
import useMatchPlayerStats from "../hooks/useMatchPlayerStats.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import { playerOf } from "../services/match-grades.js";
import { probabilityLines } from "../services/forecasts.js";
import {
  goalChanges,
  reviewShots,
  shotWindow,
} from "../services/match-summary.js";
import { matchTimeline } from "../services/match-gaps.js";
import { shotPeriod, SHOOTOUT } from "../services/match-shots.js";
import { playerRows } from "../services/match-tabs.js";
import { Media } from "./UI.jsx";
import { normalizeShots } from "./MatchSections.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import MatchShotMap from "./MatchShotMap.jsx";
import { Moment, scoringSide, minute } from "./MatchSummaryShots.jsx";
import { MatchReading } from "./MatchSummaryBoard.jsx";
import MatchSummaryTimeline from "./MatchSummaryTimeline.jsx";
import { MatchStory } from "./MatchSummaryTrends.jsx";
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
  const loadingShots = resource.loading && !!match.summaryVersion;
  const attempts = useMemo(
    () => (resource.data ? normalizeShots(resource.data) : []),
    [resource.data],
  );
  // Without a single shot the match is told by its events.
  const bare =
    enabled && !loadingShots && !attempts.length && !match.shots?.length;
  const events = useMatchSection(match, "events", bare);
  const players = useMatchPlayerStats(match, bare);
  const reading = bare && (events.loading || players.loading);
  return useMemo(() => {
    if (!enabled) return null;
    const review = reviewShots(
      attempts.length ? { ...match, shots: attempts } : match,
      t,
      td,
    );
    if (!bare) return { ...review, loadingShots };
    const timeline = reading
      ? null
      : matchTimeline(events.data?.events, match, playerRows(players.data));
    return {
      ...review,
      loadingShots,
      bare,
      timeline,
      goals: timeline?.rows.filter((row) => row.kind === "goal") || [],
      halfTime: timeline?.halfTime || null,
    };
  }, [
    enabled,
    match,
    attempts,
    loadingShots,
    bare,
    reading,
    events.data,
    players.data,
    t,
    td,
  ]);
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
        [
          minute(goal),
          goal.ownGoal && td("match.wcm.ownGoal"),
          goal.extra && td("match.extraTimeShort"),
        ]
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
  const timeZone = useVisitorTimeZone();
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
        {[
          stadium,
          date &&
            formatShortDate(date, locale, match.timeUtc ? timeZone : "UTC"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </section>
  );
}

export default function MatchSummary({
  review,
  probabilities,
  grades,
  leading,
  onNetwork,
  onStats,
}) {
  const f = useFootballData();
  const { match, goals } = review;
  const [period, change] = useState("all");
  const [picked, setPicked] = useState(null);
  const [choice, setMode] = useState(null);
  const model = review.xgModel === "vega" && choice !== "xg" ? "vega" : "xg";
  const chart = useMemo(() => probabilityLines(probabilities), [probabilities]);
  const changes = useMemo(() => goalChanges(goals, chart), [goals, chart]);
  const players = useMatchPlayerStats(match);
  const windowed = useMemo(
    () => shotWindow(review, period, model),
    [review, period, model],
  );
  const { rows } = windowed;
  const active =
    rows.find((row) => row.id === picked) ||
    rows
      .filter((row) => row.goal && row.point)
      .sort((a, b) => (windowed.vega ? b.shotXg - a.shotXg : b.xg - a.xg))[0] ||
    rows.find((row) => row.point) ||
    rows[0];
  function pick(row) {
    if (period !== "all" && row.period !== period) change("all");
    setPicked(row.id);
  }
  const onPlayer = (id) => {
    if (id) f.setPlayer(`${match.id}:${id}`);
  };
  const shooter = active?.playerId;
  const imageUrl = shooter
    ? (Array.isArray(players.data) &&
        players.data.find(({ player }) => player?.id === shooter)?.player
          ?.image_url) ||
      grades.get(shooter)?.imageUrl ||
      leading.find((row) => playerOf(row) === shooter)?.imageUrl
    : null;
  const hasShootout = match.shots?.some((s) => shotPeriod(s) === SHOOTOUT);
  return (
    <div className="ms-summary">
      <div className="ms-stage">
        <MatchStory
          match={match}
          chart={chart}
          windowed={windowed}
          active={active}
          pick={pick}
          goalChanges={changes}
          periods={review.periods}
          period={period}
          change={change}
          mode={choice}
          setMode={setMode}
          hasVega={review.xgModel === "vega"}
          hasRaw={
            match.coverage?.shots !== false &&
            review.rows.some((row) => row.xg != null && row.minute != null)
          }
        />
        {active && (
          <Moment
            period={period}
            review={review}
            windowed={windowed}
            active={active}
            pick={pick}
            changes={changes}
            onPlayer={onPlayer}
            imageUrl={imageUrl}
          />
        )}
      </div>
      {review.bare && (
        <MatchSummaryTimeline match={match} timeline={review.timeline} />
      )}
      <MatchReading
        review={review}
        active={active}
        chart={chart}
        onNetwork={onNetwork}
        onStats={onStats}
      />
      {hasShootout && <MatchShotMap match={match} initialPeriod={SHOOTOUT} />}
    </div>
  );
}
