"use client";
// What each shot of a finished match was worth, and the match it could have been. The figures
// come from services/match-turns.js; failure modes: docs/FAILURE_MODES_MATCH_TURNS.md.
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";
import useBoxWidth from "../hooks/useBoxWidth.js";
import { minuteOf } from "../services/match-clock.js";
import {
  closest,
  curve,
  likelier,
  play,
  stateAt,
  weights,
  worth,
} from "../services/match-turns.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Term } from "./Hint.jsx";
import { Segments } from "./UI.jsx";
import {
  Analysis,
  Block,
  Crest,
  Face,
  Findings,
  fmt,
  path,
  percent,
  scale,
  signed,
  toneOf,
} from "./analysis-kit.jsx";
import { turnsStyles } from "./match-turns-styles.js";

const SHOWN = 5;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const points = (v, digits = 0) => signed(100 * v, digits);
const tone = (v, digits = 0) => toneOf(100 * v, 0.5 * 10 ** -digits);
const lastName = (name) => (name || "–").split(" ").slice(-1)[0];
const axisMinute = (m) => (m > 90 ? `90+${m - 90}` : m) + "′";
const minuteLabel = (e) =>
  e.row
    ? `${minuteOf(e.row) ?? e.minute}′`
    : e.at
      ? `${e.at}′`
      : axisMinute(e.minute);

const Icon = ({ d }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);
const BACK = "M19 12H5M11 6l-6 6 6 6",
  ON = "M5 12h14M13 6l6 6-6 6",
  UNDO = "M4 9h10a6 6 0 0 1 0 12H9M4 9l5-5M4 9l5 5",
  CROSS = "M18 6 6 18M6 6l12 12";

/** « 45 fois plus probable »: how the other outcome of some shots compares with the real one. */
function useOdds() {
  const { td } = useI18n();
  return (ratio) => {
    const n = ratio >= 1 ? ratio : 1 / ratio;
    if (n < 1.05) return td("analysis.turns.even");
    const whole = n >= 10 || Math.abs(n - Math.round(n)) < 0.05;
    return td(
      ratio >= 1 ? "analysis.turns.likelier" : "analysis.turns.unlikelier",
      { count: fmt(whole ? Math.round(n) : n, whole ? 0 : 1) },
    );
  };
}

/** The drawing's measures and the place of every mark, for the plot, its pointer and its cursor. */
const TOP = 34,
  GAP = 40,
  AXIS = 20;
/** The two charts' own heights: the chances, then what a goal was worth. */
const heights = (small) => (small ? [178, 150] : [232, 190]);
const leastHeight = (small) =>
  heights(small).reduce((a, b) => a + b, TOP + GAP + AXIS);
function layout(game, played, side, width, room = 0) {
  const small = width < 620,
    left = 34,
    right = 14,
    top = TOP;
  // What the block beside leaves free goes to both charts.
  const spare = Math.max(0, room - leastHeight(small)),
    [chance, lane] = heights(small).map((h, i) => h + spare * (i ? 0.4 : 0.6));
  const x = scale(0, game.length, left, width - right),
    y = scale(0, 1, top + chance, top);
  const middle = top + chance + GAP + lane / 2,
    foot = middle + lane / 2;
  const values = [0, 1].map((k) => worth(game, played, side, k));
  const most = Math.max(0.12, ...values.flat().map(([, v]) => Math.abs(v)));
  const yWorth = scale(0, most, middle, middle - lane / 2 + 4);
  // Marks of one side never cover each other: pushed on, then back from the right edge.
  const shots = played.rows.filter((e) => e.kind === "shot" && !e.own);
  const place = new Map();
  for (const k of [0, 1]) {
    const mine = shots.filter((e) => e.k === k);
    let from = -Infinity;
    const xs = mine.map((e) => (from = Math.max(x(e.minute), from + 7)));
    let to = width - 5;
    for (let i = xs.length - 1; i >= 0 && xs[i] > to; i--, to -= 7) xs[i] = to;
    mine.forEach((e, i) => place.set(e.id, [xs[i], yWorth(e.stake * e.xg)]));
  }
  return {
    width,
    small,
    left,
    right,
    top,
    x,
    y,
    middle,
    foot,
    height: foot + AXIS,
    values,
    most,
    yWorth,
    shots,
    place,
  };
}

