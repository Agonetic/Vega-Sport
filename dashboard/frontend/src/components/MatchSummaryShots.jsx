"use client";
import React, { useId } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { pluralKey } from "../i18n/engine.js";
import { localizePeriodLabel } from "../i18n/details-client.js";
import { clubLabel } from "./HomeCommon.jsx";
import { chanceMinute } from "../services/match-summary.js";
import {
  shotGoal,
  shotTrajectoryPath,
  shotTrajectorySvgD,
} from "../services/match-shots.js";
import Icon from "./Icon.jsx";
import { Media } from "./UI.jsx";

const value = (n, dec = 3) => (Number.isFinite(n) ? number(n, dec) : "—");
export const minute = (row) =>
  Number.isFinite(row.minute)
    ? row.minute + (row.minuteAdded ? "+" + row.minuteAdded : "") + "′"
    : "—";
const xg = (row, vega) => (vega ? row.vegaXg : row.xg);
const label = (row, vega, td) =>
  [
    minute(row),
    row.player,
    row.outcome,
    (vega ? td("match.xgVega") : "xG") + " " + value(xg(row, vega)),
  ]
    .filter(Boolean)
    .join(" · ");
export function shotCount(n, t) {
  return t(pluralKey("notFound.shotCount", n), { count: n });
}
export function Periods({ periods, period, change }) {
  const { t, td } = useI18n();
  if (periods.length < 2) return null;
  return (
    <div
      className="ms-pills ms-period"
      role="group"
      aria-label={td("match.shotPeriodAria")}
    >
      {periods.map(([id, text]) => {
        const name = localizePeriodLabel(id, t, td) || text;
        const short =
          id === "FirstHalf" || id === "SecondHalf" ? name.split(" ")[0] : name;
        return (
          <button
            type="button"
            key={id}
            data-period={id}
            aria-label={name}
            title={name}
            aria-pressed={id === period}
            onClick={() => change(id)}
          >
            <span>{name}</span>
            <span>{short}</span>
          </button>
        );
      })}
    </div>
  );
}

export function scoringSide(row) {
  return row.ownGoal ? (row.side === "home" ? "away" : "home") : row.side;
}

// Keep the actual shooting angle. A blocked shot doesn't have a known
// trajectory to goal. Show only the shooting position in that case.
// In acting_ltr, y = 0 is the attacker's right touchline and y = 68 the left;
// facing the goal at the top of the SVG, x runs left (0) to right (68).
const across = (py) => 68 - py;
function ShotLens({ review, active, windowed, pick }) {
  const { t, td } = useI18n();
  const marker = useId();
  const shots = windowed.rows.filter((r) => r.side === active.side && r.point);
  if (!active.point)
    return <p className="ms-empty">{td("match.shotCoordsUnavailable")}</p>;
  const [x, y] = active.point;
  const sx = across(y);
  const sourceShot = review.sources.get(active.id);
  const goal = shotGoal(sourceShot);
  const dest =
    active.onTarget && goal && Math.abs(goal.y - 34) < 4
      ? across(goal.y)
      : null;
  const traj =
    dest != null
      ? shotTrajectoryPath(
          { ...sourceShot, x, y, goalY: goal.y, isBlocked: false },
          { flip: (px, py) => [across(py), 105 - px] },
        )
      : null;
  const depth = Math.max(26, ...shots.map((row) => 105 - row.point[0] + 2));
  const span = Math.max(
    54,
    ...shots.map((row) => Math.abs(row.point[1] - 34) * 2 + 4),
  );
  const range = Math.max(span, (depth + 3) * 1.95);
  const origin = 105 - x;
  const caption = label(active, windowed.vega, td);
  return (
    <svg
      className="ms-pitch"
      viewBox={`${34 - range / 2} -3 ${range} ${depth + 3}`}
      role="group"
      aria-label={t("home.shotMapAria", { count: shots.length })}
    >
      <defs>
        <pattern
          id={marker}
          width="12"
          height={depth}
          patternUnits="userSpaceOnUse"
        >
          <rect width="6" height={depth} fill="currentColor" opacity=".025" />
        </pattern>
      </defs>
      <g fill="none" stroke="var(--ms-pitch-line)" strokeWidth=".15">
        <rect
          width="68"
          height={depth}
          fill={`url(#${marker})`}
          stroke="none"
        />
        <path d="M0 0H68 M13.84 0V16.5H54.16V0 M24.84 0V5.5H43.16V0 M26.69 16.5A9.15 9.15 0 0 0 41.31 16.5" />
        <path
          d="M30.34 0V-1.6H37.66V0"
          stroke="var(--ink-strong)"
          strokeWidth=".22"
        />
        <circle cx="34" cy="11" r=".2" fill="var(--ms-pitch-line)" />
      </g>
      {shots
        .filter((r) => r !== active)
        .map((r) => (
          <g
            key={r.id}
            role="button"
            aria-label={label(r, windowed.vega, td)}
            tabIndex={0}
            data-shot={r.id}
            aria-pressed="false"
            onClick={() => pick(r)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                pick(r);
              }
            }}
            transform={`translate(${across(r.point[1])} ${105 - r.point[0]})`}
          >
            <title>{label(r, windowed.vega, td)}</title>
            <circle r="1.25" fill="transparent" />
            <circle
              r={r.goal ? 0.65 : 0.47}
              fill={r.goal ? "var(--side)" : "var(--ms-pitch)"}
              stroke="var(--side)"
              strokeWidth=".18"
              opacity=".7"
            />
            <circle r="1.1" className="ms-ring" fill="none" strokeWidth=".16" />
          </g>
        ))}
      <g pointerEvents="none">
        <path
          d={`M${sx} ${origin}L30.34 0H37.66Z`}
          fill="var(--side)"
          opacity=".15"
        />
        <path
          d={`M30.34 0L${sx} ${origin}L37.66 0`}
          fill="none"
          stroke="var(--side)"
          strokeWidth=".12"
          opacity=".6"
          strokeDasharray=".6 .5"
        />
        {dest != null && (
          <>
            {traj && traj.kind !== "line" ? (
              <path
                d={shotTrajectorySvgD(traj)}
                data-curve={traj.curve || "straight"}
                fill="none"
                stroke="var(--side)"
                strokeWidth=".32"
                strokeLinecap="round"
              />
            ) : (
              <line
                x1={sx}
                y1={origin}
                x2={dest}
                y2="0"
                stroke="var(--side)"
                strokeWidth=".32"
              />
            )}
            <circle cx={dest} cy="0" r=".37" fill="var(--ink-strong)" />
          </>
        )}
        <circle
          cx={sx}
          cy={origin}
          r="1.5"
          stroke="var(--side)"
          strokeWidth=".14"
          fill="var(--side)"
          fillOpacity=".15"
        />
        <circle
          cx={sx}
          cy={origin}
          r=".84"
          fill="var(--side)"
          stroke="var(--ink-strong)"
          strokeWidth=".2"
        >
          <title>{caption}</title>
        </circle>
      </g>
    </svg>
  );
}

