"use client";
import React, { useMemo } from "react";
import Link from "next/link";
import { useFootball } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatLocalizedDate,
  formatShortDate,
  formatNumberCached,
} from "../i18n/formatters.js";
import { FEATURED_EUROPE_IDS } from "../services/competition-selector.js";
import { WORLD_CUP_ID } from "../services/competition-artwork.js";
import { useResource } from "../services/resources.js";
import { loadMatchNav } from "../services/match-nav.js";
import { shiftDay } from "../services/fixtures.js";
import { calendarForm } from "../services/calendar-form.js";
import { clubLabel, FormDots } from "./HomeCommon.jsx";
import Icon from "./Icon.jsx";
import { Media } from "./UI.jsx";

function Badge({ team, backdrop = false }) {
  return (
    <Media
      name={team.name}
      url={team.image_url || team.imageUrl}
      initials={!backdrop}
      className={backdrop ? "calendar-watermark" : "crest calendar-crest"}
    />
  );
}

function Chances({ shares, forecast }) {
  const { t } = useI18n();
  const labels = {
    home: t("filters.venue.home"),
    draw: t("filters.result.draw"),
    away: t("filters.venue.away"),
  };
  return (
    <div className="calendar-chances">
      {Object.entries(labels).map(([side, label]) => (
        <div key={side}>
          {label}
          <strong data-share={side}>{shares[side]}</strong>
        </div>
      ))}
      <span aria-hidden="true">
        {Object.keys(labels).map((side) => (
          <i key={side} style={{ flex: forecast[side] }} />
        ))}
      </span>
    </div>
  );
}

function Metrics({ rows }) {
  const { t, locale } = useI18n();
  const value = (n) => (n === null ? "—" : formatNumberCached(n, locale, 2));
  return (
    <div className="calendar-metrics">
      {["goals", "xg", "xga"].map((key) => {
        const [left, right] = rows.map((team) => team[key]);
        if (left === null && right === null) return null;
        const max = Math.max(left || 0, right || 0, 0.01);
        const bar = (n) => (
          <i aria-hidden="true">
            <b style={{ width: `${(100 * n) / max}%` }} />
          </i>
        );
        return (
          <div key={key}>
            <span>{value(left)}</span>
            {bar(left)}
            <span>{t(`calendar.${key}Rate`)}</span>
            {bar(right)}
            <span>{value(right)}</span>
          </div>
        );
      })}
    </div>
  );
}

