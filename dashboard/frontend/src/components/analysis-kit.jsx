"use client";
// The pieces every « Analyse » view is made of. The page keeps its own header and tabs.
import React, { useId } from "react";
import { scoreGrid } from "../../../shared/inplay.js";
import { number } from "../services/format.js";
import useBoxWidth from "../hooks/useBoxWidth.js";
import { Media } from "./UI.jsx";
import TipArea from "./SeasonTip.jsx";
import { analysisStyles } from "./analysis-styles.js";

const finite = Number.isFinite;
export const fmt = (n, digits = 1) => (finite(n) ? number(n, digits) : "–");
export const signed = (n, digits = 1) => {
  if (!finite(n)) return "–";
  const half = 0.5 * 10 ** -digits;
  return (n >= half ? "+" : n <= -half ? "−" : "") + fmt(Math.abs(n), digits);
};
/** A share as a percentage, never rounded to certain or impossible. */
export function percent(p, digits = 0) {
  if (!finite(p)) return "–";
  const step = 10 ** -digits,
    edge = step / 200;
  if (p > 0 && p < edge) return "<" + fmt(step, digits) + " %";
  if (p < 1 && p > 1 - edge) return ">" + fmt(100 - step, digits) + " %";
  return fmt(100 * p, digits) + " %";
}
export const toneOf = (n, by = 0.05) =>
  n >= by ? "an-up" : n <= -by ? "an-down" : undefined;

export function Analysis({ teams, children, ...props }) {
  return (
    <TipArea
      className="an"
      data-sides={teams ? "teams" : undefined}
      data-analysis=""
      {...props}
    >
      <style href="vega-analysis" precedence="match-summary">
        {analysisStyles}
      </style>
      {children}
    </TipArea>
  );
}

