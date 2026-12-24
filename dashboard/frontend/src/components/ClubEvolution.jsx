"use client";
// Has this club really changed, or is it chance? The figures come from
// services/club-evolution.js; failure modes: docs/FAILURE_MODES_CLUB_EVOLUTION.md.
import React, {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useLeagueSeason from "../hooks/useLeagueSeason.js";
import {
  formatClubMetric,
  localizeClubMetricLabel,
} from "../i18n/details-client.js";
import { languageMeta, pluralKey } from "../i18n/engine.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { outlook } from "../services/analysis-models.js";
import {
  clubEvolution,
  gapParts,
  HISTORY,
  leagueLevels,
  MIN_SIDE,
  moved,
  onPublished,
  presence,
  sides,
} from "../services/club-evolution.js";
import { METRICS, useReferential } from "../services/club-scout.js";
import { useSeasonProjection } from "../services/forecasts.js";
import { projectionZones } from "../services/standings-zones.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Empty, Segments, Skeleton } from "./UI.jsx";
import {
  Analysis,
  Block,
  Chart,
  Crest,
  Face,
  Findings,
  fmt,
  Legend,
  percent,
  scale,
  signed,
  toneOf,
} from "./analysis-kit.jsx";
import { evolutionStyles } from "./evolution-styles.js";

const FIVE = EUROPE_FOCUS.slice(0, 5);
const SHOWN = 8;
const PLAY = Object.fromEntries(
  [
    "shots",
    "xgPerShot",
    "bigChances",
    "touchesBox",
    "shotsAgainst",
    "bigChancesAgainst",
    "touchesBoxAgainst",
    "possession",
    "fieldTilt",
    "passAccuracy",
    "directness",
    "crosses",
    "ppda",
    "duels",
    "aerials",
    "corners",
  ].map((key) => [key, METRICS[key]]),
);
const PARTS = [
  "attOpen",
  "attSet",
  "defOpen",
  "defSet",
  "penalties",
  "context",
];
const add = (list) => list.reduce((a, b) => a + b, 0);
/** A chance as the page writes it: a tenth of a point under 10 %. */
const rare = (p) => percent(p, p < 0.0995 ? 1 : 0);
const lastName = (name) => name.split(" ").at(-1);

function useDays() {
  const { lang } = useI18n();
  return useMemo(() => {
    const format = (month) => {
      const f = new Intl.DateTimeFormat(languageMeta(lang).locale, {
        day: "numeric",
        month,
        timeZone: "UTC",
      });
      return (date) => f.format(new Date(date));
    };
    return { long: format("long"), short: format("short") };
  }, [lang]);
}

/** A figure written on its own line of the drawing. */
const Tag = ({ x, y, text, color }) => (
  <g>
    <rect
      x={x - 25}
      y={y - 11}
      width="50"
      height="22"
      rx="11"
      fill="var(--bg)"
      stroke={color}
      strokeWidth="1.5"
    />
    <text data-strong="" x={x} y={y + 4.5} textAnchor="middle">
      {text}
    </text>
  </g>
);

function Coaches({ spells, coach, n }) {
  if (spells.length < 2) return null;
  return (
    <div className="ev-coaches">
      {spells.map((s) => (
        <span
          key={s.from}
          style={{ width: `${((s.to - s.from + 1) / n) * 100}%` }}
          data-new={coach?.from === s.from || undefined}
          data-tip={`${s.name}\n${s.from + 1}–${s.to + 1}`}
        >
          {s.to - s.from < 2 ? lastName(s.name) : s.name}
        </span>
      ))}
    </div>
  );
}

function Level({ e, k, onCut }) {
  const { td } = useI18n();
  const day = useDays();
  const { rows } = e,
    n = rows.length,
    s = sides(rows, k);
  const box = useRef(null);
  const values = rows.map((m) => m.level),
    high = Math.max(1, ...values) * 1.06,
    low = Math.min(-1, ...values) * 1.06;
  const move = (event) => {
    const { left, width } = box.current.getBoundingClientRect();
    onCut(Math.round(((event.clientX - left) / width) * n));
  };
  return (
    <>
      <Coaches {...e} n={n} />
      <div className="ev-level" ref={box}>
        <Chart height={262} label={td("analysis.evo.level")}>
          {(w) => {
            const step = w / n,
              bar = Math.min(26, step * 0.56),
              y = scale(high, low, 26, 254),
              marks = [];
            for (let v = Math.ceil(low / 2) * 2; v <= high; v += 2)
              marks.push(v);
            const side = (from, to, value, error, color) => (
              <g>
                <rect
                  x={from}
                  width={to - from}
                  y={y(value + error)}
                  height={y(value - error) - y(value + error)}
                  fill={color}
                  opacity=".17"
                />
                <line
                  x1={from}
                  x2={to}
                  y1={y(value)}
                  y2={y(value)}
                  stroke={color}
                  strokeWidth="2.5"
                />
              </g>
            );
            return (
              <>
                {marks.map((v) => (
                  <line
                    key={v}
                    className={v ? "gl" : "zr"}
                    x1="0"
                    x2={w}
                    y1={y(v)}
                    y2={y(v)}
                  />
                ))}
                {rows.map((m, i) => (
                  <rect
                    key={m.id}
                    x={(i + 0.5) * step - bar / 2}
                    width={bar}
                    y={y(Math.max(0, m.level))}
                    height={Math.max(1.5, Math.abs(y(m.level) - y(0)))}
                    rx={Math.min(3, bar / 3)}
                    fill={i < k ? "var(--an-soft)" : "var(--an-a)"}
                    opacity={i < k ? 1 : 0.62}
                  />
                ))}
                {side(
                  2,
                  k * step - 3,
                  s.before,
                  s.errors[0],
                  "var(--ink-strong)",
                )}
                {side(k * step + 3, w - 2, s.after, s.errors[1], "var(--an-a)")}
                {marks.map((v) => (
                  <text key={v} x="0" y={y(v) - 4}>
                    {signed(v, 0)}
                  </text>
                ))}
                <Tag
                  x={Math.max(56, (k * step) / 2)}
                  y={y(s.before)}
                  text={signed(s.before, 2)}
                  color="var(--ink-strong)"
                />
                <Tag
                  x={(k * step + w) / 2}
                  y={y(s.after)}
                  text={signed(s.after, 2)}
                  color="var(--an-a)"
                />
              </>
            );
          }}
        </Chart>
        <div className="an-cols" data-dense={n > 20} style={{ "--n": n }}>
          {rows.map((m, i) => {
            const name = clubLabel(m.opponent.name);
            return (
              <button
                type="button"
                key={m.id}
                data-cut={i}
                aria-label={`${name} ${m.gf}–${m.ga}, ${signed(m.level, 2)}`}
                data-tip={[
                  `${m.home ? "" : "@ "}${name} ${m.gf}–${m.ga}`,
                  day.long(m.date),
                  `xG ${fmt(m.xgf, 2)} – ${fmt(m.xga, 2)}`,
                  td("analysis.evo.tip", { value: signed(m.level, 2) }),
                ].join("\n")}
                onClick={() => onCut(i)}
              >
                <em>{n <= 20 && <Crest team={m.opponent} />}</em>
                {n <= 20 && (
                  <small>
                    {m.gf}–{m.ga}
                  </small>
                )}
              </button>
            );
          })}
        </div>
        <div
          className="ev-split"
          role="slider"
          tabIndex={0}
          aria-label={td("analysis.evo.cut")}
          aria-valuemin={MIN_SIDE}
          aria-valuemax={n - MIN_SIDE}
          aria-valuenow={k}
          aria-valuetext={day.long(rows[k].date)}
          style={{ left: `${(k / n) * 100}%` }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) =>
            event.currentTarget.hasPointerCapture(event.pointerId) &&
            move(event)
          }
          onKeyDown={(event) => {
            const by = {
              ArrowLeft: -1,
              ArrowDown: -1,
              ArrowRight: 1,
              ArrowUp: 1,
            }[event.key];
            if (!by) return;
            event.preventDefault();
            onCut(k + by);
          }}
        >
          <b>{day.short(rows[k].date)}</b>
        </div>
      </div>
    </>
  );
}

