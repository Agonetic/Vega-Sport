"use client";
// A day of matches read three times: what the model expected, what the chances deserved and
// what happened; or, before kick-off, how open each match is and what it weighs.
import React, { useMemo, useState } from "react";
import Link from "next/link";
import "../i18n/details-client.js";
import { useFootball } from "../hooks/FootballContext.jsx";
import useDayAnalysis from "../hooks/useDayAnalysis.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatClock, useVisitorTimeZone } from "../i18n/formatters.js";
import { groupByCompetition } from "../services/calendar-week.js";
import {
  competitionIndex,
  fixtureCompetition,
} from "../services/competition-identity.js";
import { dayReview } from "../services/day-review.js";
import { useMatchWinProbability } from "../services/forecasts.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Empty, Media, Segments, Skeleton } from "./UI.jsx";
import {
  Analysis,
  Block,
  Chart,
  Crest,
  Findings,
  fmt,
  path,
  percent,
  scale,
  signed,
  Three,
  ticks,
} from "./analysis-kit.jsx";
import useBoxWidth from "../hooks/useBoxWidth.js";

const finite = Number.isFinite;
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const top = (chances) => Math.max(chances.home, chances.draw, chances.away);
const favourite = (c) => Math.max(c.home, c.away);
const best = (list, value) =>
  list.reduce((a, b) => (!a || value(b) > value(a) ? b : a), null);

const scoreOf = (m) => `${m.home.score}–${m.away.score}`;
const names = (m) => [clubLabel(m.home.name), clubLabel(m.away.name)];
const played = (m) => names(m).join(` ${scoreOf(m)} `);
const coming = (m) => names(m).join(" – ");

function Pairs({ height, marks, label, picked, onPick, children }) {
  const [box, width] = useBoxWidth(640);
  const small = width < 520,
    H = height(small);
  const { drawn, placed } = marks({ width, small, H });
  return (
    <div className="an-chart an-pairs" ref={box} style={{ height: H }}>
      <svg width={width} height={H} role="img" aria-label={label}>
        {children({ width, small, H })}
        {drawn}
      </svg>
      {placed.map(({ m, x, y, tip, odd }) => (
        <button
          type="button"
          key={m.id}
          data-match={m.id}
          data-odd={odd || undefined}
          data-tip={tip}
          aria-label={tip.replaceAll("\n", ", ")}
          aria-pressed={m.id === picked}
          style={{ left: x, top: y }}
          onClick={() => onPick(m.id)}
        >
          <Crest team={m.home} />
          <Crest team={m.away} />
        </button>
      ))}
    </div>
  );
}

