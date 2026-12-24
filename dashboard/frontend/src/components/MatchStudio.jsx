"use client";
import React, { useMemo, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { activityCell } from "../services/match-summary.js";
import { number } from "../services/format.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Media, Segments } from "./UI.jsx";
import SelectPill from "./SelectPill.jsx";
import { Hint } from "./Hint.jsx";
import Icon from "./Icon.jsx";

const sides = ["home", "away"];
const signed = (v) =>
  Number.isFinite(v) ? (v > 0 ? "+" : "") + number(v, 2) : "—";

export function TeamKey({ match }) {
  return (
    <div className="mx-key">
      {sides.map((side) => (
        <span key={side} data-club={side}>
          {clubLabel(match[side].name)}
        </span>
      ))}
    </div>
  );
}

export function Markings() {
  return (
    <svg
      className="mx-lines"
      viewBox="0 0 105 68"
      fill="none"
      stroke="currentColor"
      strokeWidth=".2"
      aria-hidden="true"
    >
      <path d="M0 0H105V68H0ZM52.5 0v68M0 13.84H16.5v40.32H0M105 13.84H88.5v40.32H105M0 24.84H5.5v18.32H0M105 24.84H99.5v18.32H105" />
      <circle cx="52.5" cy="34" r="9.15" />
    </svg>
  );
}

export function Views({ label, items, children, enabled }) {
  const [view, setView] = useState("visual");
  if (!enabled) return children[1];
  return (
    <div className="mx-views">
      <div className="mx-switch">
        <Segments
          label={label}
          items={[
            ["visual", items[0]],
            ["details", items[1]],
          ]}
          value={view}
          onChange={setView}
        />
      </div>
      {children[view === "visual" ? 0 : 1]}
    </div>
  );
}

const areaName = (i) =>
  String.fromCharCode(65 + Math.floor(i / 8)) + String((i % 8) + 1);
const margin = (cell) => Math.abs(cell.home - cell.away);
function zonePlayers(players) {
  const areas = Array.from({ length: 48 }, () => ({ home: [], away: [] }));
  for (const p of players ?? []) {
    if (!p.player?.id || !sides.includes(p.side)) continue;
    const counts = new Map();
    for (const [x, y, n] of p.cells ?? []) {
      if (
        !Number.isInteger(x) ||
        x < 0 ||
        x >= 16 ||
        !Number.isInteger(y) ||
        y < 0 ||
        y >= 12 ||
        !Number.isFinite(n) ||
        n <= 0
      )
        continue;
      const key = activityCell(x, y, p.side);
      counts.set(key, (counts.get(key) ?? 0) + n);
    }
    for (const [index, n] of counts)
      areas[index][p.side].push({ ...p.player, n });
  }
  for (const a of areas)
    for (const side of sides) a[side].sort((a, b) => b.n - a.n);
  return areas;
}

export function ActivityMap({ heat, activity, match, images, onPlayer }) {
  const { td } = useI18n();
  const [pick, setPick] = useState(null);
  const related = useMemo(() => zonePlayers(heat.players), [heat.players]);
  const max = Math.max(...activity.map(margin));
  const index = pick ?? activity.findIndex((c) => margin(c) === max);
  const cell = activity[index];
  const total = cell.home + cell.away;
  return (
    <div className="mx-studio mx-zones">
      <section>
        <header>
          <h2>
            {td("match.mx.difference")}{" "}
            <Hint
              text={td("match.review.areas")}
              label={td("match.zonesTitle")}
            />
          </h2>
          <TeamKey match={match} />
        </header>
        <div className="mx-field mx-cells">
          {activity.map((c, i) => {
            const gap = margin(c);
            const title = `${areaName(i)} · ${match.home.name} ${c.home} · ${match.away.name} ${c.away}`;
            return (
              <button
                type="button"
                key={i}
                data-cell={i}
                aria-label={title}
                title={title}
                aria-pressed={i === index}
                data-club={c.home > c.away ? "home" : "away"}
                style={{ "--shade": `${max ? (72 * gap) / max : 0}%` }}
                onClick={() => setPick(i)}
              >
                {gap ? "+" + gap : c.home ? "=" : "·"}
              </button>
            );
          })}
          <Markings />
        </div>
        <div className="mx-caption">
          <span>{clubLabel(match.home.name)} →</span>
          <span>← {clubLabel(match.away.name)}</span>
        </div>
      </section>
      <aside aria-live="polite">
        <header>
          <h2>{td("match.actionsLabel")}</h2>
          <SelectPill
            label={td("match.zonesTitle")}
            value={index}
            onChange={setPick}
            options={activity.map((_, i) => ({
              label: td("match.mx.zone", { area: areaName(i) }),
              value: i,
            }))}
          />
        </header>
        <div className="mx-cell-totals">
          {sides.map((side) => (
            <div key={side} data-club={side}>
              <span>{clubLabel(match[side].name)}</span>
              <b>{number(cell[side])}</b>
            </div>
          ))}
        </div>
        <div className="mx-split">
          {total > 0 &&
            sides.map((side) => (
              <i key={side} data-club={side} style={{ flex: cell[side] }} />
            ))}
        </div>
        {sides.map((side) => {
          const players = related[index][side];
          return (
            <div className="mx-leaders" key={side}>
              <h3 data-club={side}>{clubLabel(match[side].name)}</h3>
              {!players.length ||
              players.reduce((n, p) => n + p.n, 0) > cell[side] ? (
                <span>—</span>
              ) : (
                players.slice(0, 4).map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    onClick={() => onPlayer(p.id)}
                  >
                    <Media
                      kind="player"
                      name={p.name}
                      url={images.get(p.id)}
                      className="player-avatar"
                      size={26}
                    />
                    <span>{p.name}</span>
                    <b>{number(p.n)}</b>
                    <Icon name="external" />
                  </button>
                ))
              )}
            </div>
          );
        })}
      </aside>
    </div>
  );
}

