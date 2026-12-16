"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatDayMonthIso,
  localizeResultLetter,
} from "../i18n/details-client.js";
import { localizeCompetitionCountry } from "../i18n/countries.js";
import { number } from "../services/format.js";
import { leagueReview } from "../services/league-review.js";
import { Media } from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import SeasonSelect from "./SeasonSelect.jsx";
import { leagueStyles } from "./league-styles.js";

const fmt = (n, d = 1) => (Number.isFinite(n) ? number(n, d) : "–");
const pct = (n) => fmt(100 * n) + "%";
const sum = (a) => a.reduce((s, x) => s + x, 0);
const signed = (n, d = 0) =>
  !Number.isFinite(n)
    ? "–"
    : (n >= 0.5 * 10 ** -d ? "+" : n <= -0.5 * 10 ** -d ? "−" : "") +
      fmt(Math.abs(n), d);
const splits = ["all", "home", "away"];

function Crest({ club, mark = false }) {
  return (
    <Media
      className={"crest " + (mark ? "ls-watermark" : "ls-crest")}
      name={club.name}
      url={club.imageUrl || club.image_url}
      initials={!mark}
    />
  );
}

export function LeagueHeader({
  competition,
  imageUrl,
  season,
  editions,
  onSeason,
  bar,
  views,
  view,
  changeView,
  matches,
}) {
  const { t, lang, locale } = useI18n();
  const date = matches?.reduce(
    (latest, m) =>
      m.status === "finished" && m.date > latest ? m.date : latest,
    "",
  );

  return (
    <header className="ls-head">
      <style href="vega-league-standings" precedence="competition">
        {leagueStyles}
      </style>
      <div className="ls-title edition-title" data-league={competition.id}>
        <Media className="crest ls-watermark" url={imageUrl} initials={false} />
        <Media
          className="crest ls-crest edition-logo"
          url={imageUrl}
          initials={false}
        />
        <div>
          <h1>{competition.name}</h1>
          <span>
            {[
              localizeCompetitionCountry(competition, lang),
              season.replace(/\/(\d\d)(\d\d)$/, "/$2"),
              formatDayMonthIso(date, locale),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      </div>
      <div className="home-settings edition-bar">
        <SeasonSelect
          bare
          label={t("competitions.seasonAria")}
          value={season}
          disabled={editions.length < 2}
          seasons={editions.map((e) => ({
            value: e.season,
            label: e.label || e.season,
          }))}
          onChange={onSeason}
        />
        {bar}
      </div>
      <nav aria-label={t("competitions.viewAria")}>
        {views.map(([key, label]) => (
          <button
            type="button"
            key={key}
            data-view={key}
            aria-current={key === view ? "page" : undefined}
            onClick={() => changeView(key)}
          >
            {label}
          </button>
        ))}
      </nav>
    </header>
  );
}

function Form({ log }) {
  const { lang } = useI18n();
  return (
    <span className="ls-form">
      {log.slice(-5).map((m) => (
        <span
          key={m.id}
          data-pts={m.points}
          title={`${clubLabel(m.opponent.name)} · ${m.gf}–${m.ga}`}
        >
          {localizeResultLetter(
            m.points === 3 ? "V" : m.points === 1 ? "N" : "D",
            lang,
          )}
        </span>
      ))}
    </span>
  );
}

function Heading({ title, children }) {
  return (
    <div className="ls-heading">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

function Metrics({ values }) {
  return (
    <dl className="ls-metrics">
      {values.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function History({ team }) {
  const { td } = useI18n();
  const plot = useRef(null);
  const [height, setHeight] = useState(162);
  // Fit the chart to the league's row count without stretching text or dots.
  const available = team.log.length > 0 && team.played === team.log.length;
  useEffect(() => {
    if (!available || !plot.current || typeof ResizeObserver === "undefined")
      return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height)
        setHeight(Math.max(100, Math.round((height * 480) / width)));
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, [available]);
  if (!available) return null;
  let actual = 0,
    expected = 0;
  const steps = team.log.map((m) => {
    actual += m.points;
    expected += m.xpts ?? 0;
    return { m, actual, expected };
  });
  const peak = Math.max(actual, team.xpts == null ? 0 : expected);
  const max =
    4 *
    ([1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40].find(
      (step) => 4 * step >= peak,
    ) ?? Math.ceil(peak / 4));
  const x = (i) => 38 + (i * 424) / Math.max(1, steps.length - 1);
  const y = (v) => height - 22 - ((height - 40) * v) / max;
  const series = team.xpts == null ? ["actual"] : ["actual", "expected"];
  return (
    <section className="ls-chart">
      <Heading title={td("league.history")}>
        <div className="ls-key">
          <span>{td("chart.points.points")}</span>
          {team.xpts != null && <span>xPts</span>}
        </div>
      </Heading>
      <svg
        className="ls-history"
        role="img"
        aria-label={td("league.history")}
        ref={plot}
        viewBox={`0 0 480 ${height}`}
      >
        {[0, 1, 2, 3, 4].map((tick) => (
          <g key={tick}>
            <path
              d={`M25 ${y((tick * max) / 4)}H477`}
              stroke="var(--ls-line)"
            />
            <text x="15" y={y((tick * max) / 4) + 3}>
              {(tick * max) / 4}
            </text>
          </g>
        ))}
        {series.map((key) => (
          <polyline
            key={key}
            fill="none"
            stroke={key === "actual" ? "var(--ls-blue)" : "var(--ls-gold)"}
            strokeWidth="1.45"
            points={steps.map((s, i) => x(i) + "," + y(s[key])).join(" ")}
          />
        ))}
        {steps.map((s, i) => (
          <g key={s.m.id}>
            {series.map((key) => (
              <circle
                key={key}
                cx={x(i)}
                cy={y(s[key])}
                r="2.1"
                fill={key === "actual" ? "var(--ls-blue)" : "var(--ls-gold)"}
              />
            ))}
            {(i === steps.length - 1 ||
              (i % Math.ceil(steps.length / 16) === 0 &&
                (steps.length <= 16 || steps.length - i > 2))) && (
              <text x={x(i)} y={height - 6}>
                {i + 1}
              </text>
            )}
            <rect
              x={x(i) - 210 / steps.length}
              y="4"
              width={420 / steps.length}
              height={height - 22}
              fill="transparent"
            >
              <title>
                {clubLabel(s.m.opponent.name)} · {s.m.gf}–{s.m.ga} · {s.actual}{" "}
                pts{team.xpts != null && " / " + fmt(s.expected) + " xPts"}
              </title>
            </rect>
          </g>
        ))}
      </svg>
    </section>
  );
}

function Finish({ forecast, replays }) {
  const { td, locale } = useI18n();
  const { places } = forecast;
  const max = Math.max(...places);
  return (
    <section className="ls-chart">
      <Heading title={td("league.finish")}>
        {replays > 0 && (
          <span>
            {td("league.simulations", {
              count: replays.toLocaleString(locale),
            })}
          </span>
        )}
      </Heading>
      <div
        className="ls-places"
        role="img"
        aria-label={td("match.preview.projectedPlacesAria", {
          team: forecast.name,
        })}
      >
        {places.map((p, i) => (
          <div className="ls-place" key={i} title={`#${i + 1} · ${pct(p)}`}>
            <div style={{ height: (100 * p) / max + "%" }}>
              {i === places.indexOf(max) && <b>{Math.round(p * 100)}%</b>}
            </div>
            <span>{i + 1}</span>
          </div>
        ))}
      </div>
      <Metrics
        values={[
          [td("comp.proj.titleCol"), pct(places[0])],
          [td("match.preview.top4"), pct(sum(places.slice(0, 4)))],
          [td("league.bottom"), pct(sum(places.slice(-2)))],
        ]}
      />
    </section>
  );
}

function Games({ team, all, competition, season, next = false }) {
  const f = useFootballData();
  const { t, td, locale } = useI18n();
  const list = next ? team.upcoming.slice(0, 6) : team.log.slice(-6).reverse();
  if (!list.length) return null;
  const labels = next
    ? [t("report.dateCol"), t("filters.venue")]
    : [t("home.colScore"), "xG", "xGA"];
  return (
    <section className="ls-games">
      <Heading
        title={td(next ? "club.upcoming.title" : "club.lastMatches.title")}
      >
        <span className="ls-club">
          <Crest club={team} />
          {clubLabel(team.name)}
        </span>
      </Heading>
      <table>
        <thead>
          <tr>
            {[td("club.opponents"), ...labels, t("competitions.colPts")].map(
              (label) => (
                <th key={label}>{label}</th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.id}>
              <td>
                <Link
                  className="ls-club"
                  prefetch={false}
                  href={f.href("/matchs/", {
                    tab: "results",
                    id: m.id,
                    competition: competition.id,
                    sourceSeason: season,
                  })}
                >
                  <Crest club={m.opponent} />
                  <span>{clubLabel(m.opponent.name)}</span>
                </Link>
              </td>
              {next ? (
                <>
                  <td>{formatDayMonthIso(m.date, locale) || "–"}</td>
                  <td>{td(m.home ? "club.homeAbbr" : "club.awayAbbr")}</td>
                  <td>
                    {all.find((r) => r.id === m.opponent.id)?.points ?? "–"}
                  </td>
                </>
              ) : (
                <>
                  <td>
                    {m.gf}–{m.ga}
                  </td>
                  <td>{fmt(m.xg, 2)}</td>
                  <td>{fmt(m.xga, 2)}</td>
                  <td>{m.points}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function LeagueStandings({
  rows,
  matches,
  projection,
  derived,
  linkClub,
  zones,
  competition,
  season,
}) {
  const { t, td } = useI18n();
  const [selected, select] = useState(null);
  const [split, setSplit] = useState("all");
  const [order, setOrder] = useState("points");
  useEffect(() => {
    const sync = () => {
      const keys = location.hash.slice(1).split("/");
      setSplit(splits.find((key) => keys.includes(key)) || "all");
      setOrder(["xpts", "gap"].find((key) => keys.includes(key)) || "points");
      select(keys.find((key) => key.startsWith("t_")) || null);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const all = useMemo(() => leagueReview(matches, rows), [rows, matches]);
  const complete =
    matches.length > 0 && all.every((r) => r.log.length === r.played);
  const venue = complete ? split : "all";
  const table = useMemo(
    () => (venue === "all" ? all : leagueReview(matches, [], venue)),
    [matches, all, venue],
  );
  const ordered =
    order === "points"
      ? table
      : table
          .slice()
          .sort((a, b) => (b[order] ?? -Infinity) - (a[order] ?? -Infinity));
  const team = ordered.find((r) => (r.id || r.name) === selected) || ordered[0];
  if (!team) return null;
  const general =
    all.find((r) => (r.id || r.name) === (team.id || team.name)) || team;
  const forecast = projection?.teams?.find(
    (r) =>
      r.id === team.id &&
      r.played === general.played &&
      r.points === general.points &&
      r.places?.length === all.length &&
      r.places.some((p) => p > 0),
  );
  const matchCount = td(
    team.played === 1 ? "match.matchesPlayed_one" : "match.matchesPlayed_other",
    { count: team.played },
  );
  const label = clubLabel(team.name);
  const games = { team, all, competition, season };
  const sorts = {
    points: td("chart.points.points"),
    xpts: "xPts",
    gap: "Pts − xPts",
  };
  const venueLabel = (key) =>
    key === "all"
      ? t("ui.allMasculine")
      : t(key === "home" ? "filters.venue.home" : "filters.venue.away");
  const choose = (key, sort, club = team) => {
    select(club.id || club.name);
    setSplit(key);
    setOrder(sort);
    const hash = [
      key !== "all" && key,
      sort !== "points" && sort,
      club.id !== all[0].id && club.id,
    ]
      .filter(Boolean)
      .join("/");
    window.history.replaceState(
      window.history.state,
      "",
      location.pathname + location.search + (hash ? "#" + hash : ""),
    );
  };
  return (
    <div className={forecast ? "ls-view" : "ls-view ls-no-model"}>
      <div className="ls-compact" aria-live="polite">
        <Link prefetch={false} className="ls-club" href={linkClub(team)}>
          <Crest club={team} />
          <div>
            <strong>{label}</strong>
            <small>
              {team.points} pts · {matchCount}
            </small>
          </div>
        </Link>
        {forecast && (
          <>
            <div>
              {fmt(forecast.projectedPoints)}
              <small>{td("comp.proj.projectedPts")}</small>
            </div>
            <div>
              {pct(sum(forecast.places.slice(0, 4)))}
              <small>{td("match.preview.top4")}</small>
            </div>
          </>
        )}
      </div>
      <div className="ls-grid">
        <section className="ls-main">
          <Heading
            title={venue === "all" ? td("league.table") : venueLabel(venue)}
          >
            <span className="ls-count">
              {t("clubs.clubCount_other", { count: table.length })}
            </span>
            <div className="ls-controls">
              <div
                className="ls-filter"
                role="group"
                aria-label={t("filters.venue")}
              >
                {splits.map((key) => (
                  <button
                    type="button"
                    data-split={key}
                    aria-pressed={venue === key}
                    disabled={!complete && key !== "all"}
                    key={key}
                    onClick={() => choose(key, order)}
                  >
                    {venueLabel(key)}
                  </button>
                ))}
              </div>
              <label className="ls-order">
                <span aria-hidden="true">{sorts[order]}</span>
                <select
                  className="ls-sort"
                  aria-label={td("league.sort")}
                  value={order}
                  onChange={(e) => choose(venue, e.target.value)}
                >
                  {Object.entries(sorts).map(([key, title]) => (
                    <option key={key} value={key}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </Heading>
          <table
            className="league-table"
            data-split={venue}
            aria-label={t("competitions.standingsRegionAria")}
          >
            <thead>
              <tr>
                <th>{t("home.club")}</th>
                <th>{t("competitions.colPlayed")}</th>
                <th>{t("common.form")}</th>
                <th>
                  {[
                    t("competitions.colWon"),
                    t("competitions.colDrawn"),
                    t("competitions.colLost"),
                  ].join("–")}
                </th>
                <th>
                  {t("competitions.colGF")}–{t("competitions.colGA")}
                </th>
                <th>{t("competitions.colGD")}</th>
                <th>{t("competitions.colPts")}</th>
                <th title={td("chart.points.expectedPoints")}>xPts</th>
                <th title="Pts − xPts">Δ</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((r, i) => (
                <tr
                  key={r.id || r.name}
                  data-id={r.id}
                  data-gap={r.gap}
                  data-xpts={r.xpts}
                  data-selected={team === r}
                  onClick={() => choose(venue, order, r)}
                  title={
                    venue === "all" && order === "points"
                      ? zones?.[i]
                      : undefined
                  }
                >
                  <td>
                    <button
                      className="ls-club"
                      type="button"
                      aria-pressed={team === r}
                    >
                      <span>
                        {String(
                          order === "points" ? r.position : i + 1,
                        ).padStart(2, "0")}
                      </span>
                      <Crest club={r} />
                      <span>{clubLabel(r.name)}</span>
                    </button>
                  </td>
                  <td>{r.played}</td>
                  <td>
                    <Form log={r.log} />
                  </td>
                  <td>
                    {r.wins}–{r.draws}–{r.losses}
                  </td>
                  <td>
                    {r.goalsFor}–{r.goalsAgainst}
                  </td>
                  <td>{signed(r.difference)}</td>
                  <td>
                    <strong>{r.points}</strong>
                  </td>
                  <td>{fmt(r.xpts)}</td>
                  <td
                    className={
                      r.gap >= 0.05
                        ? "ls-plus"
                        : r.gap <= -0.05
                          ? "ls-minus"
                          : ""
                    }
                  >
                    {signed(r.gap, 1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {(derived || venue !== "all") && (
            <small>{t("competitions.derivedDisclaimer")}</small>
          )}
        </section>
        <aside className="ls-detail" data-id={team.id} aria-label={label}>
          <div className="ls-banner">
            <Crest club={team} mark />
            <Link className="ls-club" href={linkClub(team)} prefetch={false}>
              <Crest club={team} />
              <div>
                <strong>{label}</strong>
                <small>
                  #{general.position} · {matchCount}
                </small>
              </div>
            </Link>
            <Form log={team.log} />
          </div>
          <Metrics
            values={[
              [td("chart.points.points"), team.points],
              [td("chart.points.expectedPoints"), fmt(team.xpts)],
              ...(forecast
                ? [
                    [
                      td("comp.proj.projectedPts"),
                      fmt(forecast.projectedPoints),
                    ],
                  ]
                : []),
            ]}
          />
          <History team={team} />
          {forecast && (
            <Finish forecast={forecast} replays={projection.model?.replays} />
          )}
        </aside>
      </div>
      <div className="ls-bottom">
        <Games {...games} />
        <Games {...games} next />
      </div>
    </div>
  );
}
