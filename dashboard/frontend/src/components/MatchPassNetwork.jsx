"use client";
import React, { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import {
  passGraph,
  linksFor,
  directionsFor,
  arrowFor,
  hasPair,
} from "../services/match-pass-network.js";
import { Card, Modal, Segments } from "./UI.jsx";
import { Term } from "./Hint.jsx";
import Icon from "./Icon.jsx";
import { networkStyles } from "./match-network-styles.js";
import s from "./MatchTabs.module.css";

// A 105 × 68 m pitch, six SVG units per metre.
const PM = 6,
  PAD = 14;
const NW = 105 * PM + 2 * PAD,
  NH = 68 * PM + 2 * PAD;
const nx = (x) => PAD + x * PM;
// The team attacks to the right: its right flank (y near 0) is at the foot of the drawing.
const ny = (y) => PAD + (68 - y) * PM;
const lastName = (name) =>
  String(name || "")
    .split(" ")
    .at(-1);
const clock = (seconds) =>
  `${Math.floor(seconds / 60)}′${seconds % 60 ? String(seconds % 60).padStart(2, "0") + "″" : ""}`;

function PitchMarks() {
  const box = (x, w, h) => (
    <rect
      x={nx(x)}
      y={ny(34 + h / 2)}
      width={w * PM}
      height={h * PM}
      className={s.pitchLine}
    />
  );
  return (
    <g>
      <rect
        x={PAD}
        y={PAD}
        width={105 * PM}
        height={68 * PM}
        className={s.pitchLine}
      />
      <line
        x1={nx(52.5)}
        x2={nx(52.5)}
        y1={PAD}
        y2={NH - PAD}
        className={s.pitchLine}
      />
      <circle cx={nx(52.5)} cy={ny(34)} r={9.15 * PM} className={s.pitchLine} />
      {box(0, 16.5, 40.3)}
      {box(105 - 16.5, 16.5, 40.3)}
      {box(0, 5.5, 18.3)}
      {box(105 - 5.5, 5.5, 18.3)}
    </g>
  );
}

// Discs that would cover each other are pushed apart, a few units at most.
function spread(points) {
  const out = points.map((p) => ({ ...p }));
  for (let round = 0; round < 40; round++) {
    let moved = false;
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i],
          b = out[j];
        const dx = b.x - a.x,
          dy = b.y - a.y,
          d = Math.hypot(dx, dy) || 0.01,
          need = a.r + b.r + 31;
        if (d >= need) continue;
        const push = (need - d) / 2,
          ux = d > 0.01 ? dx / d : 1,
          uy = d > 0.01 ? dy / d : 0;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
        moved = true;
      }
    if (!moved) break;
  }
  return out.map((p) => ({
    ...p,
    x: Math.max(p.r + 3, Math.min(NW - p.r - 3, p.x)),
    y: Math.max(p.r + 3, Math.min(NH - p.r - 3, p.y)),
  }));
}

const nameOf = (graph, id) => lastName(graph.byId.get(id)?.player.name);
function layout(graph, portrait) {
  const touches = graph.placed.map((n) => {
    const t = graph.totals.get(n.player.id);
    return t.sent + t.received;
  });
  const max = Math.max(1, ...touches);
  const pts = spread(
    graph.placed.map((n, i) => ({
      id: n.player.id,
      x: nx(n.avg_x),
      y: ny(n.avg_y),
      r: 10 + (7 * touches[i]) / max,
    })),
  );
  return new Map(
    pts.map((p) => [p.id, portrait ? { ...p, x: p.y, y: NW - p.x } : p]),
  );
}