// Keep plotted points at their measured values. The selector also reaches
// overlapping players and provides a stable keyboard target on small screens.
export function impactPoints(contributors, match) {
  return (contributors ?? [])
    .flatMap((row) => {
      const v = row.possession_value;
      const side = sides.find((s) => match[s].id === row.team_id);
      if (
        !side ||
        !row.player?.id ||
        !Number.isFinite(v?.vaep_total) ||
        !Number.isFinite(v.xt_total)
      )
        return [];
      return [
        {
          id: row.player.id,
          name: row.player.name,
          side,
          minutes: row.minutes_played,
          xt: v.xt_total,
          value: v.vaep_total,
          attack: v.vaep_offensive,
          defence: v.vaep_defensive,
        },
      ];
    })
    .sort((a, b) => b.xt - a.xt);
}

function scale(points, key, steps) {
  const series = points.map((p) => p[key]);
  const lo = Math.min(0, ...series),
    hi = Math.max(0, ...series);
  const raw = (hi - lo || 1) / steps;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((v) => v * power >= raw) * power;
  const left = Math.floor(lo / step),
    right = Math.max(left + 1, Math.ceil(hi / step));
  return {
    ticks: Array.from(
      { length: right - left + 1 },
      (_, i) => (i + left) * step,
    ),
    pct: (n) => (n / step - left) / (right - left),
    digits: step < 0.01 ? 3 : step < 0.1 || step === 0.25 ? 2 : 1,
  };
}

function Scatter({ points, chosen, select }) {
  const X = scale(points, "xt", 6),
    Y = scale(points, "value", 5);
  const x = (v) => 66 + X.pct(v) * 544,
    y = (v) => 392 - Y.pct(v) * 343;
  const placed = [];
  const labels = new Map();
  for (const p of new Set([
    chosen,
    ...points.slice(0, 2),
    ...[...points].sort((a, b) => b.value - a.value).slice(0, 4),
  ])) {
    const label = p.name.split(" ").at(-1);
    const half = label.length * 5 + 5,
      cx = Math.min(639 - half, Math.max(half + 10, x(p.xt)));
    for (const offset of [-19, 31, -41, 53]) {
      const cy = y(p.value) + offset;
      if (
        cy < 24 ||
        cy > 405 ||
        placed.some(
          (q) =>
            Math.abs(cx - q.cx) < q.half + half && Math.abs(cy - q.cy) < 23,
        )
      )
        continue;
      if (
        points.some(
          (q) =>
            Math.abs(cx - x(q.xt)) < half + 9 &&
            Math.abs(cy - 6 - y(q.value)) < 16,
        )
      )
        continue;
      placed.push({ cx, cy, half });
      labels.set(p.id, { label, cx, cy });
      break;
    }
  }
  return (
    <svg
      viewBox="0 0 660 438"
      className="mx-plot"
      role="group"
      aria-label="xT · VAEP"
    >
      <text x="66" y="18">
        VAEP ↑
      </text>
      <text x="619" y="18" textAnchor="end">
        xT →
      </text>
      {X.ticks.map((v, i) => (
        <g key={i}>
          <line x1={x(v)} x2={x(v)} y1="39" y2="400" data-zero={v === 0} />
          <text x={x(v)} y="422" textAnchor="middle">
            {number(v, X.digits)}
          </text>
        </g>
      ))}
      {Y.ticks.map((v, i) => (
        <g key={i}>
          <line x1="58" x2="619" y1={y(v)} y2={y(v)} data-zero={v === 0} />
          <text x="48" y={y(v) + 4} textAnchor="end">
            {number(v, Y.digits)}
          </text>
        </g>
      ))}
      {points.map((p) => {
        const title = `${p.name} · xT ${signed(p.xt)} · VAEP ${signed(p.value)}`;
        return (
          <g
            role="button"
            tabIndex={0}
            key={p.id}
            data-point={p.id}
            data-club={p.side}
            aria-pressed={p === chosen}
            aria-label={title}
            onClick={() => select(p.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                select(p.id);
              }
            }}
          >
            <title>{title}</title>
            <circle cx={x(p.xt)} cy={y(p.value)} r="8" />
          </g>
        );
      })}
      <circle
        cx={x(chosen.xt)}
        cy={y(chosen.value)}
        r="12"
        className="mx-ring"
      />
      {[...labels].map(([id, q]) => (
        <text key={id} x={q.cx} y={q.cy} textAnchor="middle" className="mx-tag">
          {q.label}
        </text>
      ))}
    </svg>
  );
}