function Form({ fixture, competition, today, day, teams }) {
  const f = useFootball();
  const { t, locale } = useI18n();
  const league = competition.id,
    season = fixture.season || f.season;
  const through = day > today ? today : shiftDay(day, -1);
  const history = useResource(
    `match-nav:${league}:${season}:${f.manifest?.publicationVersion || ""}`,
    ({ signal }) => loadMatchNav(f, { league, season }, { signal }),
    Boolean(league && season && f.statusKnown),
  );
  const matches = history.value?.matches;
  const rows = useMemo(
    () => calendarForm(matches || [], fixture, through),
    [matches, fixture, through],
  );
  const info = f.allCompetitions?.find((item) => item.id === league);
  // A cup history includes qualifiers and knockout ties, not just group games.
  const cup =
    league === WORLD_CUP_ID ||
    FEATURED_EUROPE_IDS.includes(league) ||
    info?.cupWorker ||
    info?.source ||
    fixture.has_playoff ||
    matches?.some((m) => m.round?.playoff);
  if (!league || !season) return null;
  return (
    <section className="calendar-form">
      <header>
        <h3 className="calendar-cap">
          {cup ? t("common.form") : t("calendar.leagueForm")}
        </h3>
        <span>
          {t("calendar.through", {
            date: formatLocalizedDate(through, locale),
          })}
        </span>
      </header>
      {history.error ? (
        <p role="alert">
          {history.error}{" "}
          <button
            type="button"
            className="calendar-pill"
            onClick={history.retry}
          >
            {t("errors.retry")}
          </button>
        </p>
      ) : !matches ? (
        <div className="skeleton-line" role="status" aria-busy="true" />
      ) : !rows.some((row) => row.played) ? (
        <p>{t("calendar.noHistory")}</p>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>{t("home.club")}</th>
                <th title={t("home.matchesPlayed")}>
                  {t("competitions.colPlayed")}
                </th>
                {!cup && <th>{t("home.points")}</th>}
                <th>{t("common.form")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  <th scope="row">
                    <span className="calendar-team" title={teams[i].name}>
                      <Badge team={teams[i]} />
                      <span className="calendar-team-name">
                        {clubLabel(teams[i].name) || t("calendar.teamTbd")}
                      </span>
                    </span>
                  </th>
                  <td>{row.played}</td>
                  {!cup && <td>{row.points}</td>}
                  <td>
                    {row.played ? <FormDots form={row.form} letters /> : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Metrics rows={rows} />
        </>
      )}
    </section>
  );
}

export default function CalendarCentre({
  ref,
  view,
  zone,
  competition,
  today,
  onReturn,
}) {
  const { t, locale } = useI18n();
  const {
    fixture,
    day,
    home,
    away,
    href,
    hour,
    penText,
    scores,
    shares,
    forecast,
    rowState,
    status,
  } = view;
  const teams = [home, away];
  const round = fixture.round_name;
  const team = (info) => (
    <div className="calendar-side" title={info.name}>
      <Badge team={info} backdrop />
      <span>{clubLabel(info.name) || t("calendar.teamTbd")}</span>
      <Badge team={info} />
    </div>
  );
  return (
    <aside
      ref={ref}
      id="calendar-centre"
      tabIndex={-1}
      data-match={fixture.id}
      className="calendar-centre"
      aria-label={t("calendar.matchCentre")}
    >
      <header>
        <h2 className="calendar-cap">{t("calendar.matchCentre")}</h2>
        <span>
          {/^\d+$/.test(round)
            ? t("common.matchdayShort", { day: round })
            : round || fixture.season}
        </span>
        <button
          type="button"
          className="calendar-pill calendar-return"
          onClick={onReturn}
          aria-label={t("calendar.backToFixtures")}
        >
          <Icon name="back" />
        </button>
      </header>
      <div className="calendar-banner" aria-live="polite" aria-atomic="true">
        <b>{competition.name}</b>
        <div className="calendar-versus">
          {team(home)}
          <div className="calendar-score" data-state={rowState}>
            <strong>{scores ? scores.join(" – ") : hour}</strong>
            <span>{status || zone}</span>
          </div>
          {team(away)}
        </div>
        <span>
          {formatShortDate(day, locale, "UTC")}
          {scores ? ` · ${hour} ${zone}` : ""}
          {penText && ` · ${penText}`}
        </span>
      </div>
      {shares && <Chances shares={shares} forecast={forecast} />}
      <Form
        fixture={fixture}
        teams={teams}
        day={day}
        today={today}
        competition={competition}
      />
      <Link
        prefetch={false}
        href={href}
        className="calendar-pill is-filled calendar-analysis"
      >
        {rowState === "upcoming"
          ? t("calendar.preMatch")
          : t("home.fullMatchAnalysis")}
        <Icon name="arrow" />
      </Link>
      <style href="vega-calendar-centre" precedence="calendar">
        {styles}
      </style>
    </aside>
  );
}

const styles = /* css */ `
.calendar-centre {
  position:sticky; top:72px; align-self:start; grid-column:2; grid-row:1/span 2;
  min-width:0; border-top:1px solid var(--border); scroll-margin-top:64px; outline:none;
}
.calendar-centre header {
  display:flex; align-items:center; gap:9px; min-height:44px;
  color:var(--muted); font-size:11.5px;
}
.calendar-centre header > span{margin-left:auto}
.calendar-page .calendar-return {display:none}
.calendar-banner {
  position:relative; isolation:isolate; display:grid; justify-items:center; align-content:center; text-align:center;
  gap:7px; min-height:132px; padding:14px; overflow:hidden; border-radius:12px;
  background:linear-gradient(115deg,#20324b,#1a1b1f 48%,#332b20);
  box-shadow:inset 0 0 0 1px #ffffff0f; font-size:11px; color:#c6cbd3;
}
.calendar-banner > b {letter-spacing:.1em; text-transform:uppercase; font-weight:600; font-size:10px}
.calendar-versus {
  display:grid; align-items:center; width:100%; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);
  gap:14px; color:#f8f9fb; letter-spacing:-.03em;
}
.calendar-score {display:grid; gap:4px; min-width:62px; font-size:12px}
.calendar-score strong {font-weight:600; font-size:24px; line-height:1.15; letter-spacing:-.04em}
.calendar-score[data-state=live] span{color:#ff9797}
.calendar-side {display:flex; align-items:center; gap:8px; justify-content:end; text-align:right; font-size:16px; font-weight:550; overflow-wrap:anywhere; line-height:1.16}
.calendar-side:last-child {flex-direction:row-reverse;justify-content:flex-end; text-align:left}
.calendar-side .calendar-crest {width:27px;height:27px}
.calendar-banner .calendar-watermark {position:absolute; z-index:-1; left:-6%; width:42%; top:-23%;height:145%; opacity:.085; transform:rotate(-12deg)}
.calendar-banner .calendar-watermark img{width:100%;height:100%;object-fit:contain;max-height:none;padding:0}
.calendar-side:last-child .calendar-watermark {left:auto;right:-6%; transform:rotate(12deg)}
.calendar-chances {
  display:grid; grid-template-columns:repeat(3,1fr); gap:14px 0; padding:13px 0 8px;
  border-top:1px solid var(--border); color:var(--muted); font-size:12px;
}
.calendar-chances > div+div {border-left:1px solid var(--border); padding-left:14px}
.calendar-chances strong {display:block; font-size:22px; line-height:1.18; letter-spacing:-.04em; font-weight:560; margin-top:5px; color:var(--ink-strong)}
.calendar-chances > span {display:flex; gap:2px; grid-column:1/-1; height:5px}
.calendar-chances i {background:var(--muted)}
.calendar-chances i:first-child,.calendar-metrics i:first-of-type b {background:var(--cal-blue)}
.calendar-chances i:last-child,.calendar-metrics i:last-of-type b {background:var(--cal-gold)}
.calendar-form {margin-top:7px}
.calendar-form table {width:100%; table-layout:fixed; border-collapse:collapse; text-align:right; font-size:12px; color:var(--ink-strong)}
.calendar-form th,.calendar-form td {height:39px; padding:0 6px; border-block:1px solid var(--border); text-align:right; font-weight:460}
.calendar-form tr>*:first-child {text-align:left;width:44%}
.calendar-form tr>*:last-child {width:34%}
.calendar-form thead th {font-size:11px; color:var(--muted); background:var(--pill-track); height:30px}
.calendar-form tbody tr:last-child>* {border-bottom:none}
.calendar-form .home-form {display:flex; gap:4px; justify-content:flex-end}
.calendar-form .home-form i {
  display:grid;place-items:center; height:19px; width:19px; font-size:10.5px; font-style:normal;
  border-radius:50%; background:light-dark(#dce2eb,#272d36); color:light-dark(#33465c,#ced3dc);
}
.calendar-form i.home-form-W {background:light-dark(#d7efe5,#17352c);color:light-dark(#096146,#80dfb6)}
.calendar-form i.home-form-L {background:light-dark(#f8dede,#432626);color:light-dark(#932828,#f3a5a5)}
.calendar-form .skeleton-line{display:block;width:100%;height:174px}
.calendar-form p {margin:8px 0;color:var(--muted);font-size:12px}
.calendar-metrics {display:grid; margin:9px 0 15px}
.calendar-metrics>div {
  display:grid; align-items:center; gap:9px; min-height:27px; font-size:12px;
  grid-template-columns:3em 1fr 8em 1fr 3em;
}
.calendar-metrics span:nth-child(3){text-align:center; color:var(--pill-quiet-ink);font-weight:400}
.calendar-metrics span:last-child{text-align:right}
.calendar-metrics i,.calendar-metrics b {display:block; height:4px; border-radius:4px; background:var(--border)}
.calendar-metrics i:first-of-type b {margin-left:auto}
.calendar-centre .calendar-analysis {width:100%;min-height:36px;font-weight:600;margin-top:3px}
@media(min-width:901px) and (max-height:680px){.calendar-centre{top:12px}}
@media(max-width:900px){
  .calendar-centre{position:static;grid-column:1;grid-row:auto;margin-top:25px}
  .calendar-page .calendar-return {display:inline-flex}
}
@media(max-width:1090px){
  .calendar-form .home-form {gap:2px}
  .calendar-form .home-form i {width:16px;height:16px;font-size:10px}
  .calendar-versus{gap:7px}
  .calendar-banner{min-height:109px;gap:6px;padding:12px 8px;font-size:10.5px}
  .calendar-banner>b{font-size:9px}
  .calendar-side{font-size:12px;gap:5px}
  .calendar-side .calendar-crest{width:20px;height:20px}
  .calendar-score{min-width:52px}
  .calendar-score strong{font-size:20px}
  .calendar-chances strong{font-size:18px}
  .calendar-form tr>*:first-child{width:41%}
  .calendar-metrics>div{font-size:11px;gap:5px}
  .calendar-metrics i,.calendar-metrics b{height:3px}
}
@media(max-width:360px){
  .calendar-form th,.calendar-form td{padding:0 3px}
  .calendar-form .home-form i{width:14px;height:14px;font-size:9px}
  .calendar-form tr>*:first-child{width:38%}
  .calendar-form tr>*:last-child{width:36%}
}
`;
