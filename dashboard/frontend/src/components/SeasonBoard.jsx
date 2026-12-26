"use client";
import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import { localizeResultLetter } from "../i18n/details-client.js";
import {
  boardHash,
  placeBreaks,
  pointsAxis,
  readBoard,
  seasonBoard,
  sortBoard,
} from "../services/season-board.js";
import useLeagueStats from "../hooks/useLeagueStats.js";
import { Segments } from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { zoneLabel } from "./CompetitionStandings.jsx";
import SelectPill from "./SelectPill.jsx";
import SeasonPanel from "./SeasonPanel.jsx";
import SeasonScatter, { ScatterAxes } from "./SeasonScatter.jsx";
import TipArea from "./SeasonTip.jsx";
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { ToolLink } from "./ToolLink.jsx";
import { boardStyles } from "./season-board-styles.js";
import {
  Crest,
  FixtureChip,
  fmt,
  percent,
  signed,
  tone,
  useMatchText,
} from "./season-board-format.jsx";

const FIELD = {
  rank: "rank",
  xpts: "xpts",
  gap: "gap",
  next: "nextXpts",
  final: "projectedPoints",
};
const VENUES = ["all", "home", "away"];
const noZones = [];
const nothingAwaited = {};
/** The leagues whose forecasts « Précision » judges. */
const JUDGED = new Set(EUROPE_FOCUS.slice(0, 5).map((l) => l.id));

