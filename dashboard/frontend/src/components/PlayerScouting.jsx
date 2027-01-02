"use client";
import React, { useMemo, useState } from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useActorRead from "../hooks/useActorRead.js";
import { useAccess } from "../hooks/useAccess.js";
import useWidth from "../hooks/useWidth.js";
import { actorReadParams } from "../services/actor-reads.js";
import { clubLabel } from "../services/club-names.js";
import { clockOf, halfOf, minuteOf } from "../services/match-clock.js";
import {
  finishedReadAppearances,
  seasonMetric,
} from "../services/season-player.js";
import { completeMetric } from "../services/scouting.js";
import {
  averageFinisher,
  finishingRun,
  passes,
  scoutingGames,
  teamShooters,
  totalsOf,
} from "../services/player-scouting.js";
import {
  PASS_FILTERS,
  passTotals,
  passesByMatch,
  useSeasonPasses,
} from "../services/player-passes.js";
import { Media, Missing, Segments, Skeleton } from "./UI.jsx";
import PlanGate, { LockMark } from "./PlanGate.jsx";
import PlayerPassing from "./PlayerPassing.jsx";
import PlayerFaced from "./PlayerFaced.jsx";
import PlayerPassPartners from "./PlayerPassPartners.jsx";
import Icon from "./Icon.jsx";
import { pluralKey } from "../i18n/engine.js";
import {
  formatShortIsoDate,
  localizePlayerMetricShort,
} from "../i18n/details-client.js";
import { Tile, useScoutWords } from "./PlayerScoutingParts.jsx";
import s from "./PlayerScouting.module.css";

const SEASONS_BACK = 3;
const QUALITY = [0.1, 0.2, 0.3, 0.4, 0.5];
const PARTS = ["finishing", "supply", "passing", "zones"];
const LOCKS = { supply: "playerStats", passing: "passMaps" };
const FILTER_GROUPS = [
  ["all"],
  ["left", "right", "head"],
  ["open", "counter", "dead", "penalty"],
  ["six", "box", "out"],
  ["ahead", "level", "behind"],
];
// What the strip of « Zones » can follow, match by match: the season's figures and ranks are in Statistics.
const MEASURES = [
  [
    "withBall",
    [
      "touches",
      "chancesCreated",
      "xa",
      "passesFinalThird",
      "passAccuracy",
      "dribbles",
      "wasFouled",
    ],
  ],
  [
    "withoutBall",
    [
      "recoveries",
      "tackles",
      "interceptions",
      "duelsWon",
      "duelRate",
      "clearances",
      "blocks",
    ],
  ],
];
const RATIOS = {
  passAccuracy: (row) => [row.passesAccurate, row.passesAttempted],
  duelRate: (row) => [
    row.duelsWon,
    Number.isFinite(row.duelsWon) && Number.isFinite(row.duelsLost)
      ? row.duelsWon + row.duelsLost
      : null,
  ],
};
const perMatch = (row, key) => {
  if (!RATIOS[key]) return Number.isFinite(row[key]) ? row[key] : null;
  const [part, whole] = RATIOS[key](row);
  return whole > 0 && Number.isFinite(part) ? (100 * part) / whole : null;
};

/** One column per match: `whole` behind, `part` in front, a dot per goal. A click keeps the page on that match. */
function MatchStrip({ games, value, chosen, onChoose, onRead }) {
  const { w, number } = useScoutWords();
  const bars = games.map((game) => ({ game, ...value(game) }));
  const top = Math.max(...bars.map((b) => b.whole ?? b.part ?? 0), 0.01);
  return (
    <div className={s.strip} style={{ "--games": games.length }}>
      {bars.map(({ game, part, whole, goals = 0, digits = 1 }) => (
        <button
          type="button"
          key={game.id}
          aria-pressed={chosen === game.id}
          aria-label={`${clubLabel(game.opponent.name)} ${game.own.score}–${game.opponent.score}, ${number(part, digits)}`}
          title={w("keepMatch")}
          onClick={() => onChoose(chosen === game.id ? null : game.id)}
          onPointerEnter={() => onRead(game.id)}
          onPointerLeave={() => onRead(null)}
          onFocus={() => onRead(game.id)}
          onBlur={() => onRead(null)}
        >
          <span className={s.column}>
            <span className={s.goals}>
              {Array.from({ length: goals }, (_, i) => (
                <i key={i} />
              ))}
            </span>
            <span
              className={s.bar}
              data-whole={whole != null ? "" : undefined}
              style={{ height: `${(74 * (whole ?? part ?? 0)) / top}%` }}
            >
              {whole != null && (
                <span
                  style={{ height: `${whole ? (100 * part) / whole : 0}%` }}
                />
              )}
            </span>
          </span>
          <Media
            url={game.opponent.imageUrl}
            name={game.opponent.name}
            size={20}
            className={`crest ${s.crest}`}
          />
        </button>
      ))}
    </div>
  );
}

