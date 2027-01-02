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
                    <Media kind="player" name={p.name} url={images.get(p.id)} />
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
