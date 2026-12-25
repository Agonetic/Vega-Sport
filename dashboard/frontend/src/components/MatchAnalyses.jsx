"use client";
import React, {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Card, Empty, Media, Missing, Skeleton } from "./UI.jsx";
import { Term } from "./Hint.jsx";
import SelectPill from "./SelectPill.jsx";
import { LockMark, PlanLock } from "./PlanGate.jsx";
import { useHoverBubble } from "./HoverCard.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useMatchSection from "../hooks/useMatchSection.js";
import { playerRows } from "../services/match-tabs.js";
import useMatchAnalysis, {
  RESERVED,
  topics,
  territory,
} from "../hooks/useMatchAnalysis.js";
import { clubLabel } from "./HomeCommon.jsx";
import {
  hasBench,
  shareTriplet,
  winProbabilityResource,
} from "../services/forecasts.js";
import {
  ActivityMap,
  ImpactPlot,
  impactPoints,
  Views,
} from "./MatchStudio.jsx";
import MatchPhases, { useEventWindows } from "./MatchPhases.jsx";
import { useSearchParams } from "next/navigation";
import {
  periodLabel,
  LensTools,
  PlayerValue,
  ThreatField,
  Momentum,
  PressResults,
  NetworkValue,
  NoShot,
} from "./MatchLens.jsx";
import ShotZones from "./ShotZones.jsx";
import { ModelPanel } from "./MatchModels.jsx";
export { ModelPanel };
export { default as MatchRewind } from "./MatchRewind.jsx";
import { lensStyles } from "./match-lens-styles.js";
import { eventLens, windowOf, passing } from "../services/match-lens.js";
import { replayShots } from "../services/match-summary.js";
import { matchTurns } from "../services/match-turns.js";
import { useResource } from "../services/resources.js";
import { studioStyles } from "./match-studio-styles.js";
import Networks from "./MatchPassNetwork.jsx";
import MatchInterpretation from "./MatchInterpretation.jsx";
import { number } from "../services/format.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";
import {
  localizeMatchGroupTitle,
  localizeMatchStatLabel,
} from "../i18n/details-client.js";
import s from "./MatchTabs.module.css";
import o from "./MatchPlayerOpen.module.css";

const loadViews = () => import("./MatchAnalysisViews.jsx");
const lazyView = (name) =>
  lazy(() => loadViews().then((m) => ({ default: m[name] })));
const MatchThreat = lazyView("MatchThreat");
const MatchTurns = lazyView("MatchTurns");
const Bench = lazy(() => import("./tools/Bench.jsx"));

/** The row of /offres of a reserved topic, where its name is another. */
const TOPIC_ROWS = { passes: "network" };

const HOME = "var(--home)",
  AWAY = "var(--away)";

/* ------------------------------------------------------------- style */

