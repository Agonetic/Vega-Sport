"use client";
import React, { useMemo, useState } from "react";
import useMatchSection from "../hooks/useMatchSection.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { momentumPanels } from "../services/match-momentum.js";
import { shareTriplet } from "../services/forecasts.js";
import { teamXgBeside } from "../services/match-summary.js";
import { clockOf } from "../services/match-clock.js";
import { number } from "../services/format.js";
import useBoxWidth from "../hooks/useBoxWidth.js";
import { clubLabel } from "./HomeCommon.jsx";
import MatchWinProbability, { spreadChips } from "./MatchWinProbability.jsx";
import MatchMomentum from "./MatchMomentum.jsx";
import { Periods, minute, scoringSide } from "./MatchSummaryShots.jsx";
import { Hint } from "./Hint.jsx";
import { Modal } from "./UI.jsx";
import Icon from "./Icon.jsx";

const sides = ["home", "away"];
const closest = (rows, m, at = (row) => row.minute) =>
  rows.reduce(
    (best, row) =>
      !best || Math.abs(at(row) - m) < Math.abs(at(best) - m) ? row : best,
    null,
  );

export function Activity({ match, cells }) {
  const { td } = useI18n();
  const [selected, set] = useState(null);
  const [hover, setHover] = useState(null);
  if (!cells) return null;
  const max = Math.max(1, ...cells.map((c) => Math.abs(c.home - c.away)));
  const current = hover ?? selected;
  const counts =
    current == null
      ? cells.reduce(
          (sum, c) => ({ home: sum.home + c.home, away: sum.away + c.away }),
          { home: 0, away: 0 },
        )
      : cells[current];
  const describe = (c) =>
    sides
      .map(
        (side) =>
          `${match[side].name} ${td("match.actionsCount", { count: c[side] })}`,
      )
      .join(" · ");
  return (
    <section className="ms-control">
      <div className="ms-area-grid" onPointerLeave={() => setHover(null)}>
        {cells.map((c, i) => {
          const diff = c.home - c.away;
          return (
            <button
              type="button"
              key={i}
              data-cell={i}
              data-side={diff > 0 ? "home" : "away"}
              aria-label={describe(c)}
              aria-pressed={i === selected}
              style={{
                "--shade":
                  diff === 0
                    ? "0%"
                    : `${Math.round(17 + (78 * Math.abs(diff)) / max)}%`,
              }}
              data-current={i === current || undefined}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setHover(i);
              }}
              onClick={() => {
                set(i === selected ? null : i);
                setHover(null);
              }}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) setHover(i);
              }}
              onBlur={() => setHover(null)}
              tabIndex={i === (selected ?? 0) ? 0 : -1}
              onKeyDown={(e) => {
                const next =
                  i +
                  { ArrowUp: -8, ArrowLeft: -1, ArrowRight: 1, ArrowDown: 8 }[
                    e.key
                  ];
                if (Number.isFinite(next)) {
                  e.preventDefault();
                  e.currentTarget.parentElement.children[next]?.focus?.();
                }
                if (e.key === "Escape") {
                  set(null);
                  setHover(null);
                }
              }}
            />
          );
        })}
        <svg
          viewBox="0 0 105 68"
          fill="none"
          stroke="currentColor"
          strokeWidth=".24"
          aria-hidden="true"
        >
          <rect width="105" height="68" />
          <path d="M52.5 0V68 M0 13.84H16.5V54.16H0 M0 24.84H5.5V43.16H0 M105 13.84H88.5V54.16H105 M105 24.84H99.5V43.16H105 M16.5 26.69A9.15 9.15 0 0 1 16.5 41.31 M88.5 26.69A9.15 9.15 0 0 0 88.5 41.31" />
          <circle cx="52.5" cy="34" r="9.15" />
          {[11, 52.5, 94].map((x) => (
            <circle key={x} cx={x} cy="34" r=".37" fill="currentColor" />
          ))}
        </svg>
      </div>
      <div className="ms-zones-key">
        <span data-side="home">
          {clubLabel(match.home.name)} → <b>{counts.home}</b>
        </span>
        <small>
          {td("match.actionsLabel")}{" "}
          <Hint
            text={td("match.review.areas")}
            label={td("match.zonesTitle")}
          />
        </small>
        <span data-side="away">
          <b>{counts.away}</b> ← {clubLabel(match.away.name)}
        </span>
      </div>
    </section>
  );
}