/** What the page found: [{value, text, to, tone}]. Each figure leads to its proof. */
export function Findings({ items }) {
  const list = items.filter(Boolean);
  if (!list.length) return null;
  const go = (id) => {
    const calm = window.matchMedia("(prefers-reduced-motion:reduce)").matches;
    document
      .getElementById(id)
      ?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
  };
  return (
    <div className="an-finds">
      {list.map(({ value, text, to, tone }) => (
        <button type="button" key={to + text} onClick={() => go(to)}>
          <b className={tone}>{value}</b>
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}

export function Block({ id, title, tools, children }) {
  const heading = useId();
  return (
    <section className="an-block" id={id} aria-labelledby={heading}>
      <header>
        <h3 id={heading}>{title}</h3>
        {tools && <div>{tools}</div>}
      </header>
      {children}
    </section>
  );
}

/** [[mark, label]…]: a, b, soft, plus, minus, line, faint, now. */
export const Legend = ({ items }) => (
  <span className="an-key">
    {items.map(([mark, label]) => (
      <span key={mark + label}>
        <i data-mark={mark} />
        {label}
      </span>
    ))}
  </span>
);

/** An SVG drawn at its real width, so its text keeps its size. children(width). */
export function Chart({ height, label, children, over, className = "" }) {
  const [box, width] = useBoxWidth(640);
  return (
    <div className={`an-chart ${className}`} ref={box}>
      <svg width={width} height={height} role="img" aria-label={label}>
        {children(width)}
      </svg>
      {over?.(width)}
    </div>
  );
}

export const scale = (from, to, start, end) => (v) =>
  start + ((v - from) / (to - from || 1)) * (end - start);
export function ticks(from, to, count = 5) {
  const raw = (to - from) / count;
  if (!(raw > 0)) return [];
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * unit).find((k) => k >= raw);
  const out = [];
  for (let k = Math.ceil(from / step - 1e-9); k * step <= to + 1e-9; k++)
    out.push(+(k * step).toFixed(10));
  return out;
}
export const path = (points) =>
  points
    .map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join("");

export const Crest = ({ team }) => (
  <Media
    className="crest"
    name={team?.name || ""}
    url={team?.imageUrl || team?.image_url}
  />
);
export const Face = ({ name, url }) => (
  <Media className="face" name={name || ""} url={url} />
);

/** Home, draw, away on one bar with both ends written. */
export const Three = ({ chances, digits = 0, bare = false }) => (
  <div className="an-three" data-bare={bare || undefined}>
    {!bare && <b>{percent(chances.home, digits)}</b>}
    <span aria-hidden="true">
      <i style={{ flex: chances.home }} />
      <i style={{ flex: chances.draw }} />
      <i style={{ flex: chances.away }} />
    </span>
    {!bare && <b>{percent(chances.away, digits)}</b>}
  </div>
);

/** The chance of each score: the first side's goals downwards, the other's across. */
export function Scores({ goals, rho }) {
  const grid = scoreGrid(goals[0], goals[1], rho, 5),
    top = Math.max(...grid.flat());
  return (
    <div className="an-cells" data-scores="">
      <em />
      {[0, 1, 2, 3, 4, "5+"].map((v) => (
        <em key={v}>{v}</em>
      ))}
      {grid.map((row, i) => (
        <React.Fragment key={i}>
          <em>{i === 5 ? "5+" : i}</em>
          {row.map((p, j) => (
            <span
              key={j}
              data-side={i > j ? "a" : i < j ? "b" : undefined}
              data-top={p === top || undefined}
              style={{ "--p": (p / top).toFixed(3) }}
              data-tip={`${i}–${j}\n${percent(p, 1)}`}
            >
              {p >= 0.01 ? fmt(100 * p, 0) : ""}
            </span>
          ))}
        </React.Fragment>
      ))}
    </div>
  );
}

/** Two sides on one measure. */
export function Ratio({ label, home, away, digits = 0 }) {
  const total = (home || 0) + (away || 0) || 1;
  return (
    <div className="an-ratio">
      <b data-best={home > away}>{fmt(home, digits)}</b>
      <div>
        <em>{label}</em>
        <span aria-hidden="true">
          <i style={{ flex: Math.max(0.002, (home || 0) / total) }} />
          <i style={{ flex: Math.max(0.002, (away || 0) / total) }} />
        </span>
      </div>
      <b data-best={away > home}>{fmt(away, digits)}</b>
    </div>
  );
}

/**
 * Points on two axes, crests or faces as marks. points: [{id, x, y, name, tip, tone, mark,
 * href}], tone: me, versus, plus, minus or none. Names are written where they fit.
 */
export function Plane({
  points,
  height,
  label,
  xLabel,
  yLabel,
  onPick,
  bands,
}) {
  const [box, width] = useBoxWidth(640);
  const P = { l: 40, r: 20, t: 14, b: 40 };
  const range = (key) => {
    const v = points.map((p) => p[key]),
      low = Math.min(...v),
      high = Math.max(...v),
      pad = (high - low || 1) * 0.08;
    return [low - pad, high + pad];
  };
  const [xa, xb] = range("x"),
    [ya, yb] = range("y");
  const x = scale(xa, xb, P.l, width - P.r),
    y = scale(ya, yb, height - P.b, P.t);
  const tx = ticks(xa, xb, width < 500 ? 4 : 7),
    ty = ticks(ya, yb, 5);
  const digits = (list) => {
    const step = Math.abs(list[1] - list[0]) || 1;
    return Number.isInteger(step)
      ? 0
      : Math.abs(step * 10 - Math.round(step * 10)) < 1e-6
        ? 1
        : 2;
  };
  // A name goes on the first side where it covers nothing.
  const placed = points.map((p) => {
    const half = p.tone === "me" || p.tone === "versus" ? 18 : 14;
    return [x(p.x) - half, y(p.y) - half, x(p.x) + half, y(p.y) + half];
  });
  const free = (b, own) =>
    b[0] > 0 &&
    b[2] < width &&
    placed.every(
      (o, i) =>
        i === own ||
        o[2] <= b[0] ||
        o[0] >= b[2] ||
        o[3] <= b[1] ||
        o[1] >= b[3],
    );
  const names = new Map();
  points
    .map((p, i) => [p, i])
    .sort(([a], [b]) => (b.tone ? 1 : 0) - (a.tone ? 1 : 0))
    .forEach(([p, i]) => {
      const size = p.name.length * 6.6 + 4,
        X = x(p.x),
        Y = y(p.y);
      for (const [left, b] of [
        [false, [X + 18, Y - 8, X + 18 + size, Y + 8]],
        [true, [X - 18 - size, Y - 8, X - 18, Y + 8]],
      ])
        if (free(b, i)) {
          names.set(p.id, left);
          placed.push(b);
          return;
        }
    });
  return (
    <div className="an-chart an-points" ref={box} style={{ height }}>
      <svg width={width} height={height} role="img" aria-label={label}>
        {bands?.({ x, y, width, height, P })}
        {tx.map((v) => (
          <g key={v}>
            <line
              className="gl"
              x1={x(v)}
              x2={x(v)}
              y1={P.t}
              y2={height - P.b}
            />
            <text x={x(v)} y={height - P.b + 15} textAnchor="middle">
              {fmt(v, digits(tx))}
            </text>
          </g>
        ))}
        {ty.map((v) => (
          <g key={v}>
            <line
              className="gl"
              x1={P.l}
              x2={width - P.r}
              y1={y(v)}
              y2={y(v)}
            />
            <text x={P.l - 8} y={y(v) + 4} textAnchor="end">
              {fmt(v, digits(ty))}
            </text>
          </g>
        ))}
        <text x={width - P.r} y={height - 6} textAnchor="end">
          {xLabel}
        </text>
        <text x={0} y={P.t - 3}>
          {yLabel}
        </text>
      </svg>
      {points.map((p) => (
        <button
          type="button"
          key={p.id}
          data-id={p.id}
          data-tone={p.tone || undefined}
          data-tip={p.tip}
          aria-label={p.tip.replaceAll("\n", ", ")}
          aria-pressed={p.pressed}
          style={{ left: x(p.x), top: y(p.y) }}
          onClick={() => onPick?.(p)}
        >
          {p.mark}
          {names.has(p.id) && (
            <em data-left={names.get(p.id)} aria-hidden="true">
              {p.name}
            </em>
          )}
        </button>
      ))}
    </div>
  );
}