export function ImpactPlot({ points, match, images, onPlayer }) {
  const { td } = useI18n();
  const [id, select] = useState(null);
  const p = points.find((q) => q.id === id) ?? points[0];
  const rank = (k) => 1 + points.filter((q) => q[k] > p[k]).length;
  return (
    <div className="mx-studio mx-impact">
      <section>
        <header>
          <h2>{td("match.mx.value")}</h2>
          <TeamKey match={match} />
        </header>
        <Scatter points={points} chosen={p} select={select} />
      </section>
      <aside>
        <header>
          <h2>{td("match.mx.individual")}</h2>
          <SelectPill
            label={td("match.mx.individual")}
            value={p.id}
            onChange={select}
            options={points.map((q) => ({ label: q.name, value: q.id }))}
          />
        </header>
        <div aria-live="polite">
          <button
            type="button"
            className="mx-person"
            onClick={() => onPlayer(p.id)}
            data-club={p.side}
          >
            <Media
              name={p.name}
              url={images.get(p.id)}
              kind="player"
              size={46}
              className="player-avatar"
            />
            <span>
              <b>{p.name}</b>
              <small>
                {clubLabel(match[p.side].name)}{" "}
                {Number.isFinite(p.minutes) && `· ${p.minutes}′`}
              </small>
            </span>
            <Icon name="external" />
          </button>
          {["xt", "value"].map((k) => (
            <div key={k} className="mx-rank">
              <h3>
                {k === "xt"
                  ? td("match.mx.threat")
                  : td("match.mx.actionValue")}
              </h3>
              <div className="mx-row">
                <span>
                  {td("match.mx.rank")} {rank(k)} / {points.length}
                </span>
                <b>{signed(p[k])}</b>
              </div>
            </div>
          ))}
          {["attack", "defence"].map((k) => {
            const max =
              Math.max(...points.map((q) => Math.abs(q[k] ?? 0))) || 1;
            const width = (Math.abs(p[k] ?? 0) * 50) / max;
            return (
              <div className="mx-row" key={k} data-club={p.side}>
                <span>
                  {td(
                    k === "attack"
                      ? "match.stat.vaepOff"
                      : "match.stat.vaepDef",
                  )}
                </span>
                <div className="mx-signed">
                  <i
                    style={{
                      left: `${p[k] < 0 ? 50 - width : 50}%`,
                      width: `${width}%`,
                    }}
                  />
                </div>
                <b>{signed(p[k])}</b>
              </div>
            );
          })}
        </div>
        <div className="mx-leaders">
          <h3>{td("match.mx.threat")}</h3>
          {points.slice(0, 9).map((q) => (
            <button
              type="button"
              key={q.id}
              data-club={q.side}
              aria-pressed={q === p}
              onClick={() => select(q.id)}
            >
              <Media
                kind="player"
                name={q.name}
                url={images.get(q.id)}
                className="player-avatar"
                size={26}
              />
              <span>{q.name}</span>
              <b>{signed(q.xt)}</b>
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}
