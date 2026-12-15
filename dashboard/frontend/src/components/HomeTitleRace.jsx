"use client";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Icon from "./Icon.jsx";
import { Media } from "./UI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";

import { useI18n } from "../i18n/I18nProvider.jsx";
import { ChartTip, clubLabel, FormDots, Kicker } from "./HomeCommon.jsx";
import { shortCompetition } from "../services/home-insights.js";
const RACE_COLORS = [
  "var(--home-c1)",
  "var(--home-c2)",
  "var(--home-c3)",
  "var(--home-c4)",
  "var(--home-c5)",
  "var(--home-c6)",
];
const RACE_SIZE = 6;
const P = { l: 26, r: 30, t: 12, b: 22 };
const playedOf = (team) =>
  Number.isFinite(team?.played) ? team.played : (team?.cumulative?.length ?? 0);

/** Points after every matchday; hovering shows the table at that matchday. */
function RaceChart({ table, focus, onFocus }) {
  const { t } = useI18n();
  const [day, setDay] = useState(null);
  const container = useRef(null);
  const [width, setWidth] = useState(520);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(280, Math.round(entry.contentRect.width)));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const W = width,
    H = Math.round(Math.max(198, Math.min(254, width * 0.56)));
  const teams = table.rows.slice(0, RACE_SIZE);
  const counts = teams.map((team) => team.cumulative.length);
  const n = Math.max(1, ...counts),
    minPlayed = counts.length ? Math.min(...counts) : n,
    uneven = minPlayed < n,
    top = Math.max(3, ...teams.map((t) => t.points)) + 2;
  const X = (i) => P.l + (i / n) * (W - P.l - P.r),
    Y = (v) => H - P.b - (v / top) * (H - P.t - P.b);
  const step = top > 60 ? 20 : top > 30 ? 10 : 5;
  const grid = Array.from(
    { length: Math.floor(top / step) + 1 },
    (_, i) => i * step,
  );
  const every = Math.max(
    n > 24 ? 4 : n > 12 ? 2 : 1,
    Math.ceil((n * 42) / (W - P.l - P.r)),
  );
  const points = (t, j) =>
    j === 0 ? 0 : t.cumulative[Math.min(j, t.cumulative.length) - 1];
  function move(event) {
    const rect = event.currentTarget.getBoundingClientRect(),
      vx = ((event.clientX - rect.left) / rect.width) * W;
    setDay(
      Math.max(1, Math.min(n, Math.round(((vx - P.l) / (W - P.l - P.r)) * n))),
    );
  }
  const standings =
    day &&
    teams
      .map((t, i) => ({
        t,
        i,
        played: t.cumulative.length,
        pending: day > t.cumulative.length,
        points: points(t, day),
      }))
      .sort((a, b) => b.points - a.points || b.played - a.played);
  return (
    <div className="home-viz" ref={container}>
      <svg
        className="home-race-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t("home.titleRaceAria", {
          count: teams.length,
          played: table.played,
        })}
        onPointerMove={move}
        onPointerLeave={() => setDay(null)}
      >
        <rect x="0" y="0" width={W} height={H} fill="transparent" />
        {grid.map((v) => (
          <g key={v}>
            <line
              x1={P.l}
              x2={W - P.r}
              y1={Y(v)}
              y2={Y(v)}
              className="home-grid"
            />
            <text
              x={P.l - 7}
              y={Y(v) + 3.5}
              textAnchor="end"
              className="home-axis"
            >
              {v}
            </text>
          </g>
        ))}
        {Array.from({ length: n }, (_, i) => i + 1)
          .filter((i) => (n - i) % every === 0)
          .map((i) => (
            <text
              key={i}
              x={X(i)}
              y={H - 6}
              textAnchor="middle"
              className="home-axis"
            >
              {t("common.matchdayShort", { day: i })}
            </text>
          ))}
        {day && (
          <line
            x1={X(day)}
            x2={X(day)}
            y1={P.t}
            y2={H - P.b}
            className="home-guide"
          />
        )}
        {teams.map((t, i) => {
          const dim = focus && focus !== t.id;
          return (
            <g key={t.id} className={dim ? "is-dim" : ""}>
              <path
                d={[0, ...t.cumulative]
                  .map(
                    (v, j) =>
                      `${j ? "L" : "M"}${X(j).toFixed(1)},${Y(v).toFixed(1)}`,
                  )
                  .join("")}
                fill="none"
                stroke={RACE_COLORS[i]}
                strokeWidth={focus === t.id || (!focus && i === 0) ? 2.8 : 1.8}
                strokeLinejoin="round"
                onPointerEnter={() => onFocus(t.id)}
                onPointerLeave={() => onFocus(null)}
              />
              <circle
                cx={X(t.cumulative.length)}
                cy={Y(t.points)}
                r="3.5"
                fill={RACE_COLORS[i]}
              />
              {day && day <= t.cumulative.length && (
                <circle
                  cx={X(day)}
                  cy={Y(points(t, day))}
                  r="3"
                  fill={RACE_COLORS[i]}
                />
              )}
            </g>
          );
        })}
      </svg>
      {standings && (
        <ChartTip x={(X(day) / W) * 100} y={(Y(standings[0].points) / H) * 100}>
          <b>{t("common.matchday", { day })}</b>
          {standings.map(({ t: team, i, played, pending, points: pts }) => (
            <span
              className={`home-tip-row${pending ? " is-pending" : ""}`}
              key={team.id}
            >
              <i style={{ background: RACE_COLORS[i] }} />
              {team.name}
              <b>
                {pts} {t("common.pts")}
                {pending && (
                  <small> ({t("home.titleRacePlayedShort", { played })})</small>
                )}
              </b>
            </span>
          ))}
        </ChartTip>
      )}
      {uneven && (
        <p className="home-race-note">
          {t("home.titleRaceUneven", { min: minPlayed, max: n })}
        </p>
      )}
    </div>
  );
}

