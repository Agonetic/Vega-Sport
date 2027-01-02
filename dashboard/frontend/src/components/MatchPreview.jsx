"use client";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTabParam } from "../hooks/useTabParam.js";
import useBoxWidth from "../hooks/useBoxWidth.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import {
  Card,
  ClubCrest,
  Grade,
  Missing,
  PlayerAvatar,
  Segments,
  Skeleton,
} from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { useMatchContext } from "./MatchContext.jsx";
import { AbsenceGlyph, useUpcomingAbsences } from "./Absences.jsx";
import { absenceKind } from "../services/team-absences.js";
import { absenceReason } from "../services/absence-reasons.js";
const PreviewAnalysis = React.lazy(() => import("./PreviewAnalysis.jsx"));
const TrackRecord = React.lazy(() => import("./TrackRecord.jsx"));
const Bench = React.lazy(() => import("./tools/Bench.jsx"));
import MatchOdds from "./MatchOdds.jsx";
import OppositionCard from "./OppositionCard.jsx";
import MatchupTactique from "./MatchupTactique.jsx";
import PlanGate, { LockMark } from "./PlanGate.jsx";
import MatchKeyPlayers from "./MatchKeyPlayers.jsx";
import { SimilarSidesCard, StyleAndFaceCard } from "./MatchStyleSection.jsx";
import {
  matchForecastReading,
  projectionRows,
  share,
  shareTriplet,
  hasBench,
  useMatchForecast,
  useMatchWinProbability,
  useSeasonProjection,
} from "../services/forecasts.js";
import {
  previousMeetings,
  clubMetric,
  clubSummary,
} from "../services/club-analysis.js";
import {
  formMatches,
  formMeans,
  gridReading,
  inForm,
  profileCount,
  tableRow,
  tableSlices,
  useCompetitionTable,
} from "../services/match-preview.js";
import {
  expectedRanks,
  keyPlayerRows,
  lastSixSummary,
  topAbsentStars,
  useMatchPreviewInsights,
  verdictSummary,
} from "../services/match-preview-insights.js";
import {
  loadVerdictFeedback,
  saveVerdictFeedback,
} from "../services/match-alerts.js";
import { isNumber, number } from "../services/format.js";
import { winner } from "../services/head-to-head.js";
import { matchGrade10 } from "../services/grades.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import {
  formatShortDate,
  localizeAbsenceDate,
  localizeAbsenceReason,
  localizeElevenWords,
  localizeMatchDate,
  localizeResultLetter,
  localizeResultWord,
  useVisitorTimeZone,
} from "../i18n/details-client.js";
import s from "./MatchPreview.module.css";
import k from "./MatchTabs.module.css";

const probability = (value) => (value === 0 ? "0 %" : share(value));
const decimals = (value, digits = 2) =>
  isNumber(value) ? number(value, digits) : "—";
const playerHref = (f, id, season) =>
  f.href("/joueurs/", { id, season: season || "", league: "", q: "" });

function shortTeamName(name) {
  const clean = clubLabel(name).trim();
  return clean.length <= 16 ? clean : clean.slice(0, 15) + "…";
}

/** The two clubs' season before the kick-off, read once for the strip and the tab. */
function useClubs(match) {
  const { value, loading, error, retry } = useMatchContext(match);
  return useMemo(() => {
    if (!value) return { loading, error, retry, value: null };
    const home = clubSummary(value.data, match.home.id, { before: match }),
      away = clubSummary(value.data, match.away.id, { before: match });
    return { loading: false, value, home, away };
  }, [value, loading, error, retry, match]);
}

function Pills({ club }) {
  const { t, lang } = useI18n();
  const last = (club?.forms || []).slice(0, 5).reverse();
  return (
    <span className={s.pills}>
      {last.map((form) => (
        <i
          key={form.match.id}
          className={s.pill}
          data-result={form.result}
          title={`${localizeResultWord(form.result, t)} ${form.scoreFor}–${form.scoreAgainst}`}
        >
          {localizeResultLetter(form.result, lang)}
        </i>
      ))}
    </span>
  );
}

function forecastReading(match, answer, t) {
  return matchForecastReading(
    answer,
    match.home?.name || t("filters.venue.home"),
    match.away?.name || t("filters.venue.away"),
  );
}

/** The scoreboard's strip (§ 81.2): kept untouched per user decision. */
export function PreviewStrip({ match }) {
  const { t, td } = useI18n();
  const forecast = forecastReading(
    match,
    useMatchForecast(match.id),
    t,
  )?.forecast;
  const clubs = useClubs(match);
  const tiles = [];
  const pair = (home, away) => (
    <strong>
      <b className={k.homeText}>{home}</b>
      <i>–</i>
      <b className={k.awayText}>{away}</b>
    </strong>
  );
  if (forecast) {
    const chances = shareTriplet(forecast.home, forecast.draw, forecast.away);
    tiles.push([td("match.preview.win"), pair(chances.home, chances.away)]);
    // The goals and the exact score are the plan's half of the forecast (public-half.js).
    if (forecast.score)
      tiles.push(
        [
          td("match.preview.expectedGoals"),
          pair(decimals(forecast.homeGoals), decimals(forecast.awayGoals)),
        ],
        [
          td("match.preview.mostLikelyScore"),
          <strong key="score">
            <b>{forecast.score[0]}</b>
            <i>–</i>
            <b>{forecast.score[1]}</b>
          </strong>,
        ],
      );
  }
  if (clubs.home && (clubs.home.matches || clubs.away.matches)) {
    const xg = (club) => clubMetric(club, "xgFor").value;
    if (isNumber(xg(clubs.home)) || isNumber(xg(clubs.away)))
      tiles.push([
        td("match.preview.xgPerMatchSeason"),
        pair(decimals(xg(clubs.home)), decimals(xg(clubs.away))),
      ]);
    tiles.push([
      td("match.preview.last5Matches"),
      <strong key="form" className={s.stripPills}>
        <Pills club={clubs.home} />
        <Pills club={clubs.away} />
      </strong>,
    ]);
  }
  if (!tiles.length) return null;
  return (
    <div
      className={`match-kpis ${s.strip}`}
      data-upcoming=""
      style={{ "--tiles": tiles.length }}
    >
      {tiles.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          {value}
        </div>
      ))}
    </div>
  );
}