function Style({ groups, match }) {
  const { t, td } = useI18n();
  if (!groups) return null;
  return (
    <Card title={td("match.styleTitle")} className={s.fillCard}>
      {match && (
        <div className="ma-team-key">
          <b>{clubLabel(match.home.name)}</b>
          <b>{clubLabel(match.away.name)}</b>
        </div>
      )}
      <div className={s.mirror}>
        {groups.map((group) => (
          <React.Fragment key={group.title}>
            <p className={s.groupTitle}>
              {localizeMatchGroupTitle(group.title, t, td)}
            </p>
            {group.rows.map((row) => {
              const max = Math.max(Math.abs(row.home), Math.abs(row.away)) || 1;
              const homeBetter = row.lower
                ? row.home < row.away
                : row.home > row.away;
              const awayBetter = row.lower
                ? row.away < row.home
                : row.away > row.home;
              return (
                <div className={s.mirrorRow} data-style-row="" key={row.label}>
                  <b
                    className={s.homeText}
                    style={{ opacity: homeBetter ? 1 : 0.65 }}
                  >
                    {number(row.home, row.digits || 0)}
                    {row.unit || ""}
                  </b>
                  <span className={`${s.bar} ${s.barLeft}`}>
                    <i
                      style={{
                        width: `${(Math.max(0, row.home) / max) * 100}%`,
                        background: HOME,
                        opacity: homeBetter ? 1 : 0.4,
                      }}
                    />
                  </span>
                  <span className={s.mirrorName}>
                    <Term label={row.label} hint={row.hint}>
                      {localizeMatchStatLabel(row.label, t, td)}
                    </Term>
                  </span>
                  <span className={s.bar}>
                    <i
                      style={{
                        width: `${(Math.max(0, row.away) / max) * 100}%`,
                        background: AWAY,
                        opacity: awayBetter ? 1 : 0.4,
                      }}
                    />
                  </span>
                  <b
                    className={s.awayText}
                    style={{ opacity: awayBetter ? 1 : 0.65 }}
                  >
                    {number(row.away, row.digits || 0)}
                    {row.unit || ""}
                  </b>
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------- action values */

function Values({ match, top, images, onPlayer }) {
  const { td } = useI18n();
  const bubble = useHoverBubble({ width: 260 });
  if (!top.length) return null;
  const max = Math.max(...top.map((p) => p.possession_value.vaep_total), 0.01);
  return (
    <Card
      className={s.fillCard}
      title={
        <Term label="Valeur des actions" hint={td("match.actionValuesHint")}>
          {td("match.actionValuesTitle")} · VAEP
        </Term>
      }
    >
      <div className={s.valueList}>
        {top.map((p) => {
          const v = p.possession_value,
            home = p.team_id === match.home.id;
          const detail = (
            <>
              <p className={s.bubbleHead}>{p.player.name}</p>
              <div className={s.bubbleLine}>
                <span>{td("match.inAttack")}</span>
                <b>{number(v.vaep_offensive, 2)}</b>
              </div>
              <div className={s.bubbleLine}>
                <span>{td("match.inDefence")}</span>
                <b>{number(v.vaep_defensive, 2)}</b>
              </div>
              <div className={s.bubbleLine}>
                <span>{td("match.actionsLabel")}</span>
                <b>{number(p.actions)}</b>
              </div>
              {p.creation?.sca != null && (
                <div className={s.bubbleLine}>
                  <span>{td("match.scaLabel")}</span>
                  <b>{number(p.creation.sca)}</b>
                </div>
              )}
              {p.passing?.progressive_passes != null && (
                <div className={s.bubbleLine}>
                  <span>{td("match.progPassesLabel")}</span>
                  <b>{number(p.passing.progressive_passes)}</b>
                </div>
              )}
            </>
          );
          return (
            <button
              type="button"
              data-value-player={p.player.id}
              key={p.player.id}
              className={`${o.open} ${o.row} ${s.valueRow}`}
              onClick={() => {
                bubble.hide();
                onPlayer(p.player.id);
              }}
              onMouseEnter={(event) => bubble.show(event.currentTarget, detail)}
              onMouseLeave={bubble.hide}
              onFocus={(event) => bubble.show(event.currentTarget, detail)}
              onBlur={bubble.hide}
            >
              <Media
                name={p.player.name}
                url={images.get(p.player.id)}
                className={`player-avatar ${s.subAvatar}`}
              />
              <span>
                <b>{p.player.name}</b>
                <small className={home ? s.homeText : s.awayText}>
                  {clubLabel(home ? match.home.name : match.away.name)}
                </small>
              </span>
              <span className={s.bar}>
                <i
                  style={{
                    width: `${(Math.max(0, v.vaep_offensive) / max) * 100}%`,
                    background: home ? HOME : AWAY,
                  }}
                />
                <i
                  style={{
                    width: `${(Math.max(0, v.vaep_defensive) / max) * 100}%`,
                    background: "var(--good, #34d399)",
                  }}
                />
              </span>
              <strong>{number(v.vaep_total, 2)}</strong>
            </button>
          );
        })}
      </div>
      <div className={s.legend}>
        <span>
          <i className={s.dot} style={{ background: HOME }} />{" "}
          {td("match.inAttackLower")}
        </span>
        <span>
          <i className={s.dot} style={{ background: "var(--good, #34d399)" }} />{" "}
          {td("match.inDefenceLower")}
        </span>
      </div>
      {bubble.bubble}
    </Card>
  );
}

/* ---------------------------------------------------------- networks */

const NW = 658,
  NH = 436;

/* ------------------------------------------------------------ zones */

/** The 16 × 12 activity grid (heatmaps family, the side attacking to the right) on a bare pitch. */
export function ZonePitch({
  cells = [],
  side,
  hover,
  onCell,
  onLeave,
  label,
  className = s.pitchSvg,
  children,
}) {
  const { td } = useI18n();
  const resolvedLabel = label || td("match.zonesTitle");
  const max = Math.max(1, ...cells.map((c) => c[2]));
  const cw = (NW - 20) / 16,
    ch = (NH - 20) / 12;
  const rgb = side === "home" ? "var(--home)" : "var(--away)";
  return (
    <svg
      className={className}
      viewBox={`0 0 ${NW} ${NH}`}
      role="img"
      aria-label={resolvedLabel}
      onPointerLeave={onLeave}
    >
      {cells.map(([x, y, value]) => (
        <rect
          key={`${x}:${y}`}
          x={10 + x * cw}
          y={10 + (11 - y) * ch}
          width={cw}
          height={ch}
          fill={rgb}
          fillOpacity={(value / max) * 0.9}
          stroke={hover === `${x}:${y}` ? "#fff" : "none"}
          onPointerMove={onCell && ((event) => onCell(event, x, y, value))}
        />
      ))}
      <rect
        x="10"
        y="10"
        width={NW - 20}
        height={NH - 20}
        className={s.pitchLine}
        pointerEvents="none"
      />
      <line
        x1={NW / 2}
        x2={NW / 2}
        y1="10"
        y2={NH - 10}
        className={s.pitchLine}
        pointerEvents="none"
      />
      <circle
        cx={NW / 2}
        cy={NH / 2}
        r={9.15 * ((NW - 20) / 105)}
        className={s.pitchLine}
        pointerEvents="none"
      />
      {children}
    </svg>
  );
}

function Territory({ map, grid }) {
  const { td } = useI18n();
  const area = territory(map, grid);
  if (!area) return null;
  const { total, high, lanes, share } = area;
  const shares = shareTriplet(...lanes);
  return (
    <div className="ma-territory">
      <div>
        <span>
          {td("match.oppositionHalf")} <b>{number(100 * share)} %</b>
        </span>
        <span>
          {number(high)} / {td("match.actionsCount", { count: number(total) })}
        </span>
      </div>
      {high > 0 && (
        <div className="ma-lanes">
          {["left", "centre", "right"].map((key, i) => (
            <span
              key={key}
              title={td("match.actionsCount", { count: number(lanes[i]) })}
            >
              {td(`match.preview.matchupLaneShortLabel.${key}`)}
              <b>{[shares.home, shares.draw, shares.away][i]}</b>
              <i style={{ width: `${(100 * lanes[i]) / high}%` }} />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Zone({ map, side }) {
  const { td } = useI18n();
  const bubble = useHoverBubble({ width: 200, follow: true });
  const [hover, setHover] = useState(null);
  const cells = map?.cells || [];
  const total = cells.reduce((t, c) => t + c[2], 0) || 1;
  if (!cells.length) return <Empty>{td("match.noAnalysesAvailable")}</Empty>;
  return (
    <ZonePitch
      cells={cells}
      side={side}
      hover={hover}
      onLeave={() => {
        setHover(null);
        bubble.hide();
      }}
      onCell={(event, x, y, value) => {
        setHover(`${x}:${y}`);
        bubble.show(
          event.currentTarget,
          <>
            <p className={s.bubbleHead}>
              {td("match.pctActions", {
                pct: number((100 * value) / total, 1),
              })}
            </p>
            <p className={s.bubbleNote}>
              {td(pluralKey("match.actionsInZone", value), {
                count: number(value),
              })}
            </p>
          </>,
          event,
        );
      }}
    >
      <path
        d="M10 95h100v246H10 M648 95H548v246h100 M10 162h33v112H10 M648 162h-33v112h33"
        className={s.pitchLine}
        pointerEvents="none"
      />
      {bubble.bubble}
    </ZonePitch>
  );
}

function Zones({ match, heat, review }) {
  const { td } = useI18n();
  const [choice, setChoice] = useState({ home: "team", away: "team" });
  if (!heat?.teams?.length) return null;
  const pick = (side) => {
    const team = heat.teams.find((t) => t.side === side);
    if (choice[side] === "team") return team;
    return (
      (heat.players || []).find(
        (p) => p.side === side && p.player?.id === choice[side],
      ) || team
    );
  };
  const options = (side) =>
    (heat.players || [])
      .filter((p) => p.side === side && p.actions > 0)
      .sort((a, b) => b.actions - a.actions);
  return (
    <Card
      title={
        <Term label="Zones d’activité" hint={td("match.zonesHint")}>
          {td("match.zonesTitle")}
        </Term>
      }
    >
      {!review && <p className={s.muted}>{td("match.zonesNote")}</p>}
      <div className={s.grid2}>
        {["home", "away"].map((side) => (
          <div key={side} className="ma-zone" data-side={side}>
            <div className={s.zoneSelect}>
              <span className={side === "home" ? s.homeText : s.awayText}>
                {clubLabel(match[side].name)} →
              </span>
              <SelectPill
                label={td("match.zonesOfAria", {
                  team: side === "home" ? match.home.name : match.away.name,
                })}
                value={choice[side]}
                options={[
                  { value: "team", label: td("match.wholeTeam") },
                  ...options(side).map((p) => ({
                    value: p.player.id,
                    label: `${p.player.name} · ${td("match.actionsCount", { count: p.actions })}`,
                  })),
                ]}
                onChange={(val) => setChoice((c) => ({ ...c, [side]: val }))}
              />
            </div>
            <Zone map={pick(side)} side={side} />
            {review && <Territory map={pick(side)} grid={heat.grid} />}
          </div>
        ))}
      </div>
    </Card>
  );
}

/* -------------------------------------------------------------- page */

function useTopic(enabled, available, pending) {
  const panel = useRef(null);
  const [requested, setRequested] = useState(null);
  const options = Object.keys(topics).filter((key) => available[key]);
  const first = Object.keys(topics).find(
    (key) => available[key] || pending[key],
  );
  const target = available[requested] || pending[requested] ? requested : first;
  const current = available[target] ? target : null;
  useEffect(() => {
    if (!enabled) return;
    const sync = () => setRequested(window.location.hash.slice(1));
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !current) return;
    const active = panel.current?.querySelector(
      '.ma-topics [aria-pressed="true"]',
    );
    const strip = active?.parentElement;
    if (strip && strip.scrollWidth > strip.clientWidth) {
      strip.scrollLeft +=
        active.getBoundingClientRect().left -
        strip.getBoundingClientRect().left -
        (strip.clientWidth - active.offsetWidth) / 2;
    }
    if (!requested) return;
    const frame = requestAnimationFrame(() => {
      if (!panel.current?.contains(document.activeElement))
        panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [current, requested, enabled]);
  function choose(key, finish) {
    const url = new URL(window.location.href);
    url.searchParams.delete("network");
    url.searchParams.delete("passView");
    for (const k of ["layer", "club", "zone", "outcome", "finish"])
      url.searchParams.delete(k);
    if (finish) url.searchParams.set("finish", finish);
    url.hash = key;
    window.history.replaceState(null, "", url);
    setRequested(key);
  }
  return {
    panel,
    current,
    options,
    choose,
    waiting: enabled && (requested === null || (!current && !!target)),
  };
}

export default function MatchAnalyses({
  match,
  review,
  network,
  passView,
  past,
}) {
  const f = useFootballData();
  const { td } = useI18n();
  const {
    locked,
    sold,
    reads,
    teams,
    groups,
    top,
    networks,
    heat,
    replay,
    available,
    pending,
    contributors,
    activity,
  } = useMatchAnalysis(match, review);
  const params = useSearchParams();
  // The part of the match being asked for. The address follows once the hand has stopped: Safari throws past 100
  // changes in 10 seconds, and the page went down with it (FAILURE_MODES_TOOLS.md, LK-4).
  const [asked, setAsked] = useState(null);
  const query = { ...Object.fromEntries(params.entries()), ...asked };
  function change(values) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(values)) {
      if (value == null) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    window.history.replaceState(null, "", url);
  }
  useEffect(() => {
    const timer = asked && setTimeout(() => change(asked), 400);
    return () => clearTimeout(timer);
  }, [asked]);
  // The first view's code comes along with the match's data, not after it.
  useEffect(() => {
    loadViews().catch(() => {});
  }, []);
  const { data, loading, read } = useEventWindows(match, review?.rows);
  const lens = useMemo(() => eventLens(data), [data]);
  const game = useMemo(
    () =>
      review &&
      matchTurns(
        review,
        past,
        data && new Map(data.finishes.map((f) => [f.id, f.end.at])),
      ),
    [review, past, data],
  );
  // The page's own read, asked here too: the page skips it while the live feed lags behind a
  // finished match, and the tab would wait for a read nobody asks.
  const askedOdds =
    match.status === "finished" && /^m_/.test(match.id || "") && !!review;
  const probabilities = useResource(
    ...winProbabilityResource(match.id),
    askedOdds,
  );
  const has = {
    ...available,
    turns: !!game,
    bench: !!review && hasBench(past),
    chances: available.chances || !!lens?.finishes.length,
    threat: locked ? available.threat : !!lens?.surface,
    pressing: !!data?.defence?.length || available.pressing,
    sequences: !!data || available.sequences,
    momentum: locked ? available.momentum : !!lens,
    models: !!review && !!(lens || past),
  };
  const waits = {
    ...pending,
    turns:
      !!review &&
      (review.loadingShots ||
        (askedOdds && review.xgModel && probabilities.loading)),
    bench: !!review && askedOdds && probabilities.loading,
    pressing: pending.pressing || loading || !!review?.loadingShots,
    sequences: pending.sequences || loading,
    threat: !!review && (loading || review.loadingShots),
    momentum: !!review && (loading || review.loadingShots),
    models: !!review && (loading || review.loadingShots),
  };
  const shown = { ...has };
  if (review && sold)
    for (const key of Object.keys(RESERVED)) shown[key] ||= !waits[key];
  const { panel, current, options, choose, waiting } = useTopic(
    !!review,
    shown,
    waits,
  );
  const topicReads = [
    ...(reads[current] || []),
    ...(current === "passes" || current === "impact" ? [] : [read]),
  ];
  const failed = current in RESERVED && topicReads.find((r) => r.error);
  const max = lens?.length ?? 90;
  const lo = Math.max(0, Math.min(max - 1, parseInt(query.lo, 10) || 0));
  const hi = Math.max(lo + 1, Math.min(max, parseInt(query.hi, 10) || max));
  const mode =
    lens &&
    ["first", "second", "draw", "home", "away", "custom"].includes(query.period)
      ? query.period
      : "all";
  const range = { mode, lo, hi };
  const partial = mode !== "all",
    scopeKey = `${mode}-${lo}-${hi}`;
  const view = useMemo(
    () =>
      lens
        ? {
            ...windowOf(lens, { mode, lo, hi }),
            completeXg: Boolean(review?.xgModel),
          }
        : null,
    [lens, mode, lo, hi, review?.xgModel],
  );
  const layers =
    {
      chances: !replay
        ? ["shots"]
        : lens
          ? ["possessions", "raw", "shots"]
          : ["raw", "shots"],
      passes: lens ? ["allPass", "progress"] : [],
      threat: ["inPlay", "withDead"],
      zones: lens?.surface ? [partial ? "events" : "activity", "danger"] : [],
      impact: lens && !partial ? ["individual", "contributions"] : [],
      sequences: lens ? ["withShot", "noShot"] : [],
    }[current] ?? [];
  const layer = layers.includes(query.layer) ? query.layer : layers[0];
  const scoped = !!lens && (partial || layer === "progress");
  const links =
    current === "passes" && view
      ? passing(view, match, networks, layer === "progress")
      : [];
  const nets =
    scoped && current === "passes"
      ? links.map((net) => ({
          ...net,
          scopeLabel:
            mode === "custom" ? `${lo}′–${hi}′` : periodLabel(td, match, mode),
        }))
      : networks;
  const subset = view ? { ...review, rows: view.rows } : review;
  const corrected = layer === "possessions";
  const grid =
    current === "chances" && replay && view
      ? replayShots(subset, view.counts, [], corrected)
      : replay;
  const points = useMemo(
    () => impactPoints(contributors, match),
    [contributors, match],
  );
  const players = useMatchSection(
    match,
    "players",
    !review ||
      current === "turns" ||
      current === "impact" ||
      current === "passes" ||
      current === "threat" ||
      current === "zones",
  );
  const people = useMemo(() => playerRows(players.data), [players.data]);
  const images = useMemo(
    () => new Map(people.map((r) => [r.id, r.imageUrl])),
    [people],
  );
  if (waiting || (!options.length && Object.values(pending).some(Boolean)))
    return <Skeleton label={td("match.loadingAnalyses")} lines={5} />;
  if (!options.length) return <Empty>{td("match.noAnalysesAvailable")}</Empty>;
  const openPlayer = (id) => id && f.setPlayer(`${match.id}:${id}`);
  const strip = review && options.length > 1 && (
    <div
      className="ma-topics"
      role="group"
      aria-label={td("match.tab.analysis")}
    >
      {options.map((key) => (
        <button
          key={key}
          type="button"
          data-topic={key}
          aria-pressed={key === current}
          onClick={() => choose(key)}
        >
          {td(topics[key])}
          {key in RESERVED && <LockMark feature="matchAnalysis" />}
        </button>
      ))}
    </div>
  );
  if (current in RESERVED && (locked || !has[current]))
    return (
      <div
        ref={panel}
        tabIndex={-1}
        className={`${s.stack} ma-analyses`}
        data-current-topic={review ? current : undefined}
      >
        {strip}
        {locked ? (
          <PlanLock
            feature="matchAnalysis"
            title={td(topics[current])}
            says={TOPIC_ROWS[current] || current}
            parts={options
              .filter((key) => key in RESERVED && key !== current)
              .map((key) => td(topics[key]))}
            art={RESERVED[current]}
          />
        ) : (
          <Missing
            read={failed || { value: null }}
            title={td(topics[current])}
          />
        )}
      </div>
    );
  return (
    <div
      ref={panel}
      tabIndex={-1}
      className={`${s.stack} ma-analyses`}
      data-current-topic={review ? current : undefined}
    >
      {review && (
        <style href="vega-match-lens" precedence="match-summary">
          {lensStyles}
        </style>
      )}
      {review && (
        <style href="vega-match-studio" precedence="match-summary">
          {studioStyles}
        </style>
      )}
      {strip}
      {failed && <Missing read={failed} />}
      {review && !["models", "turns", "bench"].includes(current) && (
        <LensTools
          {...{ layers, layer, lens, range, match }}
          onLayer={(layer) => change({ layer, finish: null })}
          onRange={({ mode, lo, hi }) =>
            setAsked({
              period: mode === "all" ? null : mode,
              lo: mode === "custom" ? lo : null,
              hi: mode === "custom" ? hi : null,
            })
          }
        />
      )}
      {current === "turns" && (
        <Suspense
          fallback={<Skeleton label={td("match.loadingAnalyses")} lines={5} />}
        >
          <MatchTurns
            key={match.id}
            {...{ match, game, images }}
            players={people}
          />
        </Suspense>
      )}
      {current === "bench" && (
        <Suspense
          fallback={<Skeleton label={td("match.loadingAnalyses")} lines={5} />}
        >
          <Bench key={match.id} match={match} live={past} />
        </Suspense>
      )}
      {current === "chances" &&
        (layer === "shots" ? (
          <ShotZones
            {...{ match, query, change, view }}
            review={subset}
            open={(id) => choose("sequences", id)}
          />
        ) : grid ? (
          <MatchInterpretation
            key={scopeKey + layer}
            match={match}
            teams={teams}
            review={subset}
            full={grid}
            corrected={corrected}
            partial={partial}
          />
        ) : (
          <Empty>{td("match.vx.none")}</Empty>
        ))}
      {current === "models" && (
        <>
          <ModelPanel {...{ match, past }} canReplay={!!lens} />
          {data?.conflict && (
            <div className="mx-warning">{td("match.mx.clockConflict")}</div>
          )}
        </>
      )}
      {current === "threat" && view && (
        <Suspense
          fallback={<Skeleton label={td("match.loadingAnalyses")} lines={5} />}
        >
          <MatchThreat
            {...{ match, lens, view, networks, images }}
            range={{ mode, lo: view.lo, hi: view.hi }}
            onRange={({ lo, hi }) =>
              setAsked(
                lo <= 0 && hi >= lens.length
                  ? { period: null, lo: null, hi: null }
                  : { period: "custom", lo, hi },
              )
            }
            setPieces={layer === "withDead"}
            completeXg={Boolean(review?.xgModel)}
          />
        </Suspense>
      )}
      {current === "momentum" && view && (
        <Momentum key={scopeKey} {...{ match, view }} />
      )}
      {current === "impact" && (partial || layer === "contributions") && (
        <PlayerValue {...{ match, view, contributors }} />
      )}
      {current === "zones" && (partial || layer === "danger") && (
        <ThreatField
          key={layer}
          {...{ match, view }}
          danger={layer === "danger"}
        />
      )}
      {current === "passes" && scoped && !nets?.length && (
        <Empty>{td("match.vx.none")}</Empty>
      )}
      {(!review || current === "passes") && (
        <Networks
          target={network}
          passView={passView}
          match={match}
          networks={nets}
          images={images}
          onPlayer={openPlayer}
        />
      )}
      {current === "passes" && lens && !!nets?.length && (
        <NetworkValue nets={links} match={match} />
      )}
      {(!review ||
        (current === "impact" && !partial && layer !== "contributions")) && (
        <Views
          label={td("match.review.impact")}
          items={[td("match.mx.individual"), td("match.mx.teamStyle")]}
          enabled={!!review && !!points.length}
        >
          <ImpactPlot
            points={points}
            match={match}
            images={images}
            onPlayer={openPlayer}
          />
          <div className={`${s.grid2} ${s.balanced} ma-impact`}>
            <Style groups={groups} match={review ? match : null} />
            <Values
              match={match}
              top={top}
              images={images}
              onPlayer={openPlayer}
            />
          </div>
        </Views>
      )}
      {(!review || (current === "zones" && !partial && layer !== "danger")) && (
        <Views
          label={td("match.zonesTitle")}
          items={[td("match.mx.shared"), td("match.mx.perTeam")]}
          enabled={!!review && !!activity?.length}
        >
          <ActivityMap
            match={match}
            heat={heat}
            activity={activity}
            images={images}
            onPlayer={openPlayer}
          />
          <Zones match={match} heat={heat} review={review} />
        </Views>
      )}
      {current === "sequences" && layer === "noShot" && (
        <NoShot {...{ view, match }} />
      )}
      {review &&
        (current === "pressing" ||
          (current === "sequences" && layer !== "noShot")) && (
          <MatchPhases
            key={scopeKey + (query.finish ?? "")}
            topic={current}
            review={review}
            teams={partial ? null : teams}
            match={match}
            data={view ?? data}
            loading={loading}
            selected={query.finish}
            supplement={view && <PressResults {...{ match, view }} />}
          />
        )}
    </div>
  );
}