/** Goal difference by row, gap in expected goals across: the tinted corners contradict. */
function ChancesAndGoals({ list, picked, onPick }) {
  const { td } = useI18n();
  const goals = (m) => m.home.score - m.away.score,
    chances = (m) => m.home.xg - m.away.xg;
  const reach = Math.max(2, ...list.map((m) => Math.abs(chances(m)))) * 1.12,
    low = Math.min(-2, ...list.map(goals)),
    high = Math.max(2, ...list.map(goals)),
    rows = high - low + 1;
  const frame = (width, H) => ({
    left: 30,
    right: width - 8,
    top: 26,
    bottom: H - 40,
    x: scale(-reach, reach, 30, width - 8),
    y: scale(low - 0.5, high + 0.5, H - 40, 26),
  });
  return (
    <Pairs
      label={td("analysis.day.map")}
      height={(small) =>
        small ? rows * 50 + 66 : Math.max(400, rows * 46 + 66)
      }
      picked={picked}
      onPick={onPick}
      marks={({ width, small, H }) => {
        const { left, right, x, y } = frame(width, H),
          band = y(0) - y(1),
          w = small ? 38 : 48,
          h = small ? 21 : 23,
          most = Math.max(1, Math.floor(band / h));
        const placed = [];
        for (let gap = low; gap <= high; gap++) {
          const row = list
            .filter((m) => goals(m) === gap)
            .sort((a, b) => chances(a) - chances(b));
          // The fewest lines on which the row's marks do not cover each other.
          let kept = null;
          for (let lines = 1; lines <= most; lines++) {
            const ends = Array(lines).fill(-1e9);
            let covered = 0;
            const put = row.map((m) => {
              const at = clamp(x(chances(m)), left + w / 2, right - w / 2);
              let line = ends.findIndex((end) => at - end >= w);
              if (line < 0) {
                line = ends.indexOf(Math.min(...ends));
                covered += w - (at - ends[line]);
              }
              ends[line] = at;
              return {
                m,
                x: at,
                y:
                  y(gap) + (line - (lines - 1) / 2) * Math.min(h, band / lines),
                odd: m.verdict.contradicts,
                tip: `${played(m)}\nxG ${fmt(m.home.xg, 2)} – ${fmt(m.away.xg, 2)}`,
              };
            });
            if (!kept || covered < kept.covered) kept = { covered, put };
            if (!covered) break;
          }
          placed.push(...kept.put);
        }
        return { placed, drawn: null };
      }}
    >
      {({ width, small, H }) => {
        const { left, right, top: head, bottom, x, y } = frame(width, H);
        const tint = "color-mix(in srgb,var(--an-minus) 9%,transparent)";
        return (
          <>
            <rect
              x={left}
              y={head}
              width={x(0) - left}
              height={y(0.5) - head}
              fill={tint}
            />
            <rect
              x={x(0)}
              y={y(-0.5)}
              width={right - x(0)}
              height={bottom - y(-0.5)}
              fill={tint}
            />
            {Array.from({ length: rows }, (_, i) => low + i).map((gap) => (
              <g key={gap}>
                <line
                  className="gl"
                  x1={left}
                  x2={right}
                  y1={y(gap + 0.5)}
                  y2={y(gap + 0.5)}
                />
                <text x={left - 8} y={y(gap) + 4} textAnchor="end">
                  {signed(gap, 0)}
                </text>
              </g>
            ))}
            <line className="gl" x1={left} x2={right} y1={bottom} y2={bottom} />
            {ticks(-reach, reach, small ? 4 : 8).map((v) => (
              <text key={v} x={x(v)} y={bottom + 16} textAnchor="middle">
                {signed(v, 1)}
              </text>
            ))}
            <line className="zr" x1={x(0)} x2={x(0)} y1={head} y2={bottom} />
            <text x="0" y={head - 11}>
              {td("analysis.day.goalGap")}
            </text>
            <text x={left + 8} y={head + 16}>
              {td("analysis.day.awayBetter")}
            </text>
            <text x={right - 8} y={bottom - 9} textAnchor="end">
              {td("analysis.day.homeBetter")}
            </text>
            <text x={(left + right) / 2} y={H - 5} textAnchor="middle">
              {td("analysis.day.xgGap")}
            </text>
          </>
        );
      }}
    </Pairs>
  );
}

/** Cup ties change no table: a day that has too few league matches is read by its goals. */
const weighed = (list) => {
  const staked = list.filter((m) => m.stakes.length);
  return staked.length >= 3 ? staked : null;
};