const shotKey = (shot) => `${shot.matchId}:${shot.id}`;
const across = (y) => 68 - y;
const minute = (shot) =>
  Number.isFinite(shot.minute) ? `${minuteOf(shot)}′` : "";
const outcome = ({ goal, framed }, w) =>
  goal ? w("goal") : framed == null ? "–" : w(framed ? "saved" : "noGoal");

function ShotMap({ shots, read, onRead }) {
  const { w } = useScoutWords();
  const drawn = shots
    .filter((shot) => shot.spot)
    .sort((a, b) => a.goal - b.goal || b.xg - a.xg);
  const lit = drawn.find((shot) => shotKey(shot) === read);
  const path = (shot) =>
    shot.mouth && (
      <line
        key={shotKey(shot)}
        x1={across(shot.spot.y)}
        y1={105 - shot.spot.x}
        x2={across(shot.mouth.y)}
        y2="0"
      />
    );
  return (
    <svg
      className={s.map}
      viewBox="0 -2.6 68 51"
      role="group"
      aria-label={w("shotMap")}
      onPointerLeave={() => onRead(null)}
    >
      <rect className={s.grass} x="0" y="-2.6" width="68" height="51" />
      <g className={s.lines}>
        <path d="M0 48.4V0H68V48.4M13.84 0V16.5H54.16V0M24.84 0V5.5H43.16V0M26.69 16.5A9.15 9.15 0 0 0 41.31 16.5M25.83 48.4A9.15 9.15 0 0 1 42.17 48.4" />
        <path className={s.frame} d="M30.34 0V-1.7H37.66V0" />
      </g>
      <g className={s.flights}>{drawn.filter((shot) => shot.goal).map(path)}</g>
      {lit && <g className={s.flight}>{path(lit)}</g>}
      {drawn.map((shot) => (
        <circle
          key={shotKey(shot)}
          className={s.shot}
          data-goal={shot.goal || undefined}
          data-framed={shot.framed || undefined}
          data-lit={shotKey(shot) === read || undefined}
          cx={across(shot.spot.y)}
          cy={105 - shot.spot.x}
          r={0.55 + 1.45 * Math.sqrt(shot.xg)}
          tabIndex={0}
          role="img"
          aria-label={`${minute(shot)} ${outcome(shot, w)}`}
          onPointerEnter={() => onRead(shotKey(shot))}
          onFocus={() => onRead(shotKey(shot))}
          onClick={() => onRead(shotKey(shot))}
        />
      ))}
    </svg>
  );
}

const POST = 30.34;
const WIDE = 7.32 / 3;
const TALL = 2.44 / 3;