const CHIP = 32;
/** The goals' scores above the curve, side by side when they are close. */
function goalChips(played, flips, L) {
  let from = -Infinity;
  const chips = played.rows
    .filter((e) => e.kind === "shot" && (e.goal || flips.has(e.id)))
    .map((e) => {
      from = Math.max(L.x(e.minute), from + CHIP + 3);
      return { e, at: from };
    });
  let to = L.width - CHIP / 2;
  for (let i = chips.length - 1; i >= 0 && chips[i].at > to; i--) {
    chips[i].at = to;
    to -= CHIP + 3;
  }
  return chips;
}

const Plot = memo(function Plot({
  game,
  real,
  played,
  side,
  flips,
  selected,
  who,
  names,
  L,
  onPick,
  onStep,
}) {
  const { td } = useI18n();
  const { x, y, yWorth, middle, foot, top, left, width, right } = L;
  const other = played !== real;
  const line = (p) => path(curve(game, p, side).map(([m, v]) => [x(m), y(v)]));
  const shown = Math.floor(L.most * 10) / 10;
  return (
    <svg
      width={width}
      height={L.height}
      role="group"
      aria-label={`${td("match.flowWinProb")}, ${names[side]}`}
      data-other={other || undefined}
    >
      {[0, 0.25, 0.5, 0.75, 1].map((v) => (
        <g key={v}>
          <line
            className="gl"
            x1={left}
            x2={width - right}
            y1={y(v)}
            y2={y(v)}
          />
          <text x={left - 7} y={y(v) + 4} textAnchor="end">
            {fmt(100 * v, 0)}
          </text>
        </g>
      ))}
      <line className="md" x1={x(45)} x2={x(45)} y1={top} y2={foot} />
      {goalChips(played, flips, L).map(({ e, at }) => (
        <g
          className="mt-goal"
          key={e.id}
          data-k={e.k}
          data-gone={!e.goal || undefined}
        >
          <line x1={at} y1="21" x2={x(e.minute)} y2={top} />
          <line
            x1={x(e.minute)}
            x2={x(e.minute)}
            y1={top}
            y2={y(0)}
            strokeOpacity=".5"
          />
          <rect x={at - CHIP / 2} y="3" width={CHIP} height="18" rx="5" />
          <text x={at} y="16" textAnchor="middle">
            {(e.goal ? e : real.rows.find((o) => o.id === e.id)).after
              .slice(0, 2)
              .join("–")}
          </text>
        </g>
      ))}
      <g data-k={side}>
        <path
          className="mt-under"
          d={`${line(real)}L${x(game.length)} ${y(0)}L${x(0)} ${y(0)}Z`}
        />
        <path className="mt-real" d={line(real)} />
      </g>
      {other && <path className="mt-other" data-other="" d={line(played)} />}
      {played.rows
        .filter((e) => e.kind === "red")
        .map((e, i) => (
          <g
            key={i}
            data-tip={`${td("match.redCard")}\n${names[e.k]}, ${minuteLabel(e)}`}
          >
            <line
              className="md"
              x1={x(e.minute)}
              x2={x(e.minute)}
              y1={top}
              y2={y(0) - 16}
            />
            <rect
              className="mt-red"
              x={x(e.minute) - 4}
              y={y(0) - 15}
              width="8"
              height="12"
              rx="1.5"
            />
          </g>
        ))}
      <text data-strong="" x={left} y={middle - (foot - middle) - 9}>
        {L.small
          ? td("analysis.turns.worth")
          : td("analysis.turns.worthFor", { team: names[side] })}
      </text>
      {L.values.map((v, k) => (
        <path
          key={k}
          className="mt-worth"
          data-k={k}
          d={`M${x(0)} ${middle}${path(v.map(([m, n]) => [x(m), yWorth(n)])).replace("M", "L")}L${x(v.at(-1)[0])} ${middle}Z`}
        />
      ))}
      <line
        className="zr"
        x1={left}
        x2={width - right}
        y1={middle}
        y2={middle}
      />
      {[shown, -shown].map((v) => (
        <text key={v} x={left - 7} y={yWorth(v) + 4} textAnchor="end">
          {points(v)}
        </text>
      ))}
      {[0, 15, 30, 45, 60, 75, 90].map((m) => (
        <text key={m} x={x(m)} y={L.height - 3} textAnchor="middle">
          {m}′
        </text>
      ))}
      {L.shots.map((e) => {
        const [cx, cy] = L.place.get(e.id),
          on = e.id === selected;
        const label = `${e.row.player || names[e.k]}, ${minuteLabel(e)}`;
        return (
          <g
            key={e.id}
            className="mt-shot"
            role="button"
            tabIndex={on ? 0 : -1}
            aria-pressed={on}
            aria-label={`${label}, ${e.row.outcome}, xG ${fmt(e.xg, 2)}`}
            data-shot={e.id}
            data-k={e.k}
            data-goal={e.goal || undefined}
            data-turned={flips.has(e.id) || undefined}
            data-dim={(who && !who(e)) || undefined}
            data-tip={`${label}\nxG ${fmt(e.xg, 2)}`}
            onKeyDown={(event) => {
              const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
              if (step) {
                event.preventDefault();
                onStep(step, true);
              } else if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onPick(e.id);
              }
            }}
          >
            <line x1={cx} x2={cx} y1={middle} y2={cy} />
            <circle className="ring" cx={cx} cy={cy} r="8.5" />
            <circle cx={cx} cy={cy} r="4.5" />
          </g>
        );
      })}
    </svg>
  );
});

