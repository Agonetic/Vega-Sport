"use client";
import React from "react";
import useMatchAnalysis, {
  RESERVED,
  topics,
  territory,
} from "../hooks/useMatchAnalysis.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { linksFor, passGraph } from "../services/match-pass-network.js";
import Icon from "./Icon.jsx";
import { LockArt, LockMark } from "./PlanGate.jsx";

function Grid({ values, cols }) {
  const peak = Math.max(...values.map(Math.abs)) || 1;
  return (
    <svg viewBox={`0 0 ${cols * 10} 60`} aria-hidden="true">
      {values.map((v, i) => (
        <rect
          key={i}
          x={(i % cols) * 10}
          y={Math.floor(i / cols) * 10}
          width="9"
          height="9"
          rx="1"
          opacity={0.12 + (0.88 * Math.abs(v)) / peak}
          fill={
            cols === 6
              ? "var(--ms-blue)"
              : v > 0
                ? "var(--home)"
                : v < 0
                  ? "var(--away)"
                  : "currentColor"
          }
        />
      ))}
    </svg>
  );
}

function featuredNetwork(networks) {
  return networks
    .map((n) => ({ team: n.team, ...passGraph(n) }))
    .filter((g) => g.pairs.length)
    .sort((a, b) => b.pairs[0].passes - a.pairs[0].passes)[0];
}

function Passing({ match, best, td }) {
  if (!best) return null;
  const {
    byId,
    placed,
    pairs: [pair],
  } = best;
  const name = (id) => byId.get(id).player.name?.split(" ").at(-1);
  const color = best.team?.id === match.home.id ? "var(--home)" : "var(--away)";
  return (
    <>
      <span>
        <b>
          {name(pair.a)} ↔ {name(pair.b)}
        </b>
        {td("match.passesCount", { count: pair.passes })}
      </span>
      <svg viewBox="-3 -3 111 74" aria-hidden="true">
        <path
          d="M0 0H105V68H0ZM52.5 0V68"
          stroke="currentColor"
          fill="none"
          opacity=".5"
        />
        {linksFor(best, 12, []).map((edge) => {
          const a = byId.get(edge.a),
            b = byId.get(edge.b);
          return (
            <line
              key={edge.key}
              x1={a.avg_x}
              x2={b.avg_x}
              y1={68 - a.avg_y}
              y2={68 - b.avg_y}
              stroke={edge === pair ? color : "currentColor"}
              strokeWidth={edge === pair ? 3 : 1.2}
              opacity={edge === pair ? 1 : 0.55}
            />
          );
        })}
        {placed.map((n) => (
          <circle
            key={n.player.id}
            r={n.player.id === pair.a || n.player.id === pair.b ? 3.8 : 2}
            cx={n.avg_x}
            cy={68 - n.avg_y}
            fill={color}
          />
        ))}
      </svg>
    </>
  );
}

function Preview({ topic, data, match, best, td }) {
  const { replay, top, activity } = data;
  if (topic === "chances")
    return (
      <>
        <span>
          <b>
            {replay.mode.score} · {number(100 * replay.mode.probability, 1)} %
          </b>
          {td("match.review.mode")}
        </span>
        <Grid values={replay.matrix.flat()} cols={6} />
      </>
    );
  if (topic === "passes") return <Passing match={match} best={best} td={td} />;
  if (topic === "impact") {
    if (!top.length) return <span>{td("match.styleTitle")}</span>;
    const leaders = top.slice(0, 5);
    const max =
      Math.max(
        ...leaders.map((p) => Math.abs(p.possession_value.vaep_total)),
      ) || 1;
    return (
      <>
        <span>
          <b>{top[0].player.name}</b>
          {number(top[0].possession_value.vaep_total, 2)} VAEP
        </span>
        <svg viewBox="0 0 84 54" aria-hidden="true">
          {leaders.map((p, i) => {
            const value = p.possession_value.vaep_total;
            const width = (70 * Math.abs(value)) / max;
            return (
              <rect
                key={p.player.id}
                y={i * 12}
                x={value < 0 ? 70 - width : 0}
                width={width}
                height="5"
                rx="1.5"
                opacity={i ? 0.65 : 1}
                fill={
                  p.team_id === match.home.id ? "var(--home)" : "var(--away)"
                }
              />
            );
          })}
        </svg>
      </>
    );
  }
  if (!activity) return null;
  const share = (side) => {
    const area = territory(
      data.heat.teams.find((team) => team.side === side),
      data.heat.grid,
    );
    return area ? `${number(area.share * 100)} %` : "—";
  };
  return (
    <>
      <span>
        <b>
          {share("home")} – {share("away")}
        </b>
        {td("match.oppositionHalf")}
      </span>
      <Grid values={activity.map((c) => c.home - c.away)} cols={8} />
    </>
  );
}

export default function MatchPaths({ match, review, search }) {
  const { td } = useI18n();
  const data = useMatchAnalysis(match, review);
  // Keep the summary to its four previews. Tactical detail lives in Analyses.
  const keys = ["chances", "passes", "impact", "zones"].filter(
    (key) => data.available[key],
  );
  if (!keys.length) return null;
  const query = new URLSearchParams(search);
  query.set("view", "analyses");
  const shut = (key) => data.locked && key in RESERVED;
  const best =
    data.available.passes && !shut("passes") && featuredNetwork(data.networks);
  const passQuery = new URLSearchParams(query);
  if (best)
    passQuery.set("network", [best.pairs[0].a, best.pairs[0].b].join(","));
  return (
    <nav className="ms-paths" aria-label={td("match.tab.analysis")}>
      {keys.map((key) => (
        <a
          key={key}
          href={`?${key === "passes" ? passQuery : query}#${key}`}
          data-analysis-link={key}
          onClick={(event) => {
            if (
              event.button ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey ||
              event.defaultPrevented
            )
              return;
            event.preventDefault();
            window.history.pushState(null, "", event.currentTarget.href);
          }}
        >
          <strong>
            <span>
              {td(topics[key])}
              {key in RESERVED && <LockMark feature="matchAnalysis" />}
            </span>
            <Icon name="arrow" />
          </strong>
          {shut(key) ? (
            <LockArt kind={RESERVED[key]} />
          ) : (
            <Preview
              best={best}
              topic={key}
              data={data}
              match={match}
              td={td}
            />
          )}
        </a>
      ))}
    </nav>
  );
}
