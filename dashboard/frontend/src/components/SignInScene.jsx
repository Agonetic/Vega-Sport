"use client";
// Beside the sign-in form (docs/COMPTES_SITE.md, section 13): a real match played again with the site's own chances.
import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import useBoxWidth from "../hooks/useBoxWidth.js";
import useCrestColours from "../hooks/useCrestColours.js";
import { cleanReplays, sceneAt, tracks } from "../services/replay-scene.js";
import { percent } from "../services/format.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Media } from "./UI.jsx";

const Crest = ({ team, className = "crest" }) => (
  <Media className={className} name={team.name} url={team.imageUrl} />
);

/** Minutes played per second, slower for a moment after a goal; then the result stays on. */
const SPEED = 7;
const REST = 16;
/** The first match opens under way: an empty chart says nothing. */
const FIRST_MINUTE = 41;

const still = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function Replay({ replays }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const [at, setAt] = useState(FIRST_MINUTE);
  const [paused, setPaused] = useState(false);
  const [box, width] = useBoxWidth(640);
  const plot = useRef(null);
  const attach = useCallback(
    (node) => {
      plot.current = node;
      box(node);
    },
    [box],
  );
  const replay = replays[index],
    { home, away } = replay,
    last = replay.points.length - 1;
  const colours = useCrestColours(home, away, { charts: false });
  const names = [clubLabel(home.name), clubLabel(away.name)];
  useEffect(() => {
    if (!still()) return;
    setPaused(true);
    setAt(last);
  }, [last]);
  // V2: a frame is only asked for while the tab is seen.
  useEffect(() => {
    if (paused) return undefined;
    let frame,
      before = performance.now();
    const tick = (now) => {
      const seconds = Math.min(0.06, Math.max(0, now - before) / 1000);
      before = now;
      setAt((v) => {
        const slow = replay.goals.some(
          (g) => v >= g.minute && v < g.minute + 1.6,
        );
        return v + seconds * SPEED * (slow ? 0.45 : 1);
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paused, replay]);
  const play = (i, from = 0) => {
    setIndex(i);
    setAt(paused && still() ? replays[i].points.length - 1 : from);
  };
  useEffect(() => {
    if (at > last + REST) play((index + 1) % replays.length);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const scene = sceneAt(replay, at),
    lines = tracks(replay, at);
  const small = width < 560,
    height = plot.current?.clientHeight || (small ? 112 : 420);
  const x = (m) => (m / last) * (width - (small ? 74 : 166)),
    y = (p) => 16 + (1 - p) * (height - (small ? 22 : 46));
  const label = scene.over
    ? t("common.finished")
    : scene.minute > 90
      ? `90+${Math.floor(scene.minute - 90)}′`
      : `${Math.floor(scene.minute)}′`;
  // Two close labels part instead of covering each other.
  const room = small ? 17 : 44,
    apart = Math.abs(y(scene.home) - y(scene.away)),
    shift = apart < room ? (room - apart) / 2 : 0,
    homeAbove = scene.home >= scene.away;
  return (
    <div className="scene" style={colours}>
      <div className="scene-score">
        <span>
          <Crest team={home} />
          {names[0]}
        </span>
        <p>
          <strong>
            {scene.score.map((n, i) => (
              <b key={`${i}-${n}`} data-side={i} data-hit={n > 0 || undefined}>
                {n}
              </b>
            ))}
          </strong>
          <time>{label}</time>
        </p>
        <span>
          <Crest team={away} />
          {names[1]}
        </span>
      </div>
      <div
        className="scene-plot"
        role="img"
        aria-label={`${t("signin.curve")}, ${names[0]} – ${names[1]}`}
        ref={attach}
      >
        <svg width={width} height={height}>
          {[lines.away, lines.home].map((line, i) => {
            const d = line
              .map(
                ([m, p], k) =>
                  `${k ? "L" : "M"}${x(m).toFixed(1)} ${y(p).toFixed(1)}`,
              )
              .join("");
            return (
              <g key={i} data-side={1 - i}>
                <path
                  className="scene-under"
                  d={`${d}L${x(line.at(-1)[0])} ${height}L0 ${height}Z`}
                />
                <path className="scene-line" d={d} />
              </g>
            );
          })}
          {scene.goals.map((g, i) => (
            <line
              key={i}
              className="scene-goal"
              data-side={Number(g.side === "away")}
              x1={x(g.minute)}
              x2={x(g.minute)}
              y1="2"
              y2={height}
            />
          ))}
        </svg>
        {scene.goals.map((g, i) => (
          <span
            key={`${index}-${i}`}
            className="scene-scorer"
            data-side={Number(g.side === "away")}
            style={{
              left: x(g.minute),
              top: y(replay.points[g.minute][g.side === "home" ? 0 : 2]),
            }}
          >
            <Media kind="player" name={g.player} url={g.imageUrl} />
          </span>
        ))}
        {[scene.home, scene.away].map((p, i) => (
          <span
            key={i}
            className="scene-chance"
            data-side={i}
            style={{
              left: x(scene.minute),
              top: y(p) + (homeAbove === (i === 0) ? -shift : shift),
            }}
          >
            <b>{percent(p)}</b>
            <span>{names[i]}</span>
          </span>
        ))}
      </div>
      <div className="scene-reel" role="group" aria-label={t("signin.replays")}>
        {replays.map((r, i) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={i === index}
            aria-label={`${clubLabel(r.home.name)} – ${clubLabel(r.away.name)}`}
            onClick={() => play(i)}
          >
            <Crest team={r.home} />
            {["home", "away"]
              .map((side) => r.goals.filter((g) => g.side === side).length)
              .join("–")}
            <Crest team={r.away} />
          </button>
        ))}
        <button
          type="button"
          className="scene-pause"
          aria-label={t(paused ? "signin.play" : "signin.pause")}
          onClick={() => {
            if (paused && at >= last) setAt(0);
            setPaused(!paused);
          }}
        >
          {paused ? (
            <Play size={16} aria-hidden="true" />
          ) : (
            <Pause size={16} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

export default function SignInScene() {
  const [replays, setReplays] = useState([]);
  useEffect(() => {
    fetch("/branding/vega/replays.json")
      .then((answer) => (answer.ok ? answer.json() : null))
      .then((body) => setReplays(cleanReplays(body)))
      .catch(() => {});
  }, []);
  return replays.length ? <Replay replays={replays} /> : null;
}
