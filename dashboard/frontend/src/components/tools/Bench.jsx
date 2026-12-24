"use client";
// « Banc de touche »: when to open a match up, before it is played or once it is. Figures:
// services/bench.js; failure modes: docs/FAILURE_MODES_TOOLS.md § 2 and 8.
import React, { useDeferredValue, useMemo, useState } from "react";
import useToolState from "../../hooks/useToolState.js";
import { useTools } from "../../i18n/tools.js";
import {
  bench,
  opening,
  PLANS,
  redsAt,
  scorePath,
  toAttack,
} from "../../services/bench.js";
import { clubLabel } from "../HomeCommon.jsx";
import ToolView from "../ToolView.jsx";
import { Segments } from "../UI.jsx";
import {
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
} from "../analysis-kit.jsx";

const GAPS = [3, 2, 1, 0, -1, -2, -3];
// Without a gap in the address, the bench follows the real score, or starts level.
const SHAPE = {
  cote: "home",
  enjeu: "league",
  minute: [60, 0, 90],
  ecart: [null, -3, 3],
};
const COLOR = {
  close: "var(--an-b)",
  usual: "var(--an-soft)",
  open: "var(--an-a)",
};
const held = (gap) => Math.max(-3, Math.min(3, gap));

function Range({ label, value, min, max, step, text, onChange }) {
  return (
    <label className="tool-range">
      <span>
        {label} <b>{text}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--v": `${((value - min) / (max - min)) * 100}%` }}
        onChange={(e) => onChange(+e.target.value)}
      />
    </label>
  );
}

/** The best plan at every minute and score; the present moment is ringed, the real score drawn over. */
function Policy({ plan, steps, minute, gap, onPick }) {
  const { tl } = useTools();
  const ROW = 40;
  return (
    <div
      className="tool-policy"
      onPointerDown={(e) => {
        const box = e.currentTarget.getBoundingClientRect(),
          w = box.width - 44;
        onPick(
          Math.max(
            0,
            Math.min(90, Math.round(((e.clientX - box.left - 44) / w) * 95)),
          ),
          GAPS[
            Math.max(0, Math.min(6, Math.floor((e.clientY - box.top) / ROW)))
          ],
        );
      }}
    >
      <Chart height={GAPS.length * ROW + 22} label={tl("bench.policy")}>
        {(w) => {
          const x = scale(0, 95, 44, w),
            y = (d) => GAPS.indexOf(held(d)) * ROW + ROW / 2,
            line =
              steps &&
              path(
                steps.flatMap(({ from, to, gap: d }) =>
                  [from, to].map((m) => [x(Math.min(95, m)), y(d)]),
                ),
              );
          return (
            <>
              {GAPS.map((d, row) => {
                const spans = [];
                for (let m = 0; m < 95; m++) {
                  const best = plan(m, d),
                    last = spans.at(-1);
                  if (last?.plan === best) last.to = m + 1;
                  else spans.push({ plan: best, from: m, to: m + 1 });
                }
                return (
                  <g key={d}>
                    <text x="0" y={row * ROW + 24} data-strong="">
                      {d ? signed(d, 0) : "0"}
                    </text>
                    {spans.map((s) => (
                      <rect
                        key={s.from}
                        x={x(s.from) + 0.5}
                        width={Math.max(0, x(s.to) - x(s.from) - 1)}
                        y={row * ROW + 3}
                        height={ROW - 6}
                        rx="4"
                        fill={COLOR[s.plan]}
                        opacity={s.plan === "usual" ? 0.35 : 0.85}
                      />
                    ))}
                  </g>
                );
              })}
              {line && (
                <g data-real-score="" fill="none" strokeLinejoin="round">
                  <path d={line} stroke="var(--bg)" strokeWidth="7" />
                  <path d={line} stroke="var(--ink-strong)" strokeWidth="3" />
                </g>
              )}
              {[0, 15, 30, 45, 60, 75, 90].map((m) => (
                <text
                  key={m}
                  x={x(m)}
                  y={GAPS.length * ROW + 16}
                  textAnchor={m ? "middle" : "start"}
                >
                  {m}′
                </text>
              ))}
              <circle
                cx={x(minute)}
                cy={y(gap)}
                r="9"
                fill="var(--bg)"
                stroke="var(--ink-strong)"
                strokeWidth="3"
              />
            </>
          );
        }}
      </Chart>
    </div>
  );
}