/** The goal as the shooter sees it: where each shot on target crossed the line. */
function GoalMouth({ shots, read, onRead }) {
  const { w } = useScoutWords();
  const framed = shots.filter((shot) => shot.framed && shot.mouth);
  const cells = Array.from({ length: 9 }, () => ({ shots: 0, goals: 0 }));
  const place = (shot) => ({
    x: 7.32 - (shot.mouth.y - POST),
    y: 2.44 - shot.mouth.z,
  });
  for (const shot of framed) {
    const at = place(shot);
    const column = Math.max(0, Math.min(2, Math.floor(at.x / WIDE)));
    const row = Math.max(0, Math.min(2, Math.floor(at.y / TALL)));
    const cell = cells[row * 3 + column];
    cell.shots++;
    if (shot.goal) cell.goals++;
  }
  const most = Math.max(1, ...cells.map((cell) => cell.shots));
  return (
    <svg
      className={s.mouth}
      viewBox="-0.35 -0.32 8.02 3.02"
      role="group"
      aria-label={w("goalMouth")}
      onPointerLeave={() => onRead(null)}
    >
      {cells.map((cell, i) => (
        <rect
          key={i}
          className={s.cell}
          x={(i % 3) * WIDE}
          y={Math.floor(i / 3) * TALL}
          width={WIDE}
          height={TALL}
          style={{
            opacity: cell.shots ? 0.08 + (0.34 * cell.shots) / most : 0,
          }}
        />
      ))}
      <path
        className={s.net}
        d={[
          ...Array.from({ length: 23 }, (_, i) => `M${(i + 1) * 0.305} 0V2.44`),
          ...Array.from({ length: 7 }, (_, i) => `M0 ${(i + 1) * 0.305}H7.32`),
        ].join("")}
      />
      <path className={s.ground} d="M-0.35 2.44H7.67" />
      <path className={s.posts} d="M0 2.44V0H7.32V2.44" />
      {framed.map((shot) => {
        const at = place(shot);
        return (
          <circle
            key={shotKey(shot)}
            className={s.shot}
            data-goal={shot.goal || undefined}
            data-framed=""
            data-lit={shotKey(shot) === read || undefined}
            cx={at.x}
            cy={at.y}
            r="0.1"
            onPointerEnter={() => onRead(shotKey(shot))}
            onClick={() => onRead(shotKey(shot))}
          />
        );
      })}
      {cells.map(
        (cell, i) =>
          cell.shots > 0 && (
            <text
              key={i}
              x={(i % 3) * WIDE + 0.12}
              y={Math.floor(i / 3) * TALL + 0.28}
            >
              {cell.goals}/{cell.shots}
            </text>
          ),
      )}
    </svg>
  );
}

const ChancesKey = () => (
  <span className={s.key}>
    <i data-line="" /> xG
  </span>
);

/** Goals in each class against the goals its chances were worth (the line across). */
function Classes({ shots, classes, of }) {
  const { w, number } = useScoutWords();
  const rows = classes.map((label) => ({ label, shots: 0, goals: 0, xg: 0 }));
  for (const shot of shots) {
    const row = rows[of(shot)];
    if (!row) continue;
    row.shots++;
    row.xg = row.xg == null || shot.xg == null ? null : row.xg + shot.xg;
    if (shot.goal) row.goals++;
  }
  const top = Math.max(1, ...rows.map((r) => Math.max(r.goals, r.xg)));
  return (
    <ol className={s.classes}>
      {rows.map((row) => (
        <li
          key={row.label}
          title={`${row.goals} ${w("goals")} · ${number(row.xg, 1)} xG · ${row.shots} ${w("shots")}`}
        >
          <b>{row.shots ? row.goals : ""}</b>
          <span className={s.well}>
            <span style={{ height: `${(100 * row.goals) / top}%` }} />
            {row.shots > 0 && row.xg != null && (
              <i style={{ bottom: `${(100 * row.xg) / top}%` }} />
            )}
          </span>
          <small>{row.label}</small>
        </li>
      ))}
    </ol>
  );
}

