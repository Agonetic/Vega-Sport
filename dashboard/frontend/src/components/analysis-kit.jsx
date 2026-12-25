"use client";
// The pieces every « Analyse » view is made of. The page keeps its own header and tabs.
import React, { useId } from "react";
import { scoreGrid } from "../../../shared/inplay.js";
import { fmt, percent, signed } from "../services/format.js";
import useBoxWidth from "../hooks/useBoxWidth.js";
import { Media } from "./UI.jsx";
import TipArea from "./SeasonTip.jsx";
import { analysisStyles } from "./analysis-styles.js";

export { fmt, percent, signed };
export const path = (points) =>
  points
    .map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join("");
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

/**
 * An SVG drawn at its real width, so its text keeps its size. children(width, height). With `fill`,
 * `height` is the least it takes: it grows down to the end of the block beside it.
 */
export function Chart({
  height: least,
  fill,
  label,
  children,
  over,
  className = "",
}) {
  const [box, width, room] = useBoxWidth(640);
  const height = fill ? Math.max(least, room) : least;
  return (
    <div
      className={`an-chart ${className}`}
      ref={box}
      data-fill={fill ? "" : undefined}
      style={fill && { minHeight: least }}
    >
      <svg width={width} height={height} role="img" aria-label={label}>
        {children(width, height)}
      </svg>
      {over?.(width, height)}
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
