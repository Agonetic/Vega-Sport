"use client";
import React, { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { pluralKey } from "../i18n/engine.js";
import { localizePeriodLabel } from "../i18n/details-client.js";
import { clubLabel } from "./HomeCommon.jsx";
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
export function ShotReadout({ shot, onPlayer, vega }) {
  const { td } = useI18n();
  if (!shot) return null;
  const name = shot.player || "—";
  return (
    <div className="ms-shot-readout" data-side={shot.side}>
      <b>{minute(shot)}</b>
      {shot.playerId ? (
        <button
          type="button"
          onClick={() => onPlayer(shot.playerId)}
          title={name}
        >
          {name}
        </button>
      ) : (
        <span>{name}</span>
      )}
      <small>{[shot.body, shot.outcome].filter(Boolean).join(" · ")}</small>
      <span className="ms-values">
        <span>
          {vega ? td("match.xgVega") : "xG"} <b>{value(xg(shot, vega))}</b>
        </span>
        <span>
          xGOT <b>{value(shot.xgot)}</b>
        </span>
      </span>
    </div>
  );
}

function Marker({ row, x, y, r, active, pick, pitch = false, vega }) {
  const { td } = useI18n();
  const action = () => pick(row);
  return (
    <g
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex="0"
      aria-label={label(row, vega, td)}
      data-shot={row.id}
      data-target={pitch ? row.onTarget : undefined}
      data-side={row.side}
      aria-pressed={active}
      onClick={action}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          action();
        }
      }}
    >
      <title>{label(row, vega, td)}</title>
      <circle
        r={pitch ? Math.max(1.3, r) : Math.max(r + 2, 6)}
        fill="transparent"
      />
      <circle
        r={r}
        fill="currentColor"
        fillOpacity={!pitch || row.goal ? 1 : row.onTarget ? 0.8 : 0.14}
        stroke="currentColor"
        strokeWidth="1.15"
        vectorEffect="non-scaling-stroke"
      />
      {pitch && row.goal && (
        <circle
          r={r + 0.46}
          stroke="var(--ink-strong)"
          fill="none"
          strokeWidth="1.25"
          vectorEffect="non-scaling-stroke"
        />
      )}
      <circle
        className="ms-ring"
        r={r + (pitch ? 1.14 : 4)}
        fill="none"
        strokeWidth="1.25"
        vectorEffect="non-scaling-stroke"
      />
    </g>
  );
}

