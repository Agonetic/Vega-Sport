"use client";
// What a player's level is made of and whether it lasts, whether he finishes above his
// chances, how he does against the best, and what his club would lose without him.
import React, { lazy, Suspense, useMemo, useState } from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useAgeCurves from "../hooks/useAgeCurves.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useTools } from "../i18n/tools.js";
import { ToolLink } from "./ToolLink.jsx";
import { formatOrdinal } from "../i18n/engine.js";
import { formatDayMonthIso } from "../i18n/details-client.js";
import {
  atLeast,
  goalsDistribution,
  trend,
} from "../services/analysis-models.js";
import { aheadAtAge } from "../services/level-analysis.js";
import { useEuropeLevels } from "../services/club-scout.js";
import { useWholeRanking } from "../services/power-ranking.js";
import { shotSituation } from "../services/season-shots.js";
import { clubLabel } from "./HomeCommon.jsx";
import SelectPill from "./SelectPill.jsx";
import { Empty, Segments, Skeleton } from "./UI.jsx";
import { SwapBoard } from "./analysis-boards.jsx";
import {
  Analysis,
  Block,
  Chart,
  Findings,
  fmt,
  Legend,
  path,
  percent,
  scale,
  signed,
  ticks,
  toneOf,
} from "./analysis-kit.jsx";
import PlanGate from "./PlanGate.jsx";

const PlayerTruth = lazy(() => import("./PlayerTruth.jsx"));

const finite = Number.isFinite;
const PEERS = 8;
/** A grade needs this long on the pitch to say something about the opponent. */
const MIN_MINUTES = 45;
const TALENTS = [
  ["creation", "player.family.creation"],
  ["progression", "player.family.progression"],
  ["finishing", "player.family.finishing"],
  ["retention", "player.family.security"],
  ["defence", "player.family.defending"],
];
const lastName = (name) =>
  String(name || "")
    .split(" ")
    .slice(-1)[0];

function AgeChart({ curves, id, names, versus }) {
  const { td } = useI18n();
  const all = [...curves.values()].flat();
  const H = 320;
  const low = Math.min(...all.map((p) => p.score)),
    high = Math.max(...all.map((p) => p.score));
  const from = Math.floor(Math.min(...all.map((p) => p.age))),
    to = Math.ceil(Math.max(...all.map((p) => p.age)));
  const order = [...curves.keys()].sort(
    (a, b) => (a === id) - (b === id) || (a === versus) - (b === versus),
  );
  return (
    <Chart height={H} label={td("analysis.player.age")}>
      {(w) => {
        const x = scale(from, to, 30, w - (w > 600 ? 70 : 16)),
          y = scale(low - 3, high + 3, H - 26, 12);
        return (
          <>
            {ticks(low - 3, high + 3, 6).map((v) => (
              <g key={v}>
                <line className="gl" x1="30" x2={w} y1={y(v)} y2={y(v)} />
                <text x="0" y={y(v) + 4}>
                  {fmt(v, 0)}
                </text>
              </g>
            ))}
            {ticks(from, to, w > 600 ? 10 : 5)
              .filter(Number.isInteger)
              .map((v) => (
                <text key={v} x={x(v)} y={H - 6} textAnchor="middle">
                  {td("analysis.player.years", { age: v })}
                </text>
              ))}
            {order.map((key) => {
              const line = curves.get(key),
                me = key === id,
                other = key === versus;
              const color = me
                ? "var(--an-a)"
                : other
                  ? "var(--an-b)"
                  : "var(--an-soft)";
              const last = line.at(-1);
              // On a phone the name goes on the side its line does not come from.
              const falls = line.length > 1 && line.at(-2).score > last.score;
              return (
                <g key={key} data-curve={key}>
                  <path
                    d={path(line.map((p) => [x(p.age), y(p.score)]))}
                    fill="none"
                    stroke={color}
                    strokeWidth={me ? 3 : other ? 2.25 : 1.5}
                  />
                  {line.map((p) => (
                    <circle
                      key={p.season}
                      cx={x(p.age)}
                      cy={y(p.score)}
                      r={me || other ? 5 : 3.5}
                      fill={color}
                      stroke="var(--bg)"
                      strokeWidth="2"
                      data-tip={[
                        names.get(key),
                        `${p.season} : ${fmt(p.score)}`,
                        td("analysis.player.years", { age: Math.floor(p.age) }),
                      ].join("\n")}
                    />
                  ))}
                  {(me || other) && (
                    <text
                      data-strong=""
                      x={x(last.age) + (w > 600 ? 10 : 0)}
                      y={y(last.score) + (w > 600 ? 4 : falls ? 20 : -11)}
                      textAnchor={w > 600 ? "start" : "end"}
                    >
                      {lastName(names.get(key))}
                    </text>
                  )}
                </g>
              );
            })}
          </>
        );
      }}
    </Chart>
  );
}

