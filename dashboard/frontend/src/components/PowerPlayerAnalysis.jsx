"use client";
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { usePowerHistory } from "../services/player-availability.js";
import { usePlayerFaced } from "../services/player-faced.js";
import { Delta, fmt } from "./RatingBoard.jsx";
import { Term } from "./Hint.jsx";

const AXES = [
  ["finishing", "player.family.finishing"],
  ["creation", "player.family.creation"],
  ["progression", "player.family.progression"],
  ["retention", "player.family.security"],
  ["defence", "player.family.defending"],
];

// Only chart the role used for this rank. The most-played role this season
// need not be the one selected by the rolling two-season model.
export function RoleAxes({ position }) {
  const { t, td } = useI18n();
  const values = position?.talents;
  const axes = AXES.filter(([key]) => Number.isFinite(values?.[key]));
  if (!axes.length) return null;
  return (
    <section className="rb-axes">
      <h3>
        <span>
          <Term hint={t("ranking.roleHint")}>{t("ranking.roleGap")}</Term>
        </span>
        <small>
          {fmt(position.minutes, 0)} min{t("ranking.atThisPosition")}
        </small>
      </h3>
      {axes.map(([key, label]) => {
        const value = values[key];
        // The published z-scores are bounded at ±4. Keep the same axis across players.
        const width = Math.min(50, Math.abs(value) * 12.5);
        return (
          <div className="rb-axis" key={key}>
            <span>{td(label)}</span>
            <span className="rb-scale" aria-hidden="true">
              <i
                style={{
                  left: (value < 0 ? 50 - width : 50) + "%",
                  width: width + "%",
                }}
                data-negative={value < 0}
              />
            </span>
            <span>
              <Delta value={value} digits={2} /> σ
            </span>
          </div>
        );
      })}
    </section>
  );
}

// Outfield axes do not apply to keepers. Report only the shots actually covered by xGOT.
export function KeeperShots({ season, id }) {
  const { t, td } = useI18n();
  const data = usePlayerFaced(season, id).value;
  if (!data?.shots || !Number.isFinite(data.xgot)) return null;
  return (
    <section className="rb-keeper">
      <h3>
        {td("player.faced.title")}{" "}
        <small>xGOT · n = {fmt(data.shots, 0)}</small>
      </h3>
      <dl>
        <div>
          <dt>{t("metrics.src.xgotFaced")}</dt>
          <dd>{fmt(data.xgot, 2)}</dd>
        </div>
        <div>
          <dt>{t("home.goalsConceded")}</dt>
          <dd>{fmt(data.goals, 0)}</dd>
        </div>
        <div>
          <dt>{t("metrics.goalsPrevented")}</dt>
          <dd>
            <Delta value={data.prevented} digits={2} />
          </dd>
        </div>
      </dl>
    </section>
  );
}

function ScoreHistory({ season, entry }) {
  const { td } = useI18n();
  const history = usePowerHistory(entry.playerId);
  // Anchor at the row being inspected, including when browsing a past season.
  const past = (history.value || [])
    .filter((r) => r.season < season && Number.isFinite(r.score))
    .slice(-5);
  if (!past.length || !Number.isFinite(entry.score)) return null;
  const rows = [
    ...past,
    { season, score: entry.score, provisional: entry.provisional },
  ];
  const year = (r) => Number(r.season.slice(0, 4));
  const previous = past.at(-1);
  const consecutive = year(rows.at(-1)) === year(previous) + 1;
  const scores = rows.map((r) => r.score);
  const high = Math.max(...scores);
  const span = Math.max(12, high - Math.min(...scores));
  const points = rows.map((r, i) => ({
    ...r,
    x: ((i + 0.5) / rows.length) * 100,
    y: 17 + ((high - r.score) / span) * 32,
  }));
  return (
    <section className="rb-history">
      <h3>
        {td("player.vegaHist.aria")}
        {consecutive && (
          <small>
            {previous.season.replace(/\/20/, "/")} →{" "}
            {season.replace(/\/20/, "/")}{" "}
            <Delta value={entry.score - previous.score} />
          </small>
        )}
      </h3>
      <div className="rb-trend">
        <svg aria-hidden="true" viewBox="0 0 100 54" preserveAspectRatio="none">
          {points.slice(1).map((p, i) => (
            <line
              key={p.season}
              x1={points[i].x}
              x2={p.x}
              y1={points[i].y}
              y2={p.y}
              strokeDasharray={
                year(p) - year(points[i]) > 1 ? "3 3" : undefined
              }
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {points.map((p) => (
          <div
            key={p.season}
            style={{ left: p.x + "%" }}
            title={
              p.season +
              (p.provisional ? td("player.vegaHist.provisional") : "")
            }
          >
            <span style={{ top: p.y }}>
              {fmt(p.score)}
              {p.provisional && "*"}
            </span>
            <small>{p.season.replace(/^20(\d\d)\/20/, "$1/")}</small>
          </div>
        ))}
      </div>
    </section>
  );
}

export function PowerPlayerAnalysis({ season, entry, power }) {
  const position = power?.positions?.find(
    (p) => p.judged && p.positionKey === entry.role,
  );
  return (
    <div className="rb-analysis">
      {entry.role === "goalkeeper" ? (
        <KeeperShots season={season} id={entry.playerId} />
      ) : (
        <RoleAxes position={position} />
      )}
      <ScoreHistory season={season} entry={entry} />
    </div>
  );
}