/** The curve, the shots under it and the minute being read. */
function Lab({ game, real, played, side, names, selected, onPick, ...rest }) {
  const { td } = useI18n();
  const [box, width, room] = useBoxWidth(640);
  const [hover, setHover] = useState(null);
  const L = useMemo(
    () => layout(game, played, side, width, room),
    [game, played, side, width, room],
  );
  const chosen = game.shots.find((s) => s.id === selected);
  const minute = hover ?? chosen.minute;
  const state = stateAt(played, minute),
    odds = game.odds(minute, state),
    was = game.odds(minute, stateAt(real, minute));
  const own = side ? 2 : 0;
  const minuteAt = (event) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    const share =
      (event.clientX - left - L.left) / (L.width - L.left - L.right);
    return clamp(Math.round(share * game.length), 0, game.length - 1);
  };
  // A finger covers more than a mark: the nearest shot answers.
  const pick = (event) => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    let best = null,
      least = 26;
    for (const [id, [x, y]] of L.place) {
      const d = Math.hypot(
        x - (event.clientX - left),
        0.8 * (y - (event.clientY - top)),
      );
      if (d < least) [best, least] = [id, d];
    }
    const at = minuteAt(event);
    const goal = game.shots.find((s) => s.goal && Math.abs(s.minute - at) <= 1);
    if (best ?? goal) {
      setHover(null);
      onPick(best ?? goal.id);
    }
  };
  return (
    <>
      <div className="mt-read">
        <b>{hover == null ? minuteLabel(chosen) : axisMinute(hover)}</b>
        <b>{state.slice(0, 2).join("–")}</b>
        {[
          [names[0], 0, 0],
          [td("club.upcoming.draw"), undefined, 1],
          [names[1], 1, 2],
        ].map(([name, k, i]) => (
          <span key={i} data-k={k}>
            <i />
            {name} <b>{percent(odds[i])}</b>
            {i === own && percent(was[i]) !== percent(odds[i]) && (
              <span>
                {td("analysis.turns.real", { chance: percent(was[i]) })}
              </span>
            )}
          </span>
        ))}
      </div>
      <div
        className="mt-plot"
        ref={box}
        style={{ minHeight: leastHeight(width < 620) }}
        onClick={pick}
        onPointerMove={(event) =>
          event.pointerType === "mouse" && setHover(minuteAt(event))
        }
        onPointerLeave={() => setHover(null)}
      >
        <Plot
          {...{ game, real, played, side, names, selected, onPick, L }}
          {...rest}
        />
        <svg width={L.width} height={L.height} aria-hidden="true">
          <line
            className="mt-now"
            x1={L.x(minute)}
            x2={L.x(minute)}
            y1={L.top}
            y2={L.foot}
          />
          <circle
            cx={L.x(minute)}
            cy={L.y(odds[own])}
            r="4.5"
            fill={
              played === real
                ? `var(--an-${side ? "b" : "a"})`
                : "var(--ink-strong)"
            }
            stroke="var(--bg)"
            strokeWidth="2"
          />
        </svg>
      </div>
    </>
  );
}