function BenchTool({ match, live }) {
  const { tl } = useTools();
  const [state, patch] = useToolState(SHAPE),
    { minute } = state,
    away = state.cote === "away",
    side = away ? "away" : "home",
    worth = state.enjeu === "cup" ? "cup" : "league",
    played = live.status === "finished",
    [sent, setSent] = useState([0, 0]),
    [more, setMore] = useState(30),
    [risk, setRisk] = useState(50);
  const [me, other] = away
    ? [match.away, match.home]
    : [match.home, match.away];
  const steps = useMemo(
      () => (played ? scorePath(live.events, side) : null),
      [played, live.events, side],
    ),
    real = steps ? held(steps.findLast((s) => s.from <= minute)?.gap ?? 0) : 0,
    gap = state.ecart ?? real;
  /** The model with so many men sent off; on a played match those off the pitch at that minute (PL-9). */
  const at = useMemo(() => {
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
  }, [live, played, side, away, sent, worth, more, risk]);
  const model = useDeferredValue(at),
    shown = model(minute),
    plan = useMemo(() => (m, d) => model(m).plan(m, d), [model]);
  const best = shown.best(minute, gap),
    usual = shown.kept("usual", minute, gap),
    now = shown.plan(minute, gap),
    turn = opening(shown, gap),
    label = (team) => clubLabel(team.name);
  const plans = [
    ["best", best],
    ...PLANS.map((plan) => [plan, shown.kept(plan, minute, gap)]),
  ];
  const digits = worth === "league" ? 2 : 0,
    write = (v) => (worth === "league" ? fmt(v, digits) : percent(v));
  return (
    <>
      <div className="tool-bar">
        <Segments
          label={tl("bench.side")}
          value={side}
          onChange={(cote) => patch({ cote, ecart: null })}
          items={[
            ["home", label(match.home)],
            ["away", label(match.away)],
          ]}
        />
        <Segments
          label={tl("bench.worth")}
          value={worth}
          onChange={(enjeu) => patch({ enjeu })}
          items={[
            ["league", tl("bench.league")],
            ["cup", tl("bench.cup")],
          ]}
        />
      </div>
      <Findings
        items={[
          {
            value: tl(`bench.plan.${now}`),
            text: tl("bench.findNow", {
              minute,
              gap: gap ? signed(gap, 0) : "0",
            }),
            to: "bench-policy",
          },
          steps && {
            value: `${toAttack(plan, steps)}′`,
            text: tl("bench.findReal"),
            to: "bench-policy",
          },
          {
            value: turn === null ? "–" : turn ? `${turn}′` : tl("bench.start"),
            text: tl(turn === null ? "bench.findNever" : "bench.findTurn", {
              gap: gap ? signed(gap, 0) : "0",
            }),
            to: "bench-policy",
          },
          {
            value: `${write(usual.value)} → ${write(best.value)}`,
            text: tl(worth === "league" ? "bench.findGain" : "bench.findCup"),
            tone: best.value - usual.value > 0.004 ? "an-up" : undefined,
            to: "bench-plans",
          },
        ]}
      />
      <div className="an-grid">
        <Block
          id="bench-policy"
          title={tl("bench.policyOf", { team: label(me) })}
          tools={
            <Legend
              items={[
                ["a", tl("bench.plan.open")],
                ["soft", tl("bench.plan.usual")],
                ["b", tl("bench.plan.close")],
                steps && ["real", tl("bench.real")],
              ].filter(Boolean)}
            />
          }
        >
          <Policy
            plan={plan}
            steps={steps}
            minute={minute}
            gap={gap}
            onPick={(m, d) => patch({ minute: m, ecart: d })}
          />
          <p className="an-note">{tl("bench.policyNote")}</p>
        </Block>
        <Block id="bench-state" title={tl("bench.state")}>
          <div className="tool-form">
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
            <Range
              label={tl("bench.gap")}
              text={gap ? signed(gap, 0) : "0"}
              value={gap}
              min={-3}
              max={3}
              step={1}
              onChange={(ecart) => patch({ ecart })}
            />
            <Range
              label={tl("bench.more")}
              text={`+${more} %`}
              value={more}
              min={0}
              max={100}
              step={5}
              onChange={setMore}
            />
            <Range
              label={tl("bench.risk")}
              text={`+${risk} %`}
              value={risk}
              min={0}
              max={150}
              step={5}
              onChange={setRisk}
            />
            {!played && (
              <div className="tool-reds">
                {[me, other].map((team, i) => (
                  <button
                    type="button"
                    key={i}
                    aria-pressed={sent[i] > 0}
                    onClick={() =>
                      setSent(sent.map((n, k) => (k === i ? (n + 1) % 3 : n)))
                    }
                  >
                    <Crest team={team} />
                    <i /> {sent[i]}
                    <span className="sr-only">
                      {tl("bench.reds", { team: label(team) })}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </Block>
      </div>
      <Block id="bench-plans" title={tl("bench.plans")}>
        <div className="an-rows tool-plans">
          {plans.map(([plan, { chances, value }]) => (
            <div className="an-row" key={plan} data-on={plan === "best"}>
              <strong>{tl(`bench.plan.${plan}`)}</strong>
              <span className="tool-three" aria-hidden="true">
                {chances.map((p, i) => (
                  <i key={i} style={{ flex: Math.max(0.001, p) }}>
                    {p > 0.08 ? percent(p) : ""}
                  </i>
                ))}
              </span>
              <output>{write(value)}</output>
            </div>
          ))}
        </div>
        <p className="an-note">
          <Legend
            items={[
              ["a", tl("bench.win")],
              ["soft", tl("bench.draw")],
              ["b", tl("bench.loss")],
            ]}
          />
        </p>
      </Block>
    </>
  );
}

/** The bench of a match, coming or played; `live`: the live model's answer for it (`hasBench`). */
export default function Bench(props) {
  return (
    <ToolView name="bench">
      <BenchTool {...props} />
    </ToolView>
  );
}