function Luck({ e, k, name, clubs, rebound }) {
  const { td } = useI18n();
  const chance = e.test.chance(k),
    own = e.test.at(k),
    { draws } = e.test;
  const bars = useMemo(() => {
    const top = Math.max(draws.at(-1), own) * 1.04,
      out = new Array(34).fill(0);
    for (const v of draws) out[Math.min(33, Math.floor((v / top) * 34))]++;
    return { top, out, most: Math.max(...out) };
  }, [draws, own]);
  return (
    <>
      <div className="an-big">
        <b>{rare(chance)}</b>
        <span>{td("analysis.evo.luckText")}</span>
      </div>
      <Chart height={190} fill label={td("analysis.evo.luck")}>
        {(w, h) => {
          const x = (own / bars.top) * w,
            step = w / 34;
          return (
            <>
              {bars.out.map((count, i) => {
                const tall = (count / bars.most) * (h - 48);
                return (
                  <rect
                    key={i}
                    x={i * step + 1}
                    width={step - 2}
                    y={h - 20 - tall}
                    height={tall}
                    rx="2"
                    fill={
                      ((i + 0.5) / 34) * bars.top >= own
                        ? "var(--an-a)"
                        : "var(--an-soft)"
                    }
                  />
                );
              })}
              <line className="zr" x1="0" x2={w} y1={h - 20} y2={h - 20} />
              <line
                x1={x}
                x2={x}
                y1="18"
                y2={h - 20}
                stroke="var(--ink-strong)"
                strokeWidth="1.5"
              />
              <text
                data-strong=""
                x={x}
                y="12"
                textAnchor={
                  x > w * 0.7 ? "end" : x < w * 0.3 ? "start" : "middle"
                }
              >
                {name}
              </text>
              <text x="0" y={h - 5}>
                {td("analysis.evo.luckNone")}
              </text>
              <text x={w} y={h - 5} textAnchor="end">
                {td("analysis.evo.luckSharp")}
              </text>
            </>
          );
        }}
      </Chart>
      <p className="an-card">
        {chance < 0.05
          ? td("analysis.evo.luckLeague", {
              count: clubs,
              share: percent(1 - (1 - chance) ** clubs),
            })
          : [
              td("analysis.evo.luckNo", { gap: fmt(e.test.needs(k), 1) }),
              rebound && td("analysis.evo.luckCoach"),
            ]
              .filter(Boolean)
              .join(" ")}
      </p>
    </>
  );
}