/** Points after every game for the top six of each followed league. */
export default function TitleRace({ tables, competitions, initial }) {
  const f = useFootballData(),
    { t } = useI18n(),
    [league, setLeague] = useState(initial),
    [focus, setFocus] = useState(null);
  const tabsScroll = useRef(null);
  useEffect(() => {
    const scroller = tabsScroll.current;
    if (!scroller) return;
    const updateEdges = () => {
      const { scrollLeft, scrollWidth, clientWidth } = scroller;
      scroller.toggleAttribute("data-overflow-left", scrollLeft > 1);
      scroller.toggleAttribute(
        "data-overflow-right",
        scrollWidth - clientWidth - scrollLeft > 1,
      );
    };
    const observer = new ResizeObserver(updateEdges);
    observer.observe(scroller);
    for (const button of scroller.children) observer.observe(button);
    scroller.addEventListener("scroll", updateEdges, { passive: true });
    updateEdges();
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", updateEdges);
    };
  }, [tables]);
  const table = tables.find((tbl) => tbl.leagueId === league) || tables[0];
  if (!table) return null;
  const topTeams = table.rows.slice(0, RACE_SIZE),
    leader = topTeams[0],
    second = topTeams[1],
    playedCounts = topTeams.map(playedOf),
    maxPlayed = playedCounts.length ? Math.max(...playedCounts) : 0,
    minPlayed = playedCounts.length ? Math.min(...playedCounts) : 0,
    uneven = minPlayed < maxPlayed;
  return (
    <>
      <style href="vega-overview-title-race" precedence="overview">
        {styles}
      </style>

      <article className="card home-race">
        <div className="home-card-head">
          <Kicker>{t("home.titleRaceKicker")}</Kicker>
          <Link
            prefetch={false}
            className="inline-link"
            href={f.href("/competitions/", { id: table.leagueId })}
          >
            {t("home.fullStandings")} <Icon name="arrow" />
          </Link>
        </div>
        {tables.length > 1 && (
          <div
            className="home-tabs"
            role="group"
            aria-label={t("home.leagueLabel")}
          >
            <div className="home-tabs-scroll" ref={tabsScroll}>
              {tables.map((tbl) => {
                const c = competitions.get(tbl.leagueId);
                return (
                  <button
                    key={tbl.leagueId}
                    type="button"
                    data-league={shortCompetition(tbl.leagueId)}
                    aria-pressed={tbl.leagueId === table.leagueId}
                    aria-label={c?.name || tbl.leagueId}
                    title={c?.name || tbl.leagueId}
                    onClick={() => {
                      setLeague(tbl.leagueId);
                      setFocus(null);
                    }}
                  >
                    <Media
                      defer
                      name={c?.name || ""}
                      url={c?.imageUrl}
                      className="crest home-crest-xs"
                    />
                    {(tbl.leagueId === table.leagueId || tables.length < 4) && (
                      <span>{c?.name || tbl.leagueId}</span>
                    )}
                    <small>
                      {shortCompetition(tbl.leagueId, c?.name || tbl.leagueId)}
                    </small>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="home-race-body">
          <div className="home-race-plot">
            <div className="home-plot-head">
              <b>{t("home.perDay")}</b>
              <span>{t("common.matchdayShort", { day: maxPlayed })}</span>
            </div>
            <RaceChart
              key={table.leagueId}
              table={table}
              focus={focus}
              onFocus={setFocus}
            />
          </div>
          <div className="home-race-legend">
            <div className="home-race-table-head home-columns">
              <span>{t("home.club")}</span>
              <span>{t("common.form")}</span>
              <span>{t("home.points")}</span>
            </div>
            {topTeams.map((team, i) => {
              const teamPlayed = playedOf(team);
              return (
                <Link
                  key={team.id}
                  className={`home-race-row${focus && focus !== team.id ? " is-dim" : ""}`}
                  href={f.href("/clubs/", { id: team.id })}
                  prefetch={false}
                  onPointerEnter={() => setFocus(team.id)}
                  onPointerLeave={() => setFocus(null)}
                  onFocus={() => setFocus(team.id)}
                  onBlur={() => setFocus(null)}
                >
                  <i style={{ background: RACE_COLORS[i] }} />
                  <Media
                    defer
                    name={team.name}
                    url={team.imageUrl}
                    className="crest"
                  />
                  <span className="home-table-club" title={team.name}>
                    {clubLabel(team.name)}
                    <span className="sr-only">
                      {i
                        ? leader.points > team.points
                          ? t("home.pointsBehind", {
                              diff: leader.points - team.points,
                            })
                          : t("home.levelOnPoints")
                        : second && leader.points > second.points
                          ? t("home.pointsAhead", {
                              diff: leader.points - second.points,
                            })
                          : t("home.levelOnPoints")}
                    </span>
                  </span>
                  <FormDots letters form={team.form} />
                  <span className="home-race-pts">
                    <b>{team.points}</b>
                    {uneven && (
                      <small
                        className={
                          teamPlayed < maxPlayed ? "is-behind" : undefined
                        }
                        title={t("home.titleRacePlayedTitle", {
                          played: teamPlayed,
                        })}
                      >
                        {t("home.titleRacePlayedShort", { played: teamPlayed })}
                      </small>
                    )}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </article>
    </>
  );
}

// Keep the league chart and its responsive table together when the season has standings.
const styles = /* CSS */ `
.home-form {
  display: inline-flex;
  gap: 3px;
  vertical-align: middle;
}
.home-form i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--home-draw);
}
.home-form .home-form-W {
  background: var(--home-win);
}
.home-form .home-form-L {
  background: var(--home-loss);
}
.home-tabs {
  overflow: hidden;
}
.home-tabs-scroll {
  overflow-x: auto;
  scrollbar-width: none;
}
.home-tabs button {
  display: inline-flex;
  align-items: center;
  background: none;
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.home-tabs button[aria-pressed="true"] {
  border-color: var(--accent);
}
.home-race {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
}
.home-race-body {
  display: grid;
  flex: 1;
}
.home-race-legend {
  display: flex;
  flex-direction: column;
  align-self: stretch;
  justify-content: space-between;
}
.home-race-row {
  display: grid;
  align-items: center;
  color: inherit;
}
.home-race-row:last-child {
  border-bottom: 0;
}
.home-race-row small {
  color: var(--muted-light);
  font-size: var(--text-xs);
}
.home-race-row b {
  color: var(--ink-strong);
}
.home-race-pts {
  flex-direction: column;
  align-items: flex-end;
  line-height: 1;
}
.home-race-pts small {
  margin-top: 3px;
  color: var(--muted);
}
.home-race-pts small.is-behind {
  color: var(--ink);
}
.home-race-note {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: var(--text-xs);
}
.home-race .is-dim {
  opacity: 0.3;
}
.home-race path {
  transition: opacity 0.15s;
}
.home-race-chart {
  max-height: none;
}

:root .home-page .home-tabs {
  max-width: 100%;
  border: 0;
  border-radius: 999px;
  background: var(--pill-track);
  box-shadow: inset 0 0 0 1px var(--pill-quiet);
}
.home-tabs-scroll[data-overflow-left] {
  --fade-left: 14px;
}
.home-tabs-scroll[data-overflow-right] {
  --fade-right: 14px;
}
.home-tabs-scroll:is([data-overflow-left], [data-overflow-right]) {
  mask-image: linear-gradient(
    to right,
    transparent,
    black var(--fade-left, 0px),
    black calc(100% - var(--fade-right, 0px)),
    transparent
  );
  scroll-padding-inline: var(--fade-left, 0px) var(--fade-right, 0px);
}
:root .home-page .home-tabs button {
  height: 30px;
  border: 0;
  border-radius: 999px;
  color: var(--muted);
}
:root .home-page .home-tabs button:hover {
  background: var(--pill-quiet);
  color: var(--ink-strong);
}
:root .home-page .home-tabs button[aria-pressed="true"] {
  background: var(--pill-fill);
  color: var(--pill-ink);
}

:root main.workspace.home-page {
  .home-tabs {
    margin: 0;
    padding: 0;
    width: 100%;
  }
  .home-tabs-scroll {
    width: 100%;
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 0;
    padding: 4px 5px;
    background: var(--overview-panel);
    border: 1px solid var(--border);
    gap: 2px;
  }
  .home-tabs-scroll button {
    min-width: 32px;
    min-height: 30px;
    justify-content: center;
    flex: 1;
    font-size: 12px;
    padding: 3px 8px;
    gap: 7px;
  }
  .home-tabs-scroll button[aria-pressed="true"] {
    flex: 1.4 0 auto;
    padding-inline: 16px;
  }
  .home-tabs-scroll small {
    display: none;
  }
  .home-tabs-scroll .crest {
    width: 18px;
    height: 18px;
  }
  .home-race-body {
    grid-template-columns: minmax(0, 1.38fr) minmax(288px, 1fr);
    align-items: start;
    gap: 19px;
    padding: 11px 0 0;
  }
  .home-race-plot,
  .home-race-legend {
    min-width: 0;
  }
  .home-race-plot .home-viz {
    margin-top: 5px;
  }
  .home-race-legend {
    gap: 0;
    --form-width: 84px;
    --points-width: 30px;
    --table-gap: 8px;
  }
  .home-race-table-head {
    grid-template-columns: 1fr var(--form-width) var(--points-width);
    gap: var(--table-gap);
  }
  .home-race-table-head span:nth-child(2) {
    text-align: center;
  }
  .home-race-row {
    grid-template-columns: 4px 24px minmax(0, 1fr) var(--form-width) var(
        --points-width
      );
    min-height: 43px;
    gap: var(--table-gap);
    padding: 4px 0;
    border-top: 1px solid var(--border);
    border-bottom: 0;
  }
  .home-race-row > i {
    height: 20px;
    width: 3px;
    border-radius: 0;
  }
  .home-race-row .crest {
    width: 24px;
    height: 24px;
  }
  .home-race-pts {
    grid-column: 5;
    display: grid;
    text-align: right;
  }
  .home-race-pts b {
    font-size: 15px;
    line-height: 1.25;
    font-weight: 620;
  }
  .home-race-pts small {
    font-size: 10px;
    white-space: nowrap;
    line-height: 1.15;
  }
  .home-race-row .home-form {
    display: flex;
    justify-content: flex-end;
    gap: 3px;
  }
  .home-race-row .home-form i {
    display: grid;
    place-items: center;
    flex: 1;
    max-width: 15px;
    height: 20px;
    border-radius: 3px;
    background: color-mix(in srgb, currentColor 18%, transparent);
    color: var(--overview-secondary);
    font-size: 9px;
    font-weight: 630;
    font-style: normal;
  }
  .home-race-row .home-form i.home-form-W {
    color: var(--home-win);
  }
  .home-race-row .home-form i.home-form-L {
    color: light-dark(#a33737, #ef9292);
  }
}
@container (max-width:740px) {
  :root main.workspace.home-page {
    .home-race-body {
      gap: 12px;
      grid-template-columns: minmax(0, 1.25fr) minmax(241px, 1fr);
    }
    .home-race-legend {
      --table-gap: 5px;
      --form-width: 68px;
      --points-width: 25px;
    }
    .home-race-row .home-form {
      gap: 2px;
    }
    .home-tabs-scroll button,
    .home-tabs-scroll button[aria-pressed="true"] {
      padding-inline: 7px;
    }
  }
}
@container (max-width:520px) {
  :root main.workspace.home-page {
    .home-race-body {
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
    }
    .home-race-legend {
      --table-gap: 8px;
      --form-width: 84px;
      --points-width: 30px;
    }
    .home-race-row {
      min-height: 42px;
    }
    .home-race-row .home-form {
      gap: 3px;
    }
    .home-tabs {
      border-radius: 11px;
    }
    .home-tabs-scroll {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      border-radius: 11px;
      padding: 4px;
    }
    .home-tabs-scroll button,
    .home-tabs-scroll button[aria-pressed="true"] {
      padding: 0;
      gap: 4px;
      border-radius: 8px;
      min-height: 31px;
    }
    .home-tabs-scroll button > span:not(.crest) {
      display: none;
    }
    .home-tabs-scroll small {
      display: inline;
      font-size: 10px;
    }
    .home-tabs-scroll .crest {
      width: 15px;
      height: 15px;
    }
  }
}
@media (min-width: 980px) and (max-width: 1129px) {
  :root main.workspace.home-page {
    .home-race-plot .home-viz {
      margin-top: 24px;
    }
    .home-race-body {
      grid-template-columns: minmax(0, 1fr) minmax(235px, 0.91fr);
    }
    .home-race-legend {
      --table-gap: 4px;
    }
    .home-tabs-scroll button[aria-pressed="true"] {
      flex: 1 0 auto;
    }
    .home-tabs-scroll button {
      min-width: 26px;
      padding-inline: 5px;
    }
  }
}
@media (max-width: 359px) {
  :root main.workspace.home-page {
    .home-tabs-scroll .crest {
      width: 13px;
      height: 13px;
    }
    .home-tabs-scroll small {
      font-size: 9px;
    }
    .home-race-legend {
      --table-gap: 5px;
      --form-width: 72px;
      --points-width: 26px;
    }
  }
}
`;
