"use client";
// « Qui est devant ? »: whether the gap between two players is real, measure by measure. The
// figures come from services/true-level.js; failure modes: docs/FAILURE_MODES_RELIABILITY.md.
import React, { useMemo, useState } from "react";
import { useTools } from "../i18n/tools.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  ahead,
  belief,
  LEVELS,
  sampleOfTotals,
  toSettle,
} from "../services/true-level.js";
import { digitsOf, nameOf, SHOWN } from "./PlayerTruth.jsx";
import { ToolFailed } from "./ToolView.jsx";
import {
  Analysis,
  Block,
  Chart,
  Face,
  fmt,
  path,
  percent,
  scale,
  ticks,
} from "./analysis-kit.jsx";
import { truthStyles } from "./truth-styles.js";

const SETTLED = 0.9;
const last = (name) => name.split(" ").slice(-1)[0];

function Bells({ row, names }) {
  const { tl } = useTools();
  const { key, a, b } = row,
    digits = digitsOf(key);
  const from = Math.max(0, Math.min(a.value - 3 * a.sd, b.value - 3 * b.sd)),
    to = Math.max(a.value + 3 * a.sd, b.value + 3 * b.sd),
    law = (p, v) => Math.exp(-((v - p.value) ** 2) / (2 * p.sd ** 2)) / p.sd,
    top = Math.max(1 / a.sd, 1 / b.sd);
  return (
    <Chart height={210} fill label={tl("duel.bells")}>
      {(w, h) => {
        const x = scale(from, to, 0, w),
          y = scale(0, top, h - 30, 34);
        const hill = (p) => {
          const line = Array.from({ length: 81 }, (_, i) => {
            const v = from + ((to - from) * i) / 80;
            return [x(v), y(law(p, v))];
          });
          return `${path(line)}L${w} ${h - 30}L0 ${h - 30}Z`;
        };
        return (
          <>
            {[
              [a, "var(--an-a)"],
              [b, "var(--an-b)"],
            ].map(([p, color], i) => (
              <g key={i}>
                <path
                  d={hill(p)}
                  fill={color}
                  fillOpacity=".22"
                  stroke={color}
                  strokeWidth="2"
                />
                <line
                  x1={x(p.value)}
                  x2={x(p.value)}
                  y1={y(1 / p.sd)}
                  y2={h - 30}
                  stroke={color}
                  strokeDasharray="3 3"
                />
                <text
                  data-strong=""
                  x={Math.max(30, Math.min(w - 30, x(p.value)))}
                  y={i ? 26 : 12}
                  textAnchor="middle"
                  style={{ fill: color }}
                >
                  {names[i]} {fmt(p.value, digits)}
                </text>
              </g>
            ))}
            <line className="zr" x1="0" x2={w} y1={h - 30} y2={h - 30} />
            {ticks(from, to, w < 420 ? 4 : 6).map((v) => (
              <text key={v} x={x(v)} y={h - 12} textAnchor="middle">
                {fmt(v, Number.isInteger(v) ? 0 : 1)}
              </text>
            ))}
          </>
        );
      }}
    </Chart>
  );
}

export default function DuelTruth({ samples }) {
  const { t } = useI18n();
  const { tl, ready, failed, retry } = useTools();
  const [one, two] = samples,
    roles = samples.map((s) => s.profile.role?.group),
    names = [last(one.name), last(two.name)];
  const rows = useMemo(
    () =>
      roles.every((r) => LEVELS.goals[r])
        ? SHOWN.flatMap((key) => {
            const [sa, sb] = samples.map((s) =>
              sampleOfTotals(key, s.profile.stats),
            );
            if (!sa.exposure || !sb.exposure) return [];
            const a = belief(key, roles[0], sa),
              b = belief(key, roles[1], sb),
              chance = Math.max(0.0001, Math.min(0.9999, ahead(key, a, b)));
            return [{ key, a, b, chance, sure: Math.max(chance, 1 - chance) }];
          }).sort((x, y) => y.sure - x.sure)
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [samples],
  );
  const [asked, setAsked] = useState(null);
  if (failed) return <ToolFailed onRetry={retry} />;
  if (!ready || !rows.length) return null;
  // The closest call among the settled ones says more than the plainest.
  const row =
      rows.find((r) => r.key === asked) ||
      rows.findLast((r) => r.sure >= SETTLED) ||
      rows[0],
    won = (side) =>
      rows.filter((r) => (side ? 1 - r.chance : r.chance) >= SETTLED).length,
    open = rows.length - won(0) - won(1),
    leader = row.chance >= 0.5 ? 0 : 1,
    wait = toSettle(row.key, roles[0], roles[1], row.a, row.b);
  return (
    <Analysis data-duel-truth="">
      <style href="vega-truth" precedence="match-summary">
        {truthStyles}
      </style>
      <Block id="duel-truth" title={tl("duel.title")}>
        <div className="tool-score">
          <span className="an-id">
            <Face name={one.name} url={one.imageUrl} />
            <b className="an-a">{won(0)}</b>
            <span>{names[0]}</span>
          </span>
          <span>
            <b>{open}</b>
            <span>{tl("duel.open")}</span>
          </span>
          <span className="an-id">
            <span>{names[1]}</span>
            <b className="an-b">{won(1)}</b>
            <Face name={two.name} url={two.imageUrl} />
          </span>
        </div>
        <div className="an-grid">
          <div className="an-rows tool-duel">
            {rows.map((r) => {
              const side = r.chance >= 0.5 ? 0 : 1,
                digits = digitsOf(r.key);
              return (
                <button
                  type="button"
                  className="an-row"
                  key={r.key}
                  data-stat={r.key}
                  data-settled={r.sure >= SETTLED}
                  aria-pressed={r === row}
                  aria-label={tl("duel.row", {
                    stat: nameOf(r.key, t),
                    player: names[side],
                    chance: percent(r.sure),
                  })}
                  onClick={() => setAsked(r.key)}
                >
                  <output>{fmt(r.a.value, digits)}</output>
                  <span>
                    <strong className="an-cut">{nameOf(r.key, t)}</strong>
                    <span className="an-axis">
                      <u style={{ left: "50%" }} />
                      <i
                        data-side={side ? "b" : "a"}
                        style={{
                          left: `${side ? 50 : 100 * (1 - r.chance)}%`,
                          width: `${100 * (r.sure - 0.5)}%`,
                        }}
                      />
                    </span>
                  </span>
                  <output>{fmt(r.b.value, digits)}</output>
                </button>
              );
            })}
          </div>
          <div className="an-side">
            <div className="an-big">
              <b>{percent(row.sure)}</b>
              <span>
                {tl("duel.chance", {
                  player: names[leader],
                  stat: nameOf(row.key, t),
                })}
              </span>
            </div>
            <Bells row={row} names={names} />
            <p className="an-card">
              {wait === 0
                ? tl("duel.settled")
                : Number.isFinite(wait)
                  ? tl("duel.wait", { count: wait })
                  : tl("duel.never")}
            </p>
            <p className="an-note">{tl("duel.note")}</p>
          </div>
        </div>
      </Block>
    </Analysis>
  );
}