/** How open each match is across; upwards what it weighs, or its expected goals. */
function OpenAndHeavy({ list: all, picked, onPick }) {
  const { td } = useI18n();
  const staked = weighed(all),
    list = staked || all;
  const weight = (m) =>
    staked
      ? 100 * m.stakes[0].gap
      : (m.rates?.home || 0) + (m.rates?.away || 0);
  const light = staked ? 0 : Math.floor(Math.min(...list.map(weight))),
    heavy = Math.max(staked ? 12 : 3, ...list.map(weight)) * 1.12,
    sure = Math.max(0.6, ...list.map((m) => favourite(m.forecast))) + 0.03;
  const frame = (width, H) => ({
    left: 32,
    right: width - 20,
    top: 24,
    bottom: H - 40,
    x: scale(0.3, sure, width - 20, 32),
    y: scale(light, heavy, H - 40, 24),
  });
  return (
    <Pairs
      label={td(staked ? "analysis.day.weigh" : "analysis.day.openGoals")}
      height={(small) => (small ? 380 : 420)}
      picked={picked}
      onPick={onPick}
      marks={({ width, small, H }) => {
        const { left, right, top: head, bottom, x, y } = frame(width, H),
          w = small ? 38 : 48,
          h = small ? 21 : 25,
          used = [];
        const placed = [...list]
          .sort((a, b) => weight(b) - weight(a))
          .map((m) => {
            const ax = x(favourite(m.forecast)),
              ay = y(weight(m)),
              at = clamp(ax, left + w / 2, right);
            const taken = (v) =>
              v < head ||
              v > bottom ||
              used.some(
                (u) => Math.abs(u[0] - at) < w && Math.abs(u[1] - v) < h,
              );
            let to = ay;
            for (let k = 1; k <= 16 && taken(to); k++)
              to = ay + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 11;
            // No room left in its column: the list below still has it.
            if (taken(to)) return null;
            used.push([at, to]);
            const stake = m.stakes[0];
            const club = stake && (stake.club === m.home.id ? m.home : m.away);
            return {
              m,
              x: at,
              y: to,
              ax,
              ay,
              tip: [
                coming(m),
                `${td("analysis.day.favourite")} : ${percent(favourite(m.forecast))}`,
                stake &&
                  `${clubLabel(club.name)}, ${td(`analysis.goal.${stake.key}`)} : ${percent(stake.odds.loss)} → ${percent(stake.odds.win)}`,
              ]
                .filter(Boolean)
                .join("\n"),
            };
          })
          .filter(Boolean);
        return {
          placed,
          drawn: placed
            .filter((p) => Math.abs(p.y - p.ay) > 3)
            .map((p) => (
              <g key={p.m.id}>
                <line
                  x1={p.ax}
                  x2={p.x}
                  y1={p.ay}
                  y2={p.y}
                  stroke="var(--muted)"
                />
                <circle cx={p.ax} cy={p.ay} r="2.5" fill="var(--ink-strong)" />
              </g>
            )),
        };
      }}
    >
      {({ width, small, H }) => {
        const { left, right, top: head, bottom, x, y } = frame(width, H);
        return (
          <>
            {ticks(0.3, sure, small ? 3 : 6).map((v) => (
              <g key={v}>
                <line
                  className="gl"
                  x1={x(v)}
                  x2={x(v)}
                  y1={head}
                  y2={bottom}
                />
                <text x={x(v)} y={bottom + 16} textAnchor="middle">
                  {fmt(100 * v, 0)} %
                </text>
              </g>
            ))}
            {ticks(light, heavy, 5).map((v) => (
              <g key={v}>
                <line className="gl" x1={left} x2={right} y1={y(v)} y2={y(v)} />
                <text x={left - 8} y={y(v) + 4} textAnchor="end">
                  {fmt(v, 0)}
                </text>
              </g>
            ))}
            <text x="0" y={head - 11}>
              {td(staked ? "analysis.day.stakePoints" : "analysis.day.goals")}
            </text>
            {staked && !small && (
              <text data-strong="" x={right - 4} y={head + 14} textAnchor="end">
                {td("analysis.day.openHeavy")}
              </text>
            )}
            <text x={(left + right) / 2} y={H - 5} textAnchor="middle">
              {td("analysis.day.favourite")}
            </text>
          </>
        );
      }}
    </Pairs>
  );
}

/** Home win, draw and away win stacked, minute by minute. */
function Curve({ answer }) {
  const { td } = useI18n();
  const points = answer?.points || [];
  if (points.length < 2) return null;
  const H = 150,
    end = points.at(-1).minute;
  return (
    <Chart height={H} label={td("analysis.day.curve")}>
      {(w) => {
        const x = scale(points[0].minute, end, 0, w),
          y = scale(0, 1, H - 18, 6);
        const home = points.map((p) => [x(p.minute), y(p.home)]),
          draw = points.map((p) => [x(p.minute), y(p.home + p.draw)]);
        const back = (line) => path([...line].reverse()).replace("M", "L");
        return (
          <>
            <path
              d={`${path(home)}L${w} ${y(0)}L0 ${y(0)}Z`}
              fill="color-mix(in srgb,var(--an-a) 80%,var(--bg))"
            />
            <path
              d={`${path(draw)}${back(home)}Z`}
              fill="color-mix(in srgb,var(--muted) 34%,var(--bg))"
            />
            <path
              d={`M0 ${y(1)}L${w} ${y(1)}${back(draw)}Z`}
              fill="color-mix(in srgb,var(--an-b) 80%,var(--bg))"
            />
            {(answer.events || [])
              .filter((e) => e.kind === "goal")
              .map((e, i) => (
                <g key={i}>
                  <line
                    x1={x(Math.min(end, e.minute))}
                    x2={x(Math.min(end, e.minute))}
                    y1="6"
                    y2={H - 18}
                    stroke="var(--ink-strong)"
                    strokeDasharray="2 3"
                  />
                  <circle
                    cx={x(Math.min(end, e.minute))}
                    cy={e.side === "home" ? H - 27 : 15}
                    r="5"
                    fill="var(--ink-strong)"
                    stroke="var(--bg)"
                    strokeWidth="2"
                  />
                </g>
              ))}
            {[0, 15, 30, 45, 60, 75, 90, 105, 120]
              .filter((v) => v <= end && (v === end || end - v > 6))
              .map((v) => (
                <text
                  key={v}
                  x={x(v)}
                  y={H - 3}
                  textAnchor={
                    v === 0 ? "start" : v >= end - 1 ? "end" : "middle"
                  }
                >
                  {v}′
                </text>
              ))}
          </>
        );
      }}
    </Chart>
  );
}