function ShotChip({ shot, images, onRemove }) {
  const { td } = useI18n();
  const content = (
    <>
      <Face name={shot.row.player} url={images.get(shot.row.playerId)} />
      {lastName(shot.row.player)}{" "}
      <u>
        {minuteLabel(shot)}{" "}
        {td(shot.goal ? "analysis.turns.missed" : "analysis.turns.scored")}
      </u>
    </>
  );
  return onRemove ? (
    <button
      type="button"
      className="mt-chip"
      aria-label={td("analysis.turns.undo", {
        player: `${shot.row.player || "–"} ${minuteLabel(shot)}`,
      })}
      onClick={onRemove}
    >
      {content}
      <Icon d={CROSS} />
    </button>
  ) : (
    <span className="mt-chip">{content}</span>
  );
}

const FORK = 132;
/** One shot: the two matches it opened, and how its value splits. */
function ShotPanel({ e, first, last, turned, names, side, match, images, on }) {
  const { td } = useI18n();
  const team = names[side],
    scored = e.base + e.stake;
  const y = (v) =>
    14 +
    (1 - (v - Math.min(scored, e.base)) / Math.max(0.0001, Math.abs(e.stake))) *
      (FORK - 40);
  const expected = e.own ? null : e.base + e.stake * e.xg;
  const arm = (v, share, taken, label) => (
    <g data-off={!taken || undefined}>
      <path
        d={`M86 ${y(expected)}C150 ${y(expected)} 150 ${y(v)} 214 ${y(v)}`}
        fill="none"
        stroke={taken ? "var(--c)" : "var(--muted)"}
        strokeWidth={1.5 + 9 * share}
        strokeLinecap="round"
      />
      <text data-strong="" x="228" y={y(v) + 6}>
        {percent(v)}
      </text>
      <text x="286" y={y(v) + 5}>
        {label}
      </text>
    </g>
  );
  const parts = e.own
    ? []
    : [
        [td("analysis.turns.chance"), `xG ${fmt(e.xg, 2)}`, e.chance],
        [
          td("analysis.turns.strike"),
          e.xgot === 0
            ? td("club.shots.outcome.off")
            : `xGOT ${fmt(e.xgot, 2)}`,
          e.strike,
        ],
        [
          td("analysis.line.goal"),
          e.xgot === 0
            ? "–"
            : td(
                e.goal ? "analysis.turns.conceded" : "club.shots.outcome.saved",
              ),
          e.keeper,
        ],
      ];
  const value = e.goal ? e.stake : 0;
  return (
    <aside
      className="mt-panel"
      data-k={e.k}
      aria-label={td("analysis.turns.shot")}
    >
      <header>
        <b>{minuteLabel(e)}</b>
        <Crest team={match[e.k ? "away" : "home"]} />
        <span>
          {names[e.k]} {(e.goal ? e.after : e.before).slice(0, 2).join("–")}
        </span>
        <button
          type="button"
          className="mt-step"
          data-step="-1"
          aria-label={td("match.review.prev")}
          disabled={first}
          onClick={() => on.step(-1)}
        >
          <Icon d={BACK} />
        </button>
        <button
          type="button"
          className="mt-step"
          data-step="1"
          aria-label={td("match.review.next")}
          disabled={last}
          onClick={() => on.step(1)}
        >
          <Icon d={ON} />
        </button>
      </header>
      <div className="mt-who">
        <Face name={e.row.player} url={images.get(e.row.playerId)} />
        <div>
          <b>{e.row.player || "–"}</b>
          <small>
            {e.own ? td("match.live.ownGoalShort") : e.row.situation}
          </small>
        </div>
        <output>
          {e.own || (turned && e.goal)
            ? td("chart.shot.goal")
            : turned
              ? td("analysis.turns.miss")
              : e.row.outcome}
        </output>
      </div>
      {e.own ? (
        <svg
          className="mt-fork"
          viewBox="0 0 352 56"
          role="img"
          aria-label={`${td("analysis.turns.win", { team })} : ${percent(e.base)}, ${percent(scored)}`}
        >
          <text data-strong="" x="0" y="34">
            {percent(e.base)}
          </text>
          <path d="M74 28H206" stroke="var(--c)" strokeWidth="3" />
          <text data-strong="" x="228" y="34">
            {percent(scored)}
          </text>
        </svg>
      ) : (
        <svg
          className="mt-fork"
          viewBox={`0 0 352 ${FORK}`}
          role="img"
          aria-label={`${td("analysis.turns.win", { team })} : ${percent(scored)} ${td("analysis.turns.ifGoal")}, ${percent(e.base)} ${td("analysis.turns.ifMiss")}`}
        >
          {arm(e.base, 1 - e.xg, !e.goal, td("analysis.turns.ifMiss"))}
          {arm(scored, e.xg, e.goal, td("analysis.turns.ifGoal"))}
          <text x="0" y={y(expected) - 12}>
            {td("analysis.turns.expected")}
          </text>
          <text data-strong="" x="0" y={y(expected) + 7}>
            {percent(expected)}
          </text>
        </svg>
      )}
      {parts.map(([name, detail, v]) => (
        <div className="mt-part" key={name}>
          {name}
          <span>{detail}</span>
          <b className={tone(v, 1)}>{points(v, 1)}</b>
        </div>
      ))}
      <div className="mt-part" data-total="">
        {td("analysis.turns.win", { team })}
        <span />
        <b className={tone(value, 1)}>{points(value, 1)}</b>
      </div>
      {!e.own && (
        <button
          type="button"
          className="mt-turn"
          data-turn=""
          data-on={turned || undefined}
          onClick={() => on.turn(e.id)}
        >
          {turned && <Icon d={UNDO} />}
          {td(
            turned
              ? "analysis.preview.reset"
              : e.goal
                ? "analysis.turns.whatMiss"
                : "analysis.turns.whatGoal",
          )}
        </button>
      )}
    </aside>
  );
}

