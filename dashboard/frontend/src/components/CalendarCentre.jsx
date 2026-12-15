"use client";
import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useFootball } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatLocalizedDate,
  formatShortDate,
  formatNumberCached,
  localizeResultLetter,
} from "../i18n/formatters.js";
import { FEATURED_EUROPE_IDS } from "../services/competition-selector.js";
import { WORLD_CUP_ID } from "../services/competition-artwork.js";
import { useResource } from "../services/resources.js";
import { loadMatchNav } from "../services/match-nav.js";
import { shiftDay } from "../services/fixtures.js";
import { calendarForm } from "../services/calendar-form.js";
import {
  matchForecastReading,
  share,
  useMatchForecast,
} from "../services/forecasts.js";
import { gridReading } from "../services/match-preview.js";
import { clubLabel } from "./HomeCommon.jsx";
import Icon from "./Icon.jsx";
import { Media, Modal } from "./UI.jsx";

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

export function ForecastTrack({ forecast }) {
  return (
    <span aria-hidden="true" className="calendar-track">
      {["home", "draw", "away"].map((side) => (
        <i key={side} style={{ flex: forecast[side] }} />
      ))}
    </span>
  );
}

// Only request the detailed score distribution while an upcoming match is open.
function Model({ fixture, forecast }) {
  const { t, locale } = useI18n();
  const answer = useMatchForecast(fixture.id);
  const model = matchForecastReading(
    answer,
    fixture.home_team?.name,
    fixture.away_team?.name,
  )?.forecast;
  // Do not mix a new model publication with the schedule's earlier probabilities.
  if (
    !model ||
    !["home", "draw", "away"].every(
      (k) =>
        Number.isFinite(model[k]) && Math.abs(model[k] - forecast[k]) < 0.001,
    )
  )
    return null;
  const grid = gridReading(model.grid);
  if (
    !grid ||
    !Array.isArray(model.score) ||
    model.score.length !== 2 ||
    !model.score.every(Number.isInteger) ||
    !Number.isFinite(grid.both) ||
    ![model.homeGoals, model.awayGoals].every(Number.isFinite)
  )
    return null;
  // The final grid row/column contains the entire tail, not one exact score.
  const exact = model.score.every((n) => n >= 0 && n < grid.last)
    ? model.grid[model.score[0]][model.score[1]]
    : null;
  return (
    <div className="calendar-model">
      <div>
        {t("calendar.expectedGoals")}
        <strong>
          {formatNumberCached(model.homeGoals, locale, 2)} –{" "}
          {formatNumberCached(model.awayGoals, locale, 2)}
        </strong>
      </div>
      <div>
        {t("calendar.likelyScore")}
        <strong>
          {model.score.join(" – ")}{" "}
          {Number.isFinite(exact) && <small>{share(exact)}</small>}
        </strong>
      </div>
      <div>
        {t("calendar.bothScore")}
        <strong>{share(grid.both)}</strong>
      </div>
    </div>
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
      <ForecastTrack forecast={forecast} />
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

function Recent({ row, team, byId, selected, onPick }) {
  const { lang, t, locale } = useI18n();
  const words = {
    W: t("common.win"),
    D: t("common.draw"),
    L: t("common.loss"),
  };
  return (
    <span className="calendar-recent">
      {row.recent.map((id, i) => {
        const result = row.form[i],
          match = byId.get(id);
        const label = `${formatShortDate(match.timeUtc || match.date, locale)} · ${match.home.name} ${match.home.score} – ${match.away.score} ${match.away.name} · ${words[result]}`;
        const picked = selected?.id === id && selected.team === team;
        return (
          <button
            type="button"
            className={`calendar-form-${result}`}
            key={id}
            title={label}
            aria-label={label}
            aria-pressed={picked}
            onClick={() => onPick(picked ? null : { id, team })}
          >
            {localizeResultLetter({ W: "V", D: "N", L: "D" }[result], lang)}
          </button>
        );
      })}
    </span>
  );
}

function Form({ fixture, competition, today, day, teams, finished }) {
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
  const byId = useMemo(
    () => new Map(matches?.map((match) => [match.id, match])),
    [matches],
  );
  const [picked, setPicked] = useState(null);
  const previous = byId.get(picked?.id);
  const match = finished && byId.get(fixture.id);
  const xg = [match?.home?.xg, match?.away?.xg];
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
      {match?.status === "finished" && xg.every(Number.isFinite) && (
        <div className="calendar-final-xg">
          <div>
            <strong>{formatNumberCached(xg[0], locale, 2)}</strong>
            <span>{t("home.teamXg")}</span>
            <strong>{formatNumberCached(xg[1], locale, 2)}</strong>
          </div>
          {xg[0] + xg[1] > 0 && (
            <span className="calendar-track" aria-hidden="true">
              <i style={{ flex: xg[0] }} />
              <i style={{ flex: xg[1] }} />
            </span>
          )}
        </div>
      )}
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
                    {row.played ? (
                      <Recent
                        row={row}
                        team={i}
                        byId={byId}
                        selected={picked}
                        onPick={setPicked}
                      />
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {previous && (
            <div className="calendar-history" role="status">
              <time>
                {formatLocalizedDate(previous.timeUtc || previous.date, locale)}
              </time>
              <span>{clubLabel(previous.home.name)}</span>
              <strong>
                {previous.home.score} – {previous.away.score}
              </strong>
              <span>{clubLabel(previous.away.name)}</span>
            </div>
          )}
          <Metrics rows={rows} />
        </>
      )}
    </section>
  );
}

const compactQuery = "(max-width: 900px)";
function listenForResize(update) {
  const media = window.matchMedia(compactQuery);
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}
export default function CalendarCentre({
  view,
  zone,
  competition,
  today,
  onClose,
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
  const narrow = useSyncExternalStore(
    listenForResize,
    () => window.matchMedia(compactQuery).matches,
    () => false,
  );
  useEffect(() => {
    if (narrow) return;
    const escape = (event) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog:modal") &&
        !event.target.closest("input,textarea,[contenteditable=true]")
      )
        onClose();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [narrow, onClose]);
  const teams = [home, away];
  const round = fixture.round_name;
  const team = (info) => (
    <div className="calendar-side" title={info.name}>
      <Badge team={info} backdrop />
      <span>{clubLabel(info.name) || t("calendar.teamTbd")}</span>
      <Badge team={info} />
    </div>
  );
  const heading = (
    <>
      <h2 className="calendar-cap">{t("calendar.matchCentre")}</h2>
      <span>
        {/^\d+$/.test(round)
          ? t("common.matchdayShort", { day: round })
          : round || fixture.season}
      </span>
    </>
  );
  const content = (
    <>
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
      {rowState === "upcoming" && shares && (
        <Model fixture={fixture} forecast={forecast} />
      )}
      <Form
        key={fixture.id}
        finished={rowState === "over"}
        fixture={fixture}
        teams={teams}
        day={day}
        today={today}
        competition={competition}
      />
    </>
  );
  const action = (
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
  );
  return (
    <aside
      id="calendar-centre"
      data-match={fixture.id}
      className="calendar-centre"
      aria-label={t("calendar.matchCentre")}
    >
      {narrow ? (
        <Modal
          className="calendar-sheet"
          title={t("calendar.matchCentre")}
          header={heading}
          onClose={onClose}
          footer={action}
        >
          {content}
        </Modal>
      ) : (
        <>
          <header>
            {heading}
            <button
              type="button"
              className="calendar-pill calendar-close"
              onClick={onClose}
              aria-label={t("ui.close")}
            >
              <Icon name="close" />
            </button>
          </header>
          {content}
          {action}
        </>
      )}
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
.calendar-centre {max-height:calc(100dvh - 82px);overflow:auto;scrollbar-width:thin}
.calendar-centre>header{position:sticky;top:0;z-index:1;background:var(--bg)}
.calendar-centre .calendar-close {width:29px;height:29px}
.calendar-centre .calendar-sheet {width:min(490px,100%); max-width:none; margin:auto auto 0; max-height:93dvh; border:none; border-radius:17px 17px 0 0;background:var(--bg);color:var(--ink-strong);font-size:12px}
.calendar-sheet .modal-header {position:sticky;top:0;z-index:1;display:flex;align-items:center;padding:9px 14px;gap:12px;background:var(--bg);color:var(--muted);font-size:11px;border:0}
.calendar-sheet .modal-header .calendar-cap {font-size:15px}
.calendar-sheet .modal-close {position:static;display:grid;place-items:center;flex:none;width:32px;height:32px;color:var(--ink-strong);background:var(--pill-quiet);border:0;border-radius:50%;cursor:pointer}
.calendar-sheet .modal-body{padding:0 14px}
.calendar-sheet .modal-footer{position:sticky;bottom:0;padding:6px 14px calc(13px + env(safe-area-inset-bottom));background:var(--bg);border:none}
.calendar-centre .calendar-model {display:flex;justify-content:space-between;align-items:start;gap:8px; padding:7px 0 13px;border-bottom:1px solid var(--border);font-size:11px;line-height:1.35;color:var(--muted)}
.calendar-model>div:last-child {text-align:right}
.calendar-model strong {display:block;white-space:nowrap;margin-top:4px;font-size:13px;font-weight:550;color:var(--ink-strong)}
.calendar-model small {font-size:11px;font-weight:450;color:var(--muted);margin-left:3px}
.calendar-final-xg {padding:8px 0 14px;border-bottom:1px solid var(--border)}
.calendar-final-xg>div{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;color:var(--muted)}
.calendar-final-xg strong{font-size:19px;color:var(--cal-blue)}
.calendar-final-xg strong:last-child{color:var(--cal-gold)}
.calendar-history {display:flex;gap:8px;align-items:center;justify-content:center; padding:9px 7px; margin:4px 0; background:var(--pill-track);font-size:12px;line-height:1.3}
.calendar-history time{font-size:11px;color:var(--muted);margin-right:auto;white-space:nowrap}
.calendar-history strong{white-space:nowrap}
.calendar-history span {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.calendar-recent button{padding:0; font:inherit; border:0;cursor:pointer}
.calendar-recent button:is([aria-pressed=true],:focus-visible,:hover) {outline:1px solid currentColor;outline-offset:1px}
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
.calendar-chances > span {grid-column:1/-1}
.calendar-metrics i:first-of-type b {background:var(--cal-blue)}
.calendar-metrics i:last-of-type b {background:var(--cal-gold)}
.calendar-form {margin-top:7px}
.calendar-form table {width:100%; table-layout:fixed; border-collapse:collapse; text-align:right; font-size:12px; color:var(--ink-strong)}
.calendar-form th,.calendar-form td {height:39px; padding:0 6px; border-block:1px solid var(--border); text-align:right; font-weight:460}
.calendar-form tr>*:first-child {text-align:left;width:44%}
.calendar-form tr>*:last-child {width:34%}
.calendar-form thead th {font-size:11px; color:var(--muted); background:var(--pill-track); height:30px}
.calendar-form tbody tr:last-child>* {border-bottom:none}
.calendar-form .calendar-recent {display:flex; gap:4px; justify-content:flex-end}
.calendar-form .calendar-recent button {
  display:grid;place-items:center; height:19px; width:19px; font-size:10.5px; font-style:normal;
  border-radius:50%; background:light-dark(#dce2eb,#272d36); color:light-dark(#33465c,#ced3dc);
}
.calendar-form button.calendar-form-W {background:light-dark(#d7efe5,#17352c);color:light-dark(#096146,#80dfb6)}
.calendar-form button.calendar-form-L {background:light-dark(#f8dede,#432626);color:light-dark(#932828,#f3a5a5)}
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
@media(max-width:900px){
  .calendar-centre{position:static;grid-column:1;grid-row:auto;border:0}
  .calendar-model{font-size:10px}
  .calendar-model strong{font-size:12px}
  .calendar-sheet .calendar-form .calendar-recent button {width:clamp(16px,5.1vw,22px);height:auto;aspect-ratio:1;flex:none}
  .calendar-sheet .calendar-form tr>*:last-child {width:37%}
  .calendar-sheet .calendar-form tr>*:first-child {width:39%}
  .calendar-sheet .calendar-form tr>* {padding-inline:3px}
  .calendar-sheet .calendar-form .calendar-recent{gap:2px}
  .calendar-sheet .calendar-form .calendar-recent button::before{content:"";position:absolute;inset:-6px -1px}
  .calendar-sheet .calendar-form .calendar-recent button{position:relative}
}
@media(max-width:1090px){
  .calendar-form .calendar-recent {gap:2px}
  .calendar-form .calendar-recent button {width:16px;height:16px;font-size:10px}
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
  .calendar-form .calendar-recent button{font-size:9px}
  .calendar-form tr>*:first-child{width:38%}
  .calendar-form tr>*:last-child{width:36%}
}
`;