function Why({ rows, k }) {
  const { td } = useI18n();
  const s = sides(rows, k),
    parts = gapParts(rows, k);
  let from = s.before;
  const steps = PARTS.map((key) => {
    const step = { key, value: parts[key], from, to: from + parts[key] };
    from = step.to;
    return step;
  });
  const all = [0, s.before, ...steps.map((p) => p.to)],
    x = scale(Math.min(...all) - 0.15, Math.max(...all) + 0.15, 0, 100);
  const row = (label, value, mark, end) => (
    <div className="an-row" key={label} data-end={end}>
      <strong>{label}</strong>
      <span className="an-axis">
        <u style={{ left: `${x(0)}%` }} />
        {mark}
      </span>
      <b>{signed(value, 2)}</b>
    </div>
  );
  return (
    <div className="an-rows ev-why">
      {row(
        td("analysis.evo.before"),
        s.before,
        <b data-mark="soft" style={{ left: `${x(s.before)}%` }} />,
        true,
      )}
      {steps.map((p) =>
        row(
          td(`analysis.evo.part.${p.key}`),
          p.value,
          <i
            data-down={p.value < 0}
            style={{
              left: `${x(Math.min(p.from, p.to))}%`,
              width: `${Math.max(0.6, Math.abs(x(p.to) - x(p.from)))}%`,
            }}
          />,
        ),
      )}
      {row(
        td("analysis.evo.after"),
        s.after,
        <b data-mark="a" style={{ left: `${x(s.after)}%` }} />,
        true,
      )}
    </div>
  );
}

function Who({ rows, k, dossier, pending }) {
  const f = useFootballData();
  const { t, td } = useI18n();
  const list = useMemo(
    () => presence(rows, k, dossier.data?.appearances, dossier.id),
    [rows, k, dossier.data, dossier.id],
  );
  if (pending) return <Skeleton label={t("ui.loading")} lines={6} />;
  const group = (key, players) => (
    <div>
      <h4>{td(`analysis.evo.${key}`)}</h4>
      {players.length ? (
        players.map((p) => (
          <Link
            className="an-row"
            key={p.id}
            prefetch={false}
            href={f.href("/joueurs/", { id: p.id })}
          >
            <Face name={p.name} url={p.imageUrl} />
            <span>
              <strong className="an-cut">{p.name}</strong>
              <span className="ev-min" aria-hidden="true">
                <i
                  data-down={p.change < 0}
                  style={{
                    left: `${100 * Math.min(p.before, p.after)}%`,
                    width: `${100 * Math.abs(p.change)}%`,
                  }}
                />
                <s style={{ left: `${100 * p.after}%` }} />
              </span>
            </span>
            <output>
              <small>{fmt(100 * p.before, 0)} →</small> {percent(p.after)}
            </output>
          </Link>
        ))
      ) : (
        <p className="an-note">{td("analysis.evo.nobody")}</p>
      )}
    </div>
  );
  return (
    <div className="ev-who">
      {group(
        "less",
        list
          .slice(-5)
          .reverse()
          .filter((p) => p.change < -0.05),
      )}
      {group(
        "more",
        list.slice(0, 5).filter((p) => p.change > 0.05),
      )}
    </div>
  );
}

