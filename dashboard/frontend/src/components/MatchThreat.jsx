"use client";
// Where the danger was made, by whom and when. The period chosen here is the one every
// other analysis of the match reads.
import React, { useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { goalsDistribution, atLeast } from "../services/analysis-models.js";
import { clock, linkPlayers, sides } from "../services/match-lens.js";
import {
  threatBins,
  threatLedger,
  threatMoves,
  threatRoutes,
  threatTotal,
} from "../services/threat-map.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Segments } from "./UI.jsx";
import {
  Analysis,
  Block,
  Chart,
  Face,
  Findings,
  fmt,
  Legend,
  percent,
  Ratio,
} from "./analysis-kit.jsx";
import { teamXg } from "../services/match-xg.js";

const WIDTH = 3;
const ROWS = 12;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

/** Threat every three minutes, both sides, with the window the page reads. */
function Timeline({ match, lens, setPieces, range, onRange }) {
  const { td } = useI18n();
  const bins = useMemo(
    () => threatBins(lens, { width: WIDTH, setPieces }),
    [lens, setPieces],
  );
  const zone = useRef(null);
  const drag = useRef(null);
  // The window follows the pointer; the page reads it once released.
  const [draft, setDraft] = useState(null);
  const end = lens.length,
    { lo, hi } = draft || range;
  const top = Math.max(...bins.flatMap((b) => [b.home, b.away]), 0.01);
  const goals = lens.markers.filter((m) => m.kind === "goal");
  const at = (event) => {
    const box = zone.current.getBoundingClientRect();
    return clamp(((event.clientX - box.left) / box.width) * end, 0, end);
  };
  const start = (event) => {
    if (event.button) return;
    const v = at(event);
    const handle = event.target.dataset?.handle;
    // A finger on the chart scrolls the page: on a phone the handles move the window.
    if (!handle && event.pointerType === "touch") return;
    drag.current = handle ? { handle } : { from: v };
    zone.current.setPointerCapture(event.pointerId);
    if (!handle) setDraft({ lo: v, hi: v });
  };
  const move = (event) => {
    if (!drag.current) return;
    const v = at(event),
      { handle, from } = drag.current;
    if (from != null)
      setDraft({ lo: Math.min(v, from), hi: Math.max(v, from) });
    else
      setDraft((now) => {
        const w = now || range;
        return handle === "lo"
          ? { ...w, lo: Math.min(v, w.hi - WIDTH) }
          : { ...w, hi: Math.max(v, w.lo + WIDTH) };
      });
  };
  const commit = (w) => {
    const lo = clamp(Math.round(w.lo), 0, end - WIDTH);
    onRange({ lo, hi: clamp(Math.round(w.hi), lo + WIDTH, end) });
  };
  const stop = () => {
    if (!drag.current) return;
    const click = drag.current.from != null && draft && draft.hi - draft.lo < 1;
    drag.current = null;
    if (draft)
      commit(
        click
          ? {
              lo: draft.lo - 7,
              hi: Math.min(end, Math.max(0, draft.lo - 7) + 15),
            }
          : draft,
      );
    setDraft(null);
  };
  const cancel = () => {
    drag.current = null;
    setDraft(null);
  };
  const key = (handle) => (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, PageDown: -5, PageUp: 5 }[
      event.key
    ];
    if (!by) return;
    event.preventDefault();
    commit(
      handle === "lo"
        ? { lo: Math.min(lo + by, hi - WIDTH), hi }
        : { lo, hi: Math.max(hi + by, lo + WIDTH) },
    );
  };
  const H = 178,
    mid = H / 2 - 4;
  return (
    <div className="an-brush">
      <Chart height={H} label={td("analysis.threat.when")}>
        {(w) => {
          const bw = w / (end / WIDTH);
          return (
            <>
              {bins.map((b, i) =>
                sides.map((side) => {
                  const h = Math.max(1, (b[side] / top) * (mid - 22));
                  return (
                    <rect
                      key={side + i}
                      x={i * bw + 1.5}
                      width={Math.max(1, ((b.to - b.from) / WIDTH) * bw - 3)}
                      y={side === "home" ? mid - 1 - h : mid + 1}
                      height={h}
                      rx="2"
                      fill={`var(--an-${side === "home" ? "a" : "b"})`}
                      opacity={b.to > lo && b.from < hi ? 1 : 0.35}
                    />
                  );
                }),
              )}
              <line className="zr" x1="0" x2={w} y1={mid} y2={mid} />
              {goals.map((g) => {
                const x = (g.minute / end) * w,
                  home = g.side === "home",
                  y = home ? 10 : H - 28;
                return (
                  <g key={g.side + g.minute + g.name}>
                    <line
                      x1={x}
                      x2={x}
                      y1={home ? 12 : mid}
                      y2={home ? mid : H - 30}
                      stroke="var(--ink-strong)"
                      strokeWidth="1.25"
                    />
                    <circle
                      cx={x}
                      cy={y}
                      r="6"
                      fill={`var(--an-${home ? "a" : "b"})`}
                      stroke="var(--ink-strong)"
                      strokeWidth="2"
                    />
                  </g>
                );
              })}
              {Array.from({ length: Math.floor(end / 15) + 1 }, (_, i) => (
                <text
                  key={i}
                  x={((i * 15) / end) * w}
                  y={H - 2}
                  textAnchor={i ? (i * 15 === end ? "end" : "middle") : "start"}
                >
                  {i * 15}′
                </text>
              ))}
            </>
          );
        }}
      </Chart>
      <div
        className="an-window"
        ref={zone}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={cancel}
      >
        <span
          style={{
            left: `${(100 * lo) / end}%`,
            right: `${100 - (100 * hi) / end}%`,
          }}
        />
        {["lo", "hi"].map((handle) => {
          const value = handle === "lo" ? lo : hi;
          return (
            <i
              key={handle}
              className="an-handle"
              data-handle={handle}
              role="slider"
              tabIndex={0}
              aria-label={td(
                handle === "lo" ? "match.vx.start" : "match.vx.end",
              )}
              aria-valuemin={0}
              aria-valuemax={end}
              aria-valuenow={Math.round(value)}
              aria-valuetext={`${Math.round(value)}′`}
              data-tip={`${Math.round(value)}′`}
              style={{
                left: `clamp(9px, ${(100 * value) / end}%, calc(100% - 9px))`,
              }}
              onKeyDown={key(handle)}
            />
          );
        })}
      </div>
      <p className="sr-only">
        {goals
          .map(
            (g) =>
              `${g.name}, ${clubLabel(match[g.side].name)}, ${clock(g).split(":")[0]}′`,
          )
          .join(". ")}
      </p>
    </div>
  );
}