export function Moment({
  period,
  review,
  windowed,
  active,
  pick,
  onPlayer,
  changes,
  imageUrl,
}) {
  const { td, t } = useI18n();
  if (!active) return null;
  const { rows, vega } = windowed;
  const i = rows.indexOf(active);
  const team = review.match[active.side];
  const burst = chanceMinute(windowed, active);
  const swing = changes.get(active.id);
  const distance = active.point
    ? Math.hypot(105 - active.point[0], active.point[1] - 34)
    : null;
  return (
    <aside className="ms-focus" data-side={active.side} data-shot={active.id}>
      <div className="ms-when">
        <b>{minute(active)}</b>
        <Media name={team.name} url={team.imageUrl} kind="club" label />
        <span>{clubLabel(team.name)}</span>
        {active.score && <strong>{active.score}</strong>}
        <div>
          <button
            type="button"
            aria-label={td("match.review.prev")}
            data-step="prev"
            disabled={i === 0}
            onClick={() => pick(rows[i - 1])}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            aria-label={td("match.review.next")}
            data-step="next"
            disabled={i === rows.length - 1}
            onClick={() => pick(rows[i + 1])}
          >
            <Icon name="arrow" />
          </button>
        </div>
      </div>
      <div className="ms-action">
        <div className="ms-lens">
          <ShotLens
            review={review}
            windowed={windowed}
            active={active}
            pick={pick}
          />
          {distance != null && <small>{number(distance, 1)} m</small>}
        </div>
        <div className="ms-finish" aria-live="polite">
          <button
            type="button"
            disabled={!active.playerId}
            className="ms-shooter"
            onClick={() => onPlayer(active.playerId)}
          >
            {active.player && (
              <Media name={active.player} kind="player" url={imageUrl} />
            )}
            <span>
              <b>{active.player || "—"}</b>
              <small>
                {[active.situation, active.body].filter(Boolean).join(" · ")}
              </small>
            </span>
          </button>
          <strong>{active.outcome}</strong>
        </div>
        <div className="ms-attempt-data">
          <span>
            {vega ? td("match.xgVega") : "xG"} <b>{value(xg(active, vega))}</b>
          </span>
          {active.onTarget && active.xgot != null && (
            <span>
              xGOT <b>{value(active.xgot)}</b>
            </span>
          )}
          {swing && (
            <span className="ms-swing" title={td("match.review.swing")}>
              {td("match.preview.win")}{" "}
              <b>
                {Math.round(swing.from * 100)} → {Math.round(swing.to * 100)} %
              </b>
            </span>
          )}
        </div>
      </div>
      {burst && (
        <div className="ms-burst">
          <b>{minute(active)}</b> {shotCount(burst.count, t)} ·{" "}
          {value(burst.xg, 2)} xG{" "}
          <span>
            {td(
              period === "all"
                ? "match.review.fraction"
                : "match.review.periodShare",
              { share: burst.share },
            )}
          </span>
        </div>
      )}
    </aside>
  );
}