/** How many goals the same shots usually give, with what he scored. */
function Finishing({ spread, goals }) {
  const { td } = useI18n();
  const H = 262,
    end = Math.max(
      goals + 1,
      spread.length - 1 - [...spread].reverse().findIndex((p) => p > 0.001),
    ),
    list = Array.from({ length: end + 1 }, (_, k) => spread[k] || 0),
    top = Math.max(...list);
  return (
    <Chart height={H} label={td("analysis.player.finishing")}>
      {(w) => {
        const bw = w / list.length,
          y = scale(0, top, H - 20, 24),
          at = (goals + 0.5) * bw;
        return (
          <>
            {list.map((p, k) => (
              <rect
                key={k}
                x={k * bw + 1}
                width={Math.max(1, bw - 2)}
                y={y(p)}
                height={H - 20 - y(p)}
                rx={Math.min(3, bw / 3)}
                fill={k >= goals ? "var(--an-plus)" : "var(--an-soft)"}
                data-tip={`${td("analysis.player.goalsCount", { goals: k })}\n${percent(p, 1)}`}
              />
            ))}
            <line className="zr" x1="0" x2={w} y1={H - 20} y2={H - 20} />
            <line
              x1={at}
              x2={at}
              y1="24"
              y2={H - 20}
              stroke="var(--ink-strong)"
              strokeWidth="1.5"
            />
            <text
              data-strong=""
              x={at}
              y="15"
              textAnchor={
                at > w * 0.8 ? "end" : at < w * 0.2 ? "start" : "middle"
              }
            >
              {td("analysis.player.scored", { goals })}
            </text>
            {ticks(0, end, 6)
              .filter(Number.isInteger)
              .map((k) => (
                <text key={k} x={(k + 0.5) * bw} y={H - 4} textAnchor="middle">
                  {k}
                </text>
              ))}
          </>
        );
      }}
    </Chart>
  );
}

function AgainstLevel({ points, line }) {
  const { td, locale } = useI18n();
  const H = 320;
  const X = points.map((p) => p.x),
    low = Math.min(...X),
    high = Math.max(...X),
    pad = (high - low || 1) * 0.05,
    yLow = Math.max(0, Math.floor(Math.min(...points.map((p) => p.y)) - 0.5));
  const mean = X.reduce((a, b) => a + b, 0) / X.length;
  const middle = line.intercept + line.slope * mean;
  return (
    <Chart height={H} label={td("analysis.player.opponents")}>
      {(w) => {
        const x = scale(low - pad, high + pad, 30, w - 8),
          y = scale(yLow, 10, H - 40, 10);
        // The slope's own range, turned around the middle of the cloud.
        const edge = (v, sign) =>
          middle + (line.slope + sign * 1.96 * line.error) * (v - mean);
        const at = (v, s) => [
          x(v),
          y(Math.max(yLow, Math.min(10, edge(v, s)))),
        ];
        return (
          <>
            {ticks(yLow, 10, 5).map((v) => (
              <g key={v}>
                <line className="gl" x1="30" x2={w} y1={y(v)} y2={y(v)} />
                <text x="0" y={y(v) + 4}>
                  {fmt(v, 0)}
                </text>
              </g>
            ))}
            {ticks(low - pad, high + pad, w > 600 ? 7 : 4).map((v) => (
              <text key={v} x={x(v)} y={H - 24} textAnchor="middle">
                {fmt(v, 0)}
              </text>
            ))}
            <text x={w} y={H - 6} textAnchor="end">
              {td("analysis.player.opponentElo")}
            </text>
            <path
              d={`${path([at(low, -1), at(mean, 0), at(high, 1), at(high, -1), at(mean, 0), at(low, 1)])}Z`}
              fill="color-mix(in srgb,var(--an-a) 15%,transparent)"
            />
            <path
              d={path([at(low, 0), at(high, 0)])}
              stroke="var(--an-a)"
              strokeWidth="2"
              fill="none"
            />
            {points.map((p) => (
              <circle
                key={p.id}
                cx={x(p.x)}
                cy={y(p.y)}
                r="5.5"
                fill="var(--an-a)"
                stroke="var(--bg)"
                strokeWidth="2"
                data-tip={[
                  p.name,
                  `${formatDayMonthIso(p.date, locale)} · ${p.league}`,
                  `${td("analysis.player.grade")} ${fmt(p.y)}`,
                ].join("\n")}
              />
            ))}
          </>
        );
      }}
    </Chart>
  );
}

