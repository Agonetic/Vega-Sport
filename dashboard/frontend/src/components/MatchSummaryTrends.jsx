"use client";
import React, { useMemo, useState } from "react";
import useMatchSection from "../hooks/useMatchSection.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { momentumPanels } from "../services/match-momentum.js";
import { sharedActivity } from "../services/match-summary.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Hint } from "./Hint.jsx";
import Icon from "./Icon.jsx";

const sides = ["home", "away"];

export function Pressure({ match, period, shot, onExpand }) {
  const { td, t } = useI18n();
  const { data } = useMatchSection(match, "momentum");
  const [picked, select] = useState(null);
  const panels = useMemo(
    () => momentumPanels(data?.points, [])?.panels ?? [],
    [data],
  );
  const visible = panels
    .filter(
      (p) =>
        period === "all" ||
        period === p.period ||
        (period.startsWith("Extra") && p.period === "ExtraTime"),
    )
    .map((p) => ({
      ...p,
      points: p.points.filter((point) =>
        period === "ExtraFirstHalf"
          ? point.minute < 106
          : period === "ExtraSecondHalf"
            ? point.minute >= 106
            : true,
      ),
    }))
    .filter((p) => p.points.length);
  const points = visible.flatMap((p) => p.points);
  if (!points.length) return null;
  const first = visible[0],
    last = visible.at(-1);
  const start =
    period === "ExtraSecondHalf"
      ? 105
      : first.period === "FirstHalf"
        ? 0
        : first.period === "SecondHalf"
          ? 45
          : 90;
  const end =
    period === "ExtraFirstHalf"
      ? 106
      : last.period === "FirstHalf"
        ? 46
        : last.period === "SecondHalf"
          ? 91
          : 121;
  const ticks = Array.from(
    { length: Math.floor((end - start) / 15) + 1 },
    (_, i) => start + 15 * i,
  );
  const scale = 68 / Math.max(1, ...points.map((p) => Math.abs(p.avg)));
  const x = (m) => 6 + (388 * (m - start)) / (end - start);
  const y = (p) => 74 - p.avg * scale;
  const nearest = Number.isFinite(shot?.minute)
    ? points.reduce((a, b) =>
        Math.abs(a.minute - shot.minute) <= Math.abs(b.minute - shot.minute)
          ? a
          : b,
      )
    : null;
  const active =
    points.find((p) => p.minute === picked) ??
    nearest ??
    points.reduce((best, p) =>
      Math.abs(p.avg) > Math.abs(best.avg) ? p : best,
    );
  const total = points.reduce((sum, p) => sum + Math.abs(p.value), 0);
  const home =
    total > 0
      ? Math.round(
          (100 * points.reduce((sum, p) => sum + Math.max(0, p.value), 0)) /
            total,
        )
      : null;
  const path = (p) => p.points.map((v) => `${x(v.minute)},${y(v)}`).join(" ");
  function update(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const target = ((e.clientX - box.left) * 400) / box.width;
    const near = points.reduce((a, b) =>
      Math.abs(x(a.minute) - target) < Math.abs(x(b.minute) - target) ? a : b,
    );
    select(near.minute);
  }
  return (
    <section className="ms-pressure">
      <header>
        <h2>{td("match.flowMomentum")}</h2>
        <button
          type="button"
          className="ms-more"
          onClick={onExpand}
          title={td("match.momentumTitle")}
          aria-label={td("match.momentumTitle")}
        >
          <Icon name="arrow" />
        </button>
      </header>
      <div className="ms-pressure-key">
        {sides.map((side) => (
          <span data-side={side} key={side}>
            {clubLabel(match[side].name)}{" "}
            {home != null && <b>{side === "home" ? home : 100 - home} %</b>}
          </span>
        ))}
      </div>
      <div className="ms-pressure-plot">
        <svg
          viewBox="0 0 400 148"
          preserveAspectRatio="none"
          data-pressure=""
          role="slider"
          aria-label={td("match.pressureAria")}
          aria-valuemin={0}
          aria-valuemax={points.length - 1}
          aria-valuenow={points.indexOf(active)}
          aria-valuetext={`${active.label} ${Math.round(active.avg)}`}
          tabIndex={0}
          onPointerMove={update}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") select(null);
          }}
          onClick={update}
          onKeyDown={(e) => {
            if (e.key === "Escape") select(null);
            if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              select(
                points[
                  points.indexOf(active) + (e.key === "ArrowLeft" ? -1 : 1)
                ]?.minute ?? active.minute,
              );
            }
          }}
        >
          {ticks.map((v) => (
            <path
              key={v}
              d={`M${x(v)},0V148`}
              className="ms-gridline"
              strokeDasharray={v === 45 ? "4 3" : undefined}
            />
          ))}
          <path d="M6 74H394" stroke="var(--muted)" strokeOpacity=".6" />
          {visible.map((p) => (
            <g key={p.period}>
              {sides.map((side) => (
                <svg
                  key={side}
                  y={side === "home" ? 0 : 74}
                  height="74"
                  overflow="hidden"
                >
                  <g
                    data-side={side}
                    transform={side === "away" ? "translate(0 -74)" : undefined}
                  >
                    <polygon
                      points={`${x(p.points[0].minute)},74 ${path(p)} ${x(p.points.at(-1).minute)},74`}
                      fill="currentColor"
                      opacity=".34"
                    />
                    <polyline
                      points={path(p)}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                </svg>
              ))}
            </g>
          ))}
          <path
            d={`M${x(active.minute)} 0V148`}
            stroke="var(--muted)"
            strokeDasharray="3 3"
          />
          <circle
            cx={x(active.minute)}
            cy={y(active)}
            r="3"
            fill="var(--ink-strong)"
            stroke="var(--bg)"
          />
        </svg>
        <div className="ms-ticks">
          {ticks.map((v) => (
            <span key={v} style={{ left: x(v) / 4 + "%" }}>
              {v === 45 && start === 0 && end > 90
                ? t("common.halfTime")
                : v + "′"}
            </span>
          ))}
        </div>
      </div>
      <div className="ms-spell">
        <b>{active.label}</b>
        <span>
          {active.avg === 0
            ? "—"
            : clubLabel(match[active.avg > 0 ? "home" : "away"].name)}
        </span>
        <small>{td("match.avg5min")}</small>
        <strong data-side={active.avg > 0 ? "home" : "away"}>
          {Math.round(Math.abs(active.avg))}
        </strong>
      </div>
    </section>
  );
}

export function Activity({ match, period }) {
  const { td, t } = useI18n();
  const { data } = useMatchSection(match, "heatmaps");
  const cells = useMemo(() => sharedActivity(data), [data]);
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
      <header>
        <h2>
          {td("match.zonesTitle")}
          <Hint
            text={td("match.review.areas")}
            label={td("match.zonesTitle")}
          />
        </h2>
        {period !== "all" && <small>{t("metrics.periodShort.All")}</small>}
      </header>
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
        <small>{td("match.actionsLabel")}</small>
        <span data-side="away">
          <b>{counts.away}</b> ← {clubLabel(match.away.name)}
        </span>
      </div>
    </section>
  );
}