// The probabilities and shot strip share a clock. Only the ends of the
// stems are separated when several attempts overlap, never their timestamps.
function MatchClock({
  match,
  view,
  chart,
  windowed,
  points,
  active,
  pick,
  goalChanges,
  teamXg,
}) {
  const { t, td } = useI18n();
  const [ref, width] = useBoxWidth(710);
  const { timeline, rows, start, vega } = windowed;
  const [hover, setHover] = useState(null);
  const probability = view === "probability",
    momentum = view === "momentum";
  // The curve and the pressure stop each half at its end; the xG line follows the minutes.
  const end = probability
    ? windowed.finish
    : momentum
      ? Math.max(windowed.finish, points.at(-1)?.minute ?? 0)
      : windowed.end;
  const placed = (r) => {
    if (!probability && !momentum) return r.minute;
    const m = clockOf(r);
    // The pressure feed gives stoppage time as fractions past the end of the half.
    return momentum && (r.minute > m || r.minuteAdded > 0) ? m + 0.5 : m;
  };
  const left = width < 450 ? 27 : 36,
    right = width - 15;
  const x = (m) =>
    left +
    (right - left) * Math.min(1, Math.max(0, (m - start) / (end - start)));
  const top = 30,
    bottom = width < 450 ? 143 : 168,
    mid = (top + bottom) / 2;
  const shotsY = bottom + 74,
    h = shotsY + 64;
  const max = probability
    ? 1
    : momentum
      ? 100
      : Math.max(
          1,
          Math.ceil(Math.max(timeline.total.home, timeline.total.away)),
        );
  const y = (v) =>
    momentum
      ? mid - ((v / max) * (bottom - top)) / 2
      : bottom - (v / max) * (bottom - top);
  const minuteRows = rows.filter((r) => Number.isFinite(r.minute));
  const chosen =
    hover == null && Number.isFinite(active?.minute) ? placed(active) : null;
  const time = hover ?? chosen ?? start;
  const snap = probability
    ? closest(
        chart.series.filter((p) => p.minute >= start && p.minute <= end),
        time,
      )
    : momentum
      ? closest(points, time)
      : null;
  const cursor = snap?.minute ?? time;
  const currentX = x(cursor);
  const ticks = Array.from(
    { length: Math.floor((end - start) / 15) + 1 },
    (_, i) => start + i * 15,
  );
  const marks = probability
    ? [0, 0.25, 0.5, 0.75, 1]
    : momentum
      ? [-100, 0, 100]
      : Array.from(
          { length: Math.min(5, max) + 1 },
          (_, i) => (max * i) / Math.min(5, max),
        );
  const lengths = new Map();
  const strengths = [];
  for (const side of sides) {
    const events = minuteRows.filter((r) => scoringSide(r) === side);
    const gap = Math.min(
      5,
      Math.max(0, (right - left) / Math.max(events.length, 1) - 6),
    );
    const spaced = spreadChips(
      events.map((r) => x(placed(r))),
      events.map(() => gap),
      left - gap / 2,
      right + gap / 2,
    );
    events.forEach((r, i) => {
      const value = vega ? r.shotXg : r.xg;
      if (value != null) strengths.push(value);
      lengths.set(r.id, { cx: spaced[i] + gap / 2, value });
    });
  }
  const goals = minuteRows.filter((r) => r.goal && r.score);
  const scores = spreadChips(
    goals.map((r) => x(placed(r))),
    goals.map(() => 26),
    left - 12,
    right + 12,
  );
  const showScores = goals.length * 32 <= right - left + 24;
  const scale = Math.max(0.35, ...strengths);
  const shares =
    probability && snap ? shareTriplet(snap.home, snap.draw, snap.away) : null;
  function keyValue(side) {
    if (probability) return shares?.[side] ?? "—";
    if (momentum)
      return snap && (snap.avg >= 0 ? "home" : "away") === side
        ? number(Math.abs(snap.avg), 0)
        : "";
    return number(timeline.total[side], 2);
  }
  const series = probability ? ["home", "draw", "away"] : sides;
  function path(side) {
    if (probability)
      return (
        chart.lines
          .filter((p) => p.minute >= start && p.minute <= end)
          // The step at the end of a half is that half's.
          .filter((p, i, all) => !start || all[i + 1]?.minute !== start)
          .map((p, i) => `${i ? "L" : "M"}${x(p.minute)} ${y(p[side])}`)
          .join("")
      );
    if (momentum)
      return points
        .map(
          (p, i) =>
            `${i ? "L" : "M"}${x(p.minute)} ${y(side === "home" ? Math.max(0, p.avg) : Math.min(0, p.avg))}`,
        )
        .join("");
    return (
      `M${left} ${y(0)}` +
      timeline.events
        .filter((e) => e.side === side)
        .map((e) => `H${x(e.minute)}V${y(e.total)}`)
        .join("") +
      `H${right}`
    );
  }
  const at = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const pixel = ((e.clientX - box.left) * width) / box.width;
    return Math.round(
      start +
        (end - start) *
          Math.max(0, Math.min(1, (pixel - left) / (right - left))),
    );
  };
  return (
    <div className="ms-clock" ref={ref}>
      <div className="ms-plot-key">
        <strong>
          {probability || momentum
            ? chosen != null && Math.abs(cursor - chosen) < 1
              ? minute(active)
              : (snap?.label ?? cursor + "′")
            : td("match.flowXg")}
        </strong>
        {series.map((side) => (
          <span key={side} data-side={side}>
            <i />
            {side === "draw"
              ? t("filters.result.draw")
              : clubLabel(match[side].name)}{" "}
            <b>{keyValue(side)}</b>
          </span>
        ))}
        {!probability && !momentum && teamXg && (
          <span className="ms-team-xg">
            {t("home.teamXg")} <b>{number(teamXg.home, 2)}</b>–
            <b>{number(teamXg.away, 2)}</b>
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${h}`}
        data-plot={view}
        className="ms-axis"
        role="group"
        aria-label={td("match.flowTitle")}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((m) => (
          <g key={m}>
            <path
              className="ms-gridline"
              d={`M${x(m)} ${top}V${h - 12}`}
              strokeDasharray={m === 45 ? "4 3" : "1 4"}
            />
            <text x={x(m)} y={bottom + 18} textAnchor="middle">
              {m === 45 && start === 0 && end >= 90
                ? width < 500
                  ? "45′"
                  : t("common.halfTime")
                : m + "′"}
            </text>
          </g>
        ))}
        {marks.map((v) => (
          <g key={v}>
            <path d={`M${left} ${y(v)}H${right}`} className="ms-gridline" />
            <text x={left - 7} y={y(v) + 4} textAnchor="end">
              {probability
                ? Math.round(v * 100)
                : number(v, Number.isInteger(v) ? 0 : 1)}
            </text>
          </g>
        ))}
        {series.map((side) => (
          <g data-side={side} key={side}>
            {momentum && points.length > 0 && (
              <path
                d={
                  path(side) +
                  `L${x(points.at(-1).minute)} ${mid}H${x(points[0].minute)}Z`
                }
                fill="currentColor"
                opacity=".23"
              />
            )}
            <path
              d={path(side)}
              fill="none"
              stroke="currentColor"
              strokeDasharray={side === "draw" ? "3 4" : undefined}
              strokeWidth={side === "draw" ? 1.25 : 1.9}
              strokeLinejoin="round"
            />
          </g>
        ))}
        {chart?.reds
          // The end of a half is also the start of the next: its dismissals are the first's.
          .filter((r) => (!start || r.minute > start) && r.minute <= end)
          .map((r, i) => (
            <rect
              key={i}
              x={x(r.minute) - 2}
              y={bottom - 8}
              width="5"
              height="8"
              fill="#db5656"
            />
          ))}
        {showScores &&
          goals.map((r, i) => (
            <g
              key={r.id}
              data-side={scoringSide(r)}
              className="ms-score-stop"
              onClick={() => pick(r)}
            >
              <path
                d={`M${scores[i] + 13} 19L${x(placed(r))} ${top}V${bottom}`}
                fill="none"
                stroke="currentColor"
                strokeOpacity=".33"
              />
              <rect
                x={scores[i] - 1}
                y="1"
                width="28"
                height="19"
                rx="4"
                fill="currentColor"
                opacity={active?.id === r.id ? 0.23 : 0.075}
              />
              <text x={scores[i] + 13} y="14" textAnchor="middle">
                {r.score}
              </text>
              {/* One text: React's server leaves a title of several pieces empty, and the page is then drawn twice. */}
              <title>{`${minute(r)} · ${r.player}`}</title>
            </g>
          ))}
        <path d={`M${left} ${shotsY}H${right}`} className="ms-gridline" />
        {sides.map((side, i) => (
          <g key={side} data-side={side}>
            <text x="1" y={shotsY + (i ? 25 : -19)} className="ms-code">
              {clubLabel(match[side].name).slice(0, 3).toUpperCase()}
            </text>
          </g>
        ))}
        <path
          d={`M${currentX} ${top - 4}V${bottom} M${currentX} ${bottom + 24}V${h - 9}`}
          stroke="var(--muted)"
          strokeDasharray="3 3"
          opacity=".85"
        />
        {probability &&
          snap &&
          series.map((side) => (
            <circle
              key={side}
              data-side={side}
              cx={currentX}
              cy={y(snap[side])}
              r="3.6"
              fill="currentColor"
              stroke="var(--bg)"
              strokeWidth="1.5"
            />
          ))}
        {!probability &&
          !momentum &&
          timeline.events.map((e) => (
            <circle
              key={e.id}
              cx={x(e.minute)}
              cy={y(e.total)}
              r={active?.id === e.id ? 4 : 2.1}
              fill="currentColor"
              data-side={e.side}
            />
          ))}
        {momentum && snap && (
          <circle
            cx={currentX}
            cy={y(snap.avg)}
            r="3.5"
            fill="var(--ink-strong)"
          />
        )}
        <rect
          x={left}
          y={top}
          width={right - left}
          height={bottom - top}
          className="ms-scrub"
          fill="transparent"
          onPointerMove={(e) => {
            if (e.pointerType === "mouse") setHover(at(e));
          }}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            setHover(null);
            const nearby = closest(minuteRows, at(e), placed);
            if (nearby) pick(nearby);
          }}
        />
        {minuteRows.map((r) => {
          const side = scoringSide(r);
          const { cx, value } = lengths.get(r.id);
          const cy =
            shotsY +
            (side === "home" ? -1 : 1) * (9 + ((value ?? 0) / scale) * 37);
          const selected = active?.id === r.id;
          const title = [
            minute(r),
            r.player,
            r.outcome,
            value != null &&
              `${number(value, 3)} ${vega ? td("match.xgVega") : "xG"}`,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <g
              key={r.id}
              role="button"
              tabIndex="0"
              aria-pressed={selected}
              aria-label={title}
              data-shot={r.id}
              data-side={side}
              data-goal={r.goal}
              data-change={goalChanges.has(r.id) || undefined}
              onClick={() => pick(r)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  pick(r);
                }
              }}
            >
              <title>{title}</title>
              <path
                d={`M${x(placed(r))} ${shotsY}L${cx} ${cy}`}
                stroke="currentColor"
                strokeOpacity={selected ? 1 : 0.62}
                strokeWidth={selected ? 2 : 1.3}
              />
              <circle cx={cx} cy={cy} r="6" fill="transparent" />
              <circle
                cx={cx}
                cy={cy}
                r={r.goal ? 4.7 : 3.1}
                stroke="currentColor"
                strokeWidth="1.4"
                fill={r.goal ? "currentColor" : "var(--bg)"}
              />
              <circle cx={cx} cy={cy} r="7.5" className="ms-ring" fill="none" />
            </g>
          );
        })}
      </svg>
      <div className="ms-event-key">
        <span>
          <i />
          {t("home.statShots")}
        </span>
        <span>
          <i />
          {td("match.preview.goalsTab")}
        </span>
        <span>
          {td("match.review.stems", {
            model: vega ? td("match.xgVega") : "xG",
          })}
        </span>
      </div>
    </div>
  );
}

export function MatchStory({
  match,
  chart,
  windowed,
  active,
  pick,
  periods,
  period,
  change,
  mode,
  setMode,
  hasVega,
  hasRaw,
  goalChanges,
}) {
  const { td } = useI18n();
  const momentum = useMatchSection(match, "momentum");
  const events = useMatchSection(match, "events");
  const [expanded, expand] = useState(false);
  // Stoppage time is fractional in the pressure feed. The 45+ samples
  // belong to the first half even though the next axis starts at 45.
  const points = useMemo(() => {
    const { panels = [] } = momentumPanels(momentum.data?.points, []) ?? {};
    return panels
      .filter(
        (p) =>
          period === "all" ||
          period === p.period ||
          (period.startsWith("Extra") && p.period === "ExtraTime"),
      )
      .flatMap((p) => p.points)
      .filter(
        (p) =>
          p.minute >= (period === "ExtraSecondHalf" ? 106 : windowed.start) &&
          p.minute < windowed.end + 1,
      );
  }, [momentum.data, period, windowed.start, windowed.end]);
  const canPlotOdds = chart?.series.some(
    (p) => p.minute >= windowed.start && p.minute <= windowed.end,
  );
  const options = [
    [canPlotOdds && "probability", td("match.flowWinProb")],
    [hasVega && "vega", td("match.xgVega")],
    [hasRaw && "xg", "xG"],
    [points.length > 0 && "momentum", td("match.flowMomentum")],
  ].filter(([id]) => id);
  if (!options.length) return null;
  const [view, title] = options.find(([key]) => key === mode) ?? options[0];
  return (
    <section className="ms-story">
      <header>
        <h2>
          {options.length === 1 ? (
            title
          ) : (
            <label className="ms-chart-choice" data-mode={view}>
              <span>{title}</span>
              {view === "probability" && (
                <span className="ms-short-name">
                  {td("match.review.winShort")}
                </span>
              )}
              <select
                aria-label={td("match.flowAria")}
                className="ms-chart-select"
                value={view}
                onChange={(e) => setMode(e.target.value)}
              >
                {options.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <Icon name="chevron" />
            </label>
          )}
        </h2>
        <Periods periods={periods} period={period} change={change} />
        {(view === "probability" || view === "momentum") && (
          <button
            type="button"
            className="ms-odds"
            title={title}
            aria-label={title}
            onClick={() => expand(true)}
          >
            <Icon name="external" />
          </button>
        )}
      </header>
      <MatchClock
        key={view + period}
        match={match}
        view={view}
        chart={chart}
        windowed={windowed}
        points={points}
        active={active}
        pick={pick}
        goalChanges={goalChanges}
        teamXg={teamXgBeside(match, windowed, period)}
      />
      {expanded && (
        <Modal title={title} onClose={() => expand(false)} className="ms-zoom">
          <div className="match-flow-card">
            {view === "momentum" ? (
              <MatchMomentum
                match={match}
                events={events.data?.events}
                points={momentum.data?.points}
                bare
              />
            ) : (
              <MatchWinProbability chart={chart} match={match} bare />
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
