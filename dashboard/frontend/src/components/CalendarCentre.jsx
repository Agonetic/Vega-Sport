"use client";
import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useFootball } from "../hooks/FootballContext.jsx";
import { nationalFlagCode } from "../services/national-flags.js";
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

export function CalendarBadge({ team, season, defer, priority }) {
  const f = useFootball();
  const { t } = useI18n();
  const name = team.name || t("calendar.team");
  const crest = (
    <Media
      name={name}
      url={team.image_url || team.imageUrl}
      className="crest calendar-crest"
      defer={defer}
      priority={priority}
    />
  );
  if (!team.id) return crest;
  const route = nationalFlagCode(team.name, season) ? "/nations/" : "/clubs/";
  return (
    <Link
      className="calendar-club-link"
      aria-label={name}
      title={name}
      href={f.href(route, { id: team.id })}
      prefetch={false}
    >
      {crest}
    </Link>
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
    <section className="calendar-model">
      <h3>{t("competitions.projectionTab")}</h3>
      <dl>
        <div>
          <dt>{t("calendar.likelyScore")}</dt>
          <dd>
            <strong>{model.score.join(" – ")}</strong>
            {Number.isFinite(exact) && <small>({share(exact)})</small>}
          </dd>
        </div>
        <div>
          <dt>{t("calendar.expectedGoals")}</dt>
          <dd>
            <strong>
              <span data-club-side="home">
                {formatNumberCached(model.homeGoals, locale, 2)}
              </span>
              {" – "}
              <span data-club-side="away">
                {formatNumberCached(model.awayGoals, locale, 2)}
              </span>
            </strong>
          </dd>
        </div>
        <div>
          <dt>{t("calendar.bothScore")}</dt>
          <dd>
            <strong>{share(grid.both)}</strong>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function Chances({ view }) {
  const { t } = useI18n();
  const { home, away, shares, forecast } = view;
  return (
    <div className="calendar-chances">
      <div className="calendar-lineup">
        <strong
          data-share="home"
          aria-label={`${home.name || t("filters.venue.home")} ${shares.home}`}
        >
          {shares.home}
        </strong>
        <span>
          {t("filters.result.draw")}{" "}
          <strong data-share="draw">{shares.draw}</strong>
        </span>
        <strong
          data-share="away"
          aria-label={`${away.name || t("filters.venue.away")} ${shares.away}`}
        >
          {shares.away}
        </strong>
      </div>
      <ForecastTrack forecast={forecast} />
    </div>
  );
}

function ComparisonRow({ metric, label, values, bars = false }) {
  const { locale } = useI18n();
  if (values.every((v) => v == null)) return null;
  const max = bars ? Math.max(...values.map((n) => n ?? 0), 0.01) : null;
  const cell = (i, side) => (
    <td data-club-side={side}>
      {bars ? (
        <div className="calendar-measure">
          <span>
            {values[i] == null ? "—" : formatNumberCached(values[i], locale, 2)}
          </span>
          <i aria-hidden="true">
            {values[i] != null && (
              <b style={{ width: `${(100 * values[i]) / max}%` }} />
            )}
          </i>
        </div>
      ) : (
        values[i]
      )}
    </td>
  );
  return (
    <tr data-metric={metric}>
      {cell(0, "home")}
      <th scope="row">{label}</th>
      {cell(1, "away")}
    </tr>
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
          <strong data-club-side="home">
            {formatNumberCached(xg[0], locale, 2)}
          </strong>
          <span>{t("home.teamXg")}</span>
          <strong data-club-side="away">
            {formatNumberCached(xg[1], locale, 2)}
          </strong>
        </div>
      )}
      <header>
        <h3>{cup ? t("common.form") : t("calendar.leagueForm")}</h3>
        <time dateTime={through}>
          {t("calendar.through", {
            date: formatLocalizedDate(through, locale),
          })}
        </time>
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
        <table className="calendar-comparison calendar-metrics">
          <thead>
            <tr>
              <th scope="col" data-club-side="home" title={teams[0].name}>
                {clubLabel(teams[0].name) || t("calendar.teamTbd")}
              </th>
              <th aria-label={t("common.form")} />
              <th scope="col" data-club-side="away" title={teams[1].name}>
                {clubLabel(teams[1].name) || t("calendar.teamTbd")}
              </th>
            </tr>
          </thead>
          <tbody>
            <ComparisonRow
              metric="form"
              label={t("common.form")}
              values={rows.map((row, i) =>
                row.played ? (
                  <Recent
                    key={i}
                    row={row}
                    team={i}
                    byId={byId}
                    selected={picked}
                    onPick={setPicked}
                  />
                ) : (
                  "—"
                ),
              )}
            />
            {previous && (
              <tr>
                <td colSpan={3}>
                  <div className="calendar-history" role="status">
                    <time>
                      {formatLocalizedDate(
                        previous.timeUtc || previous.date,
                        locale,
                      )}
                    </time>
                    <span>{clubLabel(previous.home.name)}</span>
                    <strong>
                      {previous.home.score} – {previous.away.score}
                    </strong>
                    <span>{clubLabel(previous.away.name)}</span>
                  </div>
                </td>
              </tr>
            )}
            <ComparisonRow
              metric="played"
              label={t("home.matchesPlayed")}
              values={rows.map((row) => row.played)}
            />
            {!cup && (
              <ComparisonRow
                metric="points"
                label={t("home.points")}
                values={rows.map((row) => row.points)}
              />
            )}
            {["goals", "xg", "xga"].map((key) => (
              <ComparisonRow
                key={key}
                metric={key}
                label={t(`calendar.${key}Rate`)}
                values={rows.map((row) => row[key])}
                bars
              />
            ))}
          </tbody>
        </table>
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
  const team = (info, side) => (
    <div className="calendar-side" title={info.name}>
      <CalendarBadge team={info} season={fixture.season} priority />
      <span className="calendar-team-name" data-club-side={side}>
        {clubLabel(info.name) || t("calendar.teamTbd")}
      </span>
    </div>
  );
  const heading = <h2 className="calendar-cap">{t("calendar.matchCentre")}</h2>;
  const content = (
    <>
      <div className="calendar-banner" aria-live="polite" aria-atomic="true">
        <div className="calendar-context">
          <span>{competition.name}</span>
          {round && (
            <span>
              {/^\d+$/.test(round)
                ? t("common.matchdayShort", { day: round })
                : round}
            </span>
          )}
          <time dateTime={day}>
            {formatShortDate(day, locale, "UTC")}
            {scores ? ` · ${hour} ${zone}` : ""}
          </time>
        </div>
        <div className="calendar-lineup">
          {team(home, "home")}
          <div className="calendar-score" data-state={rowState}>
            <strong>{scores ? scores.join(" – ") : hour}</strong>
            <span>{status || zone}</span>
            {penText && <small>{penText}</small>}
          </div>
          {team(away, "away")}
        </div>
        {shares && <Chances view={view} />}
      </div>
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
  position:sticky; top:72px; align-self:start; grid-column:2; grid-row:1;
  min-width:0; scroll-margin-top:64px; outline:none;
}
.calendar-centre header {
  display:flex; align-items:center; gap:9px; min-height:44px;
  color:var(--muted); font-size:11.5px;
}
.calendar-centre {max-height:calc(100dvh - 82px);overflow:auto;scrollbar-width:thin}
.calendar-centre>header{position:sticky;top:0;z-index:1;background:var(--bg)}
.calendar-centre .calendar-close {width:29px;height:29px}
.calendar-centre .calendar-sheet {width:min(490px,100%); max-width:none; margin:auto auto 0; max-height:93dvh; border:none; border-radius:17px 17px 0 0;background:var(--bg);color:var(--ink-strong);font-size:12px}
.calendar-sheet .modal-header {position:sticky;top:0;z-index:1;display:flex;align-items:center;padding:9px 14px;gap:12px;background:var(--bg);color:var(--muted);font-size:11px;border:0}
.calendar-sheet .modal-header .calendar-cap {font-size:15px}
.calendar-sheet .modal-close {position:static;display:grid;place-items:center;flex:none;width:32px;height:32px;color:var(--ink-strong);background:var(--pill-quiet);border:0;border-radius:50%;cursor:pointer}
.calendar-sheet .modal-body{padding:0 14px}
.calendar-sheet .modal-footer{position:sticky;bottom:0;padding:6px 14px calc(13px + env(safe-area-inset-bottom));background:var(--bg);border:none}
/* Keep the same home/away axis from the score to the last comparison. */
.calendar-centre .calendar-banner {
  display:grid; gap:13px;
  padding:15px 16px 16px;
  border:1px solid var(--border);
  border-radius:12px;
  background:linear-gradient(105deg,light-dark(#eaf2fc,#182433),light-dark(#f0f3f7,#171a1f) 50%,light-dark(#fff2de,#29231b));
  text-align:center;
}
.calendar-context {
  display:flex; flex-wrap:wrap; align-items:center; justify-content:center;
  gap:3px 0; color:var(--muted); font-size:11.5px;line-height:1.35;
}
.calendar-context span:first-child {color:var(--ink-strong);font-weight:550}
.calendar-context>*+*::before {content:"·"; margin:0 7px; color:var(--muted)}
.calendar-lineup {
  display:grid;align-items:center;grid-template-columns: minmax(0,1fr) 25% minmax(0,1fr);
}
.calendar-side,.calendar-score {display:grid; justify-items:center; align-content:center;gap:8px; min-width:0}
.calendar-side .calendar-crest {width:34px;height:34px}
.calendar-centre .calendar-side .calendar-team-name {
  font-size:15px; line-height:1.18; letter-spacing:-.02em; font-weight:580;
  max-width:100%; overflow-wrap:anywhere; white-space:normal;
}
.calendar-score {font-size:11.5px; color:var(--muted);gap:4px;line-height:1.2}
.calendar-score strong {font-size:25px;letter-spacing:-.04em;font-weight:600; color:var(--ink-strong)}
.calendar-score[data-state=live] span{color:var(--cal-live)}
.calendar-chances {display:grid;gap:10px}
.calendar-chances strong,.calendar-final-xg strong {font-size:17px;font-weight:570;letter-spacing:-.025em}
.calendar-chances .calendar-lineup>span {
  display:flex;justify-content:center; gap:4px 5px; align-items:baseline; flex-wrap:wrap;
  color:var(--muted);font-size:12px;
}
.calendar-chances [data-share=draw]{color:light-dark(#526174,#c1c8d2);font-size:15px}
.calendar-final-xg {
  display:grid;grid-template-columns:1fr auto 1fr;align-items:center; padding:13px 10px;
  color:var(--muted);border-bottom:1px solid var(--border);
}
.calendar-final-xg strong:last-child {text-align:right}
.calendar-model {padding:15px 0 11px;border-bottom:1px solid var(--border)}
.calendar-centre h3 {margin:0; color:var(--ink-strong);font-weight:590;font-size:14px;letter-spacing:-.018em;line-height:1.25}
.calendar-model dl {margin:7px 0 0;display:grid;gap:0}
.calendar-model dl>div {display:flex;align-items:center;justify-content:space-between;gap:10px; min-height:26px;font-size:12px}
.calendar-model dt {color:var(--muted)}
.calendar-model dd {margin:0;white-space:nowrap;display:flex;align-items:baseline;gap:6px}
.calendar-model dd strong {font-weight:550;font-size:13px}
.calendar-model dd small {font-size:11.5px;color:var(--muted)}
.calendar-form header {justify-content:space-between;min-height:44px}
.calendar-form time{font-weight:450;white-space:nowrap;font-size:11.5px;color:var(--muted)}
.calendar-form .skeleton-line{display:block;width:100%;height:174px}
.calendar-form p{margin:8px 0;color:var(--muted);font-size:12px}
.calendar-comparison{
  width:100%;table-layout:fixed;border-collapse:collapse;line-height:1.24;font-size:12px;
}
.calendar-comparison :is(th,td) {
  padding:3px 8px; height:26px;
  text-align:center; font-weight:510; color:var(--ink-strong); font-variant-numeric:tabular-nums;
}
.calendar-comparison tr>*:first-child:not([colspan]) {width:35%;text-align:left}
.calendar-comparison tr>*:last-child:not([colspan]) {width:35%;text-align:right}
.calendar-comparison thead th {
  font-size:12px;height:30px;font-weight:570;background:var(--pill-track);
  border-block:1px solid var(--border);text-overflow:ellipsis;overflow:hidden;white-space:nowrap;
}
.calendar-comparison tbody th {font-size:11.5px;color:var(--muted);padding-inline:1px;font-weight:450}
.calendar-comparison td[colspan] {padding:0 0 4px}
.calendar-comparison tr[data-metric=form] td{height:36px}
.calendar-comparison tr[data-metric=goals]>* {border-top:1px solid var(--border);padding-top:9px}
.calendar-comparison tr:has(+tr[data-metric=goals])>*{padding-bottom:9px}
.calendar-recent{display:flex;gap:4px}
.calendar-comparison td:last-child .calendar-recent{justify-content:end}
.calendar-recent button {
  position:relative;display:grid; place-items:center;
  padding:0;cursor:pointer;border:none; width:19px;aspect-ratio:1; border-radius:50%;
  font-size:10px;font-weight:510; line-height:1;
  background:light-dark(#dce2eb,#272d36); color:light-dark(#33465c,#ced3dc);
}
.calendar-recent button::before {content:"";position:absolute;inset:-6px -1px}
.calendar-recent button:is([aria-pressed=true],:focus-visible,:hover) {outline:1px solid currentColor;outline-offset:1px}
.calendar-recent button.calendar-form-W {background:light-dark(#d7efe5,#17352c);color:light-dark(#096146,#80dfb6)}
.calendar-recent button.calendar-form-L {background:light-dark(#f8dede,#432626);color:light-dark(#932828,#f3a5a5)}
.calendar-measure {display:flex;gap:9px;align-items:center}
.calendar-measure span {min-width:2.7em}
.calendar-measure i {flex:1;background:var(--border);border-radius:8px;height:3px}
.calendar-measure b {display:block;border-radius:8px;height:100%;background:var(--cal-blue);margin-left:auto}
.calendar-comparison td:last-child .calendar-measure {flex-direction:row-reverse}
.calendar-comparison td:last-child .calendar-measure b{margin-left:0;background:var(--cal-gold)}
.calendar-history {display:flex;gap:8px;align-items:center;justify-content:center; padding:8px; background:var(--pill-track);font-size:12px;line-height:1.3}
.calendar-history time{margin-right:auto}
.calendar-history strong{white-space:nowrap}
.calendar-history span {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.calendar-centre .calendar-analysis {width:100%;min-height:36px;font-weight:600;margin-top:14px}
@media(max-width:1090px){
  .calendar-centre .calendar-banner {padding:12px 9px;gap:10px}
  .calendar-centre .calendar-side .calendar-team-name {font-size:13px}
  .calendar-side .calendar-crest {width:28px;height:28px}
  .calendar-score strong {font-size:21px}
  .calendar-context {font-size:11px}
  .calendar-model {padding-block:12px 9px}
  .calendar-comparison :is(th,td){padding-inline:4px}
  .calendar-recent{gap:3px}
  .calendar-measure {gap:4px}
}
@media(max-width:900px){
  .calendar-centre{position:static;grid-column:1;grid-row:auto;border:0}
  .calendar-centre .calendar-analysis {margin-top:0}
  .calendar-sheet .modal-body{padding-bottom:6px}
}
@media(max-width:380px){
  .calendar-recent {gap:2px}
  .calendar-recent button{font-size:9px}
  .calendar-comparison tbody th {font-size:10.5px}
  .calendar-score strong{font-size:19px}
  .calendar-chances .calendar-lineup>span{font-size:11px}
  .calendar-chances [data-share=draw]{font-size:13px}
  .calendar-context{font-size:10.5px}
}
`;
