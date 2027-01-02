"use client";
// « Quand attaquer ? »: at each minute and score, whether to attack or to defend, before a match is played or once it
// is. Figures: services/bench.js; failure modes: docs/FAILURE_MODES_TOOLS.md § 2 and 8.
import React, { useDeferredValue, useMemo } from "react";
import useToolState from "../../hooks/useToolState.js";
import { useFootballData } from "../../hooks/FootballContext.jsx";
import { useTools } from "../../i18n/tools.js";
import { hasNoTable } from "../../../../shared/competition-scope.js";
import {
  bench,
  dismissals,
  nextPlan,
  PLANS,
  redsAt,
  scorePath,
  spells,
  toAttack,
} from "../../services/bench.js";
import { clubLabel } from "../HomeCommon.jsx";
import ToolView, { Verdict } from "../ToolView.jsx";
import Range from "./Range.jsx";
import { Segments } from "../UI.jsx";
import { Block, Crest, fmt, Legend, percent } from "../analysis-kit.jsx";

const GAPS = [2, 1, 0, -1, -2];
// The board runs into stoppage time, where a match's last goals are.
const END = 95;
// Without a gap in the address, the bench follows the real score, or starts level.
const shape = (worth) => ({
  cote: ["home", "away"],
  enjeu: worth,
  minute: [60, 0, 90, 1],
  ecart: [null, -2, 2, 1],
  rougesDom: [0, 0, 2, 1],
  rougesExt: [0, 0, 2, 1],
  attaque: [30, 0, 100, 5],
  risque: [50, 0, 150, 5],
});
const LEAGUE = shape(["league", "cup"]),
  CUP = shape(["cup", "league"]);
const rowOf = (gap) => Math.max(-2, Math.min(2, gap));
const at = (minute) => `${(100 * Math.min(END, minute)) / END}%`;

/** The advice at every minute, one row per score; the real score runs under its rows. */
function Board({ advice, steps, sentOff, minute, gap, onPick }) {
  const { tl } = useTools();
  const row = (d) =>
    tl(
      d
        ? `bench.row.${d > 0 ? "up" : "down"}${Math.abs(d) > 1 ? "" : 1}`
        : "bench.row.level",
      { count: Math.abs(d) },
    );
  const pick = (e, d) => {
    const box = e.currentTarget.getBoundingClientRect();
    onPick(
      Math.max(
        0,
        Math.min(90, Math.round(((e.clientX - box.left) / box.width) * END)),
      ),
      d,
    );
  };
  return (
    <div className="bench-board" style={{ "--now": at(minute) }}>
      {GAPS.map((d) => (
        <div key={d} data-on={d === rowOf(gap) || undefined}>
          <button
            type="button"
            aria-pressed={d === rowOf(gap)}
            onClick={() => onPick(minute, d)}
          >
            {row(d)}
          </button>
          <div onPointerDown={(e) => pick(e, d)}>
            {spells(advice, d, END).map(({ plan, from, to }) => {
              const name = tl(`bench.plan.${plan}`);
              return (
                <span key={from} data-plan={plan} style={{ flex: to - from }}>
                  <b>
                    {from
                      ? tl("bench.since", { plan: name, minute: from })
                      : name}
                  </b>
                  {from > 0 && <small aria-hidden="true">{from}′</small>}
                </span>
              );
            })}
            {steps
              ?.filter((s) => rowOf(s.gap) === d && s.from < END)
              .map(({ from, to }) => (
                <i
                  key={from}
                  data-real-score=""
                  style={{
                    left: at(from),
                    width: `${(100 * (Math.min(END, to) - from)) / END}%`,
                  }}
                />
              ))}
            {d === GAPS[0] &&
              sentOff.map((m, i) => (
                <i key={`red${i}`} data-red="" style={{ left: at(m) }} />
              ))}
          </div>
        </div>
      ))}
      <div aria-hidden="true">
        {[0, 15, 30, 45, 60, 75, 90].map((m) => (
          <small key={m} style={{ left: at(m) }}>
            {m}′
          </small>
        ))}
      </div>
    </div>
  );
}