function Play({ rows, k, clubs }) {
  const { td, lang } = useI18n();
  const [all, setAll] = useState(false);
  const { list } = useMemo(() => moved(rows, k, PLAY), [rows, k]);
  const clear = list.filter((m) => m.clear).length,
    locale = languageMeta(lang).locale;
  return (
    <Block
      id="evo-play"
      title={td("analysis.evo.play")}
      tools={
        <>
          <span className="an-key">
            {clear
              ? td(pluralKey("analysis.evo.playClear", clear), {
                  count: clear,
                  total: list.length,
                })
              : td("analysis.evo.playNone", { total: list.length })}
          </span>
          <Legend
            items={[
              ["soft", td("analysis.evo.before")],
              ["plus", td("analysis.evo.better")],
              ["minus", td("analysis.evo.worse")],
            ]}
          />
          {list.length > SHOWN && (
            <button
              type="button"
              className="ev-chip"
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {td(all ? "analysis.evo.fewer" : "analysis.evo.all", {
                count: all ? SHOWN : list.length,
              })}
            </button>
          )}
        </>
      }
    >
      <div className="an-rows ev-play">
        {list.slice(0, all ? list.length : SHOWN).map((m) => {
          const metric = METRICS[m.key],
            others = clubs
              .map((c) => c.values?.[m.key])
              .filter((v) => Number.isFinite(v)),
            x = scale(
              Math.min(...others, m.before, m.after),
              Math.max(...others, m.before, m.after),
              2,
              98,
            ),
            down = (m.after - m.before) * metric.better < 0,
            write = (v) => formatClubMetric(metric, v, locale);
          return (
            <div className="an-row" key={m.key} data-clear={m.clear}>
              <span>
                <strong>
                  {localizeClubMetricLabel(m.key, td, metric.label)}
                </strong>
                {m.clear && (
                  <span className="ev-tag">{td("analysis.evo.clear")}</span>
                )}
              </span>
              <span
                className="an-axis"
                data-plain={!metric.better || undefined}
              >
                {others.map((v, i) => (
                  <q key={i} style={{ left: `${x(v)}%` }} />
                ))}
                <i
                  data-down={down}
                  style={{
                    left: `${x(Math.min(m.before, m.after))}%`,
                    width: `${Math.abs(x(m.after) - x(m.before))}%`,
                  }}
                />
                <b data-mark="soft" style={{ left: `${x(m.before)}%` }} />
                <b data-down={down} style={{ left: `${x(m.after)}%` }} />
              </span>
              <output>
                {write(m.before)} → {write(m.after)}
              </output>
            </div>
          );
        })}
      </div>
      <p className="an-note">{td("analysis.evo.playNote")}</p>
    </Block>
  );
}

