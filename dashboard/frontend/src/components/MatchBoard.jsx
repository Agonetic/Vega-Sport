"use client";
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useMatchSection from "../hooks/useMatchSection.js";
import useMatchPlayerStats from "../hooks/useMatchPlayerStats.js";
import useWidth from "../hooks/useWidth.js";
import { clubLabel } from "../services/club-names.js";
import {
  leadingPlayers,
  playerOf,
  useMatchGrades,
} from "../services/match-grades.js";
import { matchGradeForDisplay } from "../services/grades.js";
import { lineupView, playerRows } from "../services/match-tabs.js";
import { minuteOf } from "../services/match-clock.js";
import { probabilityLines } from "../services/forecasts.js";
import {
  goalChanges,
  reviewedGoalClocks,
  shotRecord,
  shotSumName,
  shotTotalsDiffer,
  teamXg,
  xgName,
} from "../services/match-summary.js";
import { settledEvents } from "../services/match-gaps.js";
import {
  boardExtraTime,
  boardChances,
  boardEnd,
  boardMoments,
  boardTotals,
  chanceSteps,
  chancesAt,
  elevenAt,
  onBoard,
  onHalf,
  touchSurface,
} from "../services/match-board.js";
import {
  ballTrack,
  goalMoves,
  lastTouches,
  legAt,
  playOn,
} from "../services/ball-track.js";
import { matchPhases } from "../services/match-phases.js";
import { useAccess } from "../hooks/useAccess.js";
import { Grade, Media, Missing, Segments, Skeleton } from "./UI.jsx";
import PlanGate, { LockMark } from "./PlanGate.jsx";
import { BallLayer, GoalMoves } from "./MatchBoardBall.jsx";
import { lastName } from "./HomeCommon.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatLocalizedNumber } from "../i18n/details-client.js";
import { useTools } from "../i18n/tools.js";
import { pluralKey } from "../i18n/engine.js";
import s from "./MatchBoard.module.css";

const SIDES = ["home", "away"];
// A match minute lasts a fifth of a second; the clock stops while a shot flies.
const PACE = 5;
const HOLD = { goal: 1900, shot: 850, card: 350, change: 350 };
// With the ball followed, a shot is its own flight.
const BALL_HOLD = { ...HOLD, shot: 250 };
const SPEEDS = [1, 2, 4];

function useWords() {
  const { locale, td } = useI18n();
  const { tl, ready, failed, retry } = useTools();
  const w = useCallback((key, vars) => tl(`board.${key}`, vars), [tl]);
  const number = useCallback(
    (value, digits = 0) =>
      value == null ? "–" : formatLocalizedNumber(value, digits, locale),
    [locale],
  );
  return { w, number, td, ready, failed, retry };
}