/** From the kick-off's chance to the result, cause after cause. */
function Causes({ steps, real, match }) {
  const { td } = useI18n();
  let from = real.start;
  const bars = steps.map((s) => ({ ...s, from, to: (from += s.value) }));
  const ends = bars.flatMap((b) => [b.from, b.to]);
  const at = scale(Math.min(0, ...ends), Math.max(1, ...ends), 0, 100);
  const bar = (a, b, more) => (
    <i
      {...more}
      style={{
        left: `${at(Math.min(a, b))}%`,
        width: `${Math.max(0.6, Math.abs(at(b) - at(a)))}%`,
      }}
    />
  );
  const row = (name, value, join, drawn, split, className) => (
    <div className="an-row" key={name}>
      <span>{name}</span>
      <span className="an-axis" aria-hidden="true">
        <u style={{ left: `${at(0)}%` }} />
        <u style={{ left: `${at(1)}%` }} />
        {join != null && <s style={{ left: `${at(join)}%` }} />}
        {drawn}
      </span>
      <small>{split && points(split[0])}</small>
      <small>{split && points(split[1])}</small>
      <b className={className}>{value}</b>
    </div>
  );
  return (
    <div className="an-rows mt-steps" data-causes="">
      <div className="an-row an-head">
        <span />
        <span />
        <Crest team={match.home} />
        <Crest team={match.away} />
        <span className="an-right">{td("player.mode.totalCol")}</span>
      </div>
      {row(
        td("match.live.kickoff"),
        percent(real.start),
        null,
        bar(0, real.start, { "data-mark": "start" }),
      )}
      {bars.map((b) =>
        row(
          b.name,
          points(b.value),
          b.from,
          bar(b.from, b.to, { "data-down": b.value < 0 }),
          b.split,
          tone(b.value),
        ),
      )}
      {row(
        td("analysis.turns.end"),
        percent(real.end),
        real.end,
        bar(0, real.end, { "data-mark": "end" }),
      )}
    </div>
  );
}

function People({ rows, who, onWho, match }) {
  const most = Math.max(0.05, ...rows.map((r) => Math.abs(r.value)));
  return (
    <div className="an-rows mt-people" data-people="">
      {rows.map((r) => (
        <button
          type="button"
          className="an-row"
          key={r.key}
          data-k={r.k}
          aria-pressed={who === r.key}
          onClick={() => onWho(who === r.key ? null : r.key)}
        >
          <Face name={r.name} url={r.url} />
          <span>
            <strong className="an-cut">{r.name}</strong>
            <small>
              <Crest team={match[r.k ? "away" : "home"]} />
              {r.detail}
            </small>
          </span>
          <span className="an-axis" aria-hidden="true">
            <u />
            <i
              style={{
                [r.value >= 0 ? "left" : "right"]: "50%",
                width: `${(50 * Math.abs(r.value)) / most}%`,
              }}
            />
          </span>
          <output className={tone(r.value)}>{points(r.value)}</output>
        </button>
      ))}
    </div>
  );
}