// Reserve space for counts first, then fit player names around the discs.
function annotate(graph, at, directions, portrait) {
  const taken = Array.from(at.values(), (p) => ({
    x: p.x,
    y: p.y,
    w: p.r + 1,
    h: p.r + 1,
  }));
  const fits = (x, y, w, h) =>
    x > w &&
    x < (portrait ? NH : NW) - w &&
    y > h &&
    y < (portrait ? NW : NH) - h &&
    !taken.some(
      (t) => Math.abs(x - t.x) < w + t.w && Math.abs(y - t.y) < h + t.h,
    );
  const counts = directions.map((d) => {
    const { x1, y1, x2, y2, ux, uy } = d.shape;
    const w = d.count >= 10 ? 9 : 6,
      h = 7;
    // Give each number the closest free slot on its lane, penalising
    // crossings with other arrows, especially in the centre of the pitch.
    let best = null,
      lowest = Infinity;
    for (const pad of [10, 16, 23, 31, 39]) {
      for (const pos of [0.5, 0.65, 0.35, 0.82, 0.18]) {
        const x = x1 + (x2 - x1) * pos - uy * pad,
          y = y1 + (y2 - y1) * pos + ux * pad;
        if (!fits(x, y, w, h)) continue;
        let cost = pad + Math.abs(0.5 - pos) * 18;
        for (const lane of directions) {
          if (lane === d) continue;
          const q = lane.shape;
          const u = Math.max(
            0,
            Math.min(
              Math.hypot(q.x2 - q.x1, q.y2 - q.y1),
              (x - q.x1) * q.ux + (y - q.y1) * q.uy,
            ),
          );
          const distance = Math.hypot(x - q.x1 - q.ux * u, y - q.y1 - q.uy * u);
          cost += Math.max(0, 9 + q.width / 2 - distance) * 4;
        }
        if (cost < lowest) {
          lowest = cost;
          best = { x, y };
        }
      }
    }
    const pt = best ?? {
      x: (x1 + x2) / 2 - uy * 10,
      y: (y1 + y2) / 2 + ux * 10,
    };
    taken.push({ ...pt, w, h });
    return pt;
  });
  const names = new Map();
  for (const p of at.values()) {
    const w = nameOf(graph, p.id).length * 3.35 + 2,
      h = 7;
    for (const [x, y] of [
      [p.x, p.y + p.r + 10],
      [p.x, p.y - p.r - 10],
      [p.x + p.r + w + 3, p.y],
      [p.x - p.r - w - 3, p.y],
    ]) {
      if (!fits(x, y, w, h)) continue;
      taken.push({ x, y, w, h });
      names.set(p.id, { x, y });
      break;
    }
  }
  return { names, counts };
}

function activate(action) {
  return {
    onClick: (e) => {
      e.stopPropagation();
      action(e);
    },
    onKeyDown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        action();
      }
    },
  };
}

const linkWidth = (pair, max) => 1 + (5.8 * pair.passes) / max;

// Hit areas deliberately extend beyond the strokes. At crossings, choose
// the nearest segment in pitch coordinates, independent of SVG paint order.
function nearestLink(event, shown, at, fallback) {
  const screen = event?.currentTarget.getScreenCTM();
  if (!screen || (event.type === "click" && event.detail === 0))
    return fallback;
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(
    screen.inverse(),
  );
  // Measure to the *painted* stroke, not just its centre. When two
  // strokes cover the same pixel the higher-volume link comes first.
  let nearest = fallback,
    distance = Infinity;
  const max = Math.max(1, ...shown.map((p) => p.passes));
  for (const p of shown) {
    const a = at.get(p.a),
      b = at.get(p.b);
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const t = Math.max(
      0,
      Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)),
    );
    const radius = linkWidth(p, max) / 2;
    const d = Math.max(
      0,
      Math.hypot(x - a.x - t * dx, y - a.y - t * dy) - radius,
    );
    if (d < distance) {
      distance = d;
      nearest = p;
    }
  }
  return nearest;
}

