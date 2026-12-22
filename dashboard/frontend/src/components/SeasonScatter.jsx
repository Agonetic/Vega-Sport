"use client";
import React, { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal } from "../i18n/engine.js";
import { rankIn } from "../services/season-board.js";
import { LEAGUE_STATS } from "../hooks/useLeagueStats.js";
import { Empty, Skeleton } from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import SelectPill from "./SelectPill.jsx";
import { Crest, fmt } from "./season-board-format.jsx";

const finite = Number.isFinite;
const usable = (teams) =>
  Object.keys(LEAGUE_STATS).filter(
    (key) => teams.filter((r) => finite(r[key])).length > 1,
  );
function resolve(teams, axes) {
  const keys = usable(teams);
  const x = keys.includes(axes.x) ? axes.x : keys[0];
  const y =
    keys.includes(axes.y) && axes.y !== x ? axes.y : keys.find((k) => k !== x);
  return { keys, x, y };
}

export function ScatterAxes({ teams, axes, onChange }) {
  const { td } = useI18n();
  const { keys, x, y } = resolve(teams, axes);
  if (!y) return null;
  const picker = (axis, value, other) => (
    <SelectPill
      className={"sb-axis-" + axis}
      label={td(axis === "x" ? "league.axisX" : "league.axisY")}
      display={axis.toUpperCase() + " · " + td(LEAGUE_STATS[value].label)}
      value={value}
      options={keys.map((key) => ({
        value: key,
        label: td(LEAGUE_STATS[key].label),
        disabled: key === other,
      }))}
      onChange={(key) => onChange({ x, y, [axis]: key })}
    />
  );
  return (
    <>
      {picker("x", x, y)}
      {picker("y", y, x)}
    </>
  );
}

function scaleOf(teams, key) {
  const values = teams.map((r) => r[key]);
  const low = Math.min(...values),
    high = Math.max(...values),
    margin = (high - low || 1) * 0.09,
    span = high - low + 2 * margin;
  const at = (n) => {
    const share = (n - low + margin) / span;
    return 100 * (LEAGUE_STATS[key].lower ? 1 - share : share);
  };
  const raw = span / 6,
    unit = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 2.5, 5, 10].map((n) => n * unit).find((n) => n >= raw);
  const ticks = [];
  for (let n = Math.ceil((low - margin) / step); n * step <= high + margin; n++)
    ticks.push(n * step);
  return {
    at,
    ticks,
    digits: Number.isInteger(step) ? 0 : step < 0.1 || step === 0.25 ? 2 : 1,
    mean: values.reduce((a, b) => a + b, 0) / values.length,
  };
}

export default function SeasonScatter({ stats, axes, club, versus, pick }) {
  const { t, td, lang } = useI18n();
  const field = useRef(null);
  const [size, setSize] = useState(null);
  const { x, y } = resolve(stats.teams, axes);
  const teams = stats.teams.filter((r) => finite(r[x]) && finite(r[y]));
  const ready = Boolean(y && teams.length > 1);
  useLayoutEffect(() => {
    if (!ready || !field.current) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(field.current);
    return () => observer.disconnect();
  }, [ready]);
  if (!ready)
    return stats.loading ? (
      <Skeleton label={t("ui.loading")} lines={8} />
    ) : (
      <Empty>{td("chart.scatterUnavailable")}</Empty>
    );
  const X = scaleOf(teams, x),
    Y = scaleOf(teams, y);
  const title = (key) =>
    td(LEAGUE_STATS[key].label) +
    (LEAGUE_STATS[key].lower ? ", " + td("league.inverted") : "");
  const print = (n, key) =>
    fmt(n, LEAGUE_STATS[key].digits) + (LEAGUE_STATS[key].unit || "");
  const means = {
    x: td("league.average") + " " + print(X.mean, x),
    y: td("league.average") + " " + print(Y.mean, y),
  };
  const describe = (r, key) =>
    `${td(LEAGUE_STATS[key].label)} : ${print(r[key], key)} · ${formatOrdinal(
      rankIn(
        teams.map((c) => c[key]),
        r[key],
        LEAGUE_STATS[key].lower,
      ),
      lang,
    )}`;
  // Name each club under its crest where the name covers no other mark. Its
  // tooltip and accessible name always give it.
  const marks = teams.map((r) => ({
    left: ((size?.width || 0) * X.at(r[x])) / 100,
    top: ((size?.height || 0) * (100 - Y.at(r[y]))) / 100,
  }));
  const taken = marks.map((m) => [
    m.left - 16,
    m.top - 16,
    m.left + 16,
    m.top + 16,
  ]);
  if (size) {
    const left = (size.width * X.at(X.mean)) / 100,
      top = (size.height * (100 - Y.at(Y.mean))) / 100;
    taken.push(
      [left, 0, left + 10 + means.x.length * 5.6, 18],
      [size.width - 8 - means.y.length * 5.6, top, size.width, top + 18],
    );
  }
  const named = teams.map((r, i) => {
    if (!size) return false;
    const half = clubLabel(r.name).length * 3.1;
    const { left, top } = marks[i];
    const box = [left - half, top + 18, left + half, top + 31];
    const clash =
      box[0] < 0 ||
      box[2] > size.width ||
      box[3] > size.height ||
      taken.some(
        (o, k) =>
          k !== i &&
          o[0] < box[2] &&
          o[2] > box[0] &&
          o[1] < box[3] &&
          o[3] > box[1],
      );
    if (!clash) taken.push(box);
    return !clash;
  });
  return (
    <div
      className="sb-cloud"
      data-x={x}
      data-y={y}
      role="group"
      aria-label={title(x) + " × " + title(y)}
    >
      <b style={{ left: 0, top: 4 }}>↑ {title(y)}</b>
      <b style={{ right: 6, bottom: 0 }}>{title(x)} →</b>
      <div className="sb-field" ref={field}>
        {X.ticks.map((n) => (
          <React.Fragment key={"x" + n}>
            <u style={{ left: X.at(n) + "%", top: 0, bottom: 0, width: 1 }} />
            <span
              style={{
                left: X.at(n) + "%",
                top: "calc(100% + 5px)",
                transform: "translateX(-50%)",
              }}
            >
              {fmt(n, X.digits)}
            </span>
          </React.Fragment>
        ))}
        {Y.ticks.map((n) => (
          <React.Fragment key={"y" + n}>
            <u
              style={{ bottom: Y.at(n) + "%", left: 0, right: 0, height: 1 }}
            />
            <span
              style={{
                bottom: Y.at(n) + "%",
                right: "calc(100% + 7px)",
                transform: "translateY(50%)",
              }}
            >
              {fmt(n, Y.digits)}
            </span>
          </React.Fragment>
        ))}
        <em data-axis="x" style={{ left: X.at(X.mean) + "%" }}>
          {means.x}
        </em>
        <em data-axis="y" style={{ top: 100 - Y.at(Y.mean) + "%" }}>
          {means.y}
        </em>
        {teams.map((r, i) => {
          const lines = [clubLabel(r.name), describe(r, x), describe(r, y)];
          return (
            <button
              key={r.id}
              type="button"
              className="sb-dot"
              data-id={r.id}
              data-versus={r.id === versus}
              aria-pressed={r.id === club}
              aria-label={lines.join(" · ")}
              data-tip={lines.join("\n")}
              style={{ left: X.at(r[x]) + "%", top: 100 - Y.at(r[y]) + "%" }}
              onClick={(e) => pick(r.id, e.currentTarget)}
            >
              <Crest club={r} />
              {named[i] && <small>{clubLabel(r.name)}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
