"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { loadDetails } from "../i18n/details-registry.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";
import { normalizeText } from "../services/format.js";
import { supportsCompactRead } from "../services/compact-reads.js";
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { formatMetric, useEuropePool } from "../services/club-scout.js";
import { useClubRanking } from "../services/power-ranking.js";
import {
  Banner,
  Facts,
  Panel,
  PageButtons,
  fmt,
  useBoard,
  usePageSize,
} from "./RatingBoard.jsx";
import { BookmarkButton } from "./ResearchUI.jsx";
import { Media, Skeleton } from "./UI.jsx";

const metrics = [
  "xg",
  "shots",
  "xgot",
  "xgSet",
  "possession",
  "passAccuracy",
  "fieldTilt",
  "duels",
  "ppda",
  "shotsAgainst",
  "xga",
  "xgSetAgainst",
];

function Wheel({ club }) {
  const { td } = useI18n();
  const [chosen, setChosen] = useState("xg");
  const metric =
    club.centiles[chosen] != null
      ? chosen
      : metrics.find((key) => club.centiles[key] != null);
  if (!metric) return <p>{td("club.standings.noDetailedStats")}</p>;
  return (
    <>
      <div className="rb-tools">
        <span>
          {td("club.col.centile")} · {club.league.name}
        </span>
        <b>{club.centiles[metric]} / 100</b>
      </div>
      <svg viewBox="-145 -145 290 290" className="club-wheel">
        {[25, 50, 75, 100].map((r) => (
          <circle key={r} r={r + 19} fill="none" stroke="var(--line)" />
        ))}
        {metrics.map((key, i) => {
          const centile = club.centiles[key];
          if (centile == null) return null;
          const angle = i * 30 + 15;
          const pick = () => setChosen(key);
          // One wedge spans 28° about the vertical axis, with 2° between neighbours.
          const sector = (r) => {
            const x = r * Math.sin((14 * Math.PI) / 180);
            const y = -r * Math.cos((14 * Math.PI) / 180);
            return `M0 0 L${-x} ${y} A${r} ${r} 0 0 1 ${x} ${y}Z`;
          };
          return (
            <g
              key={key}
              data-phase={Math.floor(i / 4)}
              tabIndex={0}
              role="button"
              transform={`rotate(${angle})`}
              aria-label={td(`club.metric.${key}`) + " · " + centile}
              aria-pressed={metric === key}
              onMouseEnter={pick}
              onFocus={pick}
              onKeyDown={(e) => {
                if ([" ", "Enter"].includes(e.key)) {
                  e.preventDefault();
                  pick();
                }
              }}
              onClick={pick}
            >
              <path d={sector(119)} fill="var(--tint)" />
              <path d={sector(19 + centile)} />
              <text
                transform={`translate(0,-133) rotate(${-angle})`}
                y="4"
                textAnchor="middle"
                fill="var(--ink-strong)"
                fontSize="11"
              >
                {centile}
              </text>
            </g>
          );
        })}
        <circle r="19" fill="var(--bg)" />
      </svg>
      <div className="rb-tools club-phases">
        {["attack", "control", "defence"].map((phase) => (
          <span key={phase}>● {td(`club.phase.${phase}`)}</span>
        ))}
      </div>
      <div className="rb-tools" aria-live="polite">
        <strong>{td(`club.metric.${metric}`)}</strong>
        <span>{formatMetric(metric, club.values[metric])}</span>
      </div>
    </>
  );
}

const record = (club) =>
  [club.record.w, club.record.d, club.record.l].join("–");