/** The playhead: a minute, moved by hand or by itself, held a moment at each event. On `track`, it goes at the ball's pace. */
function usePlayhead(moments, end, track, speed) {
  const [at, setAt] = useState(null);
  const [running, setRunning] = useState(false);
  const now = at ?? end;
  const clock = useRef(now);
  useEffect(() => {
    clock.current = now;
  }, [now]);
  useEffect(() => {
    if (!running) return undefined;
    let frame,
      last = performance.now(),
      held = 0;
    const step = (time) => {
      const passed = Math.min(100, time - last);
      last = time;
      if (time >= held) {
        const from = clock.current;
        let to = track
          ? playOn(track, from, passed * speed)
          : from + (passed / 1000) * PACE;
        const met = moments.find((m) => m.at > from && m.at <= to);
        if (met) {
          to = met.at;
          held = time + (track ? BALL_HOLD : HOLD)[met.kind];
        }
        clock.current = Math.min(end, to);
        setAt(clock.current);
        if (clock.current >= end) {
          setRunning(false);
          return;
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [running, moments, end, track, speed]);
  const play = useCallback((minute) => {
    clock.current = minute;
    setAt(minute);
    setRunning(true);
  }, []);
  return {
    now,
    running,
    go: (minute) => {
      setRunning(false);
      setAt(Math.max(0, Math.min(end, minute)));
    },
    play,
    toggle: () => {
      if (!running && clock.current >= end) {
        clock.current = 0;
        setAt(0);
      }
      setRunning(!running);
    },
  };
}

function Tile({ title, aside, className = "", children }) {
  return (
    <section className={`${s.tile} ${className}`}>
      {title && (
        <header>
          <h3>{title}</h3>
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

/* ------------------------------------------------------------ the timeline */
const LANE = 30,
  WAVE = 74,
  LEFT = 30;

const Timeline = memo(function Timeline({ points, moments, end, width }) {
  const height = LANE * 2 + WAVE + 20,
    middle = LANE + WAVE / 2;
  const x = (minute) => LEFT + (minute / end) * (width - LEFT - 6);
  const y = (value) => middle - (value / 100) * (WAVE / 2 - 2);
  const wave = points.length
    ? `M${x(points[0].minute)} ${middle}L${points
        .map((p) => `${x(p.minute).toFixed(1)} ${y(p.value).toFixed(1)}`)
        .join("L")}L${x(points.at(-1).minute)} ${middle}Z`
    : "";
  const last = { home: -99, away: -99 };
  const marks = moments
    // A phone keeps the goals and the cards.
    .filter((m) => m.kind !== "shot" && (width > 560 || m.kind !== "change"))
    .map((moment) => {
      const side = moment.gains || moment.side;
      const room = moment.kind === "goal" ? 32 : 15;
      const left = Math.max(x(moment.at) - room / 2, last[side] + 2);
      last[side] = left + room;
      return { moment, side, left, room };
    });
  last.home = last.away = width;
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i];
    m.left = Math.min(m.left, last[m.side] - m.room);
    last[m.side] = m.left - 2;
  }
  return (
    <svg
      width={width}
      height={height}
      aria-hidden="true"
      className={s.timeline}
    >
      <defs>
        <clipPath id="board-up">
          <rect x="0" y={LANE} width={width} height={WAVE / 2} />
        </clipPath>
        <clipPath id="board-down">
          <rect x="0" y={middle} width={width} height={WAVE / 2} />
        </clipPath>
      </defs>
      {[0, 15, 30, 45, 60, 75, 90, 105, 120]
        .filter((minute) => minute <= end)
        .map((minute) => (
          <g key={minute}>
            <line
              className={s.tick}
              x1={x(minute)}
              x2={x(minute)}
              y1={LANE}
              y2={LANE + WAVE}
            />
            <text x={x(minute)} y={height - 4} textAnchor="middle">
              {minute}′
            </text>
          </g>
        ))}
      <path className={s.home} d={wave} clipPath="url(#board-up)" />
      <path className={s.away} d={wave} clipPath="url(#board-down)" />
      <line
        className={s.axis}
        x1={LEFT}
        x2={width - 6}
        y1={middle}
        y2={middle}
      />
      {moments
        .filter((m) => m.kind === "shot")
        .map((m) => (
          <circle
            key={m.id}
            data-side={m.side}
            className={s.tickShot}
            cx={x(m.at)}
            cy={m.side === "home" ? LANE + 5 : LANE + WAVE - 5}
            r={2 + 4 * Math.sqrt(m.xg || 0)}
          />
        ))}
      {marks.map(({ moment, side, left, room }) => {
        if (left < 0) return null;
        const top = side === "home" ? LANE - 25 : LANE + WAVE + 5;
        return (
          <g
            key={moment.id}
            transform={`translate(${left} ${top})`}
            data-side={side}
          >
            {moment.kind === "goal" ? (
              <>
                <rect className={s.goalMark} width={room} height="20" rx="10" />
                <text className={s.goalText} x={room / 2} y="14">
                  {moment.score}
                </text>
              </>
            ) : moment.kind === "card" ? (
              <rect
                className={s.card}
                data-card={moment.card}
                x="3"
                y="4"
                width="9"
                height="12"
                rx="2"
              />
            ) : (
              <path
                className={s.changeMark}
                d="M4.5 14V5M2 7.5 4.5 5 7 7.5M10.5 6V15M8 12.5 10.5 15 13 12.5"
              />
            )}
          </g>
        );
      })}
    </svg>
  );
});

function Controls({ match, points, moments, end, head, score }) {
  const { w } = useWords();
  const [box, width] = useWidth(1100);
  // Keep the marker inside the track even before its first resize callback.
  const place = `calc(${LEFT}px + (100% - ${LEFT + 6}px) * ${head.now / end})`;
  return (
    <section className={`${s.tile} ${s.controls}`}>
      <div className={s.clock}>
        <button
          type="button"
          className={s.play}
          aria-label={head.running ? w("pause") : w("play")}
          onClick={head.toggle}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            {head.running ? (
              <path d="M5 3.5h3.6v13H5zM11.4 3.5H15v13h-3.6z" />
            ) : (
              <path d="M6 3.2v13.6L17 10z" />
            )}
          </svg>
        </button>
        <div className={s.score}>
          <Media
            url={match.home.imageUrl}
            name={match.home.name}
            size={32}
            className="crest"
          />
          <b key={score}>{score}</b>
          <Media
            url={match.away.imageUrl}
            name={match.away.name}
            size={32}
            className="crest"
          />
        </div>
        <strong>
          {head.now >= end ? w("fullTime") : `${Math.floor(head.now)}′`}
        </strong>
      </div>
      <div className={s.track} ref={box}>
        <Timeline {...{ points, moments, end, width }} />
        <span className={s.ahead} style={{ left: place }} />
        <span className={s.needle} style={{ left: place }} />
        <input
          type="range"
          min="0"
          max={end}
          step="0.05"
          value={head.now}
          aria-label={w("minute")}
          aria-valuetext={`${Math.floor(head.now)}′, ${score}`}
          style={{ left: LEFT - 8, right: -2 }}
          onChange={(event) => head.go(Number(event.target.value))}
          onKeyDown={(event) => {
            const way = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
            if (!way) return;
            event.preventDefault();
            head.go(head.now + way);
          }}
        />
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- the pitch */
function PitchLines({ tall }) {
  return (
    <svg
      viewBox={tall ? "0 0 68 105" : "0 0 105 68"}
      className={s.pitchLines}
      aria-hidden="true"
    >
      <g transform={tall ? "matrix(0 -1 1 0 0 105)" : undefined}>
        <path d="M.2.2H104.8V67.8H.2ZM52.5 0V68M0 13.84H16.5V54.16H0M0 24.84H5.5V43.16H0M105 13.84H88.5V54.16H105M105 24.84H99.5V43.16H105M16.5 26.69A9.15 9.15 0 0 1 16.5 41.31M88.5 26.69A9.15 9.15 0 0 0 88.5 41.31" />
        <circle cx="52.5" cy="34" r="9.15" />
      </g>
    </svg>
  );
}

/** The ball of the last shot, from where it was struck to where it ended. */
function Flight({ moment, tall }) {
  if (!moment?.from || !moment.to) return null;
  const turn = (p) => (tall ? { x: p.y, y: 105 - p.x } : p);
  const from = turn(onBoard(moment.from, moment.side)),
    to = turn(onBoard(moment.to, moment.side));
  return (
    <svg
      key={moment.id}
      viewBox={tall ? "0 0 68 105" : "0 0 105 68"}
      className={s.flight}
      data-side={moment.side}
      data-goal={moment.kind === "goal" || undefined}
      aria-hidden="true"
    >
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} pathLength="1" />
      <circle className={s.struck} cx={from.x} cy={from.y} r="1.5" />
      <circle
        className={s.ball}
        r="1"
        style={{
          "--x0": `${from.x}px`,
          "--y0": `${from.y}px`,
          "--x1": `${to.x}px`,
          "--y1": `${to.y}px`,
        }}
      />
    </svg>
  );
}

const placed = ({ x, y }, tall) =>
  tall
    ? { left: `${(100 * y) / 68}%`, top: `${100 - (100 * x) / 105}%` }
    : { left: `${(100 * x) / 105}%`, top: `${(100 * y) / 68}%` };

const Shots = memo(function Shots({ shots, tall }) {
  return shots.map((shot) => (
    <i
      key={shot.id}
      className={s.shot}
      data-side={shot.side}
      data-goal={shot.kind === "goal" || undefined}
      style={{
        ...placed(onBoard(shot.from, shot.side), tall),
        "--size": `${5 + 15 * Math.sqrt(shot.xg || 0)}px`,
      }}
    />
  ));
});

/** `touches`: with the ball followed, where each player last touched it; `near`: who is on it. */
const Players = memo(function Players({
  elevens,
  tall,
  liveId,
  touches,
  near,
  onPlayer,
}) {
  return SIDES.flatMap((side) =>
    elevens[side].map((place) => (
      <button
        type="button"
        key={`${place.slot}:${place.player.id}`}
        className={s.player}
        data-side={side}
        data-live={liveId === place.player.id || undefined}
        data-near={near?.includes(place.player.id) || undefined}
        data-came={place.since ? "" : undefined}
        style={placed(
          touches?.get(place.player.id) || onHalf(place, side),
          tall,
        )}
        onClick={() => onPlayer(place.player.id)}
      >
        <span className={s.face}>
          <Media
            kind="player"
            size={40}
            url={place.player.imageUrl}
            name={place.player.name}
          />
          {place.card && <i className={s.booked} data-card={place.card} />}
          {place.goals > 0 && (
            <i className={s.scored}>{place.goals > 1 ? place.goals : ""}</i>
          )}
        </span>
        <span className={s.name}>{lastName(place.player.name)}</span>
      </button>
    )),
  );
});

function Pitch({ elevens, shots, live, track, now, onPlayer }) {
  const [box, width] = useWidth(660);
  const tall = width < 540;
  const at = track ? legAt(track, now) : -1;
  const touches = useMemo(
    () => (track ? lastTouches(track, at) : null),
    [track, at],
  );
  const leg = track?.legs[at];
  const near = useMemo(
    () => (leg ? [leg.player, leg.toward].filter(Boolean) : null),
    [leg],
  );
  return (
    <div
      ref={box}
      className={s.pitch}
      data-tall={tall || undefined}
      data-ball={track ? "" : undefined}
    >
      <PitchLines tall={tall} />
      <Shots shots={shots} tall={tall} />
      <Players
        {...{ elevens, tall, touches, near, onPlayer }}
        liveId={track ? leg?.player : live?.playerId}
      />
      {track ? (
        <BallLayer track={track} now={now} tall={tall} />
      ) : (
        <Flight moment={live} tall={tall} />
      )}
    </div>
  );
}

/* --------------------------------------------------------------- the curves */
function Chances({ match, points, now, end }) {
  const { w, number } = useWords();
  const steps = useMemo(
    () => chanceSteps(points && [...points, { ...points.at(-1), minute: end }]),
    [points, end],
  );
  const current = chancesAt(points, now);
  if (!current) return null;
  const x = (minute) => (100 * minute) / end;
  const edge = (value) =>
    steps.map((p) => `${x(p.minute).toFixed(2)} ${value(p).toFixed(2)}`);
  const area = (low, high) =>
    `M${edge(high).join("L")}L${edge(low).reverse().join("L")}Z`;
  const share = (p, side) => 100 * p[side];
  const scale = points[0].home > 1 ? 0.01 : 1;
  const home = (p) => 100 - scale * share(p, "home"),
    draw = (p) => home(p) - scale * share(p, "draw");
  return (
    <Tile title={w("chances")} className={s.chances}>
      <div className={s.trio}>
        {["home", "draw", "away"].map((side) => (
          <span key={side} data-side={side}>
            <b>{number(100 * scale * current[side])}</b>
            <small>
              {side === "draw" ? w("draw") : clubLabel(match[side].name)}
            </small>
          </span>
        ))}
      </div>
      <div className={s.plot}>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path className={s.home} d={area(() => 100, home)} />
          <path className={s.level} d={area(home, draw)} />
          <path className={s.away} d={area(draw, () => 0)} />
        </svg>
        <span className={s.ahead} style={{ left: `${x(now)}%` }} />
        <span className={s.needle} style={{ left: `${x(now)}%` }} />
      </div>
    </Tile>
  );
}

function Xg({ match, moments, now, end, coverage, totals, label, aside }) {
  const { number } = useWords();
  const lines = useMemo(() => {
    const sides = { home: [[0, 0]], away: [[0, 0]] };
    for (const m of moments) {
      if (m.ownGoal || !Number.isFinite(m.xg)) continue;
      const line = sides[m.side],
        value = line.at(-1)[1];
      line.push([m.at, value], [m.at, value + m.xg]);
    }
    for (const side of SIDES) sides[side].push([end, sides[side].at(-1)[1]]);
    return sides;
  }, [moments, end]);
  const top = Math.max(1, lines.home.at(-1)[1], lines.away.at(-1)[1]) * 1.06;
  const path = (line) =>
    `M${line
      .map(([at, v]) => `${(100 * at) / end} ${100 - (100 * v) / top}`)
      .join("L")}`;
  return (
    <Tile title={label} aside={aside} className={s.xg}>
      <div className={s.trio}>
        {SIDES.map((side) => (
          <span key={side} data-side={side}>
            <b>{number(totals[side].xg, 2)}</b>
            <small>{clubLabel(match[side].name)}</small>
          </span>
        ))}
      </div>
      {coverage.xg && (
        <div className={s.plot}>
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {SIDES.map((side) => (
              <path
                key={side}
                className={s.line}
                data-side={side}
                d={path(lines[side])}
              />
            ))}
          </svg>
          <span className={s.ahead} style={{ left: `${(100 * now) / end}%` }} />
          <span
            className={s.needle}
            style={{ left: `${(100 * now) / end}%` }}
          />
        </div>
      )}
    </Tile>
  );
}

/* --------------------------------------------------------- the last event */
function Moment({ match, moment, changes, photo, onPlayer }) {
  const { w, number, td } = useWords();
  if (!moment)
    return (
      <Tile className={s.moment}>
        <div className={s.start}>
          <strong>0′</strong>
          <span>{w("kickOff")}</span>
        </div>
      </Tile>
    );
  const side = moment.gains || moment.side;
  const change = changes.get(moment.id);
  const who = moment.kind === "change" ? moment.cameOn : null;
  const id = who?.id || moment.playerId;
  const title = {
    goal: moment.ownGoal
      ? w("ownGoal")
      : moment.fromEvent && moment.penalty
        ? td("match.live.penaltyGoal")
        : w("goal"),
    shot: moment.outcome,
    change: w("change"),
    card: w(moment.card),
  }[moment.kind];
  return (
    <Tile className={s.moment}>
      <button
        type="button"
        key={moment.id}
        className={s.who}
        data-side={moment.side}
        onClick={() => id && onPlayer(id)}
      >
        <Media
          url={match[moment.side].imageUrl}
          name={match[moment.side].name}
          size={96}
          className={`crest ${s.ghost}`}
        />
        <Media
          kind="player"
          size={96}
          url={who?.imageUrl || moment.imageUrl || photo(id)}
          name={who?.name || moment.name}
          className={`player-avatar ${s.portrait}`}
        />
        <span>
          <small>
            {minuteOf(moment)}′ · {title}
          </small>
          <strong>{who?.name || moment.name}</strong>
          <em>
            {who ? `↔ ${moment.name}` : (moment.detail || []).join(" · ")}
          </em>
        </span>
      </button>
      <dl className={s.facts}>
        {change && (
          <div>
            <dt>
              {w("win")} {clubLabel(match[side].name)}
            </dt>
            <dd>
              {number(change.from * 100)} → {number(change.to * 100)} %
            </dd>
          </div>
        )}
        {moment.xg != null && (
          <div>
            <dt>{xgName(moment, td)}</dt>
            <dd>{number(moment.xg, 2)}</dd>
          </div>
        )}
        {moment.xgot > 0 && (
          <div>
            <dt>xGOT</dt>
            <dd>{number(moment.xgot, 2)}</dd>
          </div>
        )}
      </dl>
    </Tile>
  );
}

function SoFar({ totals, label }) {
  const { w, number } = useWords();
  return (
    <Tile title={w("soFar")} className={s.soFar}>
      <ul>
        {["shots", "framed", "box", "xg", "cards"].map((key) => {
          const home = totals.home[key],
            away = totals.away[key],
            sum = home == null || away == null ? null : home + away;
          return (
            <li key={key}>
              <b>{number(home, key === "xg" ? 2 : 0)}</b>
              <span>{key === "xg" ? label : w(key)}</span>
              <b>{number(away, key === "xg" ? 2 : 0)}</b>
              <div>
                <i
                  data-side="home"
                  style={{ width: `${sum ? (100 * home) / sum : 50}%` }}
                  data-none={!sum || undefined}
                />
                <i data-side="away" data-none={!sum || undefined} />
              </div>
            </li>
          );
        })}
      </ul>
    </Tile>
  );
}

/* --------------------------------------------------------- activity zones */
/** A team's touches as a relief that turns under the finger. */
function Relief({ surface, side, flat, angle, onAngle }) {
  const canvas = useRef(null);
  const [box, width] = useWidth(500);
  const [theme, setTheme] = useState("");
  const drag = useRef(null);
  useEffect(() => {
    const root = document.documentElement,
      { body } = document;
    // The crests are read after the first drawing: the page then puts the two colours on `body`.
    const read = () =>
      setTheme(
        [
          root.dataset.theme,
          ...["--chart-home", "--chart-away"].map((name) =>
            body.style.getPropertyValue(name),
          ),
        ].join(),
      );
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributeFilter: ["data-theme", "style"] });
    observer.observe(body, { attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, []);
  const height = Math.round(Math.min(340, width * 0.66));
  useEffect(() => {
    const node = canvas.current,
      ctx = node.getContext("2d");
    const probe = document.createElement("canvas").getContext("2d", {
      willReadFrequently: true,
    });
    const solid = (colour) => {
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = colour;
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const css = getComputedStyle(node);
    const high = solid(css.color),
      low = solid(css.backgroundColor),
      ink = css.outlineColor;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    node.width = width * ratio;
    node.height = height * ratio;
    ctx.scale(ratio, ratio);
    const columns = surface.length - 1,
      rows = surface[0].length - 1;
    const turn = flat ? 0 : (angle * Math.PI) / 180,
      tilt = flat ? 1 : 0.5,
      scale = Math.min(width / (flat ? 106 : 126), height / (flat ? 70 : 74)),
      lift = flat ? 0 : 25;
    const project = (x, y, z) => {
      const a = x - 52.5,
        b = y - 34,
        p = a * Math.cos(turn) - b * Math.sin(turn),
        q = a * Math.sin(turn) + b * Math.cos(turn);
      return [
        width / 2 + p * scale,
        height / 2 + (flat ? 0 : 26) + q * tilt * scale - z * lift * scale,
        q,
      ];
    };
    const value = (x, y) => {
      const a = Math.max(0, Math.min(columns - 1e-6, (x / 105) * columns)),
        b = Math.max(0, Math.min(rows - 1e-6, (y / 68) * rows)),
        i = Math.floor(a),
        j = Math.floor(b),
        u = a - i,
        v = b - j;
      return (
        surface[i][j] * (1 - u) * (1 - v) +
        surface[i + 1][j] * u * (1 - v) +
        surface[i][j + 1] * (1 - u) * v +
        surface[i + 1][j + 1] * u * v
      );
    };
    const shapes = [];
    const corner = (i, j) =>
      project((i / columns) * 105, (j / rows) * 68, surface[i][j]);
    for (let i = 0; i < columns; i++)
      for (let j = 0; j < rows; j++) {
        const points = [
          corner(i, j),
          corner(i + 1, j),
          corner(i + 1, j + 1),
          corner(i, j + 1),
        ];
        const level = ((surface[i][j] + surface[i + 1][j + 1]) / 2) ** 0.8;
        shapes.push({
          depth: (points[0][2] + points[2][2]) / 2,
          points,
          fill: `rgb(${low.map((c, k) => Math.round(c + (high[k] - c) * level)).join()})`,
        });
      }
    const line = (x0, y0, x1, y1, parts) => {
      for (let k = 0; k < parts; k++) {
        const at = (n) => [
          x0 + ((x1 - x0) * n) / parts,
          y0 + ((y1 - y0) * n) / parts,
        ];
        const points = [at(k), at(k + 1)].map(([x, y]) =>
          project(x, y, value(x, y) + 0.012),
        );
        shapes.push({ depth: (points[0][2] + points[1][2]) / 2 + 2.2, points });
      }
    };
    line(0, 0, 105, 0, 48);
    line(105, 0, 105, 68, 32);
    line(0, 68, 105, 68, 48);
    line(0, 0, 0, 68, 32);
    line(52.5, 0, 52.5, 68, 32);
    for (const [goal, edge, a, b] of [
      [0, 16.5, 13.84, 54.16],
      [0, 5.5, 24.84, 43.16],
      [105, 88.5, 13.84, 54.16],
      [105, 99.5, 24.84, 43.16],
    ]) {
      line(goal, a, edge, a, 8);
      line(edge, a, edge, b, 18);
      line(edge, b, goal, b, 8);
    }
    for (let k = 0; k < 40; k++) {
      const at = (n) => [
        52.5 + 9.15 * Math.cos((n * Math.PI) / 20),
        34 + 9.15 * Math.sin((n * Math.PI) / 20),
      ];
      line(...at(k), ...at(k + 1), 1);
    }
    shapes.sort((a, b) => a.depth - b.depth);
    ctx.lineJoin = "round";
    for (const { points, fill } of shapes) {
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.globalAlpha = fill ? 1 : 0.5;
      ctx.strokeStyle = fill || ink;
      ctx.lineWidth = fill ? 0.7 : 1;
      if (fill) {
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.stroke();
    }
  }, [surface, side, flat, angle, width, height, theme]);
  return (
    <div ref={box}>
      <canvas
        ref={canvas}
        className={s.relief}
        data-side={side}
        data-flat={flat || undefined}
        style={{ height }}
        onPointerDown={(e) => {
          if (flat) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, angle };
        }}
        onPointerMove={(e) => {
          if (drag.current)
            onAngle(drag.current.angle - (e.clientX - drag.current.x) * 0.4);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
    </div>
  );
}

function Zones({ match }) {
  const { w } = useWords();
  const heat = useMatchSection(match, "heatmaps").data;
  const [view, setView] = useState("relief");
  const [angle, setAngle] = useState(-24);
  const teams = useMemo(
    () =>
      SIDES.map((side) => {
        const team = heat?.teams?.find((t) => t.side === side);
        return {
          side,
          surface: team?.cells?.length
            ? touchSurface({
                // Seen from above with the attack to the right, his right is at the bottom.
                cells: team.cells.map(([x, y, n]) => [
                  x,
                  heat.grid.width - 1 - y,
                  n,
                ]),
                grid: heat.grid,
              })
            : null,
        };
      }).filter((team) => team.surface),
    [heat],
  );
  if (!teams.length) return null;
  return (
    <Tile
      title={w("zones")}
      aside={
        <Segments
          label={w("zones")}
          value={view}
          onChange={setView}
          items={["flat", "relief"].map((key) => [key, w(key)])}
        />
      }
      className={s.zones}
    >
      <div className={s.reliefs}>
        {teams.map(({ side, surface }) => (
          <figure key={side}>
            <Relief
              {...{ surface, side, angle }}
              onAngle={setAngle}
              flat={view === "flat"}
            />
            <figcaption>
              <Media
                url={match[side].imageUrl}
                name={match[side].name}
                size={20}
                className="crest"
              />
              {clubLabel(match[side].name)}
              <small>{w("attack")} →</small>
            </figcaption>
          </figure>
        ))}
      </div>
    </Tile>
  );
}

function Best({ match, grades, rows, leaderPool, onPlayer }) {
  const { w, td } = useWords();
  const byId = new Map(rows.map((row) => [row.id, row]));
  // Keep the summary's eight-player cutoff for a partial pool, then show its first five.
  const best = leadingPlayers(leaderPool, grades, { count: 8 }).slice(0, 5);
  if (!best.length) return null;
  return (
    <Tile title={w("best")} className={s.best}>
      <ol>
        {best.map((grade) => {
          const id = playerOf(grade);
          const row = byId.get(id);
          const side = (grade.teamId || row?.teamId) === match.away.id;
          return (
            <li key={id}>
              <button type="button" onClick={() => onPlayer(id)}>
                <Media
                  kind="player"
                  size={48}
                  url={grade.imageUrl || row?.imageUrl}
                  name={grade.name || row?.name}
                />
                <span>
                  <strong>{grade.name || row?.name}</strong>
                  <small>
                    <Media
                      url={match[side ? "away" : "home"].imageUrl}
                      name=""
                      size={16}
                      className="crest"
                    />
                    {row &&
                      [
                        row.goals > 0 &&
                          td(pluralKey("report.thread.goals", row.goals), {
                            count: row.goals,
                          }),
                        row.assists > 0 &&
                          td(pluralKey("report.thread.assists", row.assists), {
                            count: row.assists,
                          }),
                        row.saves > 0 &&
                          td(pluralKey("match.savesCount", row.saves), {
                            count: row.saves,
                          }),
                        row.passesTotal > 0 &&
                          w("passes", {
                            done: row.passes,
                            total: row.passesTotal,
                          }),
                      ]
                        .filter(Boolean)
                        .slice(0, 2)
                        .join(" · ")}
                  </small>
                </span>
                <Grade
                  scale={10}
                  value={matchGradeForDisplay(
                    grades.get(id),
                    row?.grade ?? grade.grade,
                  )}
                />
              </button>
            </li>
          );
        })}
      </ol>
    </Tile>
  );
}

/** A finished match on one board: the playhead moves every tile. */
export default function MatchBoard({ match, review, past, leaderPool }) {
  const f = useFootballData();
  const { w, number, ...texts } = useWords();
  const lineups = useMatchSection(match, "lineups");
  const events = useMatchSection(match, "events");
  const momentum = useMatchSection(match, "momentum");
  const players = useMatchPlayerStats(match);
  const grades = useMatchGrades(match.id);
  const rows = useMemo(() => playerRows(players.data), [players.data]);
  const told = useMemo(
    () =>
      Array.isArray(events.data?.events)
        ? settledEvents(events.data.events, match, rows)
        : null,
    [events.data, match, rows],
  );
  const view = useMemo(
    () => lineupView(lineups.data, told, rows, grades, null),
    [lineups.data, told, rows, grades],
  );
  const extra = boardExtraTime(review, told, past);
  const moments = useMemo(
    () => boardMoments(match, review, told, extra),
    [match, review, told, extra],
  );
  const end = boardEnd(moments, extra);
  const chart = useMemo(
    () => reviewedGoalClocks(probabilityLines(past, extra), review),
    [past, extra, review],
  );
  const chances = useMemo(
    () => boardChances(chart?.series ?? past?.points, moments),
    [chart, past?.points, moments],
  );
  const changes = useMemo(
    () =>
      goalChanges(
        moments.filter((m) => m.kind === "goal"),
        chart,
      ),
    [moments, chart],
  );
  const measured = useMemo(() => shotRecord(review), [review]);
  const coverage = {
    shots: !!measured,
    xg: !!measured?.total,
    countUnnamed: measured?.countUnnamed,
    cards: told != null && match.coverage?.events !== false,
  };
  const access = useAccess("matchAnalysis");
  const canReadActions = access === "open" && Boolean(review?.rows?.length);
  const actions = useMatchSection(match, "advanced/actions", canReadActions);
  const { track, moves } = useMemo(() => {
    const phases = matchPhases(actions.data, review?.rows);
    const track = phases && ballTrack(phases.actions, moments, end);
    return { track, moves: track ? goalMoves(track, phases.finishes) : [] };
  }, [actions.data, review?.rows, moments, end]);
  // A lock sells no ball where the match has no actions: the public read of the match says it.
  const topics = useMatchSection(match, "territory", access === "locked").data
    ?.topics;
  const [picked, setPicked] = useState(null);
  const [speed, setSpeed] = useState(2);
  const mode = picked || (track ? "ball" : "teams");
  const followed = mode === "ball" ? track : null;
  const head = usePlayhead(moments, end, followed, speed);
  const field = useRef(null);
  const { now } = head;
  const seen = moments.filter((m) => m.at <= now).length;
  const past_ = useMemo(() => moments.slice(0, seen), [moments, seen]);
  const elevens = useMemo(
    () => ({
      home: elevenAt(view.home, past_, "home", Infinity),
      away: elevenAt(view.away, past_, "away", Infinity),
    }),
    [view, past_],
  );
  const shots = useMemo(() => past_.filter((m) => m.from), [past_]);
  const open = useMemo(
    () => (id) => id && f.setPlayer(`${match.id}:${id}`),
    [f.setPlayer, match.id],
  );
  const points = useMemo(
    () =>
      (momentum.data?.points || []).filter((p) => Number.isFinite(p.minute)),
    [momentum.data],
  );
  const photo = useCallback(
    (id) => grades.get(id)?.imageUrl || rows.find((r) => r.id === id)?.imageUrl,
    [grades, rows],
  );
  const { play } = head;
  const onPlay = useCallback(
    (move) => {
      setPicked("ball");
      play(move.from);
      field.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    },
    [play],
  );
  if (texts.failed)
    return <Missing read={{ error: true, retry: texts.retry }} />;
  if (!texts.ready || lineups.loading || events.loading || review?.loadingShots)
    return <Skeleton data-page-loading="" label={w("pitch")} lines={6} />;
  const goal = past_.findLast((m) => m.kind === "goal");
  // Both panels follow the playhead. Only the final whistle can replace
  // the running sum with the team's figure, even if some shots are missing.
  const totals = boardTotals(past_, Infinity, coverage);
  const team = now >= end && teamXg(match);
  const shotLabel = xgName(review, texts.td);
  const label = team ? "xG" : shotLabel;
  let aside;
  if (team) {
    const sum = { home: totals.home.xg, away: totals.away.xg };
    if (coverage.xg && shotTotalsDiffer(team, sum))
      aside = (
        <small>
          {shotSumName(review, texts.td)} {number(sum.home, 2)} –{" "}
          {number(sum.away, 2)}
        </small>
      );
    for (const side of SIDES) totals[side].xg = team[side];
  }
  const last = past_.at(-1);
  const flying = past_.findLast((m) => m.kind === "shot" || m.kind === "goal");
  const final = [match.home.score, match.away.score];
  const known = final.every(Number.isInteger);
  const described = moments.findLast((m) => m.kind === "goal")?.score;
  const score =
    now >= end && known
      ? final.join("–")
      : described || (known && !final.some(Boolean)) || now === 0
        ? goal?.score || "0–0"
        : "–";
  return (
    <div className={s.root}>
      <Controls {...{ match, points, moments, end, head, score }} />
      <div className={s.side}>
        <Chances match={match} points={chances} {...{ now, end }} />
        <Xg {...{ match, moments, now, end, coverage, totals, label, aside }} />
      </div>
      <section
        ref={field}
        className={`${s.tile} ${s.field}`}
        aria-label={w("pitch")}
      >
        <header>
          <Segments
            label={w("pitch")}
            value={mode}
            onChange={setPicked}
            items={[
              ["teams", w("teams")],
              [
                "ball",
                <>
                  {w("ball")}
                  <LockMark feature="matchAnalysis" />
                </>,
              ],
            ]}
          />
          {followed && (
            <Segments
              label={w("speed")}
              value={speed}
              onChange={setSpeed}
              items={SPEEDS.map((n) => [n, `×${n}`])}
            />
          )}
        </header>
        {mode === "ball" && !track ? (
          <PlanGate
            feature="matchAnalysis"
            says="ball"
            art="network"
            title={w("ballTitle")}
            parts={[w("ballStep"), w("moves")]}
            none={topics?.momentum === false}
          >
            <Missing
              read={
                !canReadActions
                  ? { value: null }
                  : actions.loading
                    ? {}
                    : {
                        value: null,
                        error: actions.read.error,
                        retry: actions.read.retry,
                      }
              }
            />
          </PlanGate>
        ) : (
          <Pitch
            elevens={elevens}
            shots={shots}
            live={now < end ? flying : null}
            track={now < end ? followed : null}
            now={now}
            onPlayer={open}
          />
        )}
        {followed && now < end && <p className={s.told}>{w("lastTouch")}</p>}
      </section>
      <div className={s.side}>
        <Moment
          match={match}
          moment={now >= end ? goal || last : last}
          changes={changes}
          photo={photo}
          onPlayer={open}
        />
        <SoFar {...{ totals, label }} />
      </div>
      {moves.length > 0 && (
        <Tile title={w("moves")} className={s.movesTile}>
          <GoalMoves {...{ moves, match, number, w, photo, onPlay }} />
        </Tile>
      )}
      <Zones match={match} />
      <Best {...{ match, grades, rows, leaderPool }} onPlayer={open} />
    </div>
  );
}