function Pitch({ network, graph, links, pin, pick, clear, large }) {
  const { td } = useI18n();
  // Rotate the geometry in the phone dialog, leaving names and labels upright.
  const [portrait, setPortrait] = useState(false);
  useEffect(() => {
    if (!large) return;
    const narrow = window.matchMedia(
      "(max-width:640px) and (orientation:portrait)",
    );
    const apply = () => setPortrait(narrow.matches);
    apply();
    narrow.addEventListener("change", apply);
    return () => narrow.removeEventListener("change", apply);
  }, [large]);
  const at = useMemo(() => layout(graph, portrait), [graph, portrait]);
  const [hover, setHover] = useState(null);
  const overview = linksFor(graph, links, []);
  const focus = pin.length ? linksFor(graph, links, pin) : [];
  const shown = pin.length ? focus : overview;
  const lit = new Set([...pin, ...focus.flatMap((p) => [p.a, p.b])]);
  const max = Math.max(1, ...overview.map((p) => p.passes));
  const maxDir = Math.max(1, ...focus.flatMap((p) => [p.ab, p.ba]));
  const directions = focus.flatMap((pair) => {
    const lanes = directionsFor(pair, pin[0]);
    return lanes
      .map((d) => ({
        ...d,
        shape: arrowFor(
          at.get(d.from),
          at.get(d.to),
          lanes.length === 2,
          d.count / maxDir,
        ),
      }))
      .filter((d) => d.shape);
  });
  const { names, counts } = annotate(graph, at, directions, portrait);
  return (
    <svg
      className={`${s.pitchSvg} pn-pitch`}
      viewBox={portrait ? `0 0 ${NH} ${NW}` : `0 0 ${NW} ${NH}`}
      role="group"
      aria-label={td("match.networkAria", { name: network.team?.name || "" })}
      onClick={clear}
      onMouseLeave={() => setHover(null)}
    >
      <g transform={portrait ? `translate(0 ${NW}) rotate(-90)` : undefined}>
        <PitchMarks />
        <path
          d={`M${nx(35)} ${PAD}v${68 * PM} M${nx(70)} ${PAD}v${68 * PM}`}
          className={s.pitchLine}
          strokeDasharray="3 5"
        />
      </g>
      {overview.map((p) => {
        const a = at.get(p.a),
          b = at.get(p.b);
        const dim = pin.length || (hover && ![p.a, p.b, p.key].includes(hover));
        return (
          <line
            key={p.key}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="var(--pn-color)"
            strokeLinecap="round"
            strokeOpacity={dim ? 0.065 : 0.22 + (0.58 * p.passes) / max}
            strokeWidth={linkWidth(p, max)}
            pointerEvents="none"
          />
        );
      })}
      {directions.map(({ from, to, outgoing, shape: q }) => (
        <g
          key={from + ":" + to}
          data-flow={outgoing ? "out" : "in"}
          pointerEvents="none"
        >
          <line
            x1={q.x1}
            y1={q.y1}
            x2={q.baseX}
            y2={q.baseY}
            stroke="currentColor"
            strokeWidth={q.width}
          />
          <polygon points={q.head} fill="currentColor" />
        </g>
      ))}
      {directions.map(({ from, to, outgoing, count }, i) => (
        <g
          key={from + "|" + to}
          data-from={from}
          data-to={to}
          data-flow={outgoing ? "out" : "in"}
          pointerEvents="none"
        >
          <text {...counts[i]} dominantBaseline="central" textAnchor="middle">
            {count}
          </text>
        </g>
      ))}
      {[...shown].reverse().map((p) => {
        const a = at.get(p.a),
          b = at.get(p.b);
        const label = td("match.networkEdgeAria", {
          a: nameOf(graph, p.a),
          b: nameOf(graph, p.b),
          ab: p.ab,
          ba: p.ba,
        });
        return (
          <line
            key={p.key}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            className="pn-hit"
            role="button"
            data-edge={p.key}
            tabIndex={0}
            aria-label={label}
            aria-pressed={pin.length === 2}
            onPointerMove={(e) => setHover(nearestLink(e, shown, at, p).key)}
            onMouseLeave={() => setHover(null)}
            {...activate((event) => {
              setHover(null);
              const edge = nearestLink(event, shown, at, p);
              pick(pin[0] === edge.b ? [edge.b, edge.a] : [edge.a, edge.b]);
            })}
          >
            <title>{label}</title>
          </line>
        );
      })}
      {graph.placed.map(({ player }) => {
        const id = player.id,
          pt = at.get(id),
          label = names.get(id);
        const { sent, received } = graph.totals.get(id);
        const caption = td("match.networkNodeAria", {
          name: player.name,
          given: number(sent),
          received: number(received),
        });
        const muted = pin.length && !lit.has(id);
        return (
          <g
            key={id}
            role="button"
            tabIndex={0}
            data-node={id}
            aria-label={caption}
            aria-pressed={pin.includes(id)}
            opacity={muted ? 0.23 : 1}
            onMouseEnter={() => setHover(id)}
            onMouseLeave={() => setHover(null)}
            {...activate(() => {
              setHover(null);
              pick([id]);
            })}
          >
            <title>{caption}</title>
            <circle cx={pt.x} cy={pt.y} r={pt.r + 4} className="pn-ring" />
            <circle cx={pt.x} cy={pt.y} r={pt.r} className="pn-disc" />
            <text
              x={pt.x}
              y={pt.y + 4}
              textAnchor="middle"
              className="pn-number"
            >
              {player.shirt_number ?? player.name?.[0]}
            </text>
            {label && (
              <text
                x={label.x}
                y={label.y + 4}
                textAnchor="middle"
                className="pn-name"
              >
                {nameOf(graph, id)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Matrix({ graph, pin, pick }) {
  const { td } = useI18n();
  const players = graph.players
    .map((n) => n.player)
    .sort((a, b) => (a.shirt_number ?? 100) - (b.shirt_number ?? 100));
  const values = new Map();
  for (const p of graph.pairs) {
    values.set(p.a + "|" + p.b, p.ab);
    values.set(p.b + "|" + p.a, p.ba);
  }
  const max = Math.max(1, ...values.values());
  return (
    <div className="pn-scroll">
      <table className="pn-matrix" aria-label={td("match.network.matrix")}>
        <thead>
          <tr>
            <th scope="col">{td("match.network.axes")}</th>
            {players.map((p) => (
              <th key={p.id} scope="col">
                <button
                  type="button"
                  aria-label={p.name}
                  title={p.name}
                  onClick={() => pick([p.id])}
                >
                  {p.shirt_number ?? nameOf(graph, p.id)}
                </button>
              </th>
            ))}
            <th scope="col">Σ</th>
          </tr>
        </thead>
        <tbody>
          {players.map((p) => (
            <tr data-sender={p.id} key={p.id}>
              <th scope="row">
                <button
                  type="button"
                  title={p.name}
                  aria-pressed={pin.includes(p.id)}
                  onClick={() => pick([p.id])}
                >
                  {p.shirt_number} {nameOf(graph, p.id)}
                </button>
              </th>
              {players.map((q) => {
                const count = values.get(p.id + "|" + q.id);
                if (q.id === p.id || !count)
                  return <td key={q.id}>{q.id === p.id ? "—" : ""}</td>;
                const selected =
                  pin.length === 2
                    ? pin.includes(p.id) && pin.includes(q.id)
                    : pin[0] === p.id || pin[0] === q.id;
                return (
                  <td key={q.id}>
                    <button
                      type="button"
                      data-target={q.id}
                      aria-pressed={selected}
                      aria-label={`${p.name} → ${q.name} · ${count}`}
                      title={`${p.name} → ${q.name} · ${count}`}
                      style={{ "--weight": `${6 + (50 * count) / max}%` }}
                      onClick={() => pick([p.id, q.id])}
                    >
                      {count}
                    </button>
                  </td>
                );
              })}
              <td data-total="">{graph.totals.get(p.id).sent}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{td("match.passesReceived")}</th>
            {players.map((p) => (
              <td key={p.id}>{graph.totals.get(p.id).received}</td>
            ))}
            <td data-grand="">{graph.total}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Pinned({ graph, pin, clear, onPlayer }) {
  const { t, td } = useI18n();
  const [first, second] = pin;
  const pair = second && graph.pairs.find((p) => hasPair(p, pin));
  const totals = graph.totals.get(first);
  const playerButton = (id) => (
    <button
      type="button"
      className="pn-player-open"
      title={graph.byId.get(id).player.name}
      onClick={() => onPlayer(id)}
    >
      {nameOf(graph, id)} <Icon name="external" />
    </button>
  );
  return (
    <div className="pn-selected" aria-live="polite">
      {pair ? (
        <div className="pn-duo">
          {playerButton(first)}
          <span data-flow="out">{pair.a === first ? pair.ab : pair.ba} →</span>
          <span data-flow="in">← {pair.a === first ? pair.ba : pair.ab}</span>
          {playerButton(second)}
        </div>
      ) : (
        <>
          <div>{playerButton(first)}</div>
          <div>
            <span data-flow="out">
              {td("match.passesGiven")} <b>{totals.sent}</b>
            </span>
            <span data-flow="in">
              {td("match.passesReceived")} <b>{totals.received}</b>
            </span>
          </div>
        </>
      )}
      <button
        type="button"
        className="pn-clear"
        aria-label={t("ui.reset")}
        onClick={clear}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

function Strongest({ graph, pin, pick }) {
  const { td } = useI18n();
  const pairs = graph.pairs.filter((p) => hasPair(p, pin));
  return (
    <div className="pn-links">
      <div>
        <span>{td("match.network.strongest")}</span>
        <span>→</span>
        <span>←</span>
        <span>{td("match.network.share")}</span>
        <span>{td("match.passes")}</span>
      </div>
      {pairs.map((p) => {
        const reversed = pin[0] === p.b;
        const [a, b] = reversed ? [p.b, p.a] : [p.a, p.b];
        const [ab, ba] = reversed ? [p.ba, p.ab] : [p.ab, p.ba];
        const from = nameOf(graph, a),
          to = nameOf(graph, b);
        return (
          <button
            type="button"
            key={p.key}
            data-pair={p.key}
            aria-label={td("match.networkEdgeAria", { a: from, b: to, ab, ba })}
            aria-pressed={pin.length === 2}
            onClick={() => pick([a, b])}
          >
            <span>
              {from} ↔ {to}
            </span>
            <span data-flow="out">{ab}</span>
            <span>{ba}</span>
            <span>{number((100 * p.passes) / graph.total, 1)} %</span>
            <b>{p.passes}</b>
          </button>
        );
      })}
    </div>
  );
}

function Network({ network, side, links, onPlayer }) {
  const { td } = useI18n();
  const graph = useMemo(() => passGraph(network), [network]);
  const [pin, setPin] = useState([]);
  const [matrix, setMatrix] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const until = network.window?.until_seconds;
  const title = td("match.networkAria", { name: network.team?.name || "" });
  const pick = (ids) =>
    setPin((current) =>
      current.length === ids.length && current.every((id, i) => ids[i] === id)
        ? []
        : ids,
    );
  const clear = () => setPin([]);
  const open = (id) => {
    setExpanded(false);
    onPlayer(id);
  };
  const shared = { graph, pin, pick, clear };
  function team(large) {
    return (
      <section
        className={large ? "pn-large" : "pn-team"}
        data-side={side}
        style={{
          "--pn-color": side === "home" ? "var(--home)" : "var(--away)",
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !large && pin.length) {
            event.stopPropagation();
            clear();
          }
        }}
      >
        <div className="pn-tools">
          <div>
            <b>{network.team?.name}</b>
            <span>
              {until ? `0–${clock(until)}` : td("match.fullMatchLower")} ·{" "}
              {td("match.passesCount", { count: number(graph.total) })}
            </span>
          </div>
          <button
            type="button"
            className="pn-toggle"
            onClick={() => setMatrix(!matrix)}
          >
            {matrix ? td("match.network.pitch") : td("match.network.matrix")}
          </button>
          {!large && (
            <button
              type="button"
              className="pn-expand"
              title={td("match.network.expand")}
              aria-label={td("match.network.expand")}
              onClick={() => setExpanded(true)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5" />
              </svg>
            </button>
          )}
        </div>
        {matrix ? (
          <Matrix {...shared} />
        ) : (
          <Pitch {...shared} network={network} links={links} large={large} />
        )}
        {pin.length > 0 && <Pinned {...shared} onPlayer={open} />}
        {!matrix && (
          <div className="pn-roster">
            {graph.placed.map(({ player: p }) => (
              <button
                type="button"
                key={p.id}
                data-roster={p.id}
                aria-pressed={pin.includes(p.id)}
                onClick={() => pick([p.id])}
              >
                <b>{p.shirt_number}</b> {nameOf(graph, p.id)}
              </button>
            ))}
          </div>
        )}
        <Strongest {...shared} />
        {graph.missing.length > 0 && (
          <p className={s.muted}>
            {td("match.unplacedPlayers", {
              names: graph.missing
                .map((n) => lastName(n.player.name))
                .join(", "),
            })}
          </p>
        )}
      </section>
    );
  }
  return (
    <>
      {team(false)}
      {expanded && (
        <Modal
          title={title}
          className="pn-dialog"
          onClose={() => setExpanded(false)}
        >
          {team(true)}
        </Modal>
      )}
    </>
  );
}

export default function Networks({ match, networks, onPlayer, ready }) {
  const { t, td } = useI18n();
  const [links, setLinks] = useState("12");
  useEffect(() => {
    if (ready && networks?.length && window.location.hash === "#passes") {
      const id = requestAnimationFrame(() =>
        document.getElementById("passes")?.scrollIntoView(),
      );
      return () => cancelAnimationFrame(id);
    }
  }, [networks?.length, match.id, ready]);
  if (!networks?.length) return null;
  const sideOf = (n) => (n.team?.id === match.home.id ? "home" : "away");
  return (
    <div id="passes" className="pn-block">
      <Card
        title={
          <Term label="Réseaux de passes" hint={td("match.passNetworksHint")}>
            {td("match.passNetworksTitle")}
          </Term>
        }
        action={
          <Segments
            label={td("match.linksShownAria")}
            value={links}
            onChange={setLinks}
            items={[
              ["6", td("match.linksCount", { count: 6 })],
              ["12", td("match.linksCount", { count: 12 })],
              ["all", t("ui.allMasculine")],
            ]}
          />
        }
      >
        <style href="vega-match-pass-network" precedence="match-summary">
          {networkStyles}
        </style>
        <div className={`${s.grid2} pn-grid`}>
          {[...networks]
            .sort(
              (a, b) =>
                Number(sideOf(b) === "home") - Number(sideOf(a) === "home"),
            )
            .map((n) => (
              <Network
                key={n.team?.id}
                network={n}
                side={sideOf(n)}
                links={links}
                onPlayer={onPlayer}
              />
            ))}
        </div>
      </Card>
    </div>
  );
}