const NONE = new Set();

export default function MatchTurns({ match, game, players, images }) {
  const { t, td } = useI18n();
  const odds = useOdds();
  const root = useRef(null);
  const [h, a] = game.score;
  const names = useMemo(
    () => [clubLabel(match.home.name), clubLabel(match.away.name)],
    [match],
  );
  // The winner's match, or the favourite's when nobody won.
  const [side, setSide] = useState(() => {
    const [home, , away] = game.odds(0, [0, 0, 0, 0]);
    return Number(h === a ? away > home : a > h);
  });
  const [change, setChange] = useState({ flips: NONE, red: null });
  const [who, setWho] = useState(null);
  const real = useMemo(() => play(game, side), [game, side]);
  const altered = change.flips.size > 0 || !!change.red;
  const played = useMemo(
    () => (altered ? play(game, side, change) : real),
    [game, side, change, altered, real],
  );
  const [picked, setPicked] = useState(null);
  const selected = useMemo(() => {
    if (game.shots.some((s) => s.id === picked)) return picked;
    const own = real.rows.filter((e) => e.kind === "shot" && !e.own);
    const moved = (e) => Math.abs(e.stake * (e.goal ? 1 : e.xg));
    const goals = own.filter((e) => e.goal);
    const [best] = (goals.length ? goals : own).sort(
      (x, y) => moved(y) - moved(x),
    );
    return (best ?? game.shots[0]).id;
  }, [game, real, picked]);
  const index = game.shots.findIndex((s) => s.id === selected);
  const row = played.rows.find((e) => e.id === selected);

  // The curve is what a change rewrites: brought back when it is off the screen.
  const [shown, setShown] = useState(0);
  const reveal = () => setShown((n) => n + 1);
  useEffect(() => {
    const box = root.current
      ?.querySelector(".mt-plot")
      ?.getBoundingClientRect();
    if (!shown || !box || (box.top >= 60 && box.bottom <= window.innerHeight))
      return undefined;
    const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
    const go = (behavior) =>
      document
        .getElementById("turns-lab")
        ?.scrollIntoView({ block: "start", behavior });
    const from = window.scrollY;
    go(calm ? "auto" : "smooth");
    // WebKit sometimes ignores a smooth scroll to where the last one went.
    const timer = setTimeout(() => {
      if (Math.abs(window.scrollY - from) < 2) go("auto");
    }, 150);
    return () => clearTimeout(timer);
  }, [shown]);
  const turn = (id) => {
    setChange((now) => {
      const flips = new Set(now.flips);
      if (!flips.delete(id)) flips.add(id);
      return { ...now, flips };
    });
    reveal();
  };
  const step = (by, focus) => {
    const next = game.shots[index + by];
    if (!next) return;
    setPicked(next.id);
    if (focus)
      requestAnimationFrame(() =>
        root.current
          ?.querySelector('.mt-shot[aria-pressed="true"]')
          ?.focus({ preventScroll: true }),
      );
  };
  const reset = () => setChange({ flips: NONE, red: null });

  const others = useMemo(() => {
    const lead = Math.sign(h - a);
    return (lead ? [0, -lead] : [1, -1])
      .map((target) => closest(game, target))
      .filter(Boolean);
  }, [game, h, a]);
  // After a win, the draw is the nearest; after a draw, the likelier of the two wins.
  const nearest =
    others.find((o) => o.target === 0) ??
    [...others].sort((x, y) => y.ratio - x.ratio)[0];
  const winner = (o) => (o.target > 0 ? 0 : 1);

  const steps = useMemo(() => {
    const c = real.causes;
    return [
      [td("analysis.turns.chances"), c.chances],
      [td("analysis.turns.strikes"), c.strikes],
      [td("club.roster.group.G"), c.keepers],
      [td("match.stat.redCards"), c.reds, true],
      [td("match.live.ownGoalShort"), c.own, true],
    ]
      .filter(([, split, optional]) => !optional || split[0] || split[1])
      .map(([name, split]) => ({ name, split, value: split[0] + split[1] }))
      .concat({ name: td("analysis.turns.clock"), value: real.clock });
  }, [real, td]);
  const way = Math.sign(real.end - real.start) || 1;
  const top = steps.reduce((m, s) => (way * s.value > way * m.value ? s : m));

  const people = useMemo(() => {
    const { shooters, faced } = weights(real, side);
    const byWeight = (x, y) => y.value - x.value;
    const goals = (n) => t(pluralKey("common.goal", n), { count: n });
    return [
      ...shooters
        .sort((x, y) => Math.abs(y.value) - Math.abs(x.value))
        .slice(0, SHOWN)
        .sort(byWeight)
        .map((p) => ({
          ...p,
          key: p.id,
          url: images.get(p.id),
          detail: `${goals(p.goals)} · ${fmt(p.xg, 2)} xG`,
        })),
      ...faced
        .filter((f) => f.shots)
        .map((f) => {
          const team = match[f.k ? "away" : "home"];
          const keepers = players.filter(
            (p) => p.keeper && p.minutes > 0 && p.teamId === team.id,
          );
          const one = keepers.length === 1 ? keepers[0] : null;
          return {
            ...f,
            key: `keeper-${f.k}`,
            name:
              one?.name ?? td("analysis.turns.keepersOf", { team: names[f.k] }),
            url: one?.imageUrl,
            detail: `${td(pluralKey("analysis.turns.faced", f.goals), { count: f.goals })} · ${fmt(f.xgot, 1)} xGOT`,
          };
        }),
    ];
  }, [real, side, images, players, match, names, t, td]);
  const highlighted = useMemo(
    () =>
      who &&
      (who.startsWith?.("keeper-")
        ? (e) => e.k !== Number(who.at(-1)) && e.xgot !== 0
        : (e) => (e.row.playerId ?? e.row.player) === who),
    [who],
  );
  const turned = game.shots.filter((s) => change.flips.has(s.id));
  const heading = (key, hint) => (
    <Term label={td(key)} hint={td(hint)}>
      {td(key)}
    </Term>
  );
  return (
    <div
      ref={root}
      onKeyDown={(event) => {
        if (event.key === "Escape" && altered) reset();
      }}
    >
      <Analysis teams className="an mt" data-turns="">
        <style href="vega-match-turns" precedence="match-summary">
          {turnsStyles}
        </style>
        <Findings
          items={[
            {
              value: (
                <>
                  {percent(real.start)}
                  <i>→</i>
                  {percent(real.end)}
                </>
              ),
              text: td("analysis.turns.span", { team: names[side] }),
              to: "turns-lab",
            },
            {
              value: td("analysis.turns.points", { value: points(top.value) }),
              text: td("analysis.turns.most", { cause: top.name }),
              to: "turns-why",
              tone: tone(top.value),
            },
            nearest && {
              value: td(
                pluralKey("player.matchSec.shot", nearest.shots.length),
                { count: nearest.shots.length },
              ),
              text: td(
                pluralKey(
                  nearest.target
                    ? "analysis.turns.otherWin"
                    : "analysis.turns.otherDraw",
                  nearest.shots.length,
                ),
                {
                  score: nearest.score.join("\u2060–\u2060"),
                  team: names[winner(nearest)],
                  odds: odds(nearest.ratio),
                },
              ),
              to: "turns-thin",
            },
          ]}
        />
        <div className="an-grid">
          <Block
            id="turns-lab"
            title={heading("match.flowWinProb", "analysis.turns.hint")}
            tools={
              <Segments
                label={td("analysis.turns.followed")}
                value={side}
                items={names.map((name, k) => [k, name])}
                onChange={setSide}
              />
            }
          >
            <Lab
              {...{ game, real, played, side, names, selected }}
              flips={change.flips}
              who={highlighted}
              onPick={setPicked}
              onStep={step}
            />
            <div className="mt-key">
              <span>
                <i />
                {td("analysis.turns.miss")}
              </span>
              <span>
                <i data-mark="goal" />
                {td("chart.shot.goal")}
              </span>
              <span>
                <i data-mark="worth" />
                {td("analysis.turns.worth")}
              </span>
              <span>{td("analysis.turns.height")}</span>
              {!change.red && (
                <button
                  type="button"
                  className="mt-button"
                  data-add-red=""
                  onClick={() =>
                    setChange((now) => ({
                      ...now,
                      red: { k: side, minute: 30 },
                    }))
                  }
                >
                  <i className="mt-card" />
                  {td("analysis.turns.addRed")}
                </button>
              )}
            </div>
            {altered && (
              <div className="mt-scenario" role="status" data-scenario="">
                <strong>{played.score.join("–")}</strong>
                {turned.map((s) => (
                  <ShotChip
                    key={s.id}
                    shot={s}
                    images={images}
                    onRemove={() => turn(s.id)}
                  />
                ))}
                {change.red && (
                  <button
                    type="button"
                    className="mt-chip"
                    aria-label={td("analysis.turns.removeRed")}
                    onClick={() => setChange((now) => ({ ...now, red: null }))}
                  >
                    <i className="mt-card" />
                    {names[change.red.k]} <u>{change.red.minute}′</u>
                    <Icon d={CROSS} />
                  </button>
                )}
                {turned.length > 0 && (
                  <em>
                    {td(pluralKey("analysis.turns.scenario", turned.length), {
                      odds: odds(likelier(turned)),
                    })}
                  </em>
                )}
                <button
                  type="button"
                  className="mt-button"
                  data-reset=""
                  onClick={reset}
                >
                  <Icon d={UNDO} />
                  {td("analysis.preview.reset")}
                </button>
              </div>
            )}
            {change.red && (
              <div className="mt-dismissal">
                <Segments
                  label={td("analysis.turns.redSide")}
                  value={change.red.k}
                  items={names.map((name, k) => [k, name])}
                  onChange={(k) =>
                    setChange((now) => ({ ...now, red: { ...now.red, k } }))
                  }
                />
                <input
                  type="range"
                  min="1"
                  max="89"
                  value={change.red.minute}
                  aria-label={td("analysis.turns.redMinute")}
                  onChange={(event) => {
                    const minute = Number(event.target.value);
                    setChange((now) => ({
                      ...now,
                      red: { ...now.red, minute },
                    }));
                  }}
                />
                <output>{change.red.minute}′</output>
              </div>
            )}
          </Block>
          <div className="mt-side">
            <ShotPanel
              e={row}
              first={index === 0}
              last={index === game.shots.length - 1}
              turned={change.flips.has(selected)}
              on={{ step, turn }}
              {...{ names, side, match, images }}
            />
            {others.length > 0 && (
              <Block
                id="turns-thin"
                title={heading(
                  "analysis.turns.thin",
                  "analysis.turns.thinHint",
                )}
              >
                {others.map((o) => (
                  <div
                    className="mt-other-result"
                    key={o.target}
                    data-result={o.score.join("–")}
                  >
                    <h4>
                      {o.target ? (
                        <>
                          <Crest team={match[winner(o) ? "away" : "home"]} />
                          {td("analysis.turns.wins", {
                            team: names[winner(o)],
                          })}
                        </>
                      ) : (
                        td("analysis.turns.draw")
                      )}
                      <strong>{o.score.join("–")}</strong>
                    </h4>
                    <p>{odds(o.ratio)}</p>
                    <div>
                      {o.shots.map((s) => (
                        <ShotChip key={s.id} shot={s} images={images} />
                      ))}
                      <button
                        type="button"
                        className="mt-button"
                        data-try=""
                        onClick={() => {
                          setChange({
                            flips: new Set(o.shots.map((s) => s.id)),
                            red: null,
                          });
                          setPicked(o.shots[0].id);
                          reveal();
                        }}
                      >
                        {td("analysis.turns.try")}
                      </button>
                    </div>
                  </div>
                ))}
              </Block>
            )}
          </div>
        </div>
        <div className="an-grid" data-even="true">
          <Block
            id="turns-why"
            title={heading("analysis.turns.why", "analysis.turns.whyHint")}
          >
            <Causes {...{ steps, real, match }} />
          </Block>
          <Block
            id="turns-who"
            title={heading("analysis.turns.who", "analysis.turns.whoHint")}
          >
            <People rows={people} {...{ who, match }} onWho={setWho} />
          </Block>
        </div>
      </Analysis>
    </div>
  );
}