function Past({ rising }) {
  const { td } = useI18n();
  const [kept, low, high] = HISTORY.kept,
    whole = (v) => signed(100 * v, 0);
  return (
    <Block
      id="evo-past"
      title={td("analysis.evo.past")}
      tools={
        <Legend
          items={[
            ["plus", td("analysis.evo.up")],
            ["minus", td("analysis.evo.down")],
          ]}
        />
      }
    >
      <div className="an-big">
        <b>{whole(kept)} %</b>
        <span>
          {td("analysis.evo.pastText", { low: whole(low), high: whole(high) })}
        </span>
      </div>
      <Chart height={208} label={td("analysis.evo.past")}>
        {(w) => {
          const x = (i) => 74 + (i * (w - 132)) / 2,
            y = scale(1, -1, 20, 176);
          const line = (key, on) => {
            const { path, range } = HISTORY[key],
              color = `var(--an-${key === "up" ? "plus" : "minus"})`;
            return (
              <g key={key} opacity={on ? 1 : 0.42}>
                <rect
                  x={x(2) - 7}
                  width="14"
                  y={y(range[1])}
                  height={y(range[0]) - y(range[1])}
                  rx="7"
                  fill={color}
                  opacity=".25"
                />
                <polyline
                  points={path.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
                  fill="none"
                  stroke={color}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
                {path.map((v, i) => (
                  <circle
                    key={i}
                    cx={x(i)}
                    cy={y(v)}
                    r="5"
                    fill={color}
                    stroke="var(--bg)"
                    strokeWidth="2"
                  />
                ))}
                <text
                  data-strong=""
                  x={x(0) - 12}
                  y={y(path[0]) + 4}
                  textAnchor="end"
                >
                  {signed(path[0], 2)}
                </text>
                <text
                  data-strong=""
                  x={x(1)}
                  y={y(path[1]) + (path[1] > 0 ? -12 : 21)}
                  textAnchor="middle"
                >
                  {signed(path[1], 2)}
                </text>
                {on && (
                  <text data-strong="" x={x(2) + 14} y={y(path[2]) + 4}>
                    {signed(path[2], 2)}
                  </text>
                )}
              </g>
            );
          };
          return (
            <>
              <line className="zr" x1="0" x2={w} y1={y(0)} y2={y(0)} />
              {line(rising ? "down" : "up", false)}
              {line(rising ? "up" : "down", true)}
              <text x={x(0)} y="204" textAnchor="middle">
                {td("analysis.evo.before")}
              </text>
              <text x={x(1)} y="204" textAnchor="middle">
                {td("analysis.evo.after")}
              </text>
              <text x={w} y="204" textAnchor="end">
                {td("analysis.evo.next")}
              </text>
            </>
          );
        }}
      </Chart>
      <p className="an-note">
        {td("analysis.evo.pastNote", {
          up: HISTORY.up.cases,
          down: HISTORY.down.cases,
        })}
      </p>
    </Block>
  );
}

/** The league's season from here: today's odds, and those of a level that lasts. */
function useOutlook(dossier, shift) {
  const league = dossier.league?.id;
  const projection = useSeasonProjection(league, dossier.season);
  const season = useLeagueSeason(league, dossier.season, Boolean(projection));
  const team = projection?.teams?.find((row) => row.id === dossier.id);
  const today = useMemo(
    () =>
      team?.places &&
      season.matches &&
      outlook(season.matches, {
        club: dossier.id,
        official: projection.teams,
      }),
    [team, season.matches, dossier.id, projection],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cache = useMemo(() => new Map(), [today]);
  if (!today) return { pending: Boolean(projection && season.loading) };
  const zones = projectionZones(league, projection.teams),
    count = team.places.length,
    promoted = zones.filter((z) => z === "promotion").length,
    drop = zones.findIndex((z) => z?.startsWith("relegation"));
  const goals = [
    { key: "title", from: 1, to: 1, sign: 1 },
    { key: "top", from: 1, to: promoted || 4, sign: 1 },
    drop > 0 && { key: "down", from: drop + 1, to: count, sign: -1 },
  ].filter(Boolean);
  /** The season with this share of the change kept; none of it is the published one. */
  const at = (share) => {
    if (!share) return { places: team.places, points: team.projectedPoints };
    const gain = +(share * shift).toFixed(4);
    if (!cache.has(gain)) {
      const read = outlook(season.matches, {
        club: dossier.id,
        official: projection.teams,
        shift: gain,
      });
      cache.set(gain, {
        places: onPublished(read.places, today.places, team.places),
        points: team.projectedPoints + read.points - today.points,
      });
    }
    return cache.get(gain);
  };
  const share = (read, goal) => add(read.places.slice(goal.from - 1, goal.to));
  return { goals, at, share };
}

function Scenario({ future }) {
  const { td } = useI18n();
  const [kept, setKept] = useState(0);
  const shown = useDeferredValue(kept);
  const today = future.at(0),
    read = future.at(shown / 100),
    top = Math.max(0.12, ...today.places, ...read.places),
    n = read.places.length;
  const ordinal = (goal) =>
    goal.key === "title"
      ? td("analysis.evo.title")
      : td("analysis.evo.places", goal);
  return (
    <Block
      id="evo-next"
      title={td("analysis.evo.if")}
      tools={
        <span className="an-key">
          <span>
            {td("analysis.evo.ifShare")} <b>{percent(kept / 100)}</b>
          </span>
        </span>
      }
    >
      <div className="ev-slide">
        <input
          type="range"
          min="0"
          max="100"
          step="10"
          value={kept}
          aria-label={td("analysis.evo.ifShare")}
          aria-valuetext={percent(kept / 100)}
          style={{ "--v": `${kept}%` }}
          onChange={(event) => setKept(+event.target.value)}
        />
        <div>
          <span>{td("analysis.evo.ifNone")}</span>
          <span>{td("analysis.evo.ifAll")}</span>
        </div>
      </div>
      <dl className="ev-outs">
        <div>
          <dt>{td("analysis.evo.points")}</dt>
          <dd>{fmt(read.points, 0)}</dd>
          <small>
            {shown
              ? td("analysis.evo.today", { value: fmt(today.points, 0) })
              : td("analysis.evo.end")}
          </small>
        </div>
        {future.goals.map((goal) => {
          const now = future.share(today, goal),
            then = future.share(read, goal);
          return (
            <div key={goal.key}>
              <dt>{ordinal(goal)}</dt>
              <dd
                className={
                  shown ? toneOf((then - now) * goal.sign, 0.01) : undefined
                }
              >
                {percent(then)}
              </dd>
              <small>
                {shown
                  ? td("analysis.evo.today", { value: percent(now) })
                  : td("analysis.evo.now")}
              </small>
            </div>
          );
        })}
      </dl>
      <Chart height={150} label={td("analysis.evo.final")}>
        {(w) => {
          const step = w / n,
            tall = (p) => (p / top) * 112;
          return (
            <>
              {read.places.map((p, i) => (
                <g
                  key={i}
                  data-tip={[
                    td("analysis.evo.place", { place: i + 1 }),
                    percent(p, 1),
                    shown &&
                      td("analysis.evo.today", {
                        value: percent(today.places[i], 1),
                      }),
                  ]
                    .filter(Boolean)
                    .join("\n")}
                >
                  <rect
                    x={i * step}
                    width={step}
                    y="0"
                    height="130"
                    fill="transparent"
                  />
                  <rect
                    x={i * step + 2}
                    width={step - 4}
                    y={130 - tall(p)}
                    height={tall(p)}
                    rx="3"
                    fill="var(--an-a)"
                  />
                  {shown > 0 && (
                    <rect
                      x={i * step + 2}
                      width={step - 4}
                      y={130 - tall(today.places[i])}
                      height={tall(today.places[i])}
                      rx="3"
                      fill="none"
                      stroke="var(--ink-strong)"
                      strokeOpacity=".55"
                    />
                  )}
                  <text x={(i + 0.5) * step} y="145" textAnchor="middle">
                    {i + 1}
                  </text>
                </g>
              ))}
              <line className="zr" x1="0" x2={w} y1="130" y2="130" />
            </>
          );
        }}
      </Chart>
    </Block>
  );
}

const judge = (clubs) => {
  const levels = leagueLevels(clubs);
  return clubs.flatMap((club) => {
    const e = clubEvolution(clubs, club.id, levels);
    if (!e) return [];
    const k = e.test.best,
      s = sides(e.rows, k);
    return [
      {
        club,
        gap: s.after - s.before,
        chance: e.test.chance(k),
        date: e.rows[k].date,
      },
    ];
  });
};

function Everyone({ dossier }) {
  const f = useFootballData();
  const { t, td } = useI18n();
  const day = useDays();
  const league = dossier.league;
  const own = FIVE.some((l) => l.id === league?.id);
  const [wide, setWide] = useState(false);
  const five = useReferential(wide ? FIVE : null);
  // The club's own figures come first: its league is read once they are on screen.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 250);
    return () => window.clearTimeout(timer);
  }, []);
  const near = useMemo(
    () => (ready ? judge(dossier.clubs) : null),
    [ready, dossier.clubs],
  );
  const far = useMemo(
    () =>
      wide && five.status === "ready"
        ? five.value.flatMap((read) => judge(read.clubs))
        : null,
    [wide, five.status, five.value],
  );
  const list = wide ? far : near,
    failed = wide && five.status === "error";
  const href = (id) => f.href("/clubs/", { id, clubView: "evolution" });
  const tip = (c) =>
    [
      clubLabel(c.club.name),
      td("analysis.evo.findLevelAt", {
        value: signed(c.gap, 2),
        date: day.long(c.date),
      }),
      td("analysis.evo.mapChance", { chance: rare(c.chance) }),
    ].join("\n");
  const count = list?.filter((c) => c.chance < 0.05).length;
  return (
    <Block
      id="evo-map"
      title={td("analysis.evo.map")}
      tools={
        <Segments
          label={td("analysis.evo.scope")}
          value={wide ? "five" : "league"}
          onChange={(next) => setWide(next === "five")}
          items={[
            ["league", league?.name || ""],
            ["five", td("analysis.evo.five")],
          ]}
        />
      }
    >
      {failed ? (
        <Empty>{td("analysis.evo.failed")}</Empty>
      ) : !list ? (
        <Skeleton label={t("ui.loading")} lines={8} />
      ) : (
        <div className="ev-map">
          <Field list={list} self={dossier.id} href={href} tip={tip} />
          <div>
            <p className="ev-say">
              {td(pluralKey("analysis.evo.mapSay", count), {
                count,
                total: list.length,
                chance: fmt(list.length * 0.05, list.length < 60 ? 1 : 0),
              })}
            </p>
            <div className="an-rows ev-top">
              {[...list]
                .sort((a, b) => a.chance - b.chance)
                .slice(0, 6)
                .map((c) => (
                  <Link
                    className="an-row"
                    key={c.club.id}
                    prefetch={false}
                    data-on={c.club.id === dossier.id && (own || !wide)}
                    href={href(c.club.id)}
                  >
                    <Crest team={c.club} />
                    <span>
                      <strong className="an-cut">
                        {clubLabel(c.club.name)}
                      </strong>
                      <small>{day.short(c.date)}</small>
                    </span>
                    <b className={toneOf(c.gap)}>{signed(c.gap, 2)}</b>
                    <output>{rare(c.chance)}</output>
                  </Link>
                ))}
            </div>
          </div>
        </div>
      )}
    </Block>
  );
}