// Scale the SVG in CSS pixels. This keeps axis labels and selected marks the
// same apparent size at both ends of the responsive two-column layout.
function useGraphWidth() {
  const ref = useRef(null),
    [width, setWidth] = useState(560);
  useEffect(() => {
    const box = ref.current;
    const update = () => {
      if (box.clientWidth) setWidth(box.clientWidth);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
export function ShotCurve({ match, windowed, active, pick }) {
  const { td, t } = useI18n(),
    [ref, w] = useGraphWidth();
  const { rows, timeline, start, end } = windowed;
  const lookup = new Map(rows.map((row) => [row.id, row]));
  const { total, events } = timeline;
  const h = w < 380 ? 146 : 163,
    l = 26,
    r = w - 22,
    floor = h - 25,
    top = 18;
  const yMax = Math.max(1, Math.ceil(Math.max(total.home, total.away) * 1.025));
  const step = Math.ceil(yMax / 4);
  const x = (v) =>
    l + (r - l) * Math.max(0, Math.min(1, (v - start) / (end - start)));
  const y = (v) => floor - ((floor - top) * v) / yMax;
  const ticks = Array.from(
    { length: Math.floor((end - start) / 15) + 1 },
    (_, i) => start + i * 15,
  );
  const levels = Array.from(
    { length: Math.floor(yMax / step) + 1 },
    (_, i) => i * step,
  );
  const selected = events.find((e) => e.id === active?.id);
  const sides = ["home", "away"];
  const pathFor = (side) =>
    `M${l} ${floor}` +
    events
      .filter((e) => e.side === side)
      .map((e) => `H${x(e.minute)}V${y(e.total)}`)
      .join("") +
    `H${r}`;
  const bothNear = Math.abs(y(total.home) - y(total.away)) < 18;
  return (
    <div className="ms-graph" ref={ref}>
      <div className="ms-legend">
        {sides.map((side) => (
          <span data-side={side} key={side}>
            <i />
            {clubLabel(match[side].name)} <b>{value(total[side], 2)}</b>
          </span>
        ))}
      </div>
      <svg
        role="group"
        aria-label={windowed.vega ? td("match.xgVega") : td("match.flowXg")}
        className="ms-curve"
        viewBox={`0 0 ${w} ${h}`}
      >
        {levels.map((v) => (
          <g key={v}>
            <path d={`M${l} ${y(v)}H${r}`} className="ms-gridline" />
            <text x={l - 9} y={y(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {ticks.map((v) => (
          <g key={v}>
            <path
              d={`M${x(v)} ${top}V${floor}`}
              className="ms-gridline"
              strokeDasharray={v === 45 ? "4 3" : undefined}
            />
            <text x={x(v)} y={floor + 16} textAnchor="middle">
              {v === 45 && start === 0 && end >= 90
                ? t("common.halfTime")
                : v + "′"}
            </text>
          </g>
        ))}
        {sides.map((side) => (
          <g data-side={side} key={side}>
            <path
              d={pathFor(side) + `V${floor}H${l}Z`}
              fill="currentColor"
              opacity=".045"
            />
            <path
              d={pathFor(side)}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.55"
            />
          </g>
        ))}
        {selected && (
          <path
            d={`M${x(selected.minute)} ${top}V${floor}`}
            strokeDasharray="3 4"
            stroke="var(--muted)"
          />
        )}
        {events.map((e) => (
          <Marker
            key={e.id}
            vega={windowed.vega}
            row={lookup.get(e.id)}
            x={x(e.minute)}
            y={y(e.total)}
            r={lookup.get(e.id)?.goal ? 3 : 1.75}
            active={e.id === active?.id}
            pick={pick}
          />
        ))}
        {sides.map((side) => {
          const low =
            bothNear &&
            (total.home > total.away ? side === "away" : side === "home");
          const labelY = low
            ? Math.min(floor - 4, y(total[side]) + 15)
            : Math.max(10, y(total[side]) - 9);
          return (
            <text
              key={side}
              data-side={side}
              x={r + 6}
              y={labelY}
              textAnchor="end"
              className="ms-endpoint"
            >
              {value(total[side], 2)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

function ShotPitch({ rows, active, pick, vega, depth }) {
  const { t, td } = useI18n(),
    pattern = useId();
  const shots = rows.filter((s) => s.point);
  return (
    <svg
      className="ms-pitch"
      viewBox={`0 -1.5 68 ${depth + 1.5}`}
      role="group"
      aria-label={t("home.shotMapAria", { count: shots.length })}
    >
      <defs>
        <pattern
          id={pattern}
          patternUnits="userSpaceOnUse"
          width="13.6"
          height={depth}
        >
          <rect width="6.8" height={depth} fill="#b9ddf1" opacity=".034" />
        </pattern>
      </defs>
      <rect width="68" height={depth} fill="var(--ms-pitch)" />
      <rect width="68" height={depth} fill={`url(#${pattern})`} />
      <g fill="none" stroke="var(--ms-pitch-line)" strokeWidth=".15">
        <path
          d={`M0 ${depth}V0H68V${depth} M13.84 0V16.5H54.16V0 M24.84 0V5.5H43.16V0 M26.69 16.5A9.15 9.15 0 0 0 41.31 16.5`}
        />
        <path d="M30.34 0V-1.1H37.66V0" strokeWidth=".28" />
        <circle cx="34" cy="11" r=".17" fill="var(--ms-pitch-line)" />
        {depth > 43 && (
          <>
            <circle cx="34" cy="52.5" r="9.15" />
            <path d="M0 52.5H68" />
          </>
        )}
      </g>
      {shots.map((row) => {
        const [x, y] = row.point,
          r = 0.65 + 2.26 * Math.sqrt(Math.max(0, xg(row, vega) ?? 0));
        return (
          <Marker
            key={row.id}
            pitch
            vega={vega}
            row={row}
            x={y}
            y={105 - x}
            r={r}
            active={row.id === active?.id}
            pick={pick}
          />
        );
      })}
    </svg>
  );
}

export function ShotList({
  match,
  goals = false,
  rows,
  active,
  pick,
  vega,
  changes,
}) {
  const { t, td } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const box = useRef(null),
    id = useId();
  // Only scroll within the log. A click on a pitch marker must keep the pitch in view.
  useEffect(() => {
    const el = box.current;
    const item = el?.querySelector("[aria-pressed=true]");
    if (!item || goals || expanded) return;
    const scroll = () => {
      const top = item.offsetTop,
        bottom = top + item.offsetHeight;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + el.clientHeight)
        el.scrollTop = bottom - el.clientHeight;
    };
    const details = el.closest("details");
    if (!details || details.open) scroll();
    details?.addEventListener("toggle", scroll);
    return () => details?.removeEventListener("toggle", scroll);
  }, [active?.id, rows, goals, expanded]);
  if (!rows.length) return null;
  const hasChanges = Boolean(goals && changes?.size);
  const xgName = vega ? td("match.xgVega") : "xG";
  const swing = ({ from, to }) =>
    `${Math.round(from * 100)} → ${Math.round(to * 100)} %`;
  return (
    <section
      className={goals ? "ms-goal-log" : "ms-log"}
      data-swings={hasChanges || undefined}
    >
      <header>
        <h2>{goals ? td("match.preview.goalsTab") : t("home.shotLog")}</h2>
        {goals ? (
          <small>{t("home.fullTime")}</small>
        ) : rows.length > 7 ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={id}
            className="ms-log-toggle"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t("common.seeLess") : shotCount(rows.length, t)}{" "}
            <Icon name="chevron" />
          </button>
        ) : null}
      </header>
      <div className="ms-columns ms-attempt">
        <span>{t("report.minuteCol")}</span>
        <span>{t("home.colPlayer")}</span>
        <span>{goals ? t("home.shotScore") : xgName}</span>
        <span>{goals ? xgName : "xGOT"}</span>
        {hasChanges && (
          <span title={td("match.review.swing")}>
            {td("match.preview.win")}
          </span>
        )}
      </div>
      <div ref={box} id={id} className="ms-attempts" data-expanded={expanded}>
        {rows.map((row) => (
          <button
            type="button"
            key={row.id}
            className="ms-attempt"
            data-side={row.side}
            data-shot={row.id}
            aria-pressed={row.id === active?.id}
            onClick={() => pick(row)}
            aria-label={[
              goals && match[row.side].name,
              label(row, vega, td),
              goals ? row.score : "xGOT " + value(row.xgot),
              changes?.has(row.id) &&
                td("match.review.swing") + " " + swing(changes.get(row.id)),
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            <b>{minute(row)}</b>
            <span>
              {goals && (
                <Media
                  kind="club"
                  label
                  name={match[row.side].name}
                  url={match[row.side].imageUrl}
                />
              )}
              {row.player || "—"}
              {(!goals || row.ownGoal) && <small>{row.outcome}</small>}
            </span>
            <span>{goals ? (row.score ?? "—") : value(xg(row, vega))}</span>
            <span>{goals ? value(xg(row, vega), 2) : value(row.xgot)}</span>
            {hasChanges && (
              <span
                data-change={changes.has(row.id) || undefined}
                title={td("match.review.swing")}
              >
                {changes.has(row.id) ? swing(changes.get(row.id)) : "—"}
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

export function ChanceMaps({
  review,
  windowed,
  periods,
  active,
  pick,
  onPlayer,
  onNetwork,
}) {
  const { td, t } = useI18n();
  const { match } = review;
  const { rows, timeline, vega } = windowed;
  const depth = Math.max(
    52.5,
    ...rows.filter((row) => row.point).map((row) => 105 - row.point[0] + 3),
  );
  const positioned = rows.some((row) => row.point);
  return (
    <section className="ms-map">
      <header>
        <h2>{td("match.review.chances")}</h2>
        {periods}
      </header>
      <div className="ms-pitches">
        {["home", "away"].map((side) => {
          const team = match[side],
            attempts = rows.filter((r) => r.side === side && !r.ownGoal);
          const total = timeline.total[side];
          const covered =
            timeline.events.filter((e) => e.side === side).length ===
            attempts.length;
          return (
            <div key={side} data-club-side={side} data-side={side}>
              <div className="ms-map-team">
                <Media name={team.name} url={team.imageUrl} kind="club" label />
                <b>{clubLabel(team.name)}</b>
                <small>
                  {shotCount(attempts.length, t)}
                  {covered && (
                    <>
                      {" "}
                      · <b>{value(total, 2)} xG</b>
                    </>
                  )}
                </small>
              </div>
              {positioned && (
                <ShotPitch
                  rows={attempts}
                  depth={depth}
                  active={active}
                  pick={pick}
                  vega={vega}
                />
              )}
            </div>
          );
        })}
      </div>
      {!positioned && (
        <p className="ms-empty">{td("match.shotCoordsUnavailable")}</p>
      )}
      <ShotReadout shot={active} vega={vega} onPlayer={onPlayer} />
      <div className="ms-map-foot">
        {positioned && (
          <div className="ms-symbols">
            <span>
              <i />
              {td("match.preview.goalsTab")}
            </span>
            <span>
              <i />
              {td("match.shotsOnShort")}
            </span>
            <span>
              <i />
              {td("match.shotsOffShort")}
            </span>
            <span>{td("match.review.size")}</span>
          </div>
        )}
        {onNetwork && (
          <button type="button" className="ms-network" onClick={onNetwork}>
            {td("match.review.open")} <Icon name="arrow" />
          </button>
        )}
      </div>
    </section>
  );
}

export function ScoringMoments({ goals, active, pick, changes }) {
  const { td } = useI18n();
  if (!goals.length) return null;
  const swing = changes.get(active?.id);
  return (
    <div className="ms-moments">
      <div
        className="ms-goals"
        role="group"
        aria-label={td("match.preview.goalsTab")}
      >
        {goals.map((row) => {
          const title = [minute(row), row.player, row.score]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              type="button"
              data-side={scoringSide(row)}
              key={row.id}
              data-shot={row.id}
              aria-label={title}
              title={title}
              aria-pressed={row.id === active?.id}
              data-change={changes.has(row.id) || undefined}
              onClick={() => pick(row)}
            >
              {minute(row)}
            </button>
          );
        })}
      </div>
      {active && (
        <div className="ms-swing">
          <span>
            {active.goal && active.score} {active.player}
          </span>
          {swing ? (
            <b title={td("match.review.swing")}>
              {td("match.preview.win")} {Math.round(swing.from * 100)} →{" "}
              {Math.round(swing.to * 100)} %
            </b>
          ) : (
            <small>{active.outcome}</small>
          )}
        </div>
      )}
    </div>
  );
}
export function scoringSide(row) {
  return row.ownGoal ? (row.side === "home" ? "away" : "home") : row.side;
}
