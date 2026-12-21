import React, { useMemo, useState } from "react";

export const peerPlotStyles = `
.pc-peers {display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 10px;margin:6px 6px 0 0;font-size:11px;color:var(--muted);line-height:1.3}
.pc-peer-y,.pc-peer-x {display:flex;justify-content:space-between}
.pc-peer-y {flex-direction:column-reverse;text-align:right;margin:-6px 0}
.pc-peer-x {grid-column:2}
.pc-cloud {position:relative;height:112px;cursor:crosshair;outline-offset:5px;-webkit-tap-highlight-color:transparent}
.pc-cloud:focus-visible {outline:1px solid var(--home)}
.pc-cloud svg {display:block;width:100%;height:100%;overflow:visible}
.pc-cloud i {position:absolute;width:10px;height:10px;transform:translate(-50%,-50%);background:var(--dot);border-radius:50%;box-shadow:0 0 0 1.5px var(--surface)}
.pc-cloud .pc-tracker {width:17px;height:17px;border:1px solid var(--ink-strong);box-shadow:none;background:none}
.pc-cloud output {position:absolute;padding:4px 8px;max-width:100%;background:var(--surface);border:1px solid var(--border);border-radius:6px;color:var(--ink-strong);font-size:12px;pointer-events:none;overflow-wrap:anywhere}
.pc-cloud output b {font-weight:550;margin-right:8px}
.pc-peers figcaption {grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1.3fr) repeat(2,minmax(0,1fr));align-items:center;text-align:right;gap:4px 8px;overflow-wrap:anywhere}
.pc-equal-key {display:flex;align-items:center;gap:6px;color:var(--ink-strong);font-weight:500}
.pc-equal-key::before {content:"";width:20px;border-top:1px dashed currentColor}
.pc-peers figcaption b {font-size:12px;font-weight:550;color:var(--dot)}
.pc-peers figcaption b:nth-child(3n+1) {text-align:left}
`;

// Bind axes to the observed range so tightly clustered ratios remain legible.
function scale(values) {
  const low = Math.min(...values),
    high = Math.max(...values);
  if (low === high) return { ticks: [low], position: () => 50 };
  return {
    ticks: [low, (low + high) / 2, high],
    position: (v) => ((v - low) * 100) / (high - low),
  };
}

function layout(peers, sides) {
  const rows = [...sides, ...peers];
  const x = scale(rows.map((r) => r.x));
  const y = scale(rows.map((r) => r.y));
  const dots = rows.map((r) => ({
    ...r,
    left: x.position(r.x),
    top: 100 - y.position(r.y),
  }));
  // A single round-capped stroke per peer keeps dense cohorts out of the DOM.
  const path = dots
    .slice(2)
    .map((p) => `M${p.left.toFixed(2)} ${p.top.toFixed(2)}h.001`)
    .join("");
  const ordered = [...dots].sort((a, b) => a.x - b.x || a.y - b.y);
  return { x, y, path, ordered, pair: dots.slice(0, 2) };
}

const colors = ["var(--home)", "var(--away)"];
const position = (p) => ({ left: p.left + "%", top: p.top + "%" });
const valid = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);

// Constant contribution: a straight line for npxG + xA, a hyperbola for
// volume × yield. Compute endpoints in data coordinates before projecting.
function equalOutput({ x, y }, point, additive) {
  if (x.ticks.length === 1 || y.ticks.length === 1) return null;
  const total = additive ? point.x + point.y : point.x * point.y;
  if (total <= 0) return null;
  const other = (a) => (additive ? total - a : total / a);
  const low = Math.max(x.ticks[0], other(y.ticks.at(-1)));
  const high = Math.min(x.ticks.at(-1), other(y.ticks[0]));
  if (!(high > low)) return null;
  const samples = additive ? 1 : 48;
  const xs = Array.from({ length: samples + 1 }, (_, i) =>
    additive ? (i === 0 ? low : high) : low * (high / low) ** (i / samples),
  );
  xs.push(point.x);
  return (
    "M" +
    xs
      .sort((a, b) => a - b)
      .map(
        (v) =>
          x.position(v).toFixed(3) +
          " " +
          (100 - y.position(other(v))).toFixed(3),
      )
      .join("L")
  );
}