function BenchTool({ match, live }) {
  const { tl } = useTools();
  const { allCompetitions } = useFootballData();
  const cup = hasNoTable(allCompetitions.find((c) => c.id === match.leagueId));
  const [state, patch] = useToolState(cup ? CUP : LEAGUE),
    { minute, cote: side, enjeu: worth, attaque: more, risque: risk } = state,
    away = side === "away",
    played = live.status === "finished",
    cards = away ? ["rougesExt", "rougesDom"] : ["rougesDom", "rougesExt"],
    [mine, theirs] = cards.map((key) => state[key]);
  const [me, other] = away
    ? [match.away, match.home]
    : [match.home, match.away];
  const steps = useMemo(
      () => (played ? scorePath(live.events, side) : null),
      [played, live.events, side],
    ),
    gap = state.ecart ?? steps?.findLast((s) => s.from <= minute)?.gap ?? 0;
  // A deferred closure can keep the previous render's model alive, and all
  // the ones before it. Defer the inputs and build the lookup afterwards.
  const inputs = useMemo(
    () => ({
      live,
      played,
      side,
      away,
      sent: [mine, theirs],
      worth,
      more,
      risk,
    }),
    [live, played, side, away, mine, theirs, worth, more, risk],
  );
  const deferred = useDeferredValue(inputs);
  /** The model with so many men sent off; on a played match those off the pitch at that minute (PL-9). */
  const model = useMemo(() => {
    const { live, played, side, away, sent, worth, more, risk } = deferred;
    const known = new Map(),
      { home, away: visit } = live.rates;
    return (m) => {
      const reds = played ? redsAt(live.events, side, m) : sent,
        key = reds.join();
      if (!known.has(key))
        known.set(
          key,
          bench({
            rates: away ? [visit, home] : [home, visit],
            model: live.inplay,
            reds,
            worth,
            tempo: {
              open: [1 + more / 100, 1 + risk / 100],
              // Closing is opening the other way round: what the attack gives up, the defence gains.
              close: [1 / (1 + more / 100), 1 / (1 + risk / 100)],
            },
          }),
        );
      return known.get(key);
    };
  }, [deferred]);
  const advice = useMemo(() => (m, d) => model(m).advice(m, d), [model]);
  const now = advice(minute, gap),
    then = nextPlan(advice, minute, gap),
    label = (team) => clubLabel(team.name);
  const choices = [...PLANS]
    .reverse()
    .map((plan) => [plan, model(minute).hold(plan, minute, gap)]);
  // How far apart the choices are: under a hundredth or two, there is nothing to advise.
  const values = choices.map(([, { value }]) => value),
    spread = Math.max(...values) - Math.min(...values);
  const write = (v) => (worth === "league" ? fmt(v, 2) : percent(v));
  /** The answer in one sentence: over the match as it went, or level, from when. */
  const answer = () => {
    if (steps) return tl("bench.findReal", { count: toAttack(advice, steps) });
    const from = spells(advice, 0).find((s) => s.plan === "open")?.from;
    return tl(
      `bench.level.${from === undefined ? "never" : from > 1 ? "from" : "always"}`,
      { team: label(me), minute: from },
    );
  };
  return (
    <div className="bench" data-side={side}>
      <div className="tool-bar tool-teams">
        <Segments
          label={tl("bench.side")}
          value={side}
          onChange={(cote) => patch({ cote, ecart: null })}
          items={["home", "away"].map((k) => [
            k,
            <React.Fragment key={k}>
              <Crest team={match[k]} />
              <span>{label(match[k])}</span>
            </React.Fragment>,
          ])}
        />
      </div>
      <Verdict title={answer()} />
      <div className="an-grid">
        <Block
          id="bench-policy"
          title={tl("bench.policyOf", { team: label(me) })}
          tools={steps && <Legend items={[["real", tl("bench.real")]]} />}
        >
          <Board
            {...{ advice, steps, minute, gap }}
            sentOff={steps ? dismissals(live.events) : []}
            onPick={(m, d) => patch({ minute: m, ecart: d })}
          />
          <p className="an-note">{tl("bench.policyNote")}</p>
        </Block>
        <Block
          id="bench-plans"
          title={tl("bench.plans")}
          tools={
            <Legend
              items={[
                ["a", tl("bench.win")],
                ["soft", tl("bench.draw")],
                ["b", tl("bench.loss")],
              ]}
            />
          }
        >
          <Verdict
            when={`${tl("bench.when", { minute })} · ${tl(
              gap
                ? `bench.now.${gap > 0 ? "up" : "down"}${Math.abs(gap) > 1 ? "" : 1}`
                : "bench.now.level",
              { team: label(me), count: Math.abs(gap) },
            )}`}
            title={tl(`bench.do.${now}`)}
          >
            {spread < (worth === "league" ? 0.02 : 0.01)
              ? tl("bench.same")
              : then && tl(`bench.then.${then.plan}`, { minute: then.minute })}
          </Verdict>
          <Range
            label={tl("bench.minute")}
            text={`${minute}′`}
            value={minute}
            min={0}
            max={90}
            step={1}
            onChange={(m) =>
              patch({ minute: m, ...(steps && { ecart: null }) })
            }
          />
          <div className="an-rows bench-choices">
            {choices.map(([plan, { chances, value }]) => (
              <div className="an-row" key={plan} data-on={plan === now}>
                <strong>{tl(`bench.plan.${plan}`)}</strong>
                <span>
                  <output>{write(value)}</output>{" "}
                  <small>{tl(`bench.unit.${worth}`)}</small>
                </span>
                <span className="tool-three" aria-hidden="true">
                  {chances.map((p, i) => (
                    <i key={i} style={{ flex: Math.max(0.001, p) }}>
                      {p > 0.1 ? percent(p) : ""}
                    </i>
                  ))}
                </span>
              </div>
            ))}
          </div>
          <p className="an-note">{tl("bench.hold")}</p>
        </Block>
      </div>
      <div className="bench-means">
        <p>
          {tl("bench.means", { more, risk })} {tl("bench.effectNote")}
        </p>
        <details className="tool-more">
          <summary>{tl("bench.settings")}</summary>
          <div className="bench-settings">
            <Range
              label={tl("bench.more")}
              text={`+${more} %`}
              value={more}
              min={0}
              max={100}
              step={5}
              onChange={(attaque) => patch({ attaque })}
            />
            <Range
              label={tl("bench.risk")}
              text={`+${risk} %`}
              value={risk}
              min={0}
              max={150}
              step={5}
              onChange={(risque) => patch({ risque })}
            />
            <div className="tool-choice">
              <span>{tl("bench.worth")}</span>
              <Segments
                label={tl("bench.worth")}
                value={worth}
                onChange={(enjeu) => patch({ enjeu })}
                items={["league", "cup"].map((k) => [k, tl(`bench.${k}`)])}
              />
            </div>
            {!played && (
              <div className="tool-reds">
                {[me, other].map((team, i) => (
                  <button
                    type="button"
                    key={cards[i]}
                    aria-pressed={state[cards[i]] > 0}
                    onClick={() =>
                      patch({ [cards[i]]: (state[cards[i]] + 1) % 3 })
                    }
                  >
                    <Crest team={team} />
                    <i /> {state[cards[i]]}
                    <span className="sr-only">
                      {tl("bench.reds", { team: label(team) })}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </details>
      </div>
    </div>
  );
}

/** « Quand attaquer ? », for a match coming or played; `live`: the live model's answer for it (`hasBench`). */
export default function Bench(props) {
  return (
    <ToolView name="bench">
      <BenchTool {...props} />
    </ToolView>
  );
}