/** Each club's gap across, how rare it is upwards. */
function Field({ list, self, href, tip }) {
  const { td } = useI18n();
  const gaps = list.map((c) => c.gap),
    depth = 3.15,
    y = scale(-depth, 0, 24, 302),
    rarity = (p) => y(Math.log10(Math.max(p, 0.0008))),
    across = (w) => scale(Math.min(...gaps), Math.max(...gaps), 62, w - 22);
  return (
    <Chart
      height={330}
      label={td("analysis.evo.map")}
      className="an-points"
      over={(w) => {
        const x = across(w);
        return [...list]
          .sort((a, b) => b.chance - a.chance)
          .map((c) => {
            const me = c.club.id === self,
              named = me || c.chance < 0.1;
            return (
              <Link
                key={c.club.id}
                href={href(c.club.id)}
                prefetch={false}
                data-dot={named ? undefined : ""}
                data-tone={me ? "me" : undefined}
                aria-label={tip(c).replaceAll("\n", ", ")}
                data-tip={tip(c)}
                style={{ left: x(c.gap), top: rarity(c.chance) }}
              >
                {named && <Crest team={c.club} />}
              </Link>
            );
          });
      }}
    >
      {(w) => (
        <>
          {[1, 0.1, 0.01, 0.001].map((p) => (
            <g key={p}>
              <line
                className="gl"
                x1="0"
                x2={w}
                y1={rarity(p)}
                y2={rarity(p)}
              />
              <text x="0" y={rarity(p) - 4}>
                {percent(p, p < 0.01 ? 1 : 0)}
              </text>
            </g>
          ))}
          <line
            className="md"
            x1="0"
            x2={w}
            y1={rarity(0.05)}
            y2={rarity(0.05)}
          />
          <text x={w} y={rarity(0.05) - 5} textAnchor="end">
            {td("analysis.evo.threshold")}
          </text>
          <line
            className="zr"
            x1={across(w)(0)}
            x2={across(w)(0)}
            y1="14"
            y2="306"
          />
          <text x="0" y="326">
            ← {td("analysis.evo.falling")}
          </text>
          <text x={w} y="326" textAnchor="end">
            {td("analysis.evo.rising")} →
          </text>
        </>
      )}
    </Chart>
  );
}

