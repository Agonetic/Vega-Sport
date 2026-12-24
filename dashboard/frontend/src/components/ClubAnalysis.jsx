"use client";
// Is the club's place deserved, who would add points, and what does each match weigh?
import React, { lazy, Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useLeagueSeason from "../hooks/useLeagueSeason.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  anchored,
  atLeast,
  leaguePhaseMatches,
  leagueStakes,
  replayPoints,
  stakeOf,
} from "../services/analysis-models.js";
import { usePlayerPower } from "../services/ballon-dor.js";
import { outcomeChances } from "../services/club-scout.js";
import { useSeasonProjection } from "../services/forecasts.js";
import { projectionZones } from "../services/standings-zones.js";
import { clubLabel } from "./HomeCommon.jsx";
import SelectPill from "./SelectPill.jsx";
import { ToolButton } from "./ToolLink.jsx";
import { Empty, Segments, Skeleton } from "./UI.jsx";
import { StakesBoard, SwapBoard } from "./analysis-boards.jsx";
import {
  Analysis,
  Block,
  Chart,
  Crest,
  Findings,
  fmt,
  Legend,
  path,
  percent,
  scale,
  signed,
  Three,
  ticks,
  toneOf,
} from "./analysis-kit.jsx";
import PlanGate, { LockMark } from "./PlanGate.jsx";
import { useAccess } from "../hooks/useAccess.js";

const ClubEvolution = lazy(() => import("./ClubEvolution.jsx"));
const Signing = lazy(() => import("./tools/Signing.jsx"));

const sum = (list, value) => list.reduce((t, item) => t + value(item), 0);
/** Under this many matches a season says nothing about luck. */
const MIN_MATCHES = 5;
const NEXT = 8;

/** The league matches with both xG, in order: what each gave and what it deserved. */
export function deservedMatches(rows) {
  return rows.flatMap((row) => {
    const chances = outcomeChances(row.own?.xg, row.opp?.xg);
    return chances
      ? [
          {
            id: row.match.id,
            date: row.match.date,
            home: row.side === "home",
            opponent: row.opponent,
            gf: row.gf,
            ga: row.ga,
            xgf: row.own.xg,
            xga: row.opp.xg,
            points: row.points,
            gap: row.points - chances.xpts,
            ...chances,
          },
        ]
      : [];
  });
}