/** Passes with the same start and end areas as one arrow: its width is their threat. */
function Routes({ moves, side, label, describe }) {
  const routes = useMemo(() => threatRoutes(moves).reverse(), [moves]);
  const top = Math.max(...routes.map((r) => r.threat), 0.001);
  return (
    <div className="an-pitch">
      <svg viewBox="0 0 105 68" role="img" aria-label={label}>
        <path
          className="ln"
          d="M.5 .5H104.5V67.5H.5ZM52.5 .5V67.5M.5 13.8H17V54.2H.5M104.5 13.8H88V54.2H104.5M.5 24.8H6V43.2H.5M104.5 24.8H99V43.2H104.5"
        />
        <circle className="ln" cx="52.5" cy="34" r="9.15" />
        {routes.map((r) => {
          const x1 = r.x * 1.05,
            y1 = (100 - r.y) * 0.68,
            x2 = r.ex * 1.05,
            y2 = (100 - r.ey) * 0.68,
            d = Math.hypot(x2 - x1, y2 - y1) || 1,
            ux = (x2 - x1) / d,
            uy = (y2 - y1) / d,
            w = 0.28 + (1.9 * r.threat) / top,
            hx = x2 - ux * w * 1.5,
            hy = y2 - uy * w * 1.5,
            cx = (x1 + x2) / 2 - uy * d * 0.12,
            cy = (y1 + y2) / 2 + ux * d * 0.12,
            s = w * 0.5,
            e = s * 0.22,
            q = Math.max(1.1, w * 1.15);
          const p = (x, y, k) =>
            `${(x - uy * k).toFixed(2)} ${(y + ux * k).toFixed(2)}`;
          return (
            <g
              key={r.key}
              data-route=""
              data-tip={describe(r)}
              opacity={0.32 + (0.68 * r.threat) / top}
            >
              <path
                fill={`var(--an-${side === "home" ? "a" : "b"})`}
                d={`M${p(x1, y1, e)}Q${p(cx, cy, s)} ${p(hx, hy, s)}L${p(hx, hy, q)}L${x2.toFixed(2)} ${y2.toFixed(2)}L${p(hx, hy, -q)}L${p(hx, hy, -s)}Q${p(cx, cy, -s)} ${p(x1, y1, -e)}Z`}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function MatchThreat({
  match,
  lens,
  view,
  range,
  onRange,
  setPieces,
  networks,
  images,
  completeXg,
}) {
  const { td } = useI18n();
  const [side, setSide] = useState("home");
  const [player, setPlayer] = useState(null);
  const names = {
    home: clubLabel(match.home.name),
    away: clubLabel(match.away.name),
  };
  const people = useMemo(
    () =>
      Object.fromEntries(
        sides.map((s) => [
          s,
          linkPlayers(
            lens.actions.filter((e) => e.side === s),
            networks
              ?.find((n) => n.team?.id === match[s].id)
              ?.nodes?.map((n) => n.player) ?? [],
          ),
        ]),
      ),
    [lens, networks, match],
  );
  const moves = useMemo(
    () =>
      Object.fromEntries(
        sides.map((s) => [s, threatMoves(view.actions, s, { setPieces })]),
      ),
    [view, setPieces],
  );
  // The findings describe the whole match, whatever the window.
  const whole = useMemo(() => {
    const open = sides.map((s) => threatMoves(lens.actions, s)),
      all = sides.map((s) => threatMoves(lens.actions, s, { setPieces: true }));
    const lead = threatTotal(open[0]) >= threatTotal(open[1]) ? 0 : 1;
    const best = threatLedger(open[lead]).sort(
      (a, b) => b.creates - a.creates,
    )[0];
    return {
      open: open.map(threatTotal),
      dead: all.map((m, i) => threatTotal(m) - threatTotal(open[i])),
      lead,
      best,
    };
  }, [lens]);
  const ledger = threatLedger(moves[side]).slice(0, ROWS);
  const most = Math.max(
    ...ledger.flatMap((r) => [r.creates, r.receives]),
    0.001,
  );
  const chosen =
    player && moves[side].filter((e) => e.name === player || e.to === player);
  const shots = (s) => view.rows.filter((r) => r.side === s && !r.ownGoal);
  const xg = (s) =>
    range.mode === "all" && teamXg(match)
      ? teamXg(match)[s]
      : completeXg
        ? shots(s).reduce((t, r) => t + (r.shotXg || 0), 0)
        : null;
  const goals = (s) =>
    view.markers.filter((m) => m.kind === "goal" && m.side === s).length;
  // How likely the winner's goals were from its own shots, over the whole match.
  const luck = useMemo(() => {
    if (!completeXg) return null;
    const rows = lens.finishes.map((f) => f.row).filter((r) => !r.ownGoal);
    const count = sides.map(
      (s) => rows.filter((r) => r.side === s && r.goal).length,
    );
    const s = count[0] >= count[1] ? 0 : 1;
    const own = rows.filter((r) => r.side === sides[s]);
    const spread = goalsDistribution(own.map((r) => r.shotXg));
    return spread && count[s]
      ? {
          side: sides[s],
          goals: count[s],
          shots: own.length,
          share: atLeast(spread, count[s]),
        }
      : null;
  }, [lens, completeXg]);
  const dead = whole.dead[0] >= whole.dead[1] ? 0 : 1;
  const person = (name) => people[side].get(name);
  return (
    <Analysis teams data-threat="">
      <Findings
        items={[
          {
            value: whole.open.map((v) => fmt(v, 2)).join(" – "),
            text: td("analysis.threat.findOpen"),
            to: "threat-when",
          },
          luck && {
            value: percent(luck.share),
            text: td("analysis.threat.findLuck", {
              team: names[luck.side],
              goals: luck.goals,
              shots: luck.shots,
            }),
            to: "threat-goal",
          },
          whole.best && {
            value: percent(whole.best.creates / (whole.open[whole.lead] || 1)),
            text: td("analysis.threat.findPlayer", {
              team: names[sides[whole.lead]],
              player: whole.best.name,
            }),
            to: "threat-who",
          },
          {
            value: fmt(whole.dead[dead], 2),
            text: td("analysis.threat.findDead", { team: names[sides[dead]] }),
            to: "threat-when",
          },
        ]}
      />
      <Block
        id="threat-when"
        title={td("analysis.threat.when")}
        tools={
          <Legend
            items={[
              ["a", names.home],
              ["b", names.away],
            ]}
          />
        }
      >
        <Timeline {...{ match, lens, setPieces, range, onRange }} />
      </Block>
      <div className="an-grid">
        <Block
          id="threat-where"
          title={
            chosen
              ? td("analysis.threat.share", {
                  player,
                  share: percent(
                    threatTotal(chosen) / (threatTotal(moves[side]) || 1),
                  ),
                })
              : td("analysis.threat.where", { team: names[side] })
          }
          tools={
            <Segments
              label={td("match.bothTeams")}
              value={side}
              items={sides.map((s) => [s, names[s]])}
              onChange={(s) => {
                setSide(s);
                setPlayer(null);
              }}
            />
          }
        >
          <Routes
            side={side}
            moves={chosen || moves[side]}
            label={td("analysis.threat.where", { team: names[side] })}
            describe={(r) =>
              td("analysis.threat.route", {
                passes: r.passes,
                threat: fmt(r.threat, 2),
              })
            }
          />
        </Block>
        <Block
          id="threat-who"
          title={td("analysis.threat.who")}
          tools={
            <Legend
              items={[
                [side === "home" ? "a" : "b", td("analysis.threat.creates")],
                ["soft", td("analysis.threat.receives")],
              ]}
            />
          }
        >
          <div className="an-rows" data-ledger="">
            {ledger.map((r) => (
              <button
                type="button"
                className="an-row"
                key={r.name}
                style={{
                  "--cols": "28px minmax(0,1.1fr) minmax(0,1fr) 34px 34px",
                }}
                aria-pressed={player === r.name}
                onClick={() => setPlayer(player === r.name ? null : r.name)}
              >
                <Face name={r.name} url={images.get(person(r.name)?.id)} />
                <strong className="an-cut">
                  {person(r.name)?.name || r.name}
                </strong>
                <span aria-hidden="true">
                  <i
                    className="an-bar"
                    data-mark={side === "home" ? "a" : "b"}
                    style={{ width: `${(100 * r.creates) / most}%` }}
                  />
                  <i
                    className="an-bar"
                    data-mark="soft"
                    style={{ width: `${(100 * r.receives) / most}%` }}
                  />
                </span>
                <output aria-label={td("analysis.threat.creates")}>
                  {fmt(r.creates, 2)}
                </output>
                <small
                  className="an-right"
                  aria-label={td("analysis.threat.receives")}
                >
                  {fmt(r.receives, 2)}
                </small>
              </button>
            ))}
          </div>
        </Block>
      </div>
      <Block id="threat-goal" title={td("analysis.threat.toGoal")}>
        <Ratio
          label={td("analysis.threat.byPass")}
          home={threatTotal(moves.home)}
          away={threatTotal(moves.away)}
          digits={2}
        />
        {completeXg && (
          <Ratio
            label={td("match.vx.xg")}
            home={xg("home")}
            away={xg("away")}
            digits={2}
          />
        )}
        <Ratio
          label={td("match.vx.count")}
          home={shots("home").length}
          away={shots("away").length}
        />
        <Ratio
          label={td("match.vx.goals")}
          home={goals("home")}
          away={goals("away")}
        />
      </Block>
    </Analysis>
  );
}