export default function ClubEvolution({ dossier, detailState, nav }) {
  const { td } = useI18n();
  const day = useDays();
  const e = useMemo(
    () => clubEvolution(dossier.clubs, dossier.id),
    [dossier.clubs, dossier.id],
  );
  const [cut, setCut] = useState(null);
  const k = e ? e.test.clamp(cut ?? e.test.best) : 0;
  const calm = useDeferredValue(k);
  const s = e && sides(e.rows, k),
    gap = s ? s.after - s.before : 0,
    calmSides = e && sides(e.rows, calm);
  const future = useOutlook(
    dossier,
    calmSides ? calmSides.after - calmSides.mean : 0,
  );
  if (!e)
    return (
      <Analysis data-club-evolution="">
        {nav}
        <Empty>{td("analysis.evo.few")}</Empty>
      </Analysis>
    );
  const since = day.long(e.rows[k].date),
    arrival = e.coach?.usable && k === e.coach.from,
    chance = e.test.chance(k);
  const goal =
    future.goals &&
    future.goals
      .map((g) => ({
        ...g,
        now: future.share(future.at(0), g),
        then: future.share(future.at(1), g),
      }))
      .sort((a, b) => Math.abs(b.then - b.now) - Math.abs(a.then - a.now))[0];
  const modes = [
    ["best", td("analysis.evo.sharpest")],
    e.coach?.usable && ["coach", e.coach.name],
  ].filter(Boolean);
  return (
    <Analysis data-club-evolution="">
      <style href="vega-evolution" precedence="match-summary">
        {evolutionStyles}
      </style>
      {nav}
      <Findings
        items={[
          {
            value: signed(gap, 2),
            text: td("analysis.evo.findLevel", { date: since }),
            tone: toneOf(gap),
            to: "evo-level",
          },
          {
            value: rare(chance),
            text: td("analysis.evo.findChance"),
            to: "evo-luck",
          },
          {
            value: s.points.map((p) => fmt(p, 2)).join(" → "),
            text: td("analysis.evo.findPoints"),
            tone: toneOf(s.points[1] - s.points[0]),
            to: "evo-level",
          },
          goal && {
            value: `${percent(goal.now)} → ${percent(goal.then)}`,
            text: td(
              goal.key === "title"
                ? "analysis.evo.findTitle"
                : "analysis.evo.findPlaces",
              goal,
            ),
            tone: toneOf((goal.then - goal.now) * goal.sign, 0.01),
            to: "evo-next",
          },
        ]}
      />
      <div className="an-grid">
        <Block
          id="evo-level"
          title={td("analysis.evo.level")}
          tools={
            (modes.length > 1 || k !== e.test.best) && (
              <Segments
                label={td("analysis.evo.cut")}
                value={k === e.test.best ? "best" : arrival ? "coach" : ""}
                onChange={(mode) =>
                  setCut(mode === "best" ? null : e.coach.from)
                }
                items={modes}
              />
            )
          }
        >
          <Level e={e} k={k} onCut={(next) => setCut(e.test.clamp(next))} />
          <p className="an-note">{td("analysis.evo.levelNote")}</p>
        </Block>
        <Block id="evo-luck" title={td("analysis.evo.luck")}>
          <Luck
            e={e}
            k={k}
            name={clubLabel(dossier.name)}
            clubs={dossier.clubs.length}
            rebound={arrival && gap > 0}
          />
        </Block>
      </div>
      <div className="an-grid" data-even="true">
        <Block
          id="evo-why"
          title={td("analysis.evo.why")}
          tools={<span className="an-key">{td("analysis.evo.perMatch")}</span>}
        >
          <Why rows={e.rows} k={k} />
        </Block>
        <Block
          id="evo-who"
          title={td("analysis.evo.who")}
          tools={<span className="an-key">{td("analysis.evo.minutes")}</span>}
        >
          <Who
            rows={e.rows}
            k={k}
            dossier={dossier}
            pending={
              dossier.detailed === false &&
              !["ready", "error"].includes(detailState?.status)
            }
          />
        </Block>
      </div>
      <Play rows={e.rows} k={calm} clubs={dossier.clubs} />
      <div className="an-grid" data-even="true">
        <Past rising={gap > 0} />
        {future.goals && <Scenario future={future} />}
        {future.pending && <Skeleton label={td("analysis.evo.if")} lines={7} />}
      </div>
      <Everyone dossier={dossier} />
    </Analysis>
  );
}