const Share = ({ chances, value }) =>
  chances ? (
    <span className="an-share">
      <span aria-hidden="true">
        <i style={{ flex: chances.home }} />
        <i style={{ flex: chances.draw }} />
        <i style={{ flex: chances.away }} />
      </span>
      <b className={value < 0.25 ? "an-down" : undefined}>{percent(value)}</b>
    </span>
  ) : (
    <span className="an-note an-right">–</span>
  );

const Duel = ({ home, away, most, digits }) =>
  finite(home) && finite(away) ? (
    <span className="an-duel">
      <span>{fmt(home, digits)}</span>
      <i style={{ width: `${(100 * home) / most}%` }} />
      <i style={{ width: `${(100 * away) / most}%` }} />
      <span>{fmt(away, digits)}</span>
    </span>
  ) : (
    <span />
  );

function Stake({ stake, match }) {
  const { td } = useI18n();
  const team = stake.club === match.home.id ? match.home : match.away;
  const x = (v) => `${100 * v}%`;
  return (
    <span
      className="an-row"
      style={{ "--cols": "minmax(0,1fr) minmax(0,1.3fr) 82px" }}
    >
      <span className="an-id">
        <Crest team={team} />
        <span>
          <strong className="an-cut">{clubLabel(team.name)}</strong>
          <small className="an-cut">{td(`analysis.goal.${stake.key}`)}</small>
        </span>
      </span>
      <span className="an-axis" aria-hidden="true">
        <u data-now="" style={{ left: x(stake.now) }} />
        <em style={{ left: x(stake.odds.loss), width: x(stake.gap) }} />
        <b data-down="true" style={{ left: x(stake.odds.loss) }} />
        <b style={{ left: x(stake.odds.win) }} />
      </span>
      <output>
        {percent(stake.odds.loss)} → {percent(stake.odds.win)}
      </output>
    </span>
  );
}

