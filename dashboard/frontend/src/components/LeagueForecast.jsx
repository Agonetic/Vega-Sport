"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal } from "../i18n/engine.js";
import { number } from "../services/format.js";
import { forecastTable, sortForecast } from "../services/league-review.js";
import { leagueZones, tableZones } from "../services/standings-zones.js";
import {
  zoneLabel,
  useEuropeanPlaces,
  usePublishedStandings,
} from "./CompetitionStandings.jsx";
import { Crest, Heading, LeagueBoard, pct } from "./LeagueStandings.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import SelectPill from "./SelectPill.jsx";
import { Hint } from "./Hint.jsx";

const defaultOrder = "projectedPoints";
const noRows = [];

function Distribution({ places }) {
  if (!places) return "–";
  const peak = Math.max(...places);
  return (
    <svg
      className="ls-mini"
      aria-hidden="true"
      viewBox={"0 0 " + places.length * 5 + " 20"}
      preserveAspectRatio="none"
    >
      {places.map((p, i) => {
        const h = Math.max(0.7, (20 * p) / peak);
        return <rect key={i} x={i * 5} y={20 - h} width={3.5} height={h} />;
      })}
    </svg>
  );
}

export default function LeagueForecast({
  projection,
  matches = noRows,
  competition,
  season,
}) {
  const { t, td, lang } = useI18n();
  const { external, linkClub } = usePublishedStandings(
    competition,
    season,
    true,
  );
  const places = useEuropeanPlaces(competition, season);
  const tables = external.value?.tables;
  const official = tables?.length === 1 ? tables[0].rows : noRows;
  const rows = useMemo(
    () => forecastTable(projection.teams, matches, official),
    [projection.teams, matches, official],
  );
  const zones = tableZones(rows.length, {
    european: places.places,
    league: leagueZones(competition.id, rows.length),
  }).map((zone) => (zone ? zoneLabel(zone, t) : null));
  const detail = useRef(null);
  const selectedRow = useRef(null);
  const [selection, setSelection] = useState({});
  useEffect(() => {
    const sync = () => {
      const keys = location.hash.slice(1).split("/");
      setSelection({
        order: keys[0],
        id: keys.find((k) => k.startsWith("t_")),
      });
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const labels = {
    projectedPoints: td("comp.proj.projectedPts"),
    title: td("comp.proj.titleCol"),
    top4: td("match.preview.top4"),
    bottom2: td("league.bottom"),
    ...(rows.length > 7 ? { bottom3: td("match.preview.bottom3") } : {}),
    ...(rows.some((r) => Number.isFinite(r.difficulty))
      ? { difficulty: td("league.difficulty") }
      : {}),
  };
  const order = Object.hasOwn(labels, selection.order)
    ? selection.order
    : defaultOrder;
  const ordered = sortForecast(rows, order);
  const team = ordered.find((r) => r.id === selection.id) ?? ordered[0];
  const choose = (key, club) => {
    setSelection({ order: key, id: club.id });
    const hash = [key !== defaultOrder && key, club.id]
      .filter(Boolean)
      .join("/");
    window.history.replaceState(
      window.history.state,
      "",
      location.pathname + location.search + "#" + hash,
    );
  };
  // On narrow screens show projected points and the currently compared outcome.
  const compare = order === defaultOrder ? "top4" : order;
  const tail =
    order === "bottom3" || order === "difficulty" ? order : "bottom2";
  const columns = ["points", "title", defaultOrder, "top4", tail];
  const hints = {
    points: td("comp.nations.currentPointsTitle"),
    projectedPoints: td("comp.proj.projectedPtsTitle"),
    title: td("comp.proj.titleColTitle"),
    top4: td("comp.proj.top4Title"),
    bottom3: td("comp.proj.bottom3Title"),
    difficulty: td("league.difficultyHint"),
  };
  function value(r, key) {
    if (!Number.isFinite(r[key])) return "–";
    if (key === defaultOrder) return <strong>{number(r[key], 1)}</strong>;
    if (key === "points")
      return r.modelPoints == null ? (
        r.points
      ) : (
        <span
          title={td("league.modelPoints", {
            model: r.modelPoints,
            official: r.points,
            played: r.modelPlayed,
          })}
        >
          {r.points}*
        </span>
      );
    if (key === "difficulty") {
      const next = r.next;
      return (
        <span
          title={
            "Elo " +
            number(next.opponentLevel) +
            " · " +
            td("comp.proj.nextOppTooltip", {
              matches: next.matches,
              home: next.home,
              xpts: number(next.expectedPoints, 1),
            })
          }
        >
          {number(r.difficulty)}
          {next.rank ? " (" + formatOrdinal(next.rank, lang) + ")" : ""}
        </span>
      );
    }
    return pct(r[key]);
  }
  return (
    <LeagueBoard
      projected
      team={team}
      all={rows}
      position={team.position}
      competition={competition}
      season={season}
      linkClub={linkClub}
      forecast={team}
      replays={projection.model?.replays}
      zones={zones}
      detailRef={detail}
      onReturn={() => {
        selectedRow.current?.focus({ preventScroll: true });
        selectedRow.current?.scrollIntoView({ block: "center" });
      }}
    >
      <section className="ls-main">
        <Heading title={td("comp.proj.leagueAria")}>
          <span className="ls-count">
            {t("clubs.clubCount_other", { count: rows.length })}
          </span>
          <div className="ls-controls">
            <SelectPill
              className="ls-sort"
              label={td("league.sort")}
              value={order}
              options={Object.entries(labels).map(([value, label]) => ({
                value,
                label,
              }))}
              onChange={(key) => choose(key, team)}
            />
          </div>
        </Heading>
        <table
          className="ls-forecast"
          aria-label={td("comp.proj.leagueCaption")}
        >
          <thead>
            <tr>
              <th scope="col">{t("home.club")}</th>
              {columns.map((key) => (
                <th
                  key={key}
                  scope="col"
                  data-stat={key}
                  data-compare={compare === key}
                  aria-sort={order === key ? "descending" : undefined}
                  title={hints[key]}
                >
                  {key === "points" ? t("competitions.colPts") : labels[key]}
                  {key === "difficulty" && (
                    <Hint text={hints[key]} label={labels[key]} />
                  )}
                </th>
              ))}
              <th scope="col" title={td("league.finish")}>
                {td("club.col.rank")}
              </th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((r, i) => (
              <tr
                key={r.id}
                data-id={r.id}
                data-selected={team === r}
                onClick={() => {
                  choose(order, r);
                  if (window.matchMedia("(max-width: 1040px)").matches) {
                    detail.current?.focus({ preventScroll: true });
                    detail.current?.scrollIntoView({ block: "start" });
                  }
                }}
              >
                <td>
                  <button
                    className="ls-club"
                    ref={team === r ? selectedRow : null}
                    type="button"
                    aria-pressed={team === r}
                  >
                    <span title={order === defaultOrder ? zones[i] : undefined}>
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <Crest club={r} />
                    <span title={r.name}>{clubLabel(r.name)}</span>
                  </button>
                </td>
                {columns.map((key) => (
                  <td
                    key={key}
                    data-stat={key}
                    data-compare={compare === key}
                    data-value={r[key]}
                  >
                    {value(r, key)}
                  </td>
                ))}
                <td>
                  <Distribution places={r.places} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </LeagueBoard>
  );
}