export default function DuelPeerPlot({
  peers,
  sides,
  axes,
  format,
  label,
  additive,
  unit,
}) {
  const [index, setIndex] = useState(null);
  const plot = useMemo(
    () =>
      sides.length === 2 && sides.every(valid)
        ? layout(peers.filter(valid), sides)
        : null,
    [sides, peers],
  );
  if (!plot) return null;
  const { x, y, pair, ordered, path } = plot;
  const current = ordered[index];
  const active = current || pair[0];
  const curve = equalOutput(plot, active, additive);
  const last = ordered.length - 1;
  const overlap = pair[0].x === pair[1].x && pair[0].y === pair[1].y;
  const values = (p) => "→ " + format(p.x, 0) + " · ↑ " + format(p.y, 1);

  function pick(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - rect.left,
      dy = e.clientY - rect.top;
    let distance = Infinity,
      hit = 0;
    ordered.forEach((p, i) => {
      const d =
        (dx - (p.left * rect.width) / 100) ** 2 +
        (dy - (p.top * rect.height) / 100) ** 2;
      if (d < distance) {
        distance = d;
        hit = i;
      }
    });
    setIndex(hit);
  }

  function step(e) {
    const i = index ?? ordered.indexOf(pair[0]);
    const next = {
      ArrowRight: i + 1,
      ArrowUp: i + 1,
      ArrowLeft: i - 1,
      ArrowDown: i - 1,
      Home: 0,
      End: last,
    }[e.key];
    if (e.key === "Escape" && index != null) {
      e.preventDefault();
      setIndex(null);
    }
    if (next == null) return;
    e.preventDefault();
    setIndex(Math.max(0, Math.min(last, next)));
  }

  const ticks = (axis, i) => (
    <div
      className={i ? "pc-peer-y" : "pc-peer-x"}
      aria-hidden="true"
      style={axis.ticks.length === 1 ? { justifyContent: "center" } : undefined}
    >
      {axis.ticks.map((v, j) => (
        <span key={j}>{format(v, i)}</span>
      ))}
    </div>
  );

  return (
    <figure className="pc-peers">
      {ticks(y, 1)}
      <div
        className="pc-cloud"
        data-duel-peers=""
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={current ? index : ordered.indexOf(pair[0])}
        aria-valuetext={
          active.name +
          " · " +
          axes[0] +
          " " +
          format(active.x, 0) +
          " · " +
          axes[1] +
          " " +
          format(active.y, 1) +
          " · " +
          unit +
          " " +
          format(active.rate, 0)
        }
        onKeyDown={step}
        onBlur={() => setIndex(null)}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse") pick(e);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setIndex(null);
        }}
        onPointerDown={pick}
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M0 0H100M0 50H100M0 100H100M0 0V100M50 0V100M100 0V100"
            stroke="var(--border)"
            vectorEffect="non-scaling-stroke"
          />
          {curve && (
            <path
              data-equal-output=""
              d={curve}
              stroke="var(--ink-strong)"
              strokeOpacity=".65"
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path
            d={path}
            stroke="var(--muted)"
            strokeOpacity=".56"
            strokeWidth="4"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {pair.map((p, i) => (
          <i
            key={i}
            style={{
              ...position(p),
              "--dot": colors[i],
              ...(overlap && i === 1
                ? {
                    background:
                      "linear-gradient(90deg, var(--home) 50%, var(--away) 50%)",
                  }
                : {}),
            }}
          />
        ))}
        {current && (
          <>
            <i className="pc-tracker" style={position(current)} />
            <output
              aria-hidden="true"
              style={{
                [current.top < 50 ? "bottom" : "top"]: 0,
                [current.left < 50 ? "right" : "left"]: 0,
              }}
            >
              <b>{current.name}</b>
              {values(current)}
            </output>
          </>
        )}
      </div>
      {ticks(x, 0)}
      <figcaption>
        <span className={curve ? "pc-equal-key" : undefined} title={unit}>
          {curve && format(active.rate, 0)}
        </span>
        <span>→ {axes[0]}</span>
        <span>↑ {axes[1]}</span>
        {pair.map((p, i) => (
          <React.Fragment key={i}>
            {[p.name, format(p.x, 0), format(p.y, 1)].map((s, j) => (
              <b style={{ "--dot": colors[i] }} key={j}>
                {s}
              </b>
            ))}
          </React.Fragment>
        ))}
      </figcaption>
    </figure>
  );
}