function PlayerLevel({
  nav,
  id,
  profile,
  name,
  power,
  team,
  shots,
  shotsPending,
}) {
  const f = useFootballData();
  const { t, td, lang } = useI18n();
  const position = power?.positionKey || null;
  const keeper = position === "goalkeeper" || profile.role?.group === "G";
  const ranking = useWholeRanking(position ? f.season : "", {
    role: position || "",
  });
  const best = useMemo(
    () =>
      (ranking.value?.rows || []).filter(
        (r) => r.playerId !== id && !r.provisional,
      ),
    [ranking.value, id],
  );
  const curveIds = useMemo(
    () =>
      power?.score != null && best.length
        ? [id, ...best.slice(0, PEERS).map((r) => r.playerId)]
        : [],
    [id, best, power?.score],
  );
  const curves = useAgeCurves(curveIds);
  const names = useMemo(
    () => new Map([[id, name], ...best.map((r) => [r.playerId, r.name])]),
    [id, name, best],
  );
  const [versus, setVersus] = useState(null);
  const others = curves ? [...curves.keys()].filter((key) => key !== id) : [];
  const against = others.includes(versus) ? versus : others[0];
  const peers = useMemo(
    () => aheadAtAge(curves, id, f.season),
    [curves, id, f.season],
  );
  const first = peers?.ahead === 0 && peers.known >= 3;

  const attempts = shots.filter(
    (s) => !s.isOwnGoal && shotSituation(s.situation) !== "penalty",
  );
  const spread = attempts.length
    ? goalsDistribution(attempts.map((s) => s.xg))
    : null;
  const goals = attempts.filter((s) => s.isGoal).length,
    xg = attempts.reduce((sum, s) => sum + (s.xg || 0), 0);

  const europe = useEuropeLevels(true);
  const faced = useMemo(() => {
    const pool = europe.status === "ready" ? europe.value : null;
    if (!pool) return [];
    const games = new Map((f.data?.matches || []).map((m) => [m.id, m]));
    return profile.rows.flatMap((row) => {
      const match = games.get(row.matchId);
      const other =
        match && (match.home?.id === row.teamId ? match.away : match.home);
      const elo =
        other &&
        (pool.strength.get(other.id)?.score ?? pool.levels.get(other.id));
      return finite(elo) && finite(row.grade) && row.minutes >= MIN_MINUTES
        ? [
            {
              id: row.matchId,
              x: elo,
              y: row.grade / 10,
              name: other.name,
              date: row.date,
              league: row.league,
            },
          ]
        : [];
    });
  }, [europe, f.data?.matches, profile.rows]);
  const line = useMemo(() => trend(faced), [faced]);

  const mates = useMemo(() => {
    const seen = new Map();
    for (const row of f.data?.appearances || [])
      if (row.teamId === team?.id && row.playerId !== id) {
        const p = seen.get(row.playerId) || {
          id: row.playerId,
          name: row.name,
          imageUrl: row.imageUrl,
          minutes: 0,
          team,
        };
        p.minutes += row.minutes || 0;
        seen.set(row.playerId, p);
      }
    return [...seen.values()]
      .filter((p) => p.minutes >= 180 && p.name)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 16);
  }, [f.data?.appearances, team, id]);
  // The positions the ranking judged him in, the most played first.
  const spots = (power?.positions || [])
    .filter((p) => p.talents)
    .sort((a, b) => b.minutes - a.minutes);
  const [place, setPlace] = useState(null);
  const spot = spots.find((p) => p.positionKey === place) || spots[0] || null;
  const talents = TALENTS.filter(([key]) => finite(spot?.talents?.[key]));
  const parts =
    finite(power?.own) && finite(power?.club) ? [power.own, power.club] : null;
  // One of the two can be below zero: they share nothing then.
  const shared = parts?.every((v) => v >= 0) && parts[0] + parts[1] > 0;
  const loading = power === undefined || (position && ranking.loading);
  const nothing = !loading && !power?.score && !spread && !line;
  // A goalkeeper has no finishing: his opponents go beside his age curve.
  const alone = !(!keeper && (shotsPending || spread)) && finite(power?.score);
  const opponents = line && (
    <Block id="player-opponents" title={td("analysis.player.opponents")}>
      <AgainstLevel points={faced} line={line} />
    </Block>
  );
  if (nothing)
    return (
      <Analysis data-player-analysis="">
        {nav}
        <Empty>{td("analysis.player.few")}</Empty>
      </Analysis>
    );
  return (
    <Analysis data-player-analysis="">
      {nav}
      <Findings
        items={[
          finite(power?.score) && {
            value: fmt(power.score),
            text: td(
              first ? "analysis.player.findFirst" : "analysis.player.findScore",
              {
                rank: formatOrdinal(power.rank, lang),
                count: first ? peers.known : others.length || PEERS,
              },
            ),
            to: "player-age",
          },
          spread && {
            value: `${goals} / ${fmt(xg)}`,
            text: td("analysis.player.findGoals", {
              share: percent(atLeast(spread, goals)),
            }),
            to: "player-finishing",
          },
          line && {
            value: `${signed(line.slope * 100, 2)} ± ${fmt(196 * line.error, 2)}`,
            text: td(
              Math.abs(line.slope) > 1.96 * line.error
                ? "analysis.player.findTrend"
                : "analysis.player.findNoTrend",
            ),
            tone:
              Math.abs(line.slope) > 1.96 * line.error
                ? toneOf(line.slope * 100, 0.01)
                : undefined,
            to: "player-opponents",
          },
          shared && {
            value: percent(parts[0] / (parts[0] + parts[1])),
            text: td("analysis.player.findOwn"),
            to: "player-parts",
          },
        ]}
      />
      {(loading || finite(power?.score)) && (
        <div className="an-grid">
          <Block
            id="player-age"
            title={td("analysis.player.age")}
            tools={
              others.length > 0 && (
                <SelectPill
                  label={td("analysis.player.compareCurve")}
                  value={against}
                  options={others.map((key) => ({
                    value: key,
                    label: names.get(key),
                  }))}
                  onChange={setVersus}
                />
              )
            }
          >
            {curves?.size ? (
              <AgeChart
                curves={curves}
                id={id}
                names={names}
                versus={against}
              />
            ) : curves === undefined || loading ? (
              <Skeleton label={t("ui.loading")} lines={7} />
            ) : (
              <Empty>{td("analysis.none")}</Empty>
            )}
          </Block>
          {finite(power?.score) && (
            <div>
              <Block id="player-parts" title={td("analysis.player.parts")}>
                {shared && (
                  <>
                    <div
                      className="an-ratio"
                      style={{ gridTemplateColumns: "44px minmax(0,1fr) 44px" }}
                    >
                      <b data-best="true">{fmt(parts[0])}</b>
                      <div>
                        <span aria-hidden="true">
                          <i style={{ flex: Math.max(0.02, parts[0]) }} />
                          <i
                            style={{
                              flex: Math.max(0.02, parts[1]),
                              background: "var(--an-soft)",
                            }}
                          />
                        </span>
                      </div>
                      <b>{fmt(parts[1])}</b>
                    </div>
                    <p className="an-note">
                      <Legend
                        items={[
                          ["a", td("analysis.player.ownPlay")],
                          ["soft", td("analysis.player.clubLevel")],
                        ]}
                      />
                    </p>
                  </>
                )}
                {parts && !shared && (
                  <div className="an-rows">
                    {[
                      ["analysis.player.ownPlay", parts[0]],
                      ["analysis.player.clubLevel", parts[1]],
                    ].map(([label, value]) => (
                      <div
                        className="an-row"
                        key={label}
                        style={{ "--cols": "minmax(0,1fr) 58px" }}
                      >
                        <strong>{td(label)}</strong>
                        <output className={toneOf(value)}>
                          {signed(value)}
                        </output>
                      </div>
                    ))}
                  </div>
                )}
                {spots.length > 1 && (
                  <Segments
                    label={t("filters.position")}
                    value={spot.positionKey}
                    onChange={setPlace}
                    items={spots
                      .slice(0, 3)
                      .map((p) => [
                        p.positionKey,
                        t(`ranking.position.${p.positionKey}`),
                      ])}
                  />
                )}
                <div className="an-rows">
                  {talents.map(([key, label]) => {
                    const value = spot.talents[key],
                      x = scale(-4, 4, 0, 100);
                    return (
                      <div
                        className="an-row"
                        key={key}
                        style={{
                          "--cols": "minmax(0,1fr) minmax(0,1.6fr) 58px",
                        }}
                      >
                        <strong className="an-cut">{td(label)}</strong>
                        <span className="an-axis" aria-hidden="true">
                          <u style={{ left: "50%" }} />
                          <i
                            data-down={value < 0}
                            style={{
                              left: `${Math.min(50, x(value))}%`,
                              width: `${Math.abs(x(value) - 50)}%`,
                            }}
                          />
                        </span>
                        <output>{signed(value, 1)} σ</output>
                      </div>
                    );
                  })}
                </div>
                {talents.length > 0 && (
                  <p className="an-note">
                    {td("analysis.player.sigma", {
                      minutes: fmt(spot.minutes, 0),
                    })}
                  </p>
                )}
              </Block>
              {alone && opponents}
            </div>
          )}
        </div>
      )}
      <div className="an-grid" data-even="true" hidden={alone || undefined}>
        {!keeper && (shotsPending || spread) && (
          <Block id="player-finishing" title={td("analysis.player.finishing")}>
            {spread ? (
              <>
                <div className="an-big">
                  <b>{percent(atLeast(spread, goals))}</b>
                  <span>
                    {td("analysis.player.finishingText", {
                      goals,
                      shots: attempts.length,
                    })}
                  </span>
                </div>
                <Finishing spread={spread} goals={goals} />
              </>
            ) : (
              <Skeleton label={t("ui.loading")} lines={6} />
            )}
          </Block>
        )}
        {!alone && opponents}
      </div>
      {team && position && (
        <PlanGate
          feature="simulator"
          says="swap"
          title={td("analysis.player.swap", {
            club: clubLabel(team.name),
            player: name,
          })}
          art="network"
        >
          <Block
            id="player-swap"
            title={td("analysis.player.swap", {
              club: clubLabel(team.name),
              player: name,
            })}
          >
            <SwapBoard
              season={f.season}
              out={id}
              position={position}
              own={mates}
              club={team.id}
            />
            <p className="an-note">{td("analysis.swap.note")}</p>
            <ToolLink
              to="/clubs/"
              text="link.signing"
              id={team.id}
              clubView="signing"
              joueur={id}
            />
          </Block>
        </PlanGate>
      )}
    </Analysis>
  );
}

/** « Analyse » holds two views; `view` is the page's own `?playerView=`. */
export default function PlayerAnalysis({ view, onView, ...props }) {
  const { t, td } = useI18n();
  const { tl } = useTools();
  const { season } = useFootballData();
  const nav = (
    <nav className="an-views" aria-label={td("analysis.tab")}>
      {[
        ["analysis", tl("truth.level")],
        ["reliability", tl("truth.tab")],
      ].map(([key, label]) => (
        <button
          type="button"
          key={key}
          data-view={key}
          aria-current={view === key ? "true" : undefined}
          onClick={() => onView(key)}
        >
          {label || "\u00a0"}
        </button>
      ))}
    </nav>
  );
  if (view !== "reliability") return <PlayerLevel {...props} nav={nav} />;
  return (
    <Suspense
      fallback={
        <Analysis>
          {nav}
          <Skeleton label={t("ui.loading")} lines={9} />
        </Analysis>
      }
    >
      <PlayerTruth
        id={props.id}
        season={season}
        profile={props.profile}
        nav={nav}
      />
    </Suspense>
  );
}
