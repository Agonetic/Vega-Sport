"use client";
import React, { useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { Hint } from "./Hint.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { number } from "../services/format.js";
import {
  sides,
  clock,
  bySide,
  windowStats,
  pitchCells,
  pressStats,
  linkPlayers,
  minuteMark,
  minutesPlayed,
  sum,
} from "../services/match-lens.js";
import { Markings, TeamKey } from "./MatchStudio.jsx";
import { Teams, Route } from "./MatchPhases.jsx";

const fmt = (n, d = 0) => (Number.isFinite(n) ? number(n, d) : "—");
const vk = (k) => "match.vx." + k;
export function periodLabel(td, match, mode) {
  const team = sides.includes(mode) ? clubLabel(match[mode].name) : null;
  return td(vk(team ? "lead" : mode === "all" ? "full" : mode), { team });
}
export function LensTools({
  layers,
  layer,
  onLayer,
  lens,
  range,
  onRange,
  match,
}) {
  const { td } = useI18n();
  const { lo, hi, mode } = range;
  if (!lens && !layers.length) return null;
  return (
    <div className="vx-tools vx-head">
      <div className="vx-modes">
        {layers.map((k) => (
          <button
            type="button"
            key={k}
            data-layer={k}
            aria-pressed={layer === k}
            onClick={() => onLayer(k)}
          >
            {td(vk(k))}
          </button>
        ))}
      </div>
      {lens && (
        <div className="vx-clock">
          <select
            aria-label={td(vk("period"))}
            value={mode}
            onChange={(e) => onRange({ ...range, mode: e.target.value })}
          >
            {["all", "first", "second", "draw", "home", "away", "custom"].map(
              (k) => (
                <option key={k} value={k}>
                  {periodLabel(td, match, k)}
                </option>
              ),
            )}
          </select>
          {mode === "custom" && (
            <div className="vx-range">
              <output>{lo}′</output>
              <div
                style={{
                  "--lo": (lo / lens.length) * 100 + "%",
                  "--hi": (hi / lens.length) * 100 + "%",
                }}
              >
                {[
                  ["start", lo, (v) => ({ lo: Math.min(hi - 1, v) })],
                  ["end", hi, (v) => ({ hi: Math.max(lo + 1, v) })],
                ].map(([name, value, moved]) => (
                  <input
                    key={name}
                    aria-label={td(vk(name))}
                    type="range"
                    min="0"
                    max={lens.length}
                    value={value}
                    onChange={(e) =>
                      onRange({ ...range, ...moved(+e.target.value) })
                    }
                  />
                ))}
              </div>
              <output>{hi}′</output>
            </div>
          )}
          {mode !== "all" && (
            <button
              type="button"
              aria-label={td(vk("full"))}
              onClick={() => onRange({ ...range, mode: "all" })}
            >
              ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Pairs({ match, title, figures, help }) {
  const { td } = useI18n();
  return (
    <section className="vx-pairs">
      <header>
        <h3>
          {td(vk(title))}{" "}
          {help && <Hint label={td(vk(title))} text={td(vk(help))} />}
        </h3>
        <TeamKey match={match} />
      </header>
      {figures.map(([k, a, b, d, unit]) => (
        <div key={k}>
          <b>
            {fmt(a, d)}
            {unit && Number.isFinite(a) ? unit : ""}
          </b>
          <span>{td(vk(k))}</span>
          <b>
            {fmt(b, d)}
            {unit && Number.isFinite(b) ? unit : ""}
          </b>
        </div>
      ))}
    </section>
  );
}

export function PressResults({ match, view }) {
  const pair = sides.map((s) => pressStats(view, s));
  return (
    <div data-press-xg="">
      <Pairs
        {...{ match }}
        title="high"
        help="pressHelp"
        figures={[
          ["regains", ...pair.map((p) => p.high)],
          ["follow", ...pair.map((p) => p.finished)],
          ["after", ...pair.map((p) => (view.completeXg ? p.xg : null)), 2],
          ["quick", ...pair.map((p) => p.rate), 1, "%"],
        ]}
      />
    </div>
  );
}

export function NetworkValue({ nets, match }) {
  const { td } = useI18n();
  return (
    <div className="vx-links">
      <header>
        <h3>
          {td(vk("links"))} <Hint label="xT" text={td(vk("linkHelp"))} />
        </h3>
      </header>
      <div>
        {nets.map((n) => (
          <table
            className="vx-table"
            key={n.team.id}
            data-club={match.home.id === n.team.id ? "home" : "away"}
          >
            <thead>
              <tr>
                <th>
                  <i />
                  {clubLabel(n.team.name)}
                </th>
                <th>{td("match.passes")}</th>
                <th>≥10 m</th>
                <th>+xT</th>
              </tr>
            </thead>
            <tbody>
              {n.edges.slice(0, 5).map((e) => (
                <tr key={e.from.id + e.to.id}>
                  <td>
                    {e.from.name} → {e.to.name}
                  </td>
                  <td>{e.passes}</td>
                  <td>{e.progress}</td>
                  <td>{fmt(e.xt, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </div>
  );
}

export function ThreatField({ view, match, danger }) {
  const { td } = useI18n();
  const [picked, select] = useState(null);
  const cells = pitchCells(view, danger);
  const gap = (c) => Math.abs(c.home - c.away),
    max = Math.max(...cells.map(gap));
  const index = picked ?? cells.findIndex((c) => gap(c) === max);
  const values = sides.map((side) => windowStats(bySide(view.actions, side)));
  const digits = danger ? 3 : 0;
  return (
    <div className="mx-studio">
      <section>
        <header>
          <h2>
            {td(vk(danger ? "danger" : "events"))}{" "}
            <Hint label="xT" text={td(vk("xtHelp"))} />
          </h2>
          <TeamKey match={match} />
        </header>
        <div className="mx-cells mx-field vx-grid">
          {cells.map((c, i) => (
            <button
              type="button"
              key={i}
              style={{ "--shade": (max ? (gap(c) * 72) / max : 0) + "%" }}
              data-club={c.home > c.away ? "home" : "away"}
              title={fmt(c.home, digits) + " / " + fmt(c.away, digits)}
              aria-pressed={i === index}
              onClick={() => select(i)}
            >
              {gap(c) ? fmt(gap(c), digits) : "·"}
            </button>
          ))}
          <Markings />
        </div>
        <div className="mx-caption">
          <span>{clubLabel(match.home.name)} →</span>
          <span>← {clubLabel(match.away.name)}</span>
        </div>
      </section>
      <aside>
        <Pairs
          match={match}
          title="territory"
          figures={[
            [
              danger ? "zoneXt" : "zoneActions",
              cells[index].home,
              cells[index].away,
              digits,
            ],
            ...["xt", "entries", "passes", "tilt", "count", "xg"].map((k) => [
              k,
              ...values.map((v) =>
                k === "xg" && !view.completeXg
                  ? null
                  : v[k === "count" ? "shots" : k],
              ),
              ["xt", "xg"].includes(k) ? 2 : 0,
            ]),
          ]}
        />
      </aside>
    </div>
  );
}

export function PlayerValue({ view, match, contributors }) {
  const { td } = useI18n();
  const [team, setTeam] = useState("home");
  const [who, pick] = useState("");
  const events = bySide(view.actions, team);
  const roster =
    contributors?.filter((p) => p.team_id === match[team].id) ?? [];
  const people = linkPlayers(
    events,
    roster.map((p) => p.player).filter(Boolean),
  );
  const choices = [...new Set(events.map((e) => e.name).filter(Boolean))]
    .map((name) => {
      const actions = events.filter((e) => e.name === name);
      const stats = windowStats(actions);
      const native = roster.find(
        (r) => r.player?.id === people.get(name)?.id,
      )?.possession_value;
      return { name, actions, stats, native };
    })
    .sort((a, b) => b.stats.xt - a.stats.xt);
  const player = choices.find((p) => p.name === who) ?? choices[0];
  const val = player?.stats;
  return (
    <div className="vx-value mx-studio">
      <section>
        <header>
          <h2>
            {td(vk("contributions"))}{" "}
            <Hint label="xT" text={td(vk("xtHelp"))} />
          </h2>
          <Teams {...{ match, team, setTeam }} />
        </header>
        <div className="vx-scroll">
          <table className="vx-table">
            <thead>
              <tr>
                <th>{td("match.mx.individual")}</th>
                <th>+xT</th>
                <th>{td(vk("lost"))}</th>
                <th>VAEP¹ / {td(vk("poss"))}</th>
              </tr>
            </thead>
            <tbody>
              {choices.map((p) => (
                <tr
                  key={p.name}
                  data-active={p === player}
                  onClick={() => pick(p.name)}
                >
                  <td>
                    <button type="button" aria-pressed={p === player}>
                      {p.name}
                    </button>
                  </td>
                  <td>{fmt(p.stats.xt, 3)}</td>
                  <td>{fmt(p.stats.lost, 3)}</td>
                  <td>
                    {p.stats.value == null
                      ? "—"
                      : fmt(p.stats.value / p.stats.possessions, 3)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {player && (
        <aside data-club={team}>
          <header>
            <h2>{player.name}</h2>
            <span>
              {val.possessions} {td(vk("poss"))}
            </span>
          </header>
          {view.mode === "all" && player.native && (
            <div className="vx-native">
              VAEP <b>{fmt(player.native.vaep_total, 2)}</b> ·{" "}
              {td("match.stat.vaepOff")} {fmt(player.native.vaep_offensive, 2)}{" "}
              · {td("match.stat.vaepDef")}{" "}
              {fmt(player.native.vaep_defensive, 2)}
            </div>
          )}
          <table className="vx-table">
            <thead>
              <tr>
                <th>{td("match.actionsLabel")}</th>
                <th>n</th>
                <th>+xT</th>
                <th>
                  VAEP¹ <Hint label="VAEP" text={td(vk("vaepHelp"))} />
                </th>
              </tr>
            </thead>
            <tbody>
              {[
                ["progress", (e) => e.progress],
                ["otherPass", (e) => e.pass && !e.progress && !e.restart],
                ["dead", (e) => e.pass && e.restart],
                ["duel", (e) => e.kind === "loss" || e.kind === "dribble"],
                ["count", (e) => !!e.shot],
                [
                  "def",
                  (e) =>
                    !e.shot &&
                    !e.pass &&
                    e.kind !== "loss" &&
                    e.kind !== "dribble",
                ],
              ].map(([k, keep]) => {
                const set = player.actions.filter(keep),
                  v = windowStats(set);
                return (
                  <tr key={k}>
                    <td>{td(vk(k))}</td>
                    <td>{set.length}</td>
                    <td>{set.some((e) => e.moved) ? fmt(v.xt, 3) : "—"}</td>
                    <td>{fmt(v.value, 3)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="vx-key">¹ {td(vk("estimate"))}</div>
          <h3>{td(vk("costly"))}</h3>
          {player.actions
            .filter((e) => e.lost > 0)
            .sort((a, b) => b.lost - a.lost)
            .slice(0, 3)
            .map((e) => (
              <div className="vx-loss" key={e.seq}>
                <span>
                  {clock(e)} ·{" "}
                  {td(e.pass ? "match.mx.missed" : "match.mx.loss")}
                </span>
                <b>−{fmt(e.lost, 3)} xT</b>
              </div>
            ))}
        </aside>
      )}
    </div>
  );
}

export function NoShot({ view, match }) {
  const { td } = useI18n();
  const [team, setTeam] = useState("all");
  const [seq, select] = useState(null);
  const items = view.attacks
    .filter(
      (a) =>
        a.dangerous && !a.shots.length && (team === "all" || a.side === team),
    )
    .sort((a, b) => b.xt - a.xt);
  const active = items.find((a) => a.start.seq === seq) ?? items[0];
  return (
    <div className="mx-sequences">
      <div className="mx-toolbar">
        <Teams {...{ match, team, setTeam }} both />
        <span>
          {items.length} · {td(vk("noShot"))}{" "}
          <Hint label="xT" text={td(vk("attackHelp"))} />
        </span>
      </div>
      <div className="vx-attacks">
        {items.map((a) => (
          <button
            key={a.start.seq}
            data-attack={a.start.seq}
            type="button"
            data-club={a.side}
            aria-pressed={a === active}
            onClick={() => select(a.start.seq)}
          >
            <i />
            {clock(a.start)} · +{fmt(a.xt, 2)} xT
          </button>
        ))}
      </div>
      {active && (
        <Route
          match={match}
          key={active.start.seq}
          entry={{
            steps: active.steps,
            end: active.end,
            row: {
              player: clubLabel(match[active.side].name),
              outcome: td(vk("noShot")),
              xt: active.xt,
            },
          }}
        />
      )}
    </div>
  );
}

export function Momentum({ match, view, maxTime, compact = false }) {
  const { td } = useI18n();
  const [metric, setMetric] = useState("xt"),
    [span, setSpan] = useState(10),
    [at, setAt] = useState(null);
  const stop = Math.max(1, maxTime ?? view.hi ?? view.length);
  const lo = maxTime ? 0 : (view.lo ?? 0);
  const length = stop - lo;
  const metrics = ["xt", "tilt", "entries", ...(view.completeXg ? ["xg"] : [])];
  const values = Array.from({ length }, (_, idx) => {
    const end = lo + idx + 1,
      start = Math.max(lo, end - span);
    const actions = view.actions.filter(
      (e) => e.minute >= start && e.minute < end,
    );
    const pair = sides.map((side) => windowStats(bySide(actions, side)));
    const passes = pair[0].tilt + pair[1].tilt;
    const figures = pair.map((v) =>
      metric === "tilt" ? (passes ? (100 * v.tilt) / passes : 0) : v[metric],
    );
    // The curve is drawn per minute played: added time is no peak of its own.
    const share =
      metric === "tilt" ? 1 : (end - start) / minutesPlayed(view, start, end);
    return {
      start,
      end,
      pair,
      figures,
      values: figures.map((v) => v * share),
    };
  });
  const active = values[Math.min(length - 1, at ?? length - 1)];
  const peak = Math.max(0.001, ...values.flatMap((v) => v.values));
  const digits = metric === "entries" || metric === "tilt" ? 0 : 2;
  const markers = view.markers.filter(
    (e) => e.minute < stop && e.kind !== "yellow",
  );
  const area = (idx) =>
    "M0 100 " +
    values
      .map(
        (p, i) =>
          "L" +
          ((i + 0.5) * 680) / length +
          " " +
          (100 + ((idx ? 1 : -1) * p.values[idx] * 88) / peak),
      )
      .join(" ") +
    " L680 100Z";
  return (
    <div className={"mx-studio vx-momentum" + (compact ? " vx-compact" : "")}>
      <section>
        <div className="vx-tools">
          <div className="vx-modes">
            {metrics.map((k) => (
              <button
                type="button"
                key={k}
                data-metric={k}
                aria-pressed={metric === k}
                onClick={() => setMetric(k)}
              >
                {td(vk(k === "tilt" ? "field" : k))}
              </button>
            ))}
          </div>
          <div className="vx-modes">
            {[5, 10, 15].map((n) => (
              <button
                type="button"
                data-span={n}
                key={n}
                aria-pressed={span === n}
                onClick={() => setSpan(n)}
              >
                {n}′
              </button>
            ))}
          </div>
        </div>
        <div className="vx-chart">
          {sides.map((s, i) => (
            <div className="vx-team" key={s} data-club={s}>
              <i />
              {clubLabel(match[s].name)}{" "}
              <b>
                {fmt(active.figures[i], digits)}
                {metric === "tilt" ? " %" : ""}
              </b>
            </div>
          ))}
          <svg
            viewBox="0 0 680 200"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {[12, 56, 100, 144, 188].map((y) => (
              <path key={y} d={`M0 ${y}h680`} stroke="var(--ms-line)" />
            ))}
            {sides.map((s, i) => (
              <path
                key={s}
                d={area(i)}
                data-club={s}
                stroke="var(--mx-team)"
                fill="var(--mx-team)"
                fillOpacity=".24"
                strokeWidth="1.7"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path
              d={`M${((active.end - lo - 0.5) * 680) / length} 0v200`}
              stroke="var(--ink-strong)"
              strokeDasharray="3 4"
            />
          </svg>
          <input
            aria-label={td(vk("period"))}
            type="range"
            min={lo + 1}
            max={stop}
            value={active.end}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse") {
                const r = e.currentTarget.getBoundingClientRect();
                setAt(
                  Math.max(
                    0,
                    Math.min(
                      length - 1,
                      Math.floor(((e.clientX - r.left) * length) / r.width),
                    ),
                  ),
                );
              }
            }}
            onChange={(e) => setAt(+e.target.value - lo - 1)}
          />
        </div>
        <div className="vx-events">
          {markers.map((m, i) => {
            const label = clock(m) + " · " + m.name;
            const slot = markers
              .slice(0, i)
              .filter(
                (e) =>
                  e.side === m.side &&
                  Math.abs(e.minute - m.minute) < length / 30,
              ).length;
            return (
              <button
                type="button"
                key={i}
                title={label}
                aria-label={label}
                data-club={m.side}
                style={{
                  left:
                    Math.min(
                      98,
                      Math.max(2, (100 * (m.minute - lo)) / length),
                    ) + "%",
                  top:
                    (m.side === "home" ? 0 : 24) + Math.min(slot, 2) * 6 + "px",
                }}
                onClick={() => setAt(Math.floor(m.minute) - lo)}
              >
                {m.kind === "goal" ? "●" : m.kind === "red" ? "▮" : "⇄"}
              </button>
            );
          })}
        </div>
        <div className="mx-caption">
          {Array.from({ length: Math.ceil(length / 15) }, (_, i) => (
            <span key={i}>{lo + i * 15}′</span>
          ))}
          <span>{stop}′</span>
        </div>
      </section>
      <aside>
        <div className="vx-native">
          <b>
            {active.start}′ – {minuteMark(view, active.end)}′
          </b>
          <Hint label="xT" text={td(vk("xtHelp"))} />
        </div>
        <Pairs
          match={match}
          title="window"
          figures={["shots", "xg", "entries", "xt", "tilt", "wins"]
            .filter((k) => k !== "xg" || view.completeXg)
            .map((k) => [
              k === "shots" ? "count" : k,
              ...active.pair.map((p) => p[k]),
              ["xt", "xg"].includes(k) ? 2 : 0,
            ])}
        />
        <div className="vx-key">
          ● {td(vk("goals"))}　⇄ {td("match.live.substitution")}　▮{" "}
          {td(vk("red"))}
        </div>
        {markers
          .filter((m) => m.minute >= active.start && m.minute < active.end)
          .sort((a, b) => a.minute - b.minute)
          .map((m, i) => (
            <div className="vx-moment" key={i} data-club={m.side}>
              <i />
              {clock(m)} · {m.name}
            </div>
          ))}
      </aside>
    </div>
  );
}