function Card({ match, league, clock, href }) {
  const { t, td } = useI18n();
  const answer = useMatchWinProbability(match.id, match.finished);
  const { verdict } = match;
  const most = Math.max(
    3,
    ...(match.finished
      ? [match.home.xg, match.away.xg]
      : [match.rates?.home, match.rates?.away]
    ).filter(finite),
  );
  const line = (label, children) => (
    <span className="an-line">
      <span>{label}</span>
      {children}
    </span>
  );
  return (
    <Block
      id="day-match"
      title={league.name}
      tools={
        <Link className="an-link" href={href} prefetch={false}>
          {match.finished
            ? td("analysis.day.openMatch")
            : t("calendar.preMatch")}
        </Link>
      }
    >
      <div className="an-score" data-picked={match.id}>
        <span className="an-id">
          <Crest team={match.home} />
          <span className="an-cut">{clubLabel(match.home.name)}</span>
        </span>
        <b>{match.finished ? scoreOf(match) : clock(match)}</b>
        <span className="an-id">
          <span className="an-cut">{clubLabel(match.away.name)}</span>
          <Crest team={match.away} />
        </span>
      </div>
      <div style={{ display: "grid", gap: 8, margin: "12px 0 16px" }}>
        {match.finished ? (
          <>
            {match.before &&
              line(td("analysis.day.before"), <Three chances={match.before} />)}
            {verdict?.earned &&
              line(td("analysis.deserved"), <Three chances={verdict.earned} />)}
            {line(
              "xG",
              <Duel
                home={match.home.xg}
                away={match.away.xg}
                most={most}
                digits={2}
              />,
            )}
          </>
        ) : (
          <>
            {match.forecast &&
              line(
                td("analysis.day.forecast"),
                <Three chances={match.forecast} />,
              )}
            {match.rates &&
              line(
                td("analysis.day.goals"),
                <Duel {...match.rates} most={most} digits={2} />,
              )}
          </>
        )}
      </div>
      {match.finished && answer?.points?.length > 1 && (
        <>
          <p className="an-note" style={{ margin: "0 0 8px" }}>
            {td("analysis.day.curve")}
          </p>
          <Curve answer={answer} />
        </>
      )}
      {!match.finished && match.stakes.length > 0 && (
        <>
          <p className="an-note" style={{ margin: "0 0 4px" }}>
            {td("analysis.day.changes")}
          </p>
          {match.stakes.map((stake) => (
            <Stake key={stake.club} stake={stake} match={match} />
          ))}
        </>
      )}
    </Block>
  );
}

const ORDERS = {
  past: {
    surprise: (m) => 1 - (m.verdict.chance ?? 2),
    unfair: (m) => 1 - (m.verdict.deserved ?? 2),
    control: (m) => Math.abs(m.verdict.xgGap ?? -1e-9),
  },
  next: {
    stake: (m) => m.stakes[0]?.gap ?? -1,
    open: (m) => -favourite(m.forecast),
    goals: (m) => (m.rates ? m.rates.home + m.rates.away : -1),
  },
};