/** Points won and deserved, one column per match, the gap of each under the lines. */
function PointsGap({ list, picked, onPick }) {
  const { td } = useI18n();
  let a = 0,
    b = 0;
  const totals = list.map((m) => {
    a += m.points;
    b += m.xpts;
    return [a, b];
  });
  const H = 230,
    n = list.length,
    at = list.findIndex((m) => m.id === picked);
  return (
    <div>
      <Chart height={H} label={td("analysis.club.luck")}>
        {(w) => {
          const bw = w / n,
            x = (k) => bw * (k + 0.5),
            top = Math.max(a, b),
            y = scale(0, top * 1.08, H - 24, 16);
          const won = totals.map((t, k) => [x(k), y(t[0])]),
            due = totals.map((t, k) => [x(k), y(t[1])]);
          return (
            <>
              {ticks(0, top, 4)
                .filter(Boolean)
                .map((v) => (
                  <g key={v}>
                    <line className="gl" x1="0" x2={w} y1={y(v)} y2={y(v)} />
                    <text x="0" y={y(v) - 4}>
                      {fmt(v, 0)}
                    </text>
                  </g>
                ))}
              {at >= 0 && (
                <rect
                  x={x(at) - bw / 2}
                  y="8"
                  width={bw}
                  height={H - 8}
                  rx="6"
                  fill="color-mix(in srgb,var(--an-a) 11%,transparent)"
                />
              )}
              <path
                d={path(won) + path([...due].reverse()).replace("M", "L") + "Z"}
                fill="color-mix(in srgb,var(--an-a) 17%,transparent)"
              />
              <path
                d={path(due)}
                fill="none"
                stroke="var(--muted)"
                strokeWidth="2"
              />
              <path
                d={path(won)}
                fill="none"
                stroke="var(--an-a)"
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
              {won.map(([cx, cy], k) => (
                <circle
                  key={list[k].id}
                  cx={cx}
                  cy={cy}
                  r={k === at ? 5.5 : n > 24 ? 2.5 : 4}
                  fill="var(--an-a)"
                  stroke="var(--bg)"
                  strokeWidth={n > 24 ? 1 : 2}
                />
              ))}
              {[
                [won, a, String(a)],
                [due, b, fmt(b)],
              ].map(([line, value, text], i) => (
                <text
                  key={i}
                  data-strong=""
                  x={line.at(-1)[0]}
                  y={
                    line.at(-1)[1] +
                    (value >= Math.max(a, b) && !(i && a === b) ? -11 : 19)
                  }
                  textAnchor="end"
                >
                  {text}
                </text>
              ))}
            </>
          );
        }}
      </Chart>
      <div className="an-cols" data-dense={n > 20} style={{ "--n": n }}>
        {list.map((m) => (
          <button
            type="button"
            key={m.id}
            data-match={m.id}
            aria-pressed={m.id === picked}
            aria-label={`${m.opponent.name} ${m.gf}–${m.ga}, ${signed(m.gap)}`}
            data-tip={[
              `${m.home ? "" : "@ "}${m.opponent.name} ${m.gf}–${m.ga}`,
              td("analysis.club.matchTip", {
                points: m.points,
                due: fmt(m.xpts),
              }),
            ].join("\n")}
            onClick={() => onPick(m.id)}
          >
            <span aria-hidden="true">
              <i
                data-down={m.gap < 0}
                style={{
                  height: `${Math.max(2, (Math.abs(m.gap) / 3) * 48)}%`,
                }}
              />
            </span>
            {n <= 20 && <Crest team={m.opponent} />}
            {n <= 20 && (
              <small>
                {m.gf}–{m.ga}
              </small>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function Replays({ spread, points }) {
  const { td } = useI18n();
  const H = 158;
  const from = Math.max(
      0,
      spread.findIndex((p) => p > 0.0008),
    ),
    last =
      spread.length - 1 - [...spread].reverse().findIndex((p) => p > 0.0008),
    to = Math.max(last, points + 1),
    top = Math.max(...spread);
  return (
    <Chart height={H} label={td("analysis.club.replay")}>
      {(w) => {
        const bw = w / (to - from + 1),
          x = (k) => (k - from + 0.5) * bw,
          y = scale(0, top, H - 20, 22);
        return (
          <>
            {spread.slice(from, to + 1).map((p, i) => {
              const k = from + i;
              return (
                <rect
                  key={k}
                  x={x(k) - bw / 2 + 1}
                  width={Math.max(1, bw - 2)}
                  y={y(p)}
                  height={H - 20 - y(p)}
                  rx={Math.min(3, bw / 3)}
                  fill={k >= points ? "var(--an-a)" : "var(--an-soft)"}
                  data-tip={`${td("analysis.club.pointsCount", { points: k })}\n${percent(p, 1)}`}
                />
              );
            })}
            <line className="zr" x1="0" x2={w} y1={H - 20} y2={H - 20} />
            <line
              x1={x(points)}
              x2={x(points)}
              y1="24"
              y2={H - 20}
              stroke="var(--ink-strong)"
              strokeWidth="1.5"
            />
            <text
              data-strong=""
              x={x(points)}
              y="15"
              textAnchor={
                x(points) > w * 0.8
                  ? "end"
                  : x(points) < w * 0.2
                    ? "start"
                    : "middle"
              }
            >
              {td("analysis.club.real", { points })}
            </text>
            {ticks(from, to, 5)
              .filter(Number.isInteger)
              .map((v) => (
                <text key={v} x={x(v)} y={H - 4} textAnchor="middle">
                  {v}
                </text>
              ))}
          </>
        );
      }}
    </Chart>
  );
}

function MatchCard({ match, club, href }) {
  const { td } = useI18n();
  const sides = match.home ? [club, match.opponent] : [match.opponent, club];
  const pair = (own, other) => (match.home ? [own, other] : [other, own]);
  const xg = pair(match.xgf, match.xga);
  return (
    <Link className="an-card" href={href} prefetch={false} data-picked="">
      <span className="an-score">
        <span className="an-id">
          <Crest team={sides[0]} />
          <span className="an-cut">{clubLabel(sides[0].name)}</span>
        </span>
        <b>{pair(match.gf, match.ga).join("–")}</b>
        <span className="an-id">
          <span className="an-cut">{clubLabel(sides[1].name)}</span>
          <Crest team={sides[1]} />
        </span>
      </span>
      <span className="an-line">
        <span>xG</span>
        <span>{xg.map((v) => fmt(v, 2)).join(" – ")}</span>
      </span>
      <span className="an-line">
        <span>{td("analysis.deserved")}</span>
        <Three
          chances={
            match.home
              ? { home: match.win, draw: match.draw, away: match.loss }
              : { home: match.loss, draw: match.draw, away: match.win }
          }
        />
      </span>
    </Link>
  );
}

function Swaps({ dossier, pending, onView }) {
  const { t, td } = useI18n();
  const squad = useMemo(
    () => dossier.squad.profiles.filter((p) => p.minutes >= 270).slice(0, 18),
    [dossier.squad],
  );
  const [chosen, setChosen] = useState(null);
  const out = squad.find((p) => p.id === chosen)?.id ?? squad[0]?.id ?? null;
  const level = usePlayerPower(dossier.season, out);
  const own = useMemo(
    () =>
      squad
        .filter((p) => p.id !== out)
        .map((p) => ({
          id: p.id,
          name: p.name,
          imageUrl: p.imageUrl,
          team: dossier,
        })),
    [squad, out, dossier],
  );
  if (!out && !pending) return null;
  return (
    <PlanGate
      feature="simulator"
      says="gains"
      title={td("analysis.club.swap", { club: clubLabel(dossier.name) })}
      art="network"
    >
      <Block
        id="club-swap"
        title={td("analysis.club.swap", { club: clubLabel(dossier.name) })}
        tools={
          out && (
            <SelectPill
              label={td("analysis.swap.replaced")}
              value={out}
              options={squad.map((p) => ({ value: p.id, label: p.name }))}
              onChange={setChosen}
            />
          )
        }
      >
        {pending || level === undefined ? (
          <Skeleton label={t("ui.loading")} lines={7} />
        ) : (
          <SwapBoard
            season={dossier.season}
            out={out}
            position={level?.positionKey}
            own={own}
            club={dossier.id}
          />
        )}
        <p className="an-note">{td("analysis.swap.note")}</p>
        {out && (
          <ToolButton
            onClick={() => {
              const url = new URL(window.location.href);
              url.searchParams.set("joueur", out);
              window.history.replaceState(null, "", url);
              onView("signing");
            }}
          >
            {td("analysis.signing.tab")}
          </ToolButton>
        )}
      </Block>
    </PlanGate>
  );
}

function Stakes({ dossier }) {
  const f = useFootballData();
  const { t, td } = useI18n();
  const league = dossier.league?.id;
  const projection = useSeasonProjection(league, dossier.season);
  const season = useLeagueSeason(league, dossier.season, Boolean(projection));
  const read = useMemo(() => {
    const team = projection?.teams?.find((row) => row.id === dossier.id);
    if (!team || !season.matches) return null;
    const zones = projectionZones(league, projection.teams);
    const goal = stakeOf(team.places, zones);
    if (!goal) return null;
    const next = season.matches
      .filter(
        (m) =>
          m.status !== "finished" &&
          m.rates &&
          (m.home.id === dossier.id || m.away.id === dossier.id),
      )
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .slice(0, NEXT);
    const phase = zones.includes("ko")
      ? leaguePhaseMatches(season.matches)
      : season.matches;
    const odds = leagueStakes(phase, {
      targets: next.map((m) => m.id),
      clubs: [dossier.id],
      reaches: goal.reaches,
      official: projection.teams,
    });
    return (
      odds && {
        goal,
        rows: next
          .filter((m) => odds.has(m.id))
          .map((m) => {
            const home = m.home.id === dossier.id,
              team = home ? m.away : m.home;
            return {
              id: m.id,
              team,
              label: clubLabel(team.name),
              venue: td(home ? "match.homeShort" : "match.awayShort"),
              odds: anchored(odds.get(m.id).get(dossier.id), goal.share),
              href: f.href("/matchs/", {
                id: m.id,
                competition: league,
                sourceSeason: dossier.season,
              }),
            };
          }),
      }
    );
  }, [projection, season.matches, dossier.id, dossier.season, league, td, f]);
  if (!projection || (!season.loading && !read?.rows.length)) return null;
  return (
    <Block
      id="club-stakes"
      title={
        read
          ? td(`analysis.stakes.title.${read.goal.key}`)
          : td("analysis.stakes.title.title")
      }
    >
      {read ? (
        <StakesBoard rows={read.rows} now={read.goal.share} />
      ) : (
        <Skeleton label={t("ui.loading")} lines={7} />
      )}
    </Block>
  );
}

function Deserved({ dossier, detailState, nav, onView }) {
  const f = useFootballData();
  const { td } = useI18n();
  const [venue, setVenue] = useState("all");
  const [picked, setPicked] = useState(null);
  const all = useMemo(
    () => deservedMatches(dossier.leagueRows),
    [dossier.leagueRows],
  );
  const list = all.filter(
    (m) => venue === "all" || m.home === (venue === "home"),
  );
  const points = sum(all, (m) => m.points),
    spread = useMemo(() => replayPoints(all), [all]);
  const enough = all.length >= MIN_MATCHES;
  const close = all.filter((m) => Math.abs(m.gf - m.ga) === 1);
  const half = Math.floor(all.length / 2);
  const conceded = (part) => sum(part, (m) => m.xga) / part.length;
  const early = enough ? conceded(all.slice(0, half)) : null,
    late = enough ? conceded(all.slice(-half)) : null;
  const gap = sum(all, (m) => m.points - m.xpts);
  const chosen = list.find((m) => m.id === picked) || list.at(-1);
  const shown = sum(list, (m) => m.points),
    replayed = list.length ? replayPoints(list) : null;
  return (
    <Analysis data-club-analysis="">
      {nav}
      {enough && (
        <Findings
          items={[
            {
              value: signed(gap),
              text: td("analysis.club.findGap"),
              tone: toneOf(gap),
              to: "club-luck",
            },
            {
              value: percent(atLeast(spread, points), 1),
              text: td("analysis.club.findReplay", { points }),
              to: "club-replay",
            },
            close.length > 1 && {
              value: `${close.filter((m) => m.points === 3).length}/${close.length}`,
              text: td("analysis.club.findClose"),
              to: "club-luck",
            },
            {
              value: `${fmt(early, 2)} → ${fmt(late, 2)}`,
              text: td("analysis.club.findConceded", { count: half }),
              tone: toneOf(early - late, 0.1),
              to: "club-luck",
            },
          ]}
        />
      )}
      {enough ? (
        <div className="an-grid">
          <Block
            id="club-luck"
            title={td("analysis.club.luck")}
            tools={
              <>
                <Legend
                  items={[
                    ["line", td("analysis.club.won")],
                    ["faint", td("analysis.club.due")],
                  ]}
                />
                <Segments
                  label={td("analysis.venue")}
                  value={venue}
                  onChange={setVenue}
                  items={[
                    ["all", td("analysis.all")],
                    ["home", td("match.homeShort")],
                    ["away", td("match.awayShort")],
                  ]}
                />
              </>
            }
          >
            {list.length ? (
              <PointsGap list={list} picked={chosen.id} onPick={setPicked} />
            ) : (
              <Empty>{td("analysis.none")}</Empty>
            )}
          </Block>
          <Block id="club-replay" title={td("analysis.club.replay")}>
            {replayed && (
              <>
                <div className="an-big">
                  <b>{percent(atLeast(replayed, shown), 1)}</b>
                  <span>
                    {td("analysis.club.replayed", {
                      points: shown,
                      mean: fmt(sum(list, (m) => m.xpts)),
                    })}
                  </span>
                </div>
                <Replays spread={replayed} points={shown} />
                <MatchCard
                  match={chosen}
                  club={dossier}
                  href={f.href("/matchs/", {
                    id: chosen.id,
                    competition: dossier.league?.id || "",
                    sourceSeason: dossier.season,
                  })}
                />
              </>
            )}
          </Block>
        </div>
      ) : (
        <Empty>{td("analysis.club.few")}</Empty>
      )}
      <div className="an-grid" data-even="true">
        <Swaps
          onView={onView}
          dossier={dossier}
          pending={
            dossier.detailed === false &&
            !["ready", "error"].includes(detailState?.status)
          }
        />
        <Stakes dossier={dossier} />
      </div>
    </Analysis>
  );
}

const VIEWS = [
  ["analysis", "analysis.evo.deserved"],
  ["evolution", "analysis.evo.tab"],
  ["signing", "analysis.signing.tab"],
];

/** « Recruter » asks the same model as « Et si… »: it opens with it, and the views stay above its lock. */
function SigningView({ club, nav }) {
  const { td } = useI18n();
  const access = useAccess("simulator");
  if (access === "open") return <Signing club={club} nav={nav} />;
  return (
    <Analysis>
      {nav}
      <PlanGate
        feature="simulator"
        title={td("analysis.signing.tab")}
        says="signing"
        art="orbit"
        lines={10}
      />
    </Analysis>
  );
}

/** « Analyse » holds three views; `view` is the page's own `?clubView=`. */
export default function ClubAnalysis({ view, onView, ...props }) {
  const { t, td } = useI18n();
  const nav = (
    <nav className="an-views" aria-label={td("analysis.tab")}>
      {VIEWS.map(([key, label]) => (
        <button
          type="button"
          key={key}
          data-view={key}
          aria-current={view === key ? "true" : undefined}
          onClick={() => onView(key)}
        >
          {td(label)}
          {key === "signing" && <LockMark feature="simulator" />}
        </button>
      ))}
    </nav>
  );
  if (view === "analysis")
    return <Deserved {...props} nav={nav} onView={onView} />;
  const { id } = props.dossier;
  return (
    <Suspense
      fallback={
        <Analysis>
          {nav}
          <Skeleton label={t("ui.loading")} lines={10} />
        </Analysis>
      }
    >
      {view === "signing" ? (
        <SigningView key={id} club={id} nav={nav} />
      ) : (
        <ClubEvolution key={id} {...props} nav={nav} />
      )}
    </Suspense>
  );
}
