"use client";
// Where the forecast comes from, what a missing starter would change in it, and what the
// result changes in the season. The forecast itself stays the overview's.
import React, { useMemo, useState } from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useForecastModel from "../hooks/useForecastModel.js";
import useLeagueSeason from "../hooks/useLeagueSeason.js";
import useLineupRates from "../hooks/useLineupRates.js";
import useMatchSection from "../hooks/useMatchSection.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";
import {
  anchored,
  forecastSteps,
  leaguePhaseMatches,
  leagueStakes,
  outcomeOf,
  RHO,
  shiftRates,
  stakeOf,
} from "../services/analysis-models.js";
import { clubSquad } from "../services/club-analysis.js";
import { useSeasonProjection } from "../services/forecasts.js";
import { replacements } from "../services/lineup-swaps.js";
import {
  lineupView,
  probableView,
  probableWanted,
} from "../services/match-tabs.js";
import { projectionZones } from "../services/standings-zones.js";
import Icon from "./Icon.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { Missing, Skeleton } from "./UI.jsx";
import {
  Analysis,
  Block,
  Crest,
  Face,
  Findings,
  fmt,
  percent,
  scale,
  Scores,
  signed,
  Three,
  ticks,
  toneOf,
} from "./analysis-kit.jsx";
import { PlanLock } from "./PlanGate.jsx";
import { useAccess } from "../hooks/useAccess.js";

const finite = Number.isFinite;
const SIDES = ["home", "away"];
/** Substitutes read for each club, the most used first. */
const BENCH = 13;
const lastName = (name) =>
  String(name || "")
    .split(" ")
    .slice(-1)[0];
const isKeeper = (p) => p.role?.group === "G" || p.positionId === 11;

/** Both elevens, confirmed or probable, and the players who can come in. */
function useSquads(match, clubs, absents) {
  const official = useMatchSection(match, "lineups", true);
  const settled = Boolean(official.data || official.error || !official.loading);
  const wanted = probableWanted(true, official.data);
  const probable = useMatchSection(
    match,
    "lineups/probable",
    settled && wanted,
  );
  const squads = useMemo(() => {
    const view = wanted
      ? probable.data && probableView(probable.data)
      : lineupView(official.data);
    if (!view?.home?.starters?.length || !view.away?.starters?.length)
      return null;
    return Object.fromEntries(
      SIDES.map((side) => {
        const starters = view[side].starters.filter((p) => p.id);
        const out = new Set([
          ...starters.map((p) => p.id),
          ...(view[side].absent || []).map((a) => a.player.id),
          ...(absents[side].view?.rows || []).map((a) => a.player.id),
        ]);
        const bench =
          clubs.value && clubs[side]
            ? clubSquad(clubs.value.data, clubs[side])
                .profiles.filter((p) => p.minutes >= 90 && !out.has(p.id))
                .map((p) => ({
                  id: p.id,
                  name: p.name,
                  imageUrl: p.imageUrl,
                  minutes: p.minutes,
                  role: p.role,
                }))
            : [];
        const keepers = bench.filter(isKeeper).slice(0, 2),
          others = bench
            .filter((p) => !isKeeper(p))
            .slice(0, BENCH - keepers.length);
        return [side, { starters, bench: [...keepers, ...others] }];
      }),
    );
  }, [wanted, probable.data, official.data, clubs, absents]);
  return {
    squads,
    confirmed: !wanted,
    loading: !squads && (official.loading || probable.loading || !settled),
  };
}

/** The ids asked two by two: both goalkeepers first, so that they are measured together. */
const asked = (squad) => {
  if (!squad) return [];
  const all = [...squad.starters, ...squad.bench];
  return [...all.filter(isKeeper), ...all.filter((p) => !isKeeper(p))].map(
    (p) => p.id,
  );
};