/** Goals minus xG over the seasons, shot after shot. */
function FinishingRun({ seasons, filter, current }) {
  const { w, signed } = useScoutWords();
  const [box, width] = useWidth(560);
  const [at, setAt] = useState(null);
  const cuts = [];
  const shots = [];
  for (const { id, games } of seasons) {
    const from = shots.length;
    for (const game of games.filter((game) => game.measured))
      for (const shot of game.shots)
        if (shot.mine && passes(filter)(shot)) shots.push({ ...shot, game });
    cuts.push({ id, from, to: shots.length });
  }
  const points = finishingRun(shots);
  if (!points) return "–";
  const height = 216,
    left = 30,
    right = 46,
    head = 10,
    foot = 24;
  const top = Math.max(3, ...points.map((p) => Math.max(p.high, p.value))),
    low = Math.min(-3, ...points.map((p) => Math.min(p.low, p.value)));
  const x = (i) =>
    left + (i / Math.max(1, shots.length)) * (width - left - right);
  const y = (v) => head + ((top - v) / (top - low)) * (height - head - foot);
  const line = (list, value, first = 0) =>
    list
      .map((p, i) => `${x(i + first).toFixed(1)} ${y(value(p)).toFixed(1)}`)
      .join("L");
  const step = top - low > 24 ? 10 : top - low > 10 ? 5 : 2;
  const ticks = [];
  for (let v = Math.ceil(low / step) * step; v <= top; v += step) ticks.push(v);
  const now = cuts.find((cut) => cut.id === current);
  const last = points.at(-1);
  const seen = at != null ? points[at] : null;
  return (
    <div ref={box} className={s.run}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`${w("overSeasons")} ${signed(last.value)}`}
        onPointerMove={(e) => {
          const { left: edge } = e.currentTarget.getBoundingClientRect();
          const i = Math.round(
            ((e.clientX - edge - left) / (width - left - right)) * shots.length,
          );
          setAt(i >= 1 && i <= shots.length ? i : null);
        }}
        onPointerLeave={() => setAt(null)}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line
              className={v === 0 ? s.zero : s.grid}
              x1={left}
              x2={width - right}
              y1={y(v)}
              y2={y(v)}
            />
            <text x={left - 7} y={y(v) + 4} textAnchor="end">
              {signed(v, 0)}
            </text>
          </g>
        ))}
        <path
          className={s.band}
          d={`M${line(points, (p) => p.high)}L${points
            .map((p, i) => `${x(i).toFixed(1)} ${y(p.low).toFixed(1)}`)
            .reverse()
            .join("L")}Z`}
        />
        {cuts.map(({ id, from, to }) => (
          <g key={id}>
            {from > 0 && (
              <line
                className={s.cut}
                x1={x(from)}
                x2={x(from)}
                y1={head}
                y2={height - foot}
              />
            )}
            {x(to) - x(from) > 44 && (
              <text
                x={(x(from) + x(to)) / 2}
                y={height - 6}
                textAnchor="middle"
                data-now={id === current || undefined}
              >
                {id.replace(/20(\d\d)/g, "$1")}
              </text>
            )}
          </g>
        ))}
        <path className={s.past} d={`M${line(points, (p) => p.value)}`} />
        {now && now.to > now.from && (
          <path
            className={s.present}
            d={`M${line(points.slice(now.from, now.to + 1), (p) => p.value, now.from)}`}
          />
        )}
        <circle
          className={s.end}
          cx={x(shots.length)}
          cy={y(last.value)}
          r="4"
        />
        <text
          className={s.endText}
          x={x(shots.length) + 9}
          y={y(last.value) + 4}
        >
          {signed(last.value)}
        </text>
        {seen && (
          <circle className={s.seen} cx={x(at)} cy={y(seen.value)} r="4.5" />
        )}
      </svg>
      <p>
        {seen ? (
          <ShotLine shot={seen.shot} game={seen.shot.game} />
        ) : (
          <>
            <i className={s.bandKey} /> {w("bandKey")}
          </>
        )}
      </p>
    </div>
  );
}

function ShotLine({ shot, game }) {
  const { w, number } = useScoutWords();
  return (
    <>
      <b>{minute(shot)}</b> {clubLabel(game.opponent.name)} · {w(shot.body)} ·{" "}
      {number(shot.xg, 2)} xG · <b>{outcome(shot, w)}</b>
    </>
  );
}

function Filters({ shots, filter, onFilter }) {
  const { w, number } = useScoutWords();
  const total = totalsOf(shots.filter(passes("all"))).xg || 1;
  const row = (key) => {
    const { shots: count, goals, xg } = totalsOf(shots.filter(passes(key)));
    if (!count && key !== filter && key !== "all") return null;
    return (
      <button
        type="button"
        key={key}
        aria-pressed={filter === key}
        onClick={() => onFilter(filter === key ? "all" : key)}
        style={{ "--share": Math.min(1, xg / total) }}
      >
        <span>{w(`filter.${key}`)}</span>
        <span>{count}</span>
        <b>{goals}</b>
        <span>{number(xg, 1)}</span>
      </button>
    );
  };
  return (
    <div className={s.filters}>
      <div className={s.filterHead} aria-hidden="true">
        <span />
        <span>{w("shotsHead")}</span>
        <span>{w("goalsHead")}</span>
        <span>xG</span>
      </div>
      {FILTER_GROUPS.map((group) => (
        <div key={group[0]}>{group.map(row)}</div>
      ))}
    </div>
  );
}

