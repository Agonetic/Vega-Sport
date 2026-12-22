"use client";
import Link from "next/link";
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
        matrix: keys.includes("places"),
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
  const hasPlaces = rows.some((r) => r.places);
  if (selection.matrix && hasPlaces)
    return (
      <Places
        rows={rows}
        team={team}
        linkClub={linkClub}
        replays={projection.model?.replays}
        close={(row) => choose(defaultOrder, row)}
      />
    );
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
            {hasPlaces && (
              <button
                className="lo-link"
                data-open-places=""
                type="button"
                onClick={() => {
                  setSelection({ matrix: true, id: team.id });
                  window.history.replaceState(
                    window.history.state,
                    "",
                    location.pathname + location.search + "#places/" + team.id,
                  );
                }}
              >
                {td("league.matrix")} ↗
              </button>
            )}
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

function Places({ rows, team, replays, linkClub, close }) {
  const { t, td, lang } = useI18n();
  const [picked, setPicked] = useState(null);
  const selected =
    rows.find((r) => r.id === picked?.id && r.places) ||
    (team.places ? team : rows.find((r) => r.places));
  const index =
    picked?.index < rows.length
      ? picked.index
      : selected.places.indexOf(Math.max(...selected.places));
  return (
    <section className="lo ls-view ls-main season-projection-view">
      <Heading title={td("league.finish")}>
        {Number.isFinite(replays) && (
          <span className="lo-replays">
            {td("league.simulations", { count: number(replays) })}
          </span>
        )}
        <button
          type="button"
          className="lo-link"
          onClick={() => close(selected)}
        >
          ← {t("competitions.projectionTab")}
        </button>
      </Heading>
      <div className="lo-selected" aria-live="polite">
        <Crest club={selected} />
        <strong>{clubLabel(selected.name)}</strong>
        <span>{formatOrdinal(index + 1, lang)}</span>
        <b>{pct(selected.places[index])}</b>
      </div>
      <div
        className="lo-scroll"
        tabIndex={0}
        role="region"
        aria-label={td("league.finish")}
      >
        <table className="lo-matrix">
          <thead>
            <tr>
              <th scope="col">{t("home.club")}</th>
              <th scope="col">{td("comp.proj.projectedPts")}</th>
              {rows.map((r, i) => (
                <th scope="col" key={r.id} data-at={index === i}>
                  {i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-active={r.id === selected.id}>
                <th scope="row">
                  <Link className="ls-club" prefetch={false} href={linkClub(r)}>
                    <Crest club={r} />
                    <span>{clubLabel(r.name)}</span>
                  </Link>
                </th>
                <td>
                  <strong>{number(r.projectedPoints, 1)}</strong>
                </td>
                {r.places ? (
                  r.places.map((p, i) => {
                    const text = [
                      r.name,
                      formatOrdinal(i + 1, lang),
                      pct(p),
                    ].join(" · ");
                    return (
                      <td key={i}>
                        <button
                          type="button"
                          aria-pressed={r.id === selected.id && index === i}
                          aria-label={text}
                          title={text}
                          style={{
                            "--weight": Math.min(87, Math.sqrt(p) * 112) + "%",
                          }}
                          onClick={() => setPicked({ id: r.id, index: i })}
                        >
                          {p >= 0.005 ? number(p * 100) : p > 0 ? "·" : ""}
                        </button>
                      </td>
                    );
                  })
                ) : (
                  <td colSpan={rows.length}>–</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