function Games({ list, mode, picked, onPick, leagueOf, clock }) {
  const { td } = useI18n();
  const orders = ORDERS[mode];
  const [chosen, setOrder] = useState(null);
  const order = orders[chosen] ? chosen : Object.keys(orders)[0];
  const rows = [...list].sort((a, b) => orders[order](b) - orders[order](a));
  const most = Math.max(
    3,
    ...list
      .flatMap((m) =>
        mode === "past"
          ? [m.home.xg, m.away.xg]
          : [m.rates?.home, m.rates?.away],
      )
      .filter(finite),
  );
  const team = (t, away) => (
    <span className="an-id" data-away={away || undefined}>
      {away && <Crest team={t} />}
      <strong className="an-cut">{clubLabel(t.name)}</strong>
      {!away && <Crest team={t} />}
    </span>
  );
  return (
    <Block
      id="day-games"
      title={td(`analysis.day.list.${mode}`)}
      tools={
        <Segments
          label={td("analysis.day.sort")}
          value={order}
          onChange={setOrder}
          items={Object.keys(orders).map((key) => [
            key,
            td(`analysis.day.sort.${key}`),
          ])}
        />
      }
    >
      <div className="an-rows" data-games={mode}>
        <div className="an-row an-game an-head an-wide" aria-hidden="true">
          <span style={{ gridColumn: "1/6" }} />
          <span data-cell="1">
            {td(
              mode === "past"
                ? "analysis.day.colBefore"
                : "analysis.day.forecast",
            )}
          </span>
          <span data-cell="2">
            {td(
              mode === "past"
                ? "analysis.day.colDeserved"
                : "analysis.day.goals",
            )}
          </span>
          <span
            data-cell="3"
            className={mode === "past" ? undefined : "an-right"}
          >
            {mode === "past" ? "xG" : td("analysis.day.colStake")}
          </span>
        </div>
        <div className="an-row an-game an-head an-phone" aria-hidden="true">
          <span />
          <span data-cell="1">
            {td(mode === "past" ? "analysis.day.before" : "analysis.day.short")}
          </span>
          <span data-cell="2">{td("analysis.deserved")}</span>
          <span data-cell="3">{td("analysis.day.sort.stake")}</span>
        </div>
        {rows.map((m) => {
          const stake = m.stakes[0];
          return (
            <button
              type="button"
              className="an-row an-game"
              key={m.id}
              data-match={m.id}
              aria-pressed={m.id === picked}
              onClick={() => onPick(m.id, true)}
            >
              <Media
                className="crest an-league"
                name={leagueOf(m).name}
                url={leagueOf(m).imageUrl}
              />
              {team(m.home)}
              {mode === "past" ? (
                <>
                  <b data-home="">{m.home.score}</b>
                  <b data-away="">{m.away.score}</b>
                </>
              ) : (
                <time>{clock(m)}</time>
              )}
              {team(m.away, true)}
              <span data-cell="1">
                {mode === "past" ? (
                  <Share chances={m.before} value={m.verdict.chance} />
                ) : (
                  <Share chances={m.forecast} value={top(m.forecast)} />
                )}
              </span>
              <span data-cell="2">
                {mode === "past" ? (
                  <Share
                    chances={m.verdict.earned}
                    value={m.verdict.deserved}
                  />
                ) : (
                  <Duel {...m.rates} most={most} digits={1} />
                )}
              </span>
              <span data-cell="3">
                {mode === "past" ? (
                  <Duel
                    home={m.home.xg}
                    away={m.away.xg}
                    most={most}
                    digits={2}
                  />
                ) : stake ? (
                  <span
                    className="an-id"
                    style={{ justifyContent: "flex-end" }}
                  >
                    <Crest team={stake.club === m.home.id ? m.home : m.away} />
                    <small>{td(`analysis.goal.${stake.key}`)}</small>
                    <b>{fmt(100 * stake.gap, 0)}</b>
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </Block>
  );
}

export default function DayAnalysis({ entries }) {
  const f = useFootball();
  const { t, td, locale } = useI18n();
  const timeZone = useVisitorTimeZone();
  const index = useMemo(
    () => competitionIndex(f.competitions, f.data?.competitions, f.catalog),
    [f.competitions, f.data?.competitions, f.catalog],
  );
  const groups = useMemo(
    () =>
      groupByCompetition(entries, {
        followed: new Set(f.preferences?.favoriteLeagueIds || []),
        name: (id) => index.get(id)?.name || id,
      }),
    [entries, f.preferences?.favoriteLeagueIds, index],
  );
  const read = useDayAnalysis(groups);
  const [wanted, setMode] = useState(null);
  const [picked, setPicked] = useState(null);
  const past = useMemo(() => {
    const list = (read.matches || []).filter((m) => m.finished);
    const verdicts = dayReview(list);
    const known = new Map(verdicts.verdicts.map((v) => [v.id, v]));
    return {
      review: verdicts,
      list: list
        .filter((m) => known.has(m.id))
        .map((m) => ({ ...m, verdict: known.get(m.id) })),
    };
  }, [read.matches]);
  const next = useMemo(
    () => (read.matches || []).filter((m) => !m.finished && m.forecast),
    [read.matches],
  );
  if (read.error)
    return (
      <div role="alert" className="notice notice-warning calendar-error">
        {read.error}{" "}
        <button className="button button-secondary" onClick={read.retry}>
          {t("errors.retry")}
        </button>
      </div>
    );
  if (!read.matches) return <Skeleton label={t("ui.loading")} lines={10} />;
  // Played matches nothing is known about (no forecast, no expected goals) stay in the list view.
  const told = past.list.filter((m) => m.verdict.before || m.verdict.earned);
  const mode =
    wanted && (wanted === "past" ? told : next).length
      ? wanted
      : told.length && told.length >= next.length
        ? "past"
        : "next";
  const list = mode === "past" ? told : next;
  if (!list.length) return <Empty>{td("analysis.day.none")}</Empty>;
  const byId = new Map(list.map((m) => [m.id, m]));
  const leagueOf = (m) =>
    index.get(m.league) ||
    fixtureCompetition(
      entries.find((e) => e.fixture.id === m.id).fixture,
      index,
    );
  const clock = (m) =>
    m.kickoff == null
      ? t("calendar.tbd")
      : formatClock(m.kickoff, locale, timeZone);
  const pick = (id, move) => {
    setPicked(id);
    if (move && window.innerWidth <= 1180)
      requestAnimationFrame(() =>
        document
          .getElementById("day-match")
          ?.scrollIntoView({ block: "start", behavior: "smooth" }),
      );
  };
  const { review } = past;
  const surprise = byId.get(review.surprise?.id),
    unfair = byId.get(review.unfair?.id);
  const heavy = best(
      next.filter((m) => m.stakes.length),
      (m) => m.stakes[0].gap,
    ),
    open = best(next, (m) => -favourite(m.forecast)),
    goals = best(
      next.filter((m) => m.rates),
      (m) => m.rates.home + m.rates.away,
    ),
    sure = best(next, (m) => favourite(m.forecast));
  const chosen =
    byId.get(picked) ||
    (mode === "past" ? unfair || surprise : heavy || open) ||
    list[0];
  const mapped = mode === "past" ? list.filter((m) => m.verdict.earned) : list;
  const clubOf = (m, id) =>
    clubLabel((id === m.home.id ? m.home : m.away).name);
  return (
    <Analysis data-day-analysis={mode}>
      {told.length > 0 && next.length > 0 && (
        <Segments
          label={td("analysis.day.which")}
          value={mode}
          onChange={setMode}
          items={[
            ["past", `${td("analysis.day.played")} · ${told.length}`],
            ["next", `${td("analysis.day.coming")} · ${next.length}`],
          ]}
        />
      )}
      <Findings
        items={
          mode === "past"
            ? [
                review.forecast > 0 && {
                  value: `${review.favouritesWon}/${review.forecast}`,
                  text: td("analysis.day.findFavourites", {
                    expected: fmt(review.favouritesExpected, 0),
                  }),
                  to: "day-games",
                },
                surprise && {
                  value: percent(review.surprise.chance),
                  text: td("analysis.day.findSurprise", {
                    match: played(surprise),
                  }),
                  to: "day-games",
                },
                unfair && {
                  value: percent(review.unfair.deserved),
                  text: td("analysis.day.findUnfair", {
                    match: played(unfair),
                  }),
                  tone: "an-down",
                  to: "day-map",
                },
                review.withXg > 0 && {
                  value: `${review.contradictions}/${review.withXg}`,
                  text: td("analysis.day.findContradict"),
                  to: "day-map",
                },
              ]
            : [
                heavy && {
                  value: `${fmt(100 * heavy.stakes[0].gap, 0)} pts`,
                  text: td("analysis.day.findStake", {
                    club: clubOf(heavy, heavy.stakes[0].club),
                    goal: td(`analysis.goal.${heavy.stakes[0].key}`),
                    match: coming(heavy),
                  }),
                  to: "day-map",
                },
                {
                  value: percent(favourite(open.forecast)),
                  text: td("analysis.day.findOpen", { match: coming(open) }),
                  to: "day-map",
                },
                goals && {
                  value: fmt(goals.rates.home + goals.rates.away),
                  text: td("analysis.day.findGoals", { match: coming(goals) }),
                  to: "day-games",
                },
                {
                  value: percent(favourite(sure.forecast)),
                  text: td("analysis.day.findSure", { match: coming(sure) }),
                  to: "day-games",
                },
              ]
        }
      />
      <div className="an-grid">
        {mapped.length > 0 && (
          <Block
            id="day-map"
            title={td(
              mode === "past"
                ? "analysis.day.map"
                : weighed(mapped)
                  ? "analysis.day.weigh"
                  : "analysis.day.openGoals",
            )}
          >
            {mode === "past" ? (
              <ChancesAndGoals list={mapped} picked={chosen.id} onPick={pick} />
            ) : (
              <OpenAndHeavy list={mapped} picked={chosen.id} onPick={pick} />
            )}
          </Block>
        )}
        <Card
          key={chosen.id}
          match={chosen}
          league={leagueOf(chosen)}
          clock={clock}
          href={f.href("/matchs/", {
            id: chosen.id,
            competition: chosen.league,
            sourceSeason: chosen.season,
            from: "calendar",
          })}
        />
      </div>
      <Games
        list={list}
        mode={mode}
        picked={chosen.id}
        onPick={pick}
        leagueOf={leagueOf}
        clock={clock}
      />
      {told.length + next.length < read.total && (
        <p className="an-note">
          {td("analysis.day.coverage", {
            count: told.length + next.length,
            total: read.total,
          })}
        </p>
      )}
    </Analysis>
  );
}