function greatAbsent(clubs, absents, t, td, locale) {
  const [best] = topAbsentStars(clubs, absents, 1);
  if (!best) return null;
  const { profile, absence } = best;
  const goals = profileCount(profile, "goals"),
    assists = profileCount(profile, "assists");
  const back = absence.expectedReturn
    ? td("match.preview.returnDate", {
        date: formatShortDate(absence.expectedReturn, locale),
      })
    : absence.kind === "suspension"
      ? td("match.preview.suspended")
      : td("match.preview.returnUnknown");
  return {
    side: best.side,
    player: {
      id: absence.player.id,
      name: absence.player.name,
      imageUrl: absence.player.imageUrl || profile.imageUrl,
    },
    sub: [assists > 0 && `${assists} ${t("report.assistsShort")}`, back]
      .filter(Boolean)
      .join(" · "),
    figure:
      goals > 0 ? (
        t(pluralKey("common.goal", goals), { count: goals })
      ) : isNumber(profile.score) ? (
        <Grade value={profile.score} title={t("players.scoreTitle")} />
      ) : (
        number(matchGrade10(profile.grade), 1)
      ),
  };
}

function ModelVerdictCard({ match, answer, reading, clubs, absents, onBench }) {
  const { t, td } = useI18n();

  const [vote, setVote] = useState(null);

  useEffect(() => {
    setVote(loadVerdictFeedback(match.id));
  }, [match.id]);

  const f = reading.forecast;
  const grid = gridReading(f.grid);
  const home = match.home.name,
    away = match.away.name;
  const summary = useMemo(
    () => verdictSummary(reading, home, away, clubs, absents),
    [reading, home, away, clubs, absents],
  );
  const chances = shareTriplet(f.home, f.draw, f.away);
  const parts = [
    [clubLabel(home), f.home, "home"],
    [t("filters.result.draw"), f.draw, "draw"],
    [clubLabel(away), f.away, "away"],
  ];
  const columns = {
    gridTemplateColumns: parts
      .map(([, v]) => `minmax(var(--forecast-min), ${100 * v}fr)`)
      .join(" "),
  };
  const read = [
    [td("match.preview.teamStrength"), true],
    ...(answer.form ? [[td("match.preview.last10Xg"), true]] : []),
    reading.lineups
      ? [td("match.preview.confirmedLineups"), true]
      : [td("match.preview.probableEleven"), Boolean(reading.probable)],
    // An eleven, probable or confirmed, leaves the absent players out: they count through it.
    ...(reading.lineups || reading.probable
      ? []
      : [[td("match.absents"), false]]),
  ];

  const handleVote = (next) => {
    const saved = saveVerdictFeedback(match.id, vote === next ? null : next);
    setVote(saved);
  };

  const headline = summary
    ? td(`match.preview.verdictHeadline.${summary.verdictKey}`, {
        team: summary.favName,
        home,
        away,
      })
    : null;
  const missingNames = summary?.missingStars?.map((p) => p.name).join(", ");

  return (
    <Card
      title={td("match.preview.verdictTitle")}
      className={s.model}
      data-preview="model"
      action={
        <div className={s.verdictActions}>
          {summary && (
            <span className={s.confBadge} data-level={summary.confidence}>
              <i className={s.confBars} aria-hidden="true">
                <b />
                <b />
                <b />
              </i>
              {td(`match.preview.confidence.${summary.confidence}`)}
            </span>
          )}
        </div>
      }
    >
      {headline && <p className={s.verdictHeadline}>{headline}</p>}

      <div className={s.view}>
        <ul className={`match-forecast-shares ${s.shares}`} style={columns}>
          {parts.map(([name, , side]) => (
            <li key={side} data-side={side}>
              <strong>{chances[side]}</strong>
              <span>{name}</span>
            </li>
          ))}
        </ul>
        <div
          className={`match-forecast-bar ${s.bar}`}
          style={{ ...columns, "--forecast-min": "0px" }}
          role="img"
          aria-label={parts
            .map(([n, , side]) => `${n} ${chances[side]}`)
            .join(", ")}
        >
          {parts.map(([name, , side]) => (
            <span key={side} data-side={side} title={name} />
          ))}
        </div>
      </div>
      <dl className={s.keyFigures} data-model-figures="">
        {f.score && (
          <>
            <div>
              <dt>{td("match.preview.mostLikelyScore")}</dt>
              <dd>
                {f.score[0]} – {f.score[1]}{" "}
                {grid &&
                  f.score[0] < grid.last &&
                  f.score[1] < grid.last &&
                  isNumber(f.grid[f.score[0]]?.[f.score[1]]) && (
                    <small>{probability(f.grid[f.score[0]][f.score[1]])}</small>
                  )}
              </dd>
            </div>
            <div>
              <dt>{td("match.preview.projectedXgTitle")}</dt>
              <dd>
                <b className={k.homeText}>{decimals(f.homeGoals)}</b> –{" "}
                <b className={k.awayText}>{decimals(f.awayGoals)}</b>
              </dd>
            </div>
          </>
        )}
        {grid && (
          <>
            <div>
              <dt>{td("match.preview.over25")}</dt>
              <dd>{probability(grid.over)}</dd>
            </div>
            <div>
              <dt>{td("match.preview.bothScore")}</dt>
              <dd>{probability(grid.both)}</dd>
            </div>
          </>
        )}
        <React.Suspense fallback={null}>
          <TrackRecord match={match} forecast={f} onBench={onBench} />
        </React.Suspense>
      </dl>

      {reading.elevens.length > 0 && (
        <ul className="match-forecast-elevens">
          {reading.elevens.map((eleven) => (
            <li key={eleven.side} data-side={eleven.side}>
              <span>
                <i aria-hidden="true" />
                {td("match.preview.elevenOf", { team: eleven.name })}
              </span>
              <span data-tone={eleven.tone}>
                {localizeElevenWords(eleven.words, td)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {reading.without && (
        <table className="match-forecast-compare">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">
                  {td("match.preview.forecastSr")}
                </span>
              </th>
              <th scope="col">{home}</th>
              <th scope="col">{t("filters.result.draw")}</th>
              <th scope="col">{away}</th>
            </tr>
          </thead>
          <tbody>
            {[
              [td("match.preview.withLineups"), f],
              [td("match.preview.withoutLineups"), reading.without],
            ].map(([label, values]) => {
              const displayed = shareTriplet(
                values.home,
                values.draw,
                values.away,
              );
              return (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{displayed.home}</td>
                  <td>{displayed.draw}</td>
                  <td>{displayed.away}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <div className={s.caveat}>
        <div className={s.read} data-model-read="">
          <small>{td("match.preview.readByModel")}</small>
          {read.map(([label, ok]) => (
            <span
              key={label}
              className={s.chip}
              data-read=""
              data-ok={ok ? "" : undefined}
            >
              {label}
            </span>
          ))}
        </div>
        {!reading.lineups && missingNames && (
          <p className={s.missingCallout}>
            {td(
              pluralKey(
                reading.probable
                  ? "match.preview.caveatMissingCounted"
                  : "match.preview.caveatMissingStar",
                summary.missingStars.length,
              ),
              { names: missingNames },
            )}
          </p>
        )}
        <div className={s.caveatBottom}>
          {summary?.sampleMatches > 0 && (
            <span className={s.sampleNote}>
              {td("match.preview.sampleMatches", {
                count: summary.sampleMatches,
              })}
            </span>
          )}
          <div className={s.feedback}>
            <span>{td("match.preview.usefulPrompt")}</span>
            {[
              ["up", td("match.preview.usefulYes"), "👍"],
              ["down", td("match.preview.usefulNo"), "👎"],
            ].map(([value, label, symbol]) => (
              <button
                type="button"
                key={value}
                aria-pressed={vote === value}
                aria-label={label}
                onClick={() => handleVote(value)}
              >
                {symbol}
              </button>
            ))}
            {vote && (
              <em className={s.thanks}>{td("match.preview.usefulThanks")}</em>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

function useSpotlights(match, clubs, absents, playerRows) {
  const { t, td, locale } = useI18n();
  const spotlights = [];
  if (clubs.value) {
    for (const side of ["home", "away"]) {
      const squad = playerRows.filter((p) => p.side === side);
      const formPlayer = inForm(
        clubs.value.data,
        clubs[side],
        new Set(squad.map((p) => p.id)),
      );
      if (formPlayer) {
        spotlights.push({
          key: side,
          side,
          eyebrow: td("match.preview.inForm", {
            team: shortTeamName(match[side].name),
          }),
          player: formPlayer,
          sub: t(pluralKey("common.match", formPlayer.matches), {
            count: formPlayer.matches,
          }),
          figure: number(matchGrade10(formPlayer.grade), 1),
        });
      } else {
        const p = squad.find((p) => p.rank === 1);
        if (p) {
          spotlights.push({
            key: side,
            side,
            eyebrow: td("match.preview.topClubPlayer", {
              team: shortTeamName(match[side].name),
            }),
            player: p,
            sub: `${number(p.minutes)}′`,
            figure: <Grade value={p.score} title={t("players.scoreTitle")} />,
          });
        }
      }
    }
  }
  const missing = greatAbsent(clubs, absents, t, td, locale);
  if (missing) {
    spotlights.push({
      ...missing,
      key: "absent",
      eyebrow: td("match.preview.bigAbsent"),
    });
  }

  return spotlights;
}

function Spotlights({ spotlights, season }) {
  const f = useFootballData();
  const { td } = useI18n();
  return (
    <Card title={td("match.preview.keyDynamics")} data-preview-heroes="">
      <div className={s.spots}>
        {spotlights.map((sp) => (
          <Link
            key={sp.key}
            className={s.spot}
            style={{ "--c": `var(--${sp.side})` }}
            href={playerHref(f, sp.player.id, season)}
            prefetch={false}
          >
            <small>{sp.eyebrow}</small>
            <span className={s.spotWho} data-hero-line="">
              <PlayerAvatar player={sp.player} size={32} />
              <span>
                <b>{sp.player.name}</b>
                <em>{sp.sub}</em>
              </span>
            </span>
            <strong className={s.spotFig}>{sp.figure}</strong>
          </Link>
        ))}
      </div>
    </Card>
  );
}

function ForecastDistribution({ match, forecast }) {
  const { td } = useI18n();
  const [view, setView] = useState("score");
  const grid = gridReading(forecast.grid);
  if (!grid) return null;
  return (
    <Card
      data-preview="scores"
      title={td(
        view === "score"
          ? "match.preview.exactScoreTab"
          : "match.preview.goalsTab",
      )}
      action={
        <Segments
          label={td("match.preview.viewAria")}
          value={view}
          onChange={setView}
          items={[
            ["score", td("match.preview.exactScoreTab")],
            ["goals", td("match.preview.goalsTab")],
          ]}
        />
      }
    >
      {view === "score" ? (
        <ScoreGrid match={match} grid={forecast.grid} reading={grid} />
      ) : (
        <GoalsView match={match} f={forecast} reading={grid} />
      )}
      {view === "score" && (
        <div className={s.axisKey}>
          <span className={k.homeText}>{shortTeamName(match.home.name)} ↓</span>
          <span className={k.awayText}>{shortTeamName(match.away.name)} →</span>
        </div>
      )}
      {isNumber(forecast.homeGoals) && isNumber(forecast.awayGoals) && (
        <>
          <div className={s.xgLine}>
            <b className={k.homeText}>{decimals(forecast.homeGoals)}</b>
            {td("match.preview.projectedXgTitle")}
            <b className={k.awayText}>{decimals(forecast.awayGoals)}</b>
          </div>
          <div className={s.xgSplit}>
            <span
              style={{ flex: forecast.homeGoals, background: "var(--home)" }}
            />
            <span
              style={{ flex: forecast.awayGoals, background: "var(--away)" }}
            />
          </div>
        </>
      )}
    </Card>
  );
}

function ScoreGrid({ match, grid, reading }) {
  const { td } = useI18n();
  const top = reading.top || 1;
  const label = (n) => (n === reading.last ? `${n}+` : String(n));
  return (
    <div
      className={s.grid}
      role="table"
      aria-label={td("match.preview.scoreGridAria")}
    >
      <div role="row">
        <span
          className={s.corner}
          role="cell"
          title={td("match.preview.scoreGridCorner", {
            home: match.home.name,
            away: match.away.name,
          })}
        >
          <ClubCrest club={match.away} size={16} label />
          <ClubCrest club={match.home} size={16} label />
        </span>
        {grid[0].map((_, j) => (
          <span
            key={j}
            className={`${s.axis} ${k.awayText}`}
            role="columnheader"
            aria-label={`${match.away.name} ${label(j)}`}
          >
            {label(j)}
          </span>
        ))}
      </div>
      {grid.map((row, i) => (
        <div role="row" key={i}>
          <span
            className={`${s.axis} ${k.homeText}`}
            role="rowheader"
            aria-label={`${match.home.name} ${label(i)}`}
          >
            {label(i)}
          </span>
          {row.map((v, j) => (
            <span
              key={j}
              className={s.cell}
              role="cell"
              data-score-cell={`${i}–${j}`}
              data-side={i > j ? "home" : i < j ? "away" : "draw"}
              data-likely={
                reading.likely[0] === i && reading.likely[1] === j
                  ? ""
                  : undefined
              }
              style={{ "--a": (v / top).toFixed(3) }}
              title={`${match.home.name} ${label(i)} – ${label(j)} ${match.away.name} : ${probability(v)}`}
            >
              {v >= 0.005 ? Math.round(v * 100) : v > 0 ? "<1" : "0"}
              <small>%</small>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function GoalsView({ match, f, reading }) {
  const { td } = useI18n();
  const sides = [
    ["home", reading.home, f.homeGoals],
    ["away", reading.away, f.awayGoals],
  ];
  return (
    <div className={s.goals} data-goals-view="">
      {sides.map(([side, shares, expected]) => {
        const top = Math.max(...shares) || 1;
        return (
          <div key={side} className={s.goalSide} data-side={side}>
            <h3>
              <ClubCrest club={match[side]} size={20} />
              <span className={s.goalName}>{match[side].name}</span>
              <span className={s.expected}>
                {td("match.preview.expectedShort", {
                  value: decimals(expected),
                })}
              </span>
            </h3>
            <div className={s.goalCols}>
              {shares.map((v, n) => (
                <div key={n} data-goals={n}>
                  <b style={{ height: `${(100 * v) / top}%` }} />
                  <em>{probability(v)}</em>
                  <small>{n === shares.length - 1 ? `${n}+` : n}</small>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FormChart({ matches, max, locale }) {
  const { td, t } = useI18n();
  const timeZone = useVisitorTimeZone();
  const [index, focus] = useState(null);
  const hasXg = matches.some((m) => isNumber(m.xgFor) || isNumber(m.xgAgainst));
  // The last match whose xG is known, so that the chart opens on values.
  const last = matches.findLastIndex((m) => isNumber(m.xgFor));
  const i =
    index != null && matches[index]
      ? index
      : last < 0
        ? matches.length - 1
        : last;
  const active = matches[i];
  const [container, width] = useBoxWidth(500);
  const x = (n) => ((n + 0.5) * width) / matches.length;
  const y = (value) => 148 - (140 * value) / max;
  const points = matches.reduce(
    (v, m) =>
      v +
      (m.scoreFor > m.scoreAgainst ? 3 : m.scoreFor === m.scoreAgainst ? 1 : 0),
    0,
  );
  return (
    <div data-form-row="" className={s.formChart} ref={container}>
      {hasXg ? (
        <svg
          viewBox={`0 -8 ${width} 162`}
          aria-hidden="true"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            focus(
              Math.floor(
                ((event.clientX - box.left) * matches.length) / box.width,
              ),
            );
          }}
        >
          <rect
            x={x(i) - width / 2 / matches.length}
            width={width / matches.length}
            y={7}
            height={141}
            fill="var(--veil)"
          />
          {Array.from({ length: max + 1 }, (_, n) => (
            <g key={n}>
              <path d={"M0 " + y(n) + "h" + width} stroke="var(--grid)" />
              <text x="1" y={y(n) - 3} fontSize={11} fill="var(--muted)">
                {n}
              </text>
            </g>
          ))}
          {["xgAgainst", "xgFor"].map((key) => (
            <g
              key={key}
              fill={key === "xgFor" ? "var(--c)" : "var(--chart-other)"}
              stroke={key === "xgFor" ? "var(--c)" : "var(--chart-other)"}
              strokeWidth="2"
            >
              {matches.map(
                (m, n) =>
                  isNumber(m[key]) && (
                    <g key={m.match.id}>
                      {isNumber(matches[n - 1]?.[key]) && (
                        <line
                          x1={x(n - 1)}
                          x2={x(n)}
                          y1={y(matches[n - 1][key])}
                          y2={y(m[key])}
                        />
                      )}
                      <circle
                        cx={x(n)}
                        cy={y(m[key])}
                        r={i === n ? 4 : 2.5}
                        stroke="var(--bg)"
                        strokeWidth={0.85}
                      />
                    </g>
                  ),
              )}
            </g>
          ))}
        </svg>
      ) : (
        <p className={s.none}>{td("chart.xgMissing")}</p>
      )}
      <div className={s.formTargets}>
        {matches.map((m, n) => (
          <button
            type="button"
            key={m.match.id}
            aria-pressed={i === n}
            data-form-match=""
            onMouseEnter={() => focus(n)}
            onClick={() => focus(n)}
            onFocus={() => focus(n)}
            aria-label={
              localizeMatchDate(m.match, locale, timeZone) +
              " · " +
              m.opponent.name +
              " · " +
              m.scoreFor +
              " – " +
              m.scoreAgainst
            }
          >
            <ClubCrest club={m.opponent} size={16} />
            <span>
              {m.scoreFor}–{m.scoreAgainst}
            </span>
          </button>
        ))}
      </div>
      <div className={s.formRead}>
        <span>
          {localizeMatchDate(active.match, locale, timeZone)} ·{" "}
          {shortTeamName(active.opponent.name)} (
          {td(active.side === "home" ? "match.homeShort" : "match.awayShort")})
        </span>
        <b>
          {active.scoreFor} – {active.scoreAgainst}
        </b>
      </div>
      <div className={s.formRead}>
        <span>
          {t("report.xgForCol")} <b>{decimals(active.xgFor)}</b>
        </span>
        <span>
          {t("report.xgAgainstCol")} <b>{decimals(active.xgAgainst)}</b>
        </span>
        <span>
          {t("competitions.colPts")}{" "}
          <b>
            {points} / {matches.length * 3}
          </b>
        </span>
      </div>
    </div>
  );
}

function FormCard({ match, clubs, congestion = [] }) {
  const { t, td, locale } = useI18n();
  const [count, setCount] = useState(10);
  const rows = ["home", "away"].map((side) => ({
    side,
    club: clubs[side],
    matches: formMatches(clubs[side], count).reverse(),
    last6: lastSixSummary(clubs[side]),
  }));
  const scale = Math.max(
    1.5,
    ...rows.flatMap((r) =>
      r.matches.flatMap((m) => [m.xgFor, m.xgAgainst]).filter(isNumber),
    ),
  );
  return (
    <Card
      title={td("match.formBefore")}
      className={s.form}
      data-preview="form"
      action={
        <span className={s.legend}>
          <Segments
            label={td("match.formBefore")}
            value={count}
            items={[
              [10, "10"],
              [5, "5"],
            ]}
            onChange={setCount}
          />
          <i data-up="" />
          {t("report.xgForCol")}
          <i data-down="" />
          {t("report.xgAgainstCol")}
        </span>
      }
    >
      <div className={s.formPair}>
        {rows.map(({ side, matches, last6 }) => {
          const means = formMeans(matches);
          return (
            <section
              key={side}
              className={s.formRow}
              style={{ "--c": `var(--${side})` }}
            >
              <header>
                <ClubCrest club={match[side]} size={20} />
                <b>{match[side].name}</b>
                {matches.length > 0 && (
                  <span className={s.formMeans}>
                    <em>xG</em> {decimals(means.xgFor)} ·{" "}
                    {decimals(means.xgAgainst)} <em>{t("home.goals")}</em>{" "}
                    {decimals(means.goalsFor)} · {decimals(means.goalsAgainst)}
                  </span>
                )}
                {last6 && isNumber(last6.delta) && (
                  <span
                    className={s.clinicalBadge}
                    data-tone={last6.delta >= 0 ? "good" : "bad"}
                    title={td("match.preview.last6Tooltip", last6)}
                  >
                    {td("match.preview.last6Short", {
                      ...last6,
                      xg: number(last6.xg, 1),
                    })}{" "}
                    <b>
                      {last6.delta > 0 ? "+" : last6.delta < 0 ? "−" : "±"}
                      {number(Math.abs(last6.delta), 1)}
                    </b>
                  </span>
                )}
              </header>
              {matches.length ? (
                <FormChart
                  key={count}
                  matches={matches}
                  max={Math.ceil(scale)}
                  locale={locale}
                />
              ) : (
                <p className={s.none}>{td("match.preview.noMatchCollected")}</p>
              )}
            </section>
          );
        })}
      </div>
      {congestion.length > 0 && (
        <footer className={s.congestion}>
          <span className={s.congLabel}>
            {td("match.preview.congestionLabel")}
          </span>
          {congestion.map((ev, idx) => (
            <span
              key={`${ev.side}:${ev.relation}:${idx}`}
              className={s.congChip}
            >
              <ClubCrest club={match[ev.side]} size={16} />
              <em>
                {td(
                  ev.relation === "before"
                    ? "match.preview.daysBefore"
                    : "match.preview.daysAfter",
                  {
                    days: ev.daysOffset,
                  },
                )}
              </em>
              <span>
                {[ev.competition, ev.opponent && clubLabel(ev.opponent)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          ))}
        </footer>
      )}
    </Card>
  );
}

function CompactAbsencesCard({ match, absents }) {
  const f = useFootballData();
  const { td, lang, locale } = useI18n();
  const sides = [
    { key: "home", ...absents.home },
    { key: "away", ...absents.away },
  ];

  return (
    <Card title={td("match.absents")} data-preview="absents">
      <div className={s.absentsBody}>
        {sides.map(({ key, team, state, view }) => {
          const rows = view?.rows || [];
          const countText =
            state.loading && !state.value
              ? "…"
              : !view
                ? td("absence.notSpecifiedLower")
                : String(view.byPlayer.size);
          return (
            <section
              key={key}
              className={s.absentGroup}
              style={{ "--c": `var(--${key})` }}
            >
              <header>
                <ClubCrest club={team} size={20} />
                <b>{team?.name}</b>
                <span className={s.countPill}>{countText}</span>
              </header>
              {rows.length > 0 ? (
                <ul className={s.absentList}>
                  {rows.map((a) => {
                    const kind = absenceKind(a);
                    const reason =
                      localizeAbsenceReason(a, td, lang, absenceReason(a)) ||
                      absenceReason(a);
                    const missed =
                      a.matchesMissed > 0
                        ? td(
                            pluralKey("absence.matchesMissed", a.matchesMissed),
                            { count: a.matchesMissed },
                          )
                        : null;
                    const retPrimary =
                      kind === "suspension"
                        ? a.matchesRemaining
                          ? td(
                              pluralKey(
                                "absence.matchesCount",
                                a.matchesRemaining,
                              ),
                              { count: a.matchesRemaining },
                            )
                          : td("match.preview.suspended")
                        : a.expectedReturn
                          ? localizeAbsenceDate(
                              a.expectedReturn,
                              view.asOf,
                              locale,
                            )
                          : td("absence.unknown");
                    return (
                      <li key={a.key} className={s.absentItem} data-kind={kind}>
                        <Link
                          className={s.absentLink}
                          href={f.href("/joueurs/", { id: a.player.id, q: "" })}
                          prefetch={false}
                        >
                          <PlayerAvatar player={a.player} size={28} />
                          <span className={s.absentWho}>
                            <b>{a.player.name}</b>
                            <small>
                              <AbsenceGlyph kind={kind} />
                              {[reason, missed].filter(Boolean).join(" · ")}
                            </small>
                          </span>
                        </Link>
                        <span className={s.absentRet}>
                          <b>{retPrimary}</b>
                          <small>{td("absence.colReturn")}</small>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={s.none}>
                  {state.loading
                    ? "…"
                    : view
                      ? td("match.noAbsent")
                      : td("match.notSpecifiedPlural")}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </Card>
  );
}

function StakesCard({ match, row, xpos }) {
  const { t, td, lang } = useI18n();
  const ids = [match.home.id, match.away.id];
  const projection = useSeasonProjection(match.leagueId, match.season);
  const slices = tableSlices(row.table.rows, ids);
  const league =
    projection && (!projection.format || projection.format === "league");
  const projected = league
    ? new Map(projectionRows(projection).map((r) => [r.id, r]))
    : new Map();
  const places = league
    ? new Map((projection.teams || []).map((t) => [t.id, t.places || []]))
    : new Map();
  const sideOf = (id) =>
    id === match.home.id ? "home" : id === match.away.id ? "away" : null;
  const ord = (n) => formatOrdinal(n, lang) || "—";
  const ranked = expectedRanks(xpos, row.table.rows.length);
  const xposByTeam = ranked?.byTeam || {};
  const hasXposCol = Object.keys(xposByTeam).length > 0;
  const dumbbellSides = ["home", "away"]
    .map((side) =>
      ranked?.[side] ? { side, team: match[side], ...ranked[side] } : null,
    )
    .filter(Boolean);

  return (
    <Card title={td("match.preview.stakesTitle")} data-preview="stakes">
      <div
        className={s.stakesBody}
        data-projection={projected.size ? "" : undefined}
      >
        <div className={s.sliceColumn}>
          <table className={s.slice}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">{t("ranking.club")}</th>
                <th scope="col">{t("competitions.colPlayed")}</th>
                <th scope="col">{t("competitions.colGD")}</th>
                <th scope="col">{t("competitions.colPts")}</th>
                {hasXposCol && (
                  <th scope="col" title={td("match.preview.xposTooltip")}>
                    xPos
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {slices.map((rows, n) => (
                <React.Fragment key={n}>
                  {n > 0 && (
                    <tr className={s.gap} aria-hidden="true">
                      <td colSpan={hasXposCol ? 6 : 5}>⋯</td>
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      data-side={sideOf(r.id) || undefined}
                      style={
                        sideOf(r.id)
                          ? { "--c": `var(--${sideOf(r.id)})` }
                          : undefined
                      }
                    >
                      <td>{r.position}</td>
                      <td>
                        <span className={s.club} title={r.name}>
                          <ClubCrest club={r} size={16} />
                          {clubLabel(r.name)}
                        </span>
                      </td>
                      <td>{r.played ?? "—"}</td>
                      <td>
                        {isNumber(r.difference)
                          ? r.difference > 0
                            ? `+${r.difference}`
                            : r.difference
                          : "—"}
                      </td>
                      <td>
                        <b>{r.points}</b>
                      </td>
                      {hasXposCol && (
                        <td className={s.xposCell}>
                          {isNumber(xposByTeam[r.id])
                            ? ord(xposByTeam[r.id])
                            : "—"}
                        </td>
                      )}
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>

          {dumbbellSides.length > 0 && (
            <div className={s.dumbbells}>
              {dumbbellSides.map((d) => {
                const denom = Math.max(1, d.leagueSize - 1);
                const posPct = (rank) => ((rank - 1) / denom) * 100;
                const tPos = posPct(d.tablePos);
                const xPos = posPct(d.xpos);
                const lo = Math.min(tPos, xPos);
                const hi = Math.max(tPos, xPos);
                const tip = td("match.preview.xposDumbbellTip", {
                  team: d.team?.name || "",
                  tablePos: ord(d.tablePos),
                  xpos: ord(d.xpos),
                });
                return (
                  <div key={d.side} className={s.dumbRow} title={tip}>
                    <span className={s.dumbTeam}>
                      <ClubCrest club={d.team} size={16} />
                      <span>{shortTeamName(d.team?.name)}</span>
                    </span>
                    <div className={s.dumbTrack}>
                      <span
                        className={s.dumbConn}
                        data-tone={d.delta > 0 ? "under" : "over"}
                        style={{
                          left: `${lo}%`,
                          width: `${Math.max(0, hi - lo)}%`,
                        }}
                      />
                      <span
                        className={`${s.dumbDot} ${s.dumbTable}`}
                        style={{ left: `${tPos}%` }}
                      />
                      <span
                        className={`${s.dumbDot} ${s.dumbXpos}`}
                        style={{ left: `${xPos}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              <div className={s.dumbLegend}>
                <span>
                  <i className={s.dumbTable} />
                  {td("match.preview.tablePosShort")}
                </span>
                <span>
                  <i className={s.dumbXpos} />
                  xPos
                </span>
                <span className={s.dumbRange}>
                  {ord(1)} → {ord(dumbbellSides[0].leagueSize)}
                </span>
              </div>
            </div>
          )}
        </div>

        {projected.size > 0 && (
          <div className={s.places}>
            {["home", "away"].map((side) => {
              const p = projected.get(match[side].id),
                shares = places.get(match[side].id) || [];
              if (!p || (!shares.length && !p.place)) return null;
              const top = Math.max(...shares) || 1,
                n = shares.length;
              return (
                <div
                  key={side}
                  className={s.placeSide}
                  style={{ "--c": `var(--${side})` }}
                >
                  <header>
                    <ClubCrest club={match[side]} size={16} />
                    <b>{match[side].name}</b>
                    <span className={s.projected}>
                      {td("match.preview.projectedPtsEnd", {
                        pts: number(p.projectedPoints, 0),
                      })}
                    </span>
                  </header>
                  {!n && (
                    <div className={s.placeKeys}>
                      <span>
                        {td("comp.proj.likeliestPlace")} <b>{ord(p.place)}</b>
                      </span>
                      <LockMark feature="finalPlaces" />
                    </div>
                  )}
                  {n > 0 && (
                    <div
                      className={s.placeBars}
                      style={{ "--n": n }}
                      role="img"
                      aria-label={td("match.preview.projectedPlacesAria", {
                        team: match[side].name,
                      })}
                    >
                      {shares.map((v, i) => (
                        <b
                          key={i}
                          data-zone={
                            i < 4 ? "top" : i >= n - 3 ? "bottom" : undefined
                          }
                          style={{ height: `${Math.max(2, (100 * v) / top)}%` }}
                          title={`${ord(i + 1)} : ${probability(v)}`}
                        />
                      ))}
                    </div>
                  )}
                  {n > 0 && (
                    <div className={s.placeAxis} style={{ "--n": n }}>
                      <span style={{ gridColumn: 1 }}>{ord(1)}</span>
                      <span style={{ gridColumn: 4 }}>{ord(4)}</span>
                      <span style={{ gridColumn: n - 2 }}>{ord(n - 2)}</span>
                      <span style={{ gridColumn: n }}>{ord(n)}</span>
                    </div>
                  )}
                  {n > 0 && (
                    <div className={s.placeKeys}>
                      <span>
                        {td("match.preview.top4")}{" "}
                        <b>{probability(p.topFour)}</b>
                      </span>
                      {p.bottomThree !== null && (
                        <span>
                          {td("match.preview.bottom3")}{" "}
                          <b>{probability(p.bottomThree)}</b>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}

function MeetingsCard({ match, meetings }) {
  const f = useFootballData();
  const { t, td, locale } = useI18n();
  const timeZone = useVisitorTimeZone();
  const sides = meetings.map((m) => {
    const won = winner(m);
    return won === match.home.id
      ? "home"
      : won === match.away.id
        ? "away"
        : null;
  });
  const record = { home: 0, draw: 0, away: 0 };
  for (const side of sides) record[side || "draw"]++;
  const total = meetings.length;
  return (
    <Card title={td("match.prevMeetings")} data-preview="h2h">
      <div className={s.meetingsStack}>
        <div className={s.record}>
          <div data-record="">
            <span style={{ "--c": "var(--home)" }}>
              <b>{record.home}</b>
              <small>{clubLabel(match.home.name)}</small>
            </span>
            <span>
              <b>{record.draw}</b>
              <small>{td("match.drawsPlural")}</small>
            </span>
            <span style={{ "--c": "var(--away)" }}>
              <b>{record.away}</b>
              <small>{clubLabel(match.away.name)}</small>
            </span>
          </div>
          <div className={s.recordBar} aria-hidden="true">
            {["home", "draw", "away"].map(
              (key) =>
                record[key] > 0 && (
                  <span
                    key={key}
                    data-side={key}
                    style={{ flex: record[key] / total }}
                  />
                ),
            )}
          </div>
        </div>
        <ul className={s.tiles}>
          {meetings.slice(0, 6).map((m, i) => {
            const side = sides[i];
            return (
              <li
                key={m.id}
                style={side ? { "--c": `var(--${side})` } : undefined}
              >
                <Link
                  href={f.href("/matchs/", {
                    tab: "results",
                    id: m.id,
                    competition: m.leagueId || "",
                    sourceSeason: m.season || "",
                  })}
                  prefetch={false}
                >
                  <small>{localizeMatchDate(m, locale, timeZone)}</small>
                  <span className={s.tileScore}>
                    <ClubCrest club={m.home} size={20} label={m.home.name} />
                    <b>
                      {m.home.score}–{m.away.score}
                    </b>
                    <ClubCrest club={m.away} size={20} label={m.away.name} />
                  </span>
                  <span className={s.tileWinner}>
                    {side ? match[side].name : t("filters.result.draw")}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}

/** Two cards on a row, of the same height; one alone takes the row. */
function Pair({ children }) {
  return (
    <div className={`${s.pair} ${s.two}`} data-preview-pair="">
      {children}
    </div>
  );
}

const previewViews = [
  "overview",
  "analysis",
  "bench",
  "players",
  "style",
  "history",
  "stakes",
];

function PreviewIndex({ sections, current, select }) {
  const nav = React.useRef(null);
  // Reveal the selected item on mobile, including when a link opens a section directly.
  useEffect(() => {
    const row = nav.current;
    const active = row.querySelector('[aria-pressed="true"]');
    if (!active) return;
    const { left, right } = active.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    if (left < box.left) row.scrollLeft += left - box.left;
    if (right > box.right) row.scrollLeft += right - box.right;
  }, [current, sections.length]);
  const { td } = useI18n();
  return (
    <nav className={s.quick} ref={nav} aria-label={td("match.contextTitle")}>
      {sections.map(([key, label, compact]) => (
        <button
          key={key}
          type="button"
          data-preview-target={key}
          aria-label={label}
          data-short={compact}
          aria-pressed={current === key}
          onClick={() => select(key)}
        >
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

export default function MatchPreview({ match }) {
  const { t, td } = useI18n();
  const answer = useMatchForecast(match.id);
  const reading = forecastReading(match, answer, t);
  const clubs = useClubs(match);
  const absents = useUpcomingAbsences(match);
  const table = useCompetitionTable(match);
  const insights = useMatchPreviewInsights(match.id).value;
  const ready = Boolean(clubs.value);
  const live = useMatchWinProbability(match.id),
    benched = hasBench(live);
  const [view, setView] = useTabParam("preview", previewViews);
  const playerRows = useMemo(
    () => (ready ? keyPlayerRows(match, clubs, absents, insights) : []),
    [ready, match, clubs, absents, insights],
  );
  const spotlights = useSpotlights(match, clubs, absents, playerRows);
  const meetings = useMemo(
    () => previousMeetings(match, clubs.value?.fixtures || []),
    [match, clubs.value],
  );
  const hasAbsents = Boolean(
    absents.loading || absents.home.state.value || absents.away.state.value,
  );
  const hasPlayers =
    hasAbsents || playerRows.length > 0 || spotlights.length > 0;
  const stakes =
    tableRow(table, match.home.id) || tableRow(table, match.away.id);
  const hasForm = Boolean(
    clubs.home?.forms?.length || clubs.away?.forms?.length,
  );
  const similar = insights?.similarSides;
  const hasStyle = Boolean(
    hasForm ||
    insights?.style?.axes?.length >= 4 ||
    insights?.matchup ||
    similar?.home?.length ||
    similar?.away?.length,
  );
  const sections = [
    ["overview", reading ? td("match.preview.forecastSr") : t("common.form")],
    reading && ["analysis", td("analysis.tab")],
    benched && ["bench", td("match.bench")],
    hasPlayers && ["players", td("match.tab.players")],
    hasStyle && [
      "style",
      td("match.mx.teamStyle"),
      td("match.preview.styleShort"),
    ],
    meetings.length > 0 && [
      "history",
      td("match.prevMeetings"),
      td("match.preview.historyShort"),
    ],
    stakes && [
      "stakes",
      td("match.preview.stakesTitle"),
      td("match.preview.stakesShort"),
    ],
  ].filter(Boolean);
  const current =
    ready && sections.some(([key]) => key === view) ? view : "overview";
  const overview = current === "overview";
  return (
    <div className={s.preview}>
      {ready && sections.length > 1 && (
        <PreviewIndex sections={sections} current={current} select={setView} />
      )}
      {reading && (
        <div className={s.section} hidden={!overview}>
          <Pair>
            <ModelVerdictCard
              match={match}
              answer={answer}
              reading={reading}
              clubs={clubs}
              absents={absents}
              onBench={ready && benched ? () => setView("bench") : undefined}
            />
            <PlanGate
              feature="matchScores"
              title={td("match.preview.exactScoreTab")}
              says="exact"
              parts={[
                td("match.preview.projectedXgTitle"),
                td("match.preview.over25"),
                td("match.preview.bothScore"),
              ]}
            >
              <ForecastDistribution match={match} forecast={reading.forecast} />
            </PlanGate>
          </Pair>
        </div>
      )}
      {ready ? (
        <>
          <div className={s.section} hidden={!overview}>
            <FormCard
              match={match}
              clubs={clubs}
              congestion={insights?.congestion || []}
            />
          </div>
          {(current === "analysis" || current === "bench") && (
            <div className={s.section} data-preview-section={current}>
              <React.Suspense
                key={current}
                fallback={
                  <Skeleton label={td("match.preview.loading")} lines={8} />
                }
              >
                {current === "analysis" ? (
                  <PreviewAnalysis
                    key={match.id}
                    match={match}
                    answer={answer}
                    clubs={clubs}
                    absents={absents}
                  />
                ) : (
                  <PlanGate
                    feature="matchAnalysis"
                    title={td("match.bench")}
                    says="bench"
                    lines={8}
                  >
                    <Bench key={match.id} match={match} live={live} />
                  </PlanGate>
                )}
              </React.Suspense>
            </div>
          )}
          {hasPlayers && (
            <div
              className={s.section}
              data-preview-section="players"
              hidden={current !== "players"}
            >
              <Pair>
                {hasAbsents && (
                  <CompactAbsencesCard match={match} absents={absents} />
                )}
                {spotlights.length > 0 && (
                  <Spotlights
                    spotlights={spotlights}
                    season={clubs.value.season}
                  />
                )}
              </Pair>
              {playerRows.length > 0 && (
                <MatchKeyPlayers
                  match={match}
                  rows={playerRows}
                  season={clubs.value.season}
                />
              )}
            </div>
          )}
          {hasStyle && (
            <div
              className={s.section}
              data-preview-section="style"
              hidden={current !== "style"}
            >
              <PlanGate
                feature="matchStyle"
                title={td("match.mx.teamStyle")}
                says="preStyle"
                art="network"
                parts={[
                  td("match.preview.matchupTitle"),
                  td("opposition.title"),
                  td("opposition.plan"),
                ]}
              >
                <OppositionCard
                  key={match.id}
                  home={clubs.home}
                  away={clubs.away}
                  season={clubs.value.season}
                  appearances={clubs.value.data.appearances}
                  available={playerRows.filter((row) => !row.absent)}
                />
                {insights?.matchup && (
                  <MatchupTactique match={match} matchup={insights.matchup} />
                )}
                <Pair>
                  <StyleAndFaceCard
                    key={match.id}
                    match={match}
                    clubs={clubs}
                    style={insights?.style}
                  />
                  {similar && (
                    <SimilarSidesCard match={match} similarSides={similar} />
                  )}
                </Pair>
              </PlanGate>
            </div>
          )}
          {current === "history" && (
            <div className={s.section} data-preview-section="history">
              <MeetingsCard match={match} meetings={meetings} />
            </div>
          )}
          {current === "stakes" && (
            <div className={s.section} data-preview-section="stakes">
              <StakesCard match={match} row={stakes} xpos={insights?.xpos} />
            </div>
          )}
        </>
      ) : (
        <>
          {clubs.loading && (
            <Skeleton
              data-page-loading=""
              label={td("match.preview.loading")}
              lines={6}
            />
          )}
          {clubs.error && <Missing read={clubs} />}
          {hasAbsents && (
            <CompactAbsencesCard match={match} absents={absents} />
          )}
        </>
      )}

      <div className={s.section} hidden={!overview}>
        <MatchOdds match={match} />
      </div>
    </div>
  );
}