// Move the rows from their previous place when the order changes, so that a
// club can be followed from one sort to the next.
function useRowMotion(body, order) {
  const tops = useRef(null);
  useLayoutEffect(() => {
    const rows = [...(body.current?.children || [])];
    const previous = tops.current;
    tops.current = new Map(rows.map((row) => [row.dataset.id, row.offsetTop]));
    if (
      !previous ||
      window.matchMedia("(prefers-reduced-motion:reduce)").matches
    )
      return;
    for (const row of rows) {
      const shift = previous.get(row.dataset.id) - row.offsetTop;
      if (shift)
        row.animate?.(
          [{ transform: `translateY(${shift}px)` }, { transform: "none" }],
          { duration: 380, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
    }
  }, [body, order]);
}

export default function SeasonBoard({
  rows: official,
  zones = noZones,
  derived,
  matches,
  projection,
  linkClub,
  competition,
  season,
  // The reads still running that bring columns of their own: { chart, next, final }.
  awaiting = nothingAwaited,
}) {
  const { t, td } = useI18n();
  const [state, setState] = useState(() => readBoard("", ""));
  const [axes, setAxes] = useState({ x: "xg", y: "xga" });
  const [lens, setLens] = useState(null);
  const opener = useRef(null);
  useEffect(() => {
    const sync = () => setState(readBoard(location.hash, location.search));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const update = (patch) => {
    const next = { ...state, ...patch };
    setState(next);
    window.history.replaceState(
      window.history.state,
      "",
      location.pathname + location.search + boardHash(next),
    );
  };
  const all = useMemo(
    () => seasonBoard({ matches, official, projection }),
    [matches, official, projection],
  );
  // A filter recounts the results: it needs every match behind the table.
  const complete =
    matches.length > 0 && all.every((r) => r.log.length === r.played);
  const venue = complete ? state.venue : "all";
  const last = complete ? state.last : 0;
  const rows = useMemo(
    () =>
      venue === "all" && !last
        ? all
        : seasonBoard({ matches, official, projection, venue, last }),
    [all, matches, official, projection, venue, last],
  );
  const club = all.find((r) => r.id === state.club);
  const versus = club && all.find((r) => r.id === state.versus);
  const stats = useLeagueStats(
    all,
    competition,
    season,
    state.view === "scatter" || Boolean(club),
  );
  if (!all.length) return null;
  // Every match played: neither the next matches nor a final place is coming.
  const over = all.every((r) => r.played >= 2 * (all.length - 1));

  const pick = (id, button) => {
    if (button) opener.current = button;
    update({ club: id === state.club ? null : id, versus: null });
  };
  const close = () => {
    const button = opener.current;
    update({ club: null, versus: null });
    requestAnimationFrame(() => {
      if (button?.isConnected) button.focus({ preventScroll: true });
    });
  };
  const venueItems = VENUES.map((key) => ({
    value: key,
    label:
      key === "all"
        ? t("ui.allMasculine")
        : t(key === "home" ? "filters.venue.home" : "filters.venue.away"),
  }));
  const shared = { competition, season };
  return (
    <section className="sb">
      <style href="vega-season-board" precedence="competition">
        {boardStyles}
      </style>
      <div className="sb-bar" data-view={state.view}>
        <Segments
          label={td("league.layout")}
          value={state.view}
          items={[
            ["table", td("league.viewTable")],
            ["scatter", td("league.viewScatter")],
          ]}
          onChange={(view) => update({ view })}
        />
        <span className="sb-space" />
        {state.view === "scatter" ? (
          <ScatterAxes teams={stats.teams} axes={axes} onChange={setAxes} />
        ) : (
          <>
            <div
              className="segmented-control sb-desktop"
              role="group"
              aria-label={t("filters.venue")}
            >
              {venueItems.map(({ value, label }) => (
                <button
                  type="button"
                  key={value}
                  data-split={value}
                  aria-pressed={venue === value}
                  disabled={!complete && value !== "all"}
                  onClick={() => update({ venue: value })}
                >
                  {label}
                </button>
              ))}
            </div>
            <SelectPill
              className="sb-phone sb-venue"
              label={t("filters.venue")}
              value={venue}
              disabled={!complete}
              options={venueItems}
              onChange={(value) => update({ venue: value })}
            />
            <SelectPill
              className="sb-period"
              label={t("filters.period")}
              value={last}
              disabled={!complete}
              options={[
                { value: 0, label: t("home.seasonLabel") },
                ...[10, 5].map((count) => ({
                  value: count,
                  label: td("club.kpi.matchesCount", { count }),
                })),
              ]}
              onChange={(value) => update({ last: value })}
            />
          </>
        )}
      </div>
      <div className="sb-stage" data-open={Boolean(club)}>
        <TipArea className="sb-area">
          <div className="sb-view">
            {state.view === "scatter" ? (
              <SeasonScatter
                {...{ stats, axes, pick }}
                club={club?.id}
                versus={versus?.id}
              />
            ) : (
              <Table
                {...{ ...shared, rows, all, zones, venue, last, pick, lens }}
                awaiting={over ? { chart: awaiting.chart } : awaiting}
                sort={state.sort}
                direction={state.direction}
                onSort={(patch) => update(patch)}
                setLens={setLens}
                club={club?.id}
                versus={versus?.id}
              />
            )}
          </div>
          {derived && (
            <p className="sb-note">{t("competitions.derivedDisclaimer")}</p>
          )}
          <Deducted rows={rows} />
        </TipArea>
        {club && (
          <SeasonPanel
            key={club.id}
            {...{ ...shared, all, zones, club, versus, stats, linkClub, close }}
            replays={projection?.model?.replays}
            compare={(id) => update({ versus: id })}
          />
        )}
      </div>
      {projection && JUDGED.has(competition?.id ?? competition) && (
        <p className="sb-note">
          <ToolLink
            to="/matchs/"
            text="link.record"
            tab="record"
            ligue={competition?.id ?? competition}
          />
        </p>
      )}
    </section>
  );
}

/** The clubs whose official total is short of their results, under the table that shows it. */
function Deducted({ rows }) {
  const { td } = useI18n();
  const short = rows.filter((r) => r.deducted > 0);
  if (!short.length) return null;
  const clubs = short.map(
    (r) =>
      `${clubLabel(r.name)} (${td(pluralKey("comp.hist.pointsDeducted", r.deducted), { count: r.deducted })})`,
  );
  return (
    <p className="sb-note">
      * {clubs.join(", ")}
      {short.some((r) => r.gap != null) && ` · ${td("league.gapDeducted")}`}
    </p>
  );
}

function Table({
  rows,
  all,
  zones,
  venue,
  last,
  sort,
  direction,
  onSort,
  lens: chosenLens,
  setLens,
  pick,
  club,
  versus,
  competition,
  season,
  awaiting,
}) {
  const { t, td, lang } = useI18n();
  const text = useMatchText();
  const body = useRef(null);
  const charted = all.some((r) => r.xpts != null);
  const hasOdds = all.some((r) => r.nextXpts != null);
  const hasPlaces = all.some((r) => r.places);
  // A column keeps its place, empty, while its read runs: added after, it pushed the whole table aside.
  // Meanwhile the chart shows the points, already known.
  const axis = pointsAxis(rows);
  const chartComing = awaiting.chart && !charted && axis;
  const hasXpts = chartComing || charted;
  const nextComing = awaiting.next && !all.some((r) => r.ahead.length);
  const placesComing = awaiting.final && !hasPlaces;
  const hasNext = nextComing || all.some((r) => r.ahead.length);
  const places = placesComing || hasPlaces;
  const classic = !hasXpts || (!hasNext && !places);
  const uneven = classic || new Set(rows.map((r) => r.played)).size > 1;
  const available = {
    rank: true,
    xpts: charted,
    gap: charted,
    next: hasOdds,
    final: hasPlaces,
  };
  const key = available[sort] ? sort : "rank";
  const ordered = sortBoard(rows, FIELD[key], direction);
  useRowMotion(body, ordered.map((r) => r.id).join());
  const official = venue === "all" && !last;
  const breaks = placeBreaks(zones);
  const lenses = [
    ["points", td("chart.points.points")],
    ...(hasNext ? [["next", t("calendar.upcoming")]] : []),
    ...(places ? [["final", td("league.finalPlace")]] : []),
  ];
  const wanted =
    chosenLens ?? (key === "next" || key === "final" ? key : "points");
  const lens = lenses.some(([id]) => id === wanted) ? wanted : "points";
  const head = (id, label, help, className) => (
    <th
      scope="col"
      className={"sb-num " + className}
      aria-sort={
        key === id
          ? direction === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
    >
      <button
        type="button"
        className="sb-order"
        data-order={id}
        data-tip={help}
        aria-label={help}
        onClick={() =>
          onSort({
            sort: id,
            direction: key === id && direction !== "asc" ? "asc" : "desc",
          })
        }
      >
        {label}
      </button>
    </th>
  );
  return (
    <>
      {lenses.length > 1 && (
        <div className="sb-lens">
          <Segments
            label={td("league.columns")}
            value={lens}
            items={lenses}
            onChange={setLens}
          />
        </div>
      )}
      <table
        className="league-table sb-table"
        aria-label={t("competitions.standingsRegionAria")}
        data-split={venue}
        data-last={last}
        data-lens={lens}
        data-xpts={hasXpts}
        data-next={hasNext}
        data-uneven={uneven}
        data-dense={all.length > 18}
      >
        <thead>
          <tr>
            <th scope="col" className="sb-club-col">
              {t("home.club")}
            </th>
            {uneven && (
              <th scope="col" className="sb-num sb-played">
                {t("competitions.colPlayed")}
              </th>
            )}
            {classic && (
              <>
                <th scope="col" className="sb-num sb-wdl">
                  {[
                    t("competitions.colWon"),
                    t("competitions.colDrawn"),
                    t("competitions.colLost"),
                  ].join("–")}
                </th>
                <th scope="col" className="sb-num sb-goals">
                  {t("competitions.colGF")}–{t("competitions.colGA")}
                </th>
                <th scope="col" className="sb-num sb-diff">
                  {t("competitions.colGD")}
                </th>
              </>
            )}
            {head(
              "rank",
              t("competitions.colPts"),
              td("chart.points.points"),
              "sb-pts",
            )}
            {hasXpts && (
              <>
                {head(
                  "xpts",
                  "xPts",
                  td("chart.points.expectedPoints"),
                  "sb-xp",
                )}
                <th scope="col" className="sb-duel">
                  <div className="sb-key">
                    <span>
                      <i />
                      {td("chart.points.points")}
                    </span>
                    <span>
                      <i data-mark="ring" />
                      {td("league.expected")}
                    </span>
                  </div>
                  <div className="sb-axis" aria-hidden="true">
                    {axis.ticks.map((tick) => (
                      <span key={tick} style={{ left: axis.at(tick) + "%" }}>
                        {tick}
                      </span>
                    ))}
                  </div>
                </th>
                {head(
                  "gap",
                  td("chart.points.gap"),
                  td("league.gapHelp"),
                  "sb-gap",
                )}
              </>
            )}
            <th scope="col" className="sb-form">
              {t("common.form")}
            </th>
            {hasNext && (
              <>
                <th scope="col" className="sb-next">
                  <div className="sb-key">
                    <b className="sb-wide">{td("league.nextWins")}</b>
                    <b className="sb-tight">{td("league.winShare")}</b>
                    <span>
                      <i data-mark="home" />
                      {td("match.homeShort")}
                    </span>
                    <span>
                      <i data-mark="away" />
                      {td("match.awayShort")}
                    </span>
                  </div>
                  <div className="sb-slots" aria-hidden="true">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span key={n}>+{n}</span>
                    ))}
                  </div>
                </th>
                {head(
                  "next",
                  "xPts +5",
                  td("league.nextPointsHelp"),
                  "sb-nextx",
                )}
              </>
            )}
            {places && (
              <>
                <th scope="col" className="sb-finish">
                  <div className="sb-key">
                    <b>{td("league.finalPlace")}</b>
                    <span>
                      <i data-mark="now" />
                      {td("league.today")}
                    </span>
                  </div>
                  <div className="sb-ranks" aria-hidden="true">
                    {all.map((r, i) => (
                      <span
                        key={r.id}
                        data-zone={zones[i] || undefined}
                        data-break={breaks.has(i) || undefined}
                        data-shown={
                          i === 0 ||
                          i === all.length - 1 ||
                          breaks.has(i + 1) ||
                          (i === 9 && !breaks.has(9) && !breaks.has(11)) ||
                          undefined
                        }
                      >
                        {i + 1}
                      </span>
                    ))}
                  </div>
                </th>
                {head(
                  "final",
                  td("league.projShort"),
                  td("comp.proj.projectedPtsTitle"),
                  "sb-proj",
                )}
              </>
            )}
          </tr>
        </thead>
        <tbody ref={body}>
          {ordered.map((r) => {
            const now = all.findIndex((c) => c.id === r.id);
            const zone = official ? zones[r.rank - 1] : null;
            const name = clubLabel(r.name);
            return (
              <tr
                key={r.id || r.name}
                data-id={r.id}
                data-selected={r.id === club}
                data-versus={r.id === versus}
                onClick={(e) => {
                  if (!e.target.closest("a"))
                    pick(r.id, e.currentTarget.querySelector(".sb-pick"));
                }}
              >
                <th scope="row" className="sb-club-col">
                  <div className="sb-club">
                    <span
                      className="sb-rank"
                      data-zone={zone || undefined}
                      data-tip={zone ? zoneLabel(zone, t) : undefined}
                    >
                      {r.rank}
                    </span>
                    <Crest club={r} afterCode />
                    <button
                      type="button"
                      className="sb-pick"
                      aria-pressed={r.id === club}
                      title={r.name}
                    >
                      <span>{name}</span>
                    </button>
                  </div>
                </th>
                {uneven && <td className="sb-num sb-played">{r.played}</td>}
                {classic && (
                  <>
                    <td className="sb-num sb-wdl">
                      {r.wins}–{r.draws}–{r.losses}
                    </td>
                    <td className="sb-num sb-goals">
                      {r.goalsFor}–{r.goalsAgainst}
                    </td>
                    <td className="sb-num sb-diff">
                      {signed(r.difference, 0)}
                    </td>
                  </>
                )}
                <td className="sb-num sb-pts">
                  <span className="sb-points">
                    {r.points}
                    {r.deducted > 0 && <sup aria-hidden="true">*</sup>}
                  </span>
                </td>
                {hasXpts && (
                  <>
                    <td className="sb-num sb-xp sb-soft">
                      {!chartComing && fmt(r.xpts)}
                    </td>
                    <td
                      className="sb-duel"
                      data-tip={
                        chartComing
                          ? undefined
                          : `${name}\n${r.earned} ${td("chart.points.points").toLowerCase()} · ${fmt(r.xpts)} xPts`
                      }
                    >
                      <div className="sb-plot" aria-hidden="true">
                        {axis.ticks.map((tick) => (
                          <u key={tick} style={{ left: axis.at(tick) + "%" }} />
                        ))}
                        {r.xpts != null && (
                          <>
                            <em
                              className={tone(r.gap)}
                              style={{
                                left: axis.at(Math.min(r.earned, r.xpts)) + "%",
                                width:
                                  Math.abs(
                                    axis.at(r.earned) - axis.at(r.xpts),
                                  ) + "%",
                              }}
                            />
                            <s style={{ left: axis.at(r.xpts) + "%" }} />
                          </>
                        )}
                        <b style={{ left: axis.at(r.earned) + "%" }} />
                      </div>
                    </td>
                    <td className="sb-num sb-gap">
                      <span className={tone(r.gap)}>
                        {!chartComing && signed(r.gap)}
                      </span>
                    </td>
                  </>
                )}
                <td className="sb-form">
                  <div className="sb-dots">
                    {r.log.slice(-5).map((m) => (
                      <span
                        key={m.id}
                        data-points={m.points}
                        data-tip={`${m.gf}–${m.ga} · ${clubLabel(m.opponent.name)} ${text.venue(m)}\n${text.day(m)}`}
                      >
                        {localizeResultLetter(
                          m.points === 3 ? "V" : m.points ? "N" : "D",
                          lang,
                        )}
                      </span>
                    ))}
                  </div>
                </td>
                {hasNext && (
                  <>
                    <td className="sb-next">
                      <div className="sb-chips">
                        {r.ahead.map((m) => (
                          <FixtureChip
                            key={m.id}
                            match={m}
                            {...{ competition, season }}
                          />
                        ))}
                      </div>
                    </td>
                    <td className="sb-num sb-nextx sb-soft">
                      {!nextComing && fmt(r.nextXpts)}
                    </td>
                  </>
                )}
                {places && (
                  <>
                    <td className="sb-finish">
                      {r.places ? (
                        <>
                          <div className="sb-strip" aria-hidden="true">
                            {r.places.map((p, i) => (
                              <i
                                key={i}
                                data-now={i === now || undefined}
                                data-break={breaks.has(i) || undefined}
                                style={{
                                  "--p": Math.min(100, p * 430).toFixed(1),
                                }}
                                data-tip={[
                                  `${name} · ${formatOrdinal(i + 1, lang)} · ${percent(p)}`,
                                  zones[i] && zoneLabel(zones[i], t),
                                ]
                                  .filter(Boolean)
                                  .join("\n")}
                              />
                            ))}
                          </div>
                          <span className="sr-only">
                            {r.places
                              .map((p, i) =>
                                p >= 0.01
                                  ? `${formatOrdinal(i + 1, lang)} ${percent(p, 0)}`
                                  : "",
                              )
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        </>
                      ) : (
                        !placesComing && "–"
                      )}
                    </td>
                    <td className="sb-num sb-proj">
                      <span className="sb-points">
                        {!placesComing && fmt(r.projectedPoints)}
                      </span>
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