function Finishing({
  games,
  scope,
  id,
  filter,
  setFilter,
}) {
  const { w, number, signed, share } = useScoutWords();
  const f = useFootballData();
  const [read, setRead] = useState(null);
  const earlier = useMemo(
    () =>
      (f.manifest?.seasons || [])
        .map((season) => season.id)
        .filter((season) => season < f.season)
        .sort()
        .reverse()
        .slice(0, SEASONS_BACK),
    [f.manifest, f.season],
  );
  const before = [
    usePastSeason(id, earlier[0]),
    usePastSeason(id, earlier[1]),
    usePastSeason(id, earlier[2]),
  ];
  const mine = scope.flatMap((game) => game.shots.filter((shot) => shot.mine));
  const shots = mine.filter(passes(filter));
  const totals = totalsOf(shots);
  const gap = totals.xg == null ? null : totals.goals - totals.xg;
  const average = averageFinisher(shots);
  const reading = shots.find((shot) => shotKey(shot) === read);
  const gameOf = (shot) => games.find((game) => game.id === shot.matchId);
  const seasons = [
    ...before.filter((season) => season?.games.length).reverse(),
    { id: f.season, games },
  ];
  return (
    <>
      <Tile className={s.verdict}>
        <div className={s.headline}>
          <strong data-down={gap < 0 || undefined}>
            {gap == null ? "–" : signed(gap)}
          </strong>
          <span>
            {gap < 0 ? w("gapUnder") : w("gap")}
            <small>
              {filter === "all" ? w("noPenalty") : w(`filter.${filter}`)}
            </small>
          </span>
        </div>
        <dl>
          {[
            [w("goalsHead"), totals.goals],
            ["xG", number(totals.xg, 1)],
            [w("shotsHead"), totals.shots],
            [w("each"), number(totals.each, 2)],
            [
              w("framed"),
              totals.shots && totals.framed != null
                ? share(totals.framed / totals.shots)
                : "–",
            ],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {average && (
            <div className={s.average}>
              <dt>{average.above ? w("asMany") : w("asFew")}</dt>
              <dd>{share(average.share)}</dd>
            </div>
          )}
        </dl>
      </Tile>
      <Tile
        title={w("shotMap")}
        aside={
          <span className={s.key}>
            <i data-goal="" /> {w("goal")} <i data-framed="" /> {w("saved")}{" "}
            <i /> {w("noGoal")}
          </span>
        }
        className={s.mapTile}
      >
        <ShotMap shots={shots} read={read} onRead={setRead} />
        <p className={s.reading}>
          {reading ? (
            <ShotLine shot={reading} game={gameOf(reading)} />
          ) : (
            w("size")
          )}
        </p>
      </Tile>
      <Tile
        title={w("goalMouth")}
        aside={`${totals.goals}/${totals.framed ?? "–"} ${w("onTarget")}`}
        className={s.mouthTile}
      >
        <GoalMouth shots={shots} read={read} onRead={setRead} />
      </Tile>
      <Tile
        title={w("quality")}
        aside={<ChancesKey />}
        className={s.qualityTile}
      >
        <Classes
          shots={shots}
          classes={QUALITY.map((edge, i) =>
            i ? number(QUALITY[i - 1], 1) : `< ${number(edge, 1)}`,
          ).concat(`${number(QUALITY.at(-1), 1)}+`)}
          of={(shot) => {
            if (shot.xg == null) return -1;
            const at = QUALITY.findIndex((edge) => shot.xg < edge);
            return at < 0 ? QUALITY.length : at;
          }}
        />
      </Tile>
      <Tile
        title={w("minutes")}
        aside={<ChancesKey />}
        className={s.minuteTile}
      >
        <Classes
          shots={shots}
          classes={["0–15", "16–30", "31–45", "46–60", "61–75", "76+"]}
          of={(shot) => {
            if (!Number.isFinite(shot.minute)) return -1;
            const half = halfOf(shot);
            if (!half) return -1;
            return Math.min(
              5,
              Math.floor(
                Math.max(half === "second" ? 45 : 0, clockOf(shot) - 1) / 15,
              ),
            );
          }}
        />
      </Tile>
      <Tile title={w("breakdown")} className={s.filterTile}>
        <Filters shots={mine} filter={filter} onFilter={setFilter} />
      </Tile>
      <Tile
        title={w("overSeasons")}
        aside={filter === "all" ? null : w(`filter.${filter}`)}
        className={s.runTile}
      >
        <FinishingRun seasons={seasons} filter={filter} current={f.season} />
      </Tile>
    </>
  );
}

/** His matches of an earlier season, read once the tab is open. */
function usePastSeason(id, season) {
  const f = useFootballData();
  const resource = useActorRead(
    f.manifest,
    "player",
    actorReadParams(f.manifest, "player", {
      id,
      season: season || f.season,
      leagues: "all",
      include: "shots",
    }),
    { enabled: Boolean(season), refreshManifest: f.refreshManifest },
  );
  const data = season ? resource.value : null;
  return useMemo(
    () =>
      data
        ? {
            id: season,
            games: scoutingGames(
              data.matches,
              finishedReadAppearances(data).filter(
                (row) => row.playerId === id,
              ),
              id,
            ),
          }
        : null,
    [data, season, id],
  );
}

function Supply({ scope }) {
  const { w, number, share } = useScoutWords();
  const f = useFootballData();
  const team = teamShooters(scope);
  const all = totalsOf(
    scope.flatMap((game) =>
      game.shots.filter((x) => x.team && passes("all")(x)),
    ),
  );
  const own = team.find((row) => row.mine) || totalsOf([]);
  const mine = scope.flatMap((game) => game.shots.filter((shot) => shot.mine));
  const sources = ["open", "counter", "dead"].map((key) => ({
    key,
    ...totalsOf(mine.filter(passes(key))),
  }));
  const zones = ["six", "box", "out"].map((key) => ({
    key,
    ...totalsOf(mine.filter(passes(key))),
  }));
  const most = team[0]?.xg || 1;
  const row = (parts) => {
    const list = parts.filter((part) => part.shots);
    return (
      <div className={s.shares}>
        <div className={s.shareBar}>
          {list.map((part, i) => (
            <span
              key={part.key}
              data-rank={i}
              style={{ flexGrow: own.xg ? part.xg / own.xg : 0 }}
            />
          ))}
        </div>
        <ul>
          {list.map((part, i) => (
            <li key={part.key}>
              <i data-rank={i} />
              <span>{w(`filter.${part.key}`)}</span>
              <b>{own.xg ? share(part.xg / own.xg) : "–"}</b>
              <small>
                {number(part.each, 2)} {w("each")}
              </small>
            </li>
          ))}
        </ul>
      </div>
    );
  };
  return (
    <>
      <Tile className={s.verdict}>
        <div className={s.headline}>
          <strong>{all.xg ? share((own.xg || 0) / all.xg) : "–"}</strong>
          <span>
            {w("ofTeam")}
            <small>{w("whenPlaying")}</small>
          </span>
        </div>
        <dl>
          {[
            [w("shotShare"), all.shots ? share(own.shots / all.shots) : "–"],
            ["xG", number(own.xg, 1)],
            [w("teamXg"), number(all.xg, 1)],
            [
              w("perMatch"),
              scope.length && own.xg != null
                ? number(own.xg / scope.length, 2)
                : "–",
            ],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Tile>
      <Tile title={w("shooters")} aside="xG" className={s.shootersTile}>
        <ol className={s.shooters}>
          {team.slice(0, 9).map((player) => (
            <li key={player.id} data-mine={player.mine || undefined}>
              <a href={f.href("/joueurs/", { id: player.id })}>{player.name}</a>
              <span className={s.track}>
                <span style={{ width: `${(100 * player.xg) / most}%` }} />
              </span>
              <b>{number(player.xg, 1)}</b>
              <small>
                {player.shots} {w("shots")} · {player.goals} {w("goals")}
              </small>
            </li>
          ))}
        </ol>
      </Tile>
      <Tile title={w("fromWhere")} className={s.halfTile}>
        {row(zones)}
      </Tile>
      <Tile title={w("howChances")} className={s.halfTile}>
        {row(sources)}
      </Tile>
    </>
  );
}

/** Where he plays, and what the strip above follows: each measure opens its own match by match. */
function Zones({ metric, onMetric, chosen, profile, zones }) {
  const { w, number, t, td } = useScoutWords();
  const value = (key) => {
    if (chosen) return perMatch(chosen.row, key);
    const season = seasonMetric(profile, key, "per90");
    return completeMetric(profile, season) ? season.value : null;
  };
  const shown = (key) => {
    const own = value(key);
    const digits = chosen ? (key === "xa" ? 2 : 0) : RATIOS[key] ? 1 : 2;
    return number(own, digits) + (RATIOS[key] && own != null ? " %" : "");
  };
  return (
    <>
      <div className={`${s.tile} ${s.zonesTile}`}>{zones(chosen?.row)}</div>
      <Tile
        title={w("follow")}
        aside={chosen ? clubLabel(chosen.opponent.name) : w("per90")}
        className={s.figuresTile}
      >
        {MEASURES.map(([side, keys]) => (
          <div key={side}>
            <h4 className={s.side}>{w(side)}</h4>
            <ul className={s.figures}>
              {keys.map((key) => (
                <li key={key}>
                  <button
                    type="button"
                    aria-pressed={metric === key}
                    onClick={() => onMetric(key)}
                  >
                    <span>{localizePlayerMetricShort(key, t, td, key)}</span>
                    <b>{shown(key)}</b>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Tile>
    </>
  );
}

/** A block across the page; its lock comes without the tile, being a card already. */
const Wide = ({ lock, children }) => {
  const tile = <div className={`${s.tile} ${s.zonesTile}`}>{children}</div>;
  return (
    <div className={s.wide}>
      {lock ? <PlanGate {...lock}>{tile}</PlanGate> : tile}
    </div>
  );
};

/** What he does on the pitch: every block follows the same filter and the same match. Without the plan, his shots and
 *  his zones of the season stay open. */
export default function PlayerScouting({
  id,
  profile,
  matches,
  pending,
  zones,
  shotMap,
}) {
  const f = useFootballData();
  const { w, number, locale, t, td, ...texts } = useScoutWords();
  // A defender is first read without the ball.
  const [part, setPart] = useState(
    profile.role?.group === "D" ? "zones" : "finishing",
  );
  const [chosen, setChosen] = useState(null);
  const [filter, setFilter] = useState("all");
  const [passFilter, setPassFilter] = useState("all");
  const [readGame, setReadGame] = useState(null);
  const [metric, setMetric] = useState(
    profile.role?.group === "D" ? "recoveries" : "touches",
  );
  const open = useAccess("playerStats") === "open";
  const games = useMemo(
    () => scoutingGames(matches, profile.rows, id),
    [matches, profile.rows, id],
  );
  const access = useAccess("passMaps");
  const passing = part === "passing";
  const read = useSeasonPasses(
    f.season,
    passing && access === "open" ? id : "",
  );
  const byMatch = useMemo(() => {
    const data = access === "open" ? read.value : null;
    if (
      (data?.id && data.id !== id) ||
      (data?.season && data.season !== f.season)
    )
      return new Map();
    const available = passesByMatch(data);
    return new Map(
      games
        .filter((game) => available.has(game.id))
        .map((game) => [game.id, available.get(game.id)]),
    );
  }, [read.value, games, id, f.season, access]);
  const partners = (
    <Wide
      lock={{
        feature: "playerDepth",
        title: td("player.partners.title"),
        says: "partners",
        art: "network",
      }}
    >
      <PlayerPassPartners id={id} />
    </Wide>
  );
  if (texts.failed)
    return <Missing read={{ error: true, retry: texts.retry }} />;
  if (pending || !texts.ready)
    return <Skeleton label={w("scouting")} lines={6} />;
  // A goalkeeper has no shot, chance nor pass map of his own here: what he faces, where he plays, whom he plays with.
  if (profile.role?.group === "G")
    return (
      <div className={s.root} data-part="keeper">
        <Wide
          lock={{
            feature: "playerDepth",
            title: td("player.faced.title"),
            says: "faced",
            art: "network",
          }}
        >
          <PlayerFaced id={id} />
        </Wide>
        <div className={`${s.tile} ${s.zonesTile}`}>{zones()}</div>
        {partners}
      </div>
    );
  if (!games.length) return <p className={s.none}>{w("none")}</p>;
  const kept = games.find((game) => game.id === chosen);
  const scope = kept ? [kept] : games;
  const told = games.find((game) => game.id === readGame) || kept;
  const measured = scope.filter((game) => {
    if (passing) return byMatch.has(game.id);
    if (part === "finishing") return game.measured;
    if (part === "supply") return game.measured && game.shots.length > 0;
    return true;
  });
  const strips = {
    finishing: (game) => {
      if (!game.measured) return { part: null };
      const { xg, goals } = totalsOf(
        game.shots.filter((x) => x.mine && passes(filter)(x)),
      );
      return { part: xg, goals };
    },
    supply: (game) => {
      const team = game.shots.filter((x) => x.team && passes("all")(x));
      return {
        whole: game.measured && game.shots.length ? totalsOf(team).xg : null,
        part: game.measured ? totalsOf(team.filter((x) => x.mine)).xg : null,
      };
    },
    passing: (game) => {
      if (!byMatch.has(game.id)) return { part: null };
      const own = passTotals(
        byMatch.get(game.id).filter(PASS_FILTERS[passFilter]),
      );
      return {
        whole: own.passes,
        part: own.done,
        goals: own.assists,
        digits: 0,
      };
    },
  };
  const value =
    strips[part] ||
    ((game) => ({
      part: perMatch(game.row, metric),
      digits: metric === "xa" ? 2 : 0,
    }));
  const label = {
    finishing: w("stripFinishing"),
    supply: w("stripSupply"),
    passing: w("stripPassing"),
  }[part];
  const shown = told && value(told);
  return (
    <div
      className={s.root}
      data-part={!open && part === "finishing" ? "free" : part}
    >
      <div className={s.bar0}>
        <Segments
          label={td("player.tab.pitch")}
          value={part}
          onChange={setPart}
          items={PARTS.map((key) => [
            key,
            <React.Fragment key={key}>
              {w(`part.${key}`)}
              {LOCKS[key] && <LockMark feature={LOCKS[key]} />}
            </React.Fragment>,
          ])}
        />
        {kept && open && (
          <button
            type="button"
            className={s.clear}
            onClick={() => setChosen(null)}
          >
            <Media
              url={kept.opponent.imageUrl}
              name={kept.opponent.name}
              size={20}
              className="crest"
            />
            {clubLabel(kept.opponent.name)}
            <Icon name="close" />
          </button>
        )}
      </div>
      {!open && part === "finishing" && (
        <div className={`${s.tile} ${s.zonesTile}`}>{shotMap}</div>
      )}
      {!open && part === "zones" && <Wide>{zones()}</Wide>}
      {!open && (part === "finishing" || part === "supply") && (
        <div className={part === "supply" ? s.wide : s.beside}>
          <PlanGate
            feature="playerStats"
            title={part === "supply" ? w("part.supply") : w("shotsMore")}
            says="scouting"
            art="network"
          >
            {null}
          </PlanGate>
        </div>
      )}
      {passing && !byMatch.size ? (
        <div className={s.locked}>
          {access === "locked" ? (
            <p className={s.none}>{w("passesUnknown")}</p>
          ) : (
            <PlanGate
              feature="passMaps"
              says="passMaps"
              art="network"
              title={w("passTitle")}
              parts={["passMap", "directions", "zones", "byLength"].map((key) =>
                w(key),
              )}
            >
              <Missing
                read={read.value ? { ...read, value: null } : read}
                title={w("passTitle")}
              />
            </PlanGate>
          )}
        </div>
      ) : !open && !passing ? null : (
        <Tile
          title={label || localizePlayerMetricShort(metric, t, td, metric)}
          aside={
            told ? (
              <>
                {formatShortIsoDate(told.match.date, locale)} ·{" "}
                {clubLabel(told.opponent.name)} {told.own.score}–
                {told.opponent.score} ·{" "}
                <b>
                  {number(shown.part, shown.digits ?? 2)}
                  {shown.whole != null &&
                    ` / ${number(shown.whole, shown.digits ?? 2)}`}
                </b>
              </>
            ) : (
              t(pluralKey("common.match", measured.length), {
                count: measured.length,
              })
            )
          }
          className={s.stripTile}
        >
          <MatchStrip
            games={games}
            value={value}
            chosen={chosen}
            onChoose={setChosen}
            onRead={setReadGame}
          />
        </Tile>
      )}
      {passing && byMatch.size > 0 && measured.length > 0 && (
        <PlayerPassing
          {...{ games, scope: measured, byMatch }}
          filter={passFilter}
          setFilter={setPassFilter}
        />
      )}
      {passing && partners}
      {open && part === "finishing" && measured.length > 0 && (
        <Finishing
          {...{
            games,
            scope: measured,
            id,
            filter,
            setFilter,
          }}
        />
      )}
      {open && part === "supply" && measured.length > 0 && (
        <Supply scope={measured} />
      )}
      {open && !measured.length && !passing && !kept && (
        <p className={s.none}>{w("none")}</p>
      )}
      {open && part === "zones" && (
        <Zones
          metric={metric}
          onMetric={setMetric}
          chosen={kept}
          {...{ profile, zones }}
        />
      )}
    </div>
  );
}