function Field({ match, squads, out, picked, onPick }) {
  const { td } = useI18n();
  return (
    <div
      className="an-field"
      role="group"
      aria-label={td("analysis.preview.field")}
    >
      <svg viewBox="0 0 105 62" preserveAspectRatio="none" aria-hidden="true">
        <path
          vectorEffect="non-scaling-stroke"
          d="M52.5 0V62M0 12H15V50H0M105 12H90V50H105M0 22H5V40H0M105 22H100V40H105"
        />
      </svg>
      {SIDES.flatMap((side) =>
        squads[side].starters.map((p) => {
          const change = out.get(p.id),
            shown = change?.player || p;
          const deep = side === "home" ? 2.5 + p.x * 49 : 97.5 - p.x * 49,
            wide = side === "home" ? p.y : 1 - p.y;
          return (
            <button
              type="button"
              key={p.id}
              data-side={side}
              data-player={p.id}
              data-changed={change ? "" : undefined}
              aria-pressed={picked === p.id}
              aria-label={`${p.name}, ${match[side].name}`}
              style={{
                "--x": `${deep}%`,
                "--px": `${3 + deep * 0.94}%`,
                "--y": `${8 + wide * 84}%`,
              }}
              onClick={() => onPick(picked === p.id ? null : p.id)}
            >
              <Face name={shown.name} url={shown.imageUrl} />
              <span>{lastName(shown.name)}</span>
            </button>
          );
        }),
      )}
    </div>
  );
}

/** The forecast now, with what the changes made of it. */
function Now({ match, odds, before }) {
  const { t } = useI18n();
  const parts = [
    ["home", clubLabel(match.home.name)],
    ["draw", t("filters.result.draw")],
    ["away", clubLabel(match.away.name)],
  ];
  return (
    <div className="an-now" aria-live="polite">
      <div>
        {parts.map(([key, label]) => {
          const gap = 100 * (odds[key] - before[key]);
          return (
            <span key={key} data-odds={key}>
              <strong>{percent(odds[key])}</strong>
              <small className={toneOf(gap)}>
                {Math.abs(gap) >= 0.05 ? `${signed(gap)} pt` : label}
              </small>
            </span>
          );
        })}
      </div>
      <Three chances={odds} bare />
    </div>
  );
}

/** The forecast rebuilt one cause at a time, read from one side. */
function Steps({ steps, side, elo, form }) {
  const { td } = useI18n();
  const other = side === "home" ? "away" : "home";
  const top = Math.max(...steps.map((s) => s[side])) * 1.08,
    x = scale(0, top, 0, 100);
  const label = {
    even: td("analysis.preview.step.even"),
    level: td("analysis.preview.step.level", {
      own: fmt(elo[side], 0),
      other: fmt(elo[other], 0),
    }),
    venue: td(
      side === "home"
        ? "analysis.preview.step.home"
        : "analysis.preview.step.away",
    ),
    form: td("analysis.preview.step.form", {
      own: signed(form?.[side] ?? 0, 0),
      other: signed(form?.[other] ?? 0, 0),
    }),
    rest: td("analysis.preview.step.rest"),
  };
  const cols = "minmax(0,1.15fr) minmax(0,1.6fr) 44px";
  return (
    <div
      className="an-rows"
      data-steps={side}
      style={{ "--an-side": side === "home" ? "var(--an-a)" : "var(--an-b)" }}
    >
      {steps.map((step, i) => {
        const from = i ? steps[i - 1][side] : 0,
          to = step[side],
          gain = 100 * (to - from);
        return (
          <div className="an-row" key={step.key} style={{ "--cols": cols }}>
            <span>{label[step.key]}</span>
            <span className="an-axis" aria-hidden="true">
              <i
                data-mark={i ? undefined : "start"}
                data-down={i > 0 && gain < 0}
                style={{
                  left: `${x(Math.min(from, to))}%`,
                  width: `${Math.max(0.6, x(Math.abs(to - from)))}%`,
                }}
              />
              <u style={{ left: `${x(to)}%` }} />
            </span>
            <output className={i ? toneOf(gain) : undefined}>
              {i ? signed(gain) : percent(to)}
            </output>
          </div>
        );
      })}
      <div className="an-row" data-total="" style={{ "--cols": cols }}>
        <strong>{td("analysis.day.forecast")}</strong>
        <span className="an-axis" aria-hidden="true">
          <i
            data-mark="total"
            style={{ left: 0, width: `${x(steps.at(-1)[side])}%` }}
          />
        </span>
        <output>{percent(steps.at(-1)[side])}</output>
      </div>
    </div>
  );
}

