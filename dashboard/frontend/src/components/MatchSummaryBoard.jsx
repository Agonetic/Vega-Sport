"use client";
import React, { useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import useMatchSection from "../hooks/useMatchSection.js";
import { number } from "../services/format.js";
import { matchStat, overviewStats } from "../services/match-data.js";
import { teamStatsByPeriod, teamStatsFlagged } from "../services/match-tabs.js";
import { chanceOrigins, comparableShots } from "../services/match-summary.js";
import { Hint, Term } from "./Hint.jsx";
import { Media, Skeleton } from "./UI.jsx";
import Icon from "./Icon.jsx";

const sides = ["home", "away"];
const show = (n, d = 0, suffix = "") =>
  Number.isFinite(n) ? number(n, d) + suffix : "—";

export function KeyStats({ review, period, windowed, onStats, onNetwork }) {
  const { t, td } = useI18n();
  const { match } = review;
  const resource = useMatchSection(match, "stats");
  const advanced = useMatchSection(match, "advanced");
  const full = period === "all";
  const flagged = teamStatsFlagged(match);
  const allStats = teamStatsByPeriod(resource.data);
  const stats = allStats[full ? "All" : period] || {};
  const counts = !flagged
    ? comparableShots(review, windowed, allStats.All?.total_shots)
    : null;
  const index = new Map(overviewStats(match).map((stat) => [stat.key, stat]));
  const teams = sides.map((side) =>
    advanced.data?.teams?.find((r) => r.team?.id === match[side].id),
  );
  const { timeline, vega, rows } = windowed;
  const shots = rows.filter((r) => !r.ownGoal);
  const hasXg = shots.length > 0 && shots.length === timeline.events.length;
  const items = [
    [
      "expected_goals",
      hasXg ? (vega ? td("match.xgVega") : "xG") : t("home.teamXg"),
      2,
      "",
      hasXg ? timeline.total : null,
    ],
    ["total_shots", t("home.statShots"), 0, "", counts?.total_shots],
    [
      "ShotsOnTarget",
      t("home.statShotsOnTarget"),
      0,
      "",
      counts?.ShotsOnTarget,
    ],
    ["big_chance", t("home.statBigChances")],
    ["BallPossesion", t("home.statPossession"), 0, " %"],
    ["passes", td("match.passes")],
    [
      "field_tilt",
      <Term label="Field tilt">Field tilt</Term>,
      0,
      " %",
      full
        ? {
            home: teams[0]?.territory?.field_tilt,
            away: teams[1]?.territory?.field_tilt,
          }
        : null,
    ],
    [
      "ppda",
      <Term label="PPDA">PPDA ↓</Term>,
      1,
      "",
      full
        ? { home: teams[0]?.defending?.ppda, away: teams[1]?.defending?.ppda }
        : null,
    ],
    ["duel_won", t("home.statDuelsWon")],
    ["corners", t("home.statCorners")],
    ["keeper_saves", t("home.statSaves")],
  ].flatMap(([key, label, digits, suffix, custom]) => {
    const fallback = full ? (index.get(key) ?? matchStat(match, key)) : null;
    const source = custom ?? (!flagged && (stats[key] ?? fallback));
    if (!source || !sides.some((side) => Number.isFinite(source[side])))
      return [];
    const diff = (source.home - source.away) * (key === "ppda" ? -1 : 1);
    const best =
      sides.every((side) => Number.isFinite(source[side])) && diff !== 0
        ? diff > 0
          ? "home"
          : "away"
        : null;
    return [
      <div key={key} data-stat={key}>
        <b data-side="home" data-best={best === "home" || undefined}>
          {show(source.home, digits, suffix)}
        </b>
        <span>{label}</span>
        <b data-side="away" data-best={best === "away" || undefined}>
          {show(source.away, digits, suffix)}
        </b>
      </div>,
    ];
  });
  if (!items.length && !resource.loading && !onNetwork) return null;
  return (
    <section className="ms-stats">
      <header>
        <h2>{td("match.review.keyStats")}</h2>
        {onStats && (
          <button
            type="button"
            className="ms-more"
            onClick={onStats}
            aria-label={td("match.tab.stats")}
            title={td("match.tab.stats")}
          >
            <Icon name="arrow" />
          </button>
        )}
      </header>
      <div className="ms-figures">
        {items.length > 0 ? (
          items
        ) : resource.loading ? (
          <Skeleton lines={5} />
        ) : (
          <p className="ms-empty">{td("match.teamStatsEmpty")}</p>
        )}
      </div>
      {onNetwork && (
        <button type="button" className="ms-network" onClick={onNetwork}>
          {td("match.review.open")} <Icon name="arrow" />
        </button>
      )}
    </section>
  );
}

export function Origins({ windowed }) {
  const { td } = useI18n();
  const groups = chanceOrigins(windowed);
  if (!groups.length) return null;
  const max = Math.max(0.001, ...groups.flatMap((g) => [g.home, g.away]));
  return (
    <section className="ms-origins">
      <header>
        <h2>{td("match.review.origins")}</h2>
        {windowed.vega && <small>Vega</small>}
      </header>
      {groups.map((g) => (
        <div key={g.key} data-situation={g.key}>
          <div>
            <b>{show(g.home, 2)}</b>
            <span>{g.label || td("match.review.other")}</span>
            <b>{show(g.away, 2)}</b>
          </div>
          <div className="ms-balance">
            {sides.map((side) => (
              <span key={side} data-side={side}>
                <i style={{ width: `${(100 * (g[side] ?? 0)) / max}%` }} />
              </span>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

export function Standouts({ match, board, onPlayer, period }) {
  const { td, t } = useI18n();
  const [mode, setMode] = useState("offensive");
  const { data, loading } = useMatchSection(match, "advanced/players");
  const index = new Map(board.map((row) => [row.id, row]));
  const rated = (data?.players || [])
    .filter(
      (p) =>
        p.player?.id && Number.isFinite(p.possession_value?.[`vaep_${mode}`]),
    )
    .map((p) => ({
      id: p.player.id,
      name: p.player.name,
      side: sides.find((s) => match[s].id === p.team_id),
      imageUrl: index.get(p.player.id)?.imageUrl,
      value: p.possession_value[`vaep_${mode}`],
    }));
  const vaep = rated.length > 0;
  const players = (
    vaep
      ? rated
      : board
          .filter((row) => Number.isFinite(row.displayGrade))
          .map((row) => ({
            ...row,
            side: sides.find((s) => match[s].id === row.teamId),
            value: row.displayGrade,
          }))
  )
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);
  if (!players.length && !loading) return null;
  const max = Math.max(0.001, ...players.map((p) => p.value));
  return (
    <section className="ms-standouts">
      <header>
        <h2>
          {vaep ? (
            <>
              <span>VAEP</span>
              <Hint text={td("match.actionValuesHint")} label="VAEP" />
            </>
          ) : (
            t("report.gradesCaption")
          )}
        </h2>
        {vaep && (
          <div role="group" className="ms-sort" aria-label="VAEP">
            {["offensive", "defensive"].map((key) => (
              <button
                type="button"
                key={key}
                data-value={key}
                aria-pressed={mode === key}
                onClick={() => setMode(key)}
              >
                {td(
                  key === "offensive"
                    ? "match.review.attack"
                    : "match.review.defence",
                )}
              </button>
            ))}
          </div>
        )}
      </header>
      {period !== "all" && (
        <small className="ms-scope">{t("metrics.periodShort.All")}</small>
      )}
      {!players.length && <Skeleton lines={4} />}
      {players.map((p) => (
        <button
          type="button"
          key={p.id}
          data-vaep={vaep ? mode : undefined}
          data-side={p.side}
          onClick={() => onPlayer(p.id)}
          title={[p.name, match[p.side]?.name].filter(Boolean).join(" · ")}
        >
          <Media name={p.name} kind="player" url={p.imageUrl} />
          <span>{p.name}</span>
          <i>
            <i style={{ width: `${(100 * Math.max(0, p.value)) / max}%` }} />
          </i>
          <b>{show(p.value, vaep ? 2 : 0)}</b>
        </button>
      ))}
    </section>
  );
}