export default function ClubDirectoryBoard({
  search,
  country,
  competition,
  children,
}) {
  const f = useFootballData(),
    { t, td, lang, details } = useI18n();
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState("score");
  const [direction, setDirection] = useState(-1);
  // Only top-flight clubs have league + UEFA cohorts. Cups, other countries and
  // unmatched searches keep the full directory and its server-side pagination.
  const enabled =
    f.focus === "europe" &&
    supportsCompactRead(f.manifest, "league") &&
    EUROPE_FOCUS.some(
      (league) =>
        league.country !== "UEFA" &&
        (country === "all" || league.country === country) &&
        (competition === "all" || league.id === competition),
    );
  const on = enabled && !all;
  useEffect(() => {
    if (!on || details) return;
    let active = true;
    loadDetails(lang).then((messages) => {
      if (active && !messages?.["club.col.centile"]) setAll(true);
    });
    return () => {
      active = false;
    };
  }, [on, details, lang]);
  const pool = useEuropePool(on);
  const rating = useClubRanking(on ? f.season : "");
  const scores = new Map(rating.value?.map((c) => [c.teamId, c.score]));
  const rows = (pool.value?.clubs || []).filter(
    (c) =>
      (country === "all" || c.league.country === country) &&
      (competition === "all" || c.league.id === competition) &&
      normalizeText(c.name).includes(search),
  );
  const value = (c, key) =>
    key === "score" ? scores.get(c.id) : c.values[key];
  rows.sort((a, b) => {
    const x = value(a, sort),
      y = value(b, sort);
    return (
      (x == null) - (y == null) ||
      (x != null && direction * (x - y)) ||
      a.leaguePosition - b.leaguePosition
    );
  });
  const ready = Boolean(details && rows.length && !rating.loading);
  const { head, size } = usePageSize(ready);
  const board = useBoard(
    rows,
    [f.season, country, competition, search, sort, direction].join("|"),
    { size },
  );
  const r = board.selected;
  if (!enabled || (pool.status === "ready" && !rows.length)) return children;
  const fallback = all || pool.status === "error" || pool.status === "idle";
  const selector = (
    <div className="rb-pills">
      <button
        aria-pressed={!fallback}
        onClick={() => {
          setAll(false);
          pool.retry?.();
        }}
      >
        {t("home.top7Europe")}
      </button>
      <button aria-pressed={fallback} onClick={() => setAll(true)}>
        {t("ui.allMasculine")}
      </button>
    </div>
  );
  if (fallback)
    return (
      <>
        <div className="rb club-scope">{selector}</div>
        {children}
      </>
    );
  if (!ready)
    return (
      <>
        <div className="rb club-scope">{selector}</div>
        <Skeleton kind="table" lines={8} label={t("clubs.loadingClubs")} />
      </>
    );
  const column = (key, label, klass) => (
    <th
      className={klass}
      aria-sort={
        sort !== key ? "none" : direction === 1 ? "ascending" : "descending"
      }
    >
      <button
        title={key === "score" ? label : td(`club.metric.${key}`)}
        onClick={() => {
          setDirection(sort === key ? -direction : key === "xga" ? 1 : -1);
          setSort(key);
        }}
      >
        {label}
        {sort === key ? (direction === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
  const href = f.href("/clubs/", { id: r.id });
  return (
    <div className="rb club-board">
      <div className="rb-columns">
        <Panel
          title={t(pluralKey("clubs.clubCount", rows.length), {
            count: rows.length,
          })}
          tools={selector}
        >
          <table className="rb-table">
            <thead ref={head}>
              <tr>
                <th>{t("ranking.club")}</th>
                <th className="rb-left rb-extra">
                  {td("club.standings.compFallback")}
                </th>
                <th title={td("club.standings.colPos")}>#</th>
                <th className="rb-wide">{td("club.standings.colPlayed")}</th>
                {column("ppm", td("club.metric.ppm"), "rb-extra")}
                <th className="rb-extra">{td("club.style.colWdl")}</th>
                {column("xg", "xG")}
                {column("xga", "xGA")}
                {column("score", t("ranking.colClubForce"))}
              </tr>
            </thead>
            <tbody>
              {board.visible.map((c) => (
                <tr key={c.id} {...board.rowProps(c)}>
                  <td>
                    <button {...board.pickProps(c)}>
                      <Media name={c.name} url={c.imageUrl} kind="club" />
                      <span className="rb-name">
                        {c.name}
                        <span className="rb-phone rb-sub">{c.league.name}</span>
                      </span>
                    </button>
                  </td>
                  <td className="rb-left rb-extra">{c.league.name}</td>
                  <td>{c.leaguePosition ?? "–"}</td>
                  <td className="rb-wide">{c.record.matches}</td>
                  <td className="rb-extra">{fmt(c.values.ppm, 2)}</td>
                  <td className="rb-extra">{record(c)}</td>
                  <td>{fmt(c.values.xg, 2)}</td>
                  <td>{fmt(c.values.xga, 2)}</td>
                  <td className="rb-score">{fmt(scores.get(c.id))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <PageButtons {...board} />
        </Panel>
        <div className="rb-detail">
          <Panel
            accent
            title={td("club.perf.profile")}
            tools={board.back}
            detail={board.detail}
          >
            <Banner
              entry={r}
              href={href}
              subtitle={[
                r.league.name,
                r.leaguePosition && "#" + r.leaguePosition,
              ]
                .filter(Boolean)
                .join(" · ")}
              actions={
                <BookmarkButton
                  kind="clubs"
                  id={r.id}
                  name={r.name}
                  imageUrl={r.imageUrl}
                  season={f.season}
                  compact
                />
              }
            />
            <Facts
              items={[
                [td("club.style.colWdl"), record(r)],
                ["xG", fmt(r.values.xg, 2)],
                ["xGA", fmt(r.values.xga, 2)],
              ]}
            />
            <Wheel club={r} />
            <Link className="rb-nav" href={href} prefetch={false}>
              {td("club.perf.profile")} · {r.name} ↗
            </Link>
          </Panel>
        </div>
      </div>
    </div>
  );
}