/** One club's goal after a win, a draw and a defeat, from today's chance. */
function Goal({ team, goal }) {
  const { td } = useI18n();
  const { odds } = goal;
  const values = [odds.win, odds.draw, odds.loss, odds.now];
  const low = Math.max(0, Math.floor(Math.min(...values) * 10) / 10),
    high = Math.min(1, Math.ceil(Math.max(...values) * 10) / 10),
    x = scale(low, high, 0, 100);
  const cols = "72px minmax(0,1fr) 44px 38px";
  return (
    <div data-goal={goal.key} style={{ marginBottom: 14 }}>
      <div className="an-row" style={{ "--cols": cols }}>
        <span className="an-id" style={{ gridColumn: "1/3" }}>
          <Crest team={team} />
          <strong>
            {clubLabel(team.name)}, {td(`analysis.goal.${goal.key}`)}
          </strong>
        </span>
        <b>{percent(odds.now)}</b>
        <span />
      </div>
      {["win", "draw", "loss"].map((key) => {
        const gap = 100 * (odds[key] - odds.now);
        return (
          <div className="an-row" key={key} style={{ "--cols": cols }}>
            <span>{td(`club.upcoming.${key}`)}</span>
            <span className="an-axis" aria-hidden="true">
              <u style={{ left: `${x(odds.now)}%` }} />
              <i
                data-down={gap < 0}
                style={{
                  left: `${x(Math.min(odds[key], odds.now))}%`,
                  width: `${Math.max(0.6, Math.abs(x(odds[key]) - x(odds.now)))}%`,
                }}
              />
            </span>
            <b>{percent(odds[key])}</b>
            <output className={toneOf(gap, 0.5)}>{signed(gap, 0)}</output>
          </div>
        );
      })}
      <div
        className="an-row an-head"
        style={{ "--cols": cols, borderBottom: 0 }}
        aria-hidden="true"
      >
        <span />
        <span className="an-axis">
          {ticks(low, high, 3).map((v) => (
            <span key={v} style={{ left: `${x(v)}%` }}>
              {fmt(100 * v, 0)} %
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

export default function PreviewAnalysis({ match, answer, clubs, absents }) {
  const f = useFootballData();
  const { t, td } = useI18n();
  const league = match.leagueId || "",
    season = match.season || f.season;
  const { model, elos, loading: modelLoading } = useForecastModel();
  const projection = useSeasonProjection(league, season);
  const calendar = useLeagueSeason(league, season);
  const {
    squads,
    confirmed,
    loading: squadsLoading,
  } = useSquads(match, clubs, absents);
  const access = useAccess("simulator");
  const ratesRead = useLineupRates(
    squads && access === "open" ? season : "",
    useMemo(() => SIDES.map((side) => asked(squads?.[side])), [squads]),
  );
  const rates = ratesRead.value;

  // Once both elevens are confirmed, the one the rest of the page shows.
  const published = answer?.lineups?.forecast ?? answer?.forecast;
  const fixture = calendar.matches?.find((m) => m.id === match.id);
  const goals = useMemo(
    () =>
      fixture?.rates
        ? [fixture.rates.home, fixture.rates.away]
        : [published?.homeGoals, published?.awayGoals],
    [fixture, published],
  );
  // The changes move the forecast rebuilt from its goals: it is compared with itself.
  const before = useMemo(
    () => (goals.every(finite) ? outcomeOf(goals, RHO) : null),
    [goals],
  );

  const [swaps, setSwaps] = useState(() => new Map());
  // undefined: nothing chosen yet, the costliest absence is shown; null: closed.
  const [choice, setPicked] = useState(undefined);
  const chances = useMemo(() => {
    if (!model || !before) return null;
    return (home, away) =>
      outcomeOf(shiftRates(goals, home - away, model), RHO);
  }, [model, before, goals]);
  const sideOf = (id) =>
    SIDES.find((side) => squads?.[side].starters.some((p) => p.id === id));
  // The line-ups are read again while the page is open: a starter who left them is no longer replaced.
  const out = new Map([...swaps].filter(([id]) => sideOf(id)));
  const effect = (side, elo) => {
    const odds = side === "home" ? chances(elo, 0) : chances(0, elo);
    return 100 * (odds[side] - before[side]);
  };
  /** Each starter's absence with the best substitute of his role, the costliest first. */
  const costs = useMemo(() => {
    if (!squads || !rates || !chances) return null;
    return Object.fromEntries(
      SIDES.map((side) => [
        side,
        squads[side].starters
          .flatMap((starter) => {
            const best = replacements(starter, squads[side].bench, rates)[0];
            if (!best) return [];
            const odds =
              side === "home" ? chances(best.elo, 0) : chances(0, best.elo);
            return [
              { starter, best, change: 100 * (odds[side] - before[side]) },
            ];
          })
          .sort((a, b) => a.change - b.change),
      ]),
    );
  }, [squads, rates, chances, before]);

  const elo = {
    home: elos?.get(match.home.id),
    away: elos?.get(match.away.id),
  };
  const steps = useMemo(
    () =>
      forecastSteps({ model, rho: RHO, elo, form: answer?.form, published }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, elo.home, elo.away, answer, published],
  );
  const favourite =
    published && published.home > published.away ? "home" : "away";

  const stakes = useMemo(() => {
    if (!projection?.teams?.length || !calendar.matches) return [];
    const zones = projectionZones(league, projection.teams);
    const goalOf = new Map(
      projection.teams.map((row) => [row.id, stakeOf(row.places, zones)]),
    );
    const phase = zones.includes("ko")
      ? leaguePhaseMatches(calendar.matches)
      : calendar.matches;
    const odds = leagueStakes(phase, {
      targets: [match.id],
      reaches: (place, club) => goalOf.get(club)?.reaches(place) ?? false,
      official: projection.teams,
    })?.get(match.id);
    return SIDES.flatMap((side) => {
      const id = match[side].id,
        goal = goalOf.get(id);
      return goal && odds?.has(id)
        ? [{ side, key: goal.key, odds: anchored(odds.get(id), goal.share) }]
        : [];
    });
  }, [projection, calendar.matches, league, match]);

  if (!published) return null;
  const shift = { home: 0, away: 0 };
  for (const [id, change] of out) shift[sideOf(id)] += change.elo;
  const goalsNow = chances
    ? shiftRates(goals, shift.home - shift.away, model)
    : goals;
  const odds = chances ? chances(shift.home, shift.away) : before;

  const picked =
    choice === undefined ? costs?.[favourite][0]?.starter.id : choice;
  const pickedSide = picked && sideOf(picked),
    pickedPlayer =
      pickedSide && squads[pickedSide].starters.find((p) => p.id === picked);
  /** Who can still come in for a starter: nobody comes in twice. */
  const optionsFor = (starter, side) =>
    replacements(
      starter,
      squads[side].bench,
      rates,
      new Set(
        [...out]
          .filter(([id]) => id !== starter.id)
          .map(([, change]) => change.player.id),
      ),
    );
  const options =
    pickedPlayer && chances
      ? optionsFor(pickedPlayer, pickedSide).slice(0, 4)
      : [];
  const swap = (id, change) =>
    setSwaps((now) => {
      const next = new Map(now);
      if (change) next.set(id, change);
      else next.delete(id);
      return next;
    });

  const level = steps?.find((s) => s.key === "level");
  const worst = costs?.[favourite][0];
  const heavy = [...stakes].sort(
    (a, b) => b.odds.win - b.odds.loss - (a.odds.win - a.odds.loss),
  )[0];
  const name = (side) => clubLabel(match[side].name);
  const listed = SIDES.map((side) =>
    (costs?.[side] || []).filter((c) => c.change < 0).slice(0, 3),
  );
  const most = Math.max(0.1, ...listed.flat().map((c) => -c.change));
  const shut = access === "locked" || access === "error";
  const missing =
    access === "open" && Boolean(ratesRead.error || rates === null);
  const simulating = Boolean(squads && chances && !missing && !shut);
  // Beside the causes when no line-up is known, on its own row otherwise.
  const seasonBlock = stakes.length > 0 && (
    <Block id="preview-stakes" title={td("analysis.day.changes")}>
      <div className={simulating ? "an-grid" : undefined} data-even="true">
        {stakes.map((goal) => (
          <Goal key={goal.side} team={match[goal.side]} goal={goal} />
        ))}
      </div>
    </Block>
  );
  return (
    <Analysis teams data-preview-analysis="">
      <Findings
        items={[
          level && {
            value: `${signed(100 * level.gain[favourite], 0)} pts`,
            text: td("analysis.preview.findLevel", { club: name(favourite) }),
            to: "preview-why",
          },
          worst &&
            worst.change < 0 && {
              value: `${signed(worst.change)} pt`,
              text: td("analysis.preview.findAbsence", {
                club: name(favourite),
                out: worst.starter.name,
                in: worst.best.player.name,
              }),
              to: "preview-sim",
            },
          heavy && {
            value: `${percent(heavy.odds.loss)} → ${percent(heavy.odds.win)}`,
            text: td("analysis.preview.findStake", {
              club: name(heavy.side),
              goal: td(`analysis.goal.${heavy.key}`),
            }),
            to: "preview-stakes",
          },
        ]}
      />
      {shut && squads && chances && (
        <PlanLock
          feature="simulator"
          title={td("analysis.preview.sim")}
          says="absence"
          parts={[td("analysis.preview.costs")]}
          art="network"
        />
      )}
      {missing && squads && chances && (
        <Missing read={ratesRead} title={td("analysis.preview.sim")} />
      )}
      {!shut && (squadsLoading || modelLoading || simulating) && (
        <div className="an-grid">
          <Block
            id="preview-sim"
            title={td(
              confirmed
                ? "analysis.preview.simConfirmed"
                : "analysis.preview.sim",
            )}
            tools={
              out.size > 0 && (
                <button
                  type="button"
                  className="an-text"
                  data-reset=""
                  onClick={() => setSwaps(new Map())}
                >
                  {td("analysis.preview.reset")}
                </button>
              )
            }
          >
            {simulating ? (
              <Field
                match={match}
                squads={squads}
                out={out}
                picked={picked}
                onPick={setPicked}
              />
            ) : (
              <Skeleton label={t("ui.loading")} lines={9} />
            )}
          </Block>
          <Block
            id="preview-now"
            title={
              // The figures are those of the players taken out: « Sans » is said of him alone once he is.
              pickedPlayer && !out.has(picked)
                ? td("analysis.preview.replace", { player: pickedPlayer.name })
                : pickedPlayer && out.size === 1
                  ? td("analysis.preview.without", {
                      player: pickedPlayer.name,
                    })
                  : out.size
                    ? td(pluralKey("analysis.preview.changes", out.size), {
                        count: out.size,
                      })
                    : td("analysis.day.forecast")
            }
            tools={
              pickedPlayer && (
                <button
                  type="button"
                  className="an-close"
                  aria-label={t("ui.close")}
                  onClick={() => setPicked(null)}
                >
                  <Icon name="close" />
                </button>
              )
            }
          >
            {odds && <Now match={match} odds={odds} before={before} />}
            {pickedPlayer &&
              (rates === undefined ? (
                <Skeleton label={t("ui.loading")} lines={4} />
              ) : options.length ? (
                <div className="an-rows" data-options="">
                  {options.map((option) => {
                    const on = out.get(picked)?.player.id === option.player.id;
                    const change = effect(pickedSide, option.elo);
                    return (
                      <button
                        type="button"
                        className="an-row"
                        key={option.player.id}
                        aria-pressed={on}
                        style={{ "--cols": "28px minmax(0,1fr) auto 58px" }}
                        onClick={() => swap(picked, on ? null : option)}
                      >
                        <Face
                          name={option.player.name}
                          url={option.player.imageUrl}
                        />
                        <strong className="an-cut">{option.player.name}</strong>
                        <small>{fmt(option.player.minutes, 0)} min</small>
                        <output className={toneOf(change)}>
                          {signed(change)} pt
                        </output>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="an-note">{td("analysis.preview.noSub")}</p>
              ))}
            {goalsNow.every(finite) && (
              <>
                <Scores goals={goalsNow} rho={RHO} />
                <div
                  className="an-row"
                  style={{
                    "--cols": "minmax(0,1fr) 60px 60px",
                    borderBottom: 0,
                  }}
                >
                  <span>{td("analysis.day.goals")}</span>
                  <b>{fmt(goalsNow[0], 2)}</b>
                  <b>{fmt(goalsNow[1], 2)}</b>
                </div>
              </>
            )}
          </Block>
        </div>
      )}
      <div className="an-grid" data-even="true">
        {(steps || modelLoading) && (
          <Block
            id="preview-why"
            title={td("analysis.preview.why", {
              share: percent(published[favourite]),
              club: name(favourite),
            })}
          >
            {steps ? (
              <Steps
                steps={steps}
                side={favourite}
                elo={elo}
                form={answer.form}
              />
            ) : (
              <Skeleton label={t("ui.loading")} lines={6} />
            )}
            <p className="an-note">{td("analysis.nation.modelNote")}</p>
          </Block>
        )}
        {simulating && (
          <Block id="preview-costs" title={td("analysis.preview.costs")}>
            {!costs ? (
              <Skeleton label={t("ui.loading")} lines={6} />
            ) : (
              <div className="an-rows">
                {SIDES.flatMap((side, k) => [
                  <div
                    className="an-row an-head"
                    key={side}
                    style={{ "--cols": "22px minmax(0,1fr)" }}
                  >
                    <Crest team={match[side]} />
                    <strong className="an-cut">{name(side)}</strong>
                  </div>,
                  ...listed[k].map(({ starter, best, change }) => (
                    <button
                      type="button"
                      className="an-row"
                      key={starter.id}
                      data-costs={side}
                      data-out={starter.id}
                      style={{
                        "--cols":
                          "28px minmax(0,1.2fr) minmax(0,1fr) minmax(0,.8fr) 44px",
                        "--phone": "28px minmax(0,1.2fr) minmax(0,1fr) 40px",
                      }}
                      onClick={() => {
                        const free = optionsFor(starter, side)[0];
                        if (free) swap(starter.id, free);
                        setPicked(starter.id);
                        document.getElementById("preview-sim")?.scrollIntoView({
                          block: "start",
                          behavior: "smooth",
                        });
                      }}
                    >
                      <Face name={starter.name} url={starter.imageUrl} />
                      <strong className="an-cut">{starter.name}</strong>
                      <small className="an-cut">{best.player.name}</small>
                      <span
                        className="an-bar an-wide"
                        data-mark={k ? "b" : undefined}
                        style={{ width: `${(100 * -change) / most}%` }}
                      />
                      <output className="an-down">{signed(change)}</output>
                    </button>
                  )),
                  !listed[k].length && (
                    <p className="an-note" key={`${side}-none`}>
                      {costs[side].length
                        ? td("analysis.preview.noCost")
                        : t("ui.noData")}
                    </p>
                  ),
                ])}
              </div>
            )}
            <p className="an-note">{td("analysis.preview.costsNote")}</p>
          </Block>
        )}
        {!simulating && seasonBlock}
      </div>
      {simulating && seasonBlock}
    </Analysis>
  );
}
