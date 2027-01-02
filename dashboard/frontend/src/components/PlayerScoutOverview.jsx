"use client";
import React, { useMemo, useState } from "react";
import { Segments, Skeleton, Media } from "./UI.jsx";
import Icon from "./Icon.jsx";
import Link from "next/link";
import { upcomingFixtures, zonedDay } from "../services/fixtures.js";
import { formatClock, useVisitorTimeZone } from "../i18n/formatters.js";
import { useFootball } from "../hooks/FootballContext.jsx";
import {
  advancedMetric,
  median,
  cohortTraits,
  displayMetricPercentile,
  metricPercentile,
  peerRoleScore,
  roleAssessments,
  SCOUT_METRICS,
  comparablePlayers,
} from "../services/scouting.js";
import { describeMetric } from "../services/metric-descriptions.js";
import { normalizeText } from "../services/format.js";
import { stripFor } from "../services/player-match-reading.js";
import MatchReading, { PlayerPassOrigins } from "./PlayerMatchReading.jsx";
import {
  aggregateSeason,
  contributionRate,
  seasonMetric,
} from "../services/season-player.js";
import { percentileRanks, PIZZA_KEYS } from "../services/player-cohort.js";
import { gradeTone, matchGrade10, seasonGrade } from "../services/grades.js";
import {
  DistributionStrip,
  LineChart,
  PercentileBadge,
  PercentileBar,
  PercentilePizza,
  RadarChart,
  SeriesLegend,
  TipBody,
  ToneLegend,
  toneClass,
} from "./PlayerScoutCharts.jsx";
import { PlayStyleCard } from "./PlayerStyleCards.jsx";
import { clubStyles as c } from "./ClubScoutUI.jsx";
import { Hint, Term } from "./Hint.jsx";
import SelectPill from "./SelectPill.jsx";
import { explain } from "../services/glossary.js";
import { seasonShort } from "../services/previous-season.js";
import usePreviousSeason from "../hooks/usePreviousSeason.js";
import { RankingTrigger } from "./RankingDialog.jsx";
import {
  usePlayerFixtures,
  PlayerScoutExtrasHonours,
  PlayerScoutExtrasTiles,
} from "./PlayerScoutRail.jsx";
import PlayerSwap from "./PlayerSwap.jsx";
import FormBars from "./FormBars.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useGlossary } from "../i18n/glossary-client.js";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import {
  formatDayMonthIso,
  formatLocalizedNumber,
  localizePeerGroup,
  localizePlayerFamily,
  localizePlayerMetricShort,
  localizePlayerStyleTag,
  localizeResultLetter,
  localizeRoleProfile,
} from "../i18n/details-client.js";
import s from "./PlayerScout.module.css";
import PlanGate from "./PlanGate.jsx";
import { useAccess } from "../hooks/useAccess.js";
import { openKeys } from "../services/public-half.js";

/** Metric families of mock-up C, filled with the PitchAPI indicators. */
export function scoutFamilies(group) {
  const families = [
    {
      id: "finishing",
      title: "Finition",
      keys: [
        "goals",
        "xg",
        "npxg",
        "xgot",
        "shots",
        "shotsOnTarget",
        "touchesBox",
      ],
    },
    {
      id: "creation",
      title: "Création",
      keys: ["assists", "xa", "chancesCreated", "bigChancesCreated"],
    },
    {
      id: "progression",
      title: "Progression",
      keys: ["dribbles", "passesFinalThird", "touches"],
    },
    {
      id: "passing",
      title: "Passe",
      keys: ["passesAccurate", "passesAttempted", "passAccuracy"],
    },
    {
      id: "defending",
      title: "Défense",
      keys: [
        "defensiveActions",
        "tackles",
        "interceptions",
        "recoveries",
        "duelsWon",
        "duelRate",
        "clearances",
        "blocks",
      ],
    },
    {
      id: "security",
      title: "Sécurité de balle",
      keys: ["duelsLost", "dispossessed", "wasFouled", "fouls"],
    },
  ];
  return group === "G"
    ? [
        { id: "keeper", title: "Gardien", keys: ["saves", "goalsPrevented"] },
        ...families,
      ]
    : families;
}

const SHORT = {
  xg: "xG",
  bigChancesCreated: "Grosses occasions",
  passesFinalThird: "Passes dernier tiers",
  duelRate: "Duels gagnés %",
};
const label = (key) => SHORT[key] || SCOUT_METRICS[key]?.label || key;
const localizedLabel = (key, t, td) =>
  localizePlayerMetricShort(key, t, td, label(key));
// A statistic's sentence: by its full name, else its short one, else its definition.
const metricHint = (key, glossary, lang) =>
  explain(SCOUT_METRICS[key]?.label, glossary) ||
  explain(label(key), glossary) ||
  (lang === "fr" ? describeMetric(key) : null) ||
  null;
const metricName = (k, t, td) =>
  k === "xgotFaced"
    ? td("player.x.xgotFaced")
    : k === "goalsConceded"
      ? t("metrics.src.goalsConceded")
      : k === "saves"
        ? t("metrics.saves")
        : k === "goalsPrevented"
          ? t("metrics.goalsPrevented")
          : localizedLabel(k, t, td);
const isFraction = (k) => !!SCOUT_METRICS[k]?.decimals || k === "xgotFaced";
function appearanceMetric(profile, key, mode) {
  if (key !== "goalsConceded" && key !== "xgotFaced")
    return seasonMetric(profile, key, mode);
  const rows = profile.rows.filter((r) => Number.isFinite(r[key]));
  const mins = rows.reduce((v, r) => v + r.minutes, 0);
  const total = rows.reduce((v, r) => v + r[key], 0);
  return {
    count: rows.length,
    value: mins ? (mode === "per90" ? (total * 90) / mins : total) : null,
  };
}
const observed = (value) => (Number.isFinite(value) ? value : "—");
const goalsAndAssists = (row) =>
  `${observed(row.goals)} / ${observed(row.assists)}`;
const shortDate = (value, locale = "fr-FR") =>
  value ? formatDayMonthIso(value, locale) || "—" : "—";

function Card({ title, term, text, actions, children, className = "" }) {
  return (
    <section className={`${s.card} ${className}`.trim()}>
      <div className={s.cardHead}>
        <div>
          <h3>
            <Term label={term || title}>{title}</Term>
          </h3>
          {text && <p>{text}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Pending({ ready, children }) {
  const { td } = useI18n();
  return ready ? (
    children
  ) : (
    <Skeleton label={td("player.loadingPeers")} lines={2} />
  );
}

const SeasonKpis = React.memo(function SeasonKpis({ subject, season, mode }) {
  const { t, td, locale } = useI18n();
  const everyFigure = useAccess("playerStats") === "open";
  const rate = contributionRate(subject);
  const stat = (key, title, relative) => {
    const current = appearanceMetric(subject, key, mode);
    const expected = relative && seasonMetric(subject, relative, mode);
    const comparable =
      current.count === subject.matches &&
      expected?.count === subject.matches &&
      Number.isFinite(current.value) &&
      Number.isFinite(expected?.value);
    const diff = comparable ? current.value - expected.value : null;
    const hint =
      current.count && current.count < subject.matches
        ? td("player.observed.partialTitle", {
            count: current.count,
            total: subject.matches,
          })
        : diff != null
          ? (diff > 0 ? "+" : "") +
            formatLocalizedNumber(diff, 2, locale) +
            " vs " +
            (relative === "xg" ? "xG" : "xA")
          : null;
    return [
      SCOUT_METRICS[key]?.label || title,
      title,
      current.count
        ? formatLocalizedNumber(
            current.value,
            mode === "total" && !isFraction(key) ? 0 : 2,
            locale,
          )
        : "—",
      hint,
    ];
  };
  const kpis = [
    [
      "Matchs",
      td("player.tab.games"),
      formatLocalizedNumber(subject.matches, 0, locale),
      subject.knownStarts > 0
        ? td(pluralKey("player.overview.starts", subject.starts), {
            count: formatLocalizedNumber(subject.starts, 0, locale),
          })
        : null,
    ],
    [
      "Minutes",
      t("report.minutes"),
      formatLocalizedNumber(subject.minutes, 0, locale),
      subject.matches
        ? td("player.overview.minPerMatch", {
            minutes: formatLocalizedNumber(
              subject.minutes / subject.matches,
              0,
              locale,
            ),
          })
        : null,
    ],
    ...stripFor(subject.role?.group, everyFigure).map((k) =>
      stat(
        k,
        k === "goals"
          ? t("home.goals")
          : k === "assists"
            ? t("metrics.assists")
            : k === "xa"
              ? "xA"
              : metricName(k, t, td),
        k === "goals" ? "xg" : k === "assists" ? "xa" : null,
      ),
    ),
  ];
  return (
    <section
      className={s.block}
      aria-label={td("player.overview.seasonAria", { season })}
    >
      <div className={s.kpis + " ps-metrics"}>
        {kpis.map(([termLabel, title, value, note]) => (
          <div className={s.kpi} key={termLabel}>
            <span>
              <Term label={termLabel}>{title}</Term>
            </span>
            <strong>{value}</strong>
            {note && <small>{note}</small>}
            {title === "xA" &&
              rate &&
              stripFor(subject.role?.group).includes("goals") && (
                <small title={td("player.overview.minPerContrib")}>
                  {formatLocalizedNumber(rate.minutes, 0, locale)}′ /{" "}
                  {td("player.games.colGoalsShort")} +{" "}
                  {td("player.games.colAst")}
                </small>
              )}
          </div>
        ))}
      </div>
    </section>
  );
});

// A radar or an average needs the direction of the rank, not a full
// distribution summary for each player on each axis.
const percentileOf = (player, key, cohorts, values) =>
  displayMetricPercentile(key, metricPercentile(player, key, cohorts, values));

const averageScore = (values) =>
  values.length
    ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
    : null;

/** A family's score out of 100: the mean centile of its ranked indicators. */
function familyScore(target, cohorts, section) {
  const distributions = cohorts.groups.get(target.role?.group)?.distributions;
  let sum = 0,
    count = 0;
  for (const key of section.keys) {
    if (!distributions?.[key]) continue;
    const value = percentileOf(target, key, cohorts, distributions[key]);
    if (value != null) {
      sum += value;
      count++;
    }
  }
  return count ? Math.round(sum / count) : null;
}

/** Count eligible peers and strictly higher scores only for ranked items.
 * The selected player counts once, even when absent from the sample. */
function withRanks(own, profile, cohorts, score) {
  const peers = cohorts.groups.get(profile.role?.group)?.profiles || [];
  return own.map((item) => {
    if (item.value == null) return item;
    let rank = 1,
      of = 1;
    for (const peer of peers) {
      if (peer.id === profile.id) continue;
      const value = score(peer, cohorts, item);
      if (value == null) continue;
      of++;
      if (value > item.value) rank++;
    }
    return { ...item, rank, of };
  });
}

/** The club card's phase bars, for a player's roles or skills: name, rank, bar, value. */
function RankedBars({ items }) {
  const { td, lang, locale } = useI18n();
  return (
    <div className={s.roleBars}>
      {items.map((item) => (
        <div className={s.roleBar} key={item.id}>
          <span>
            <Term label={item.termLabel || item.label}>
              {item.displayLabel || item.label}
            </Term>
            <small>
              {item.rank
                ? td("player.overview.rankOf", {
                    rank: formatOrdinal(item.rank, lang),
                    total: formatLocalizedNumber(item.of, 0, locale),
                  })
                : td("player.chart.unrankedLower")}
            </small>
          </span>
          {item.value == null ? (
            <span />
          ) : (
            <PercentileBar value={Math.round(item.value)} />
          )}
          <strong>{item.value == null ? "—" : Math.round(item.value)}</strong>
        </div>
      ))}
    </div>
  );
}

// Plain-language tags from the player's centiles at his position, like the club's
// style tags: a tag needs the indicator in his position's top fifth.
const STYLE_TAGS = [
  ["goals", "Marque beaucoup"],
  ["touchesBox", "Présent dans la surface"],
  ["shots", "Tente souvent sa chance"],
  ["shotsOnTarget", "Cadre ses tirs"],
  ["dribbles", "Dribbleur"],
  ["chancesCreated", "Crée des occasions"],
  ["passesFinalThird", "Fait avancer le jeu"],
  ["passAccuracy", "Passe sûre"],
  ["touches", "Très impliqué dans le jeu"],
  ["duelRate", "Gagne ses duels"],
  ["recoveries", "Récupérateur"],
  ["interceptions", "Lit les trajectoires"],
  ["tackles", "Tacleur"],
  ["clearances", "Solide dans sa surface"],
  ["saves", "Beaucoup d’arrêts"],
  ["goalsPrevented", "Évite des buts"],
];
export function playerStyleTags(metrics, limit = 6, td = null) {
  return STYLE_TAGS.map(([key, tag]) => ({
    key,
    tag,
    percentile: metrics.get(key)?.percentile,
  }))
    .filter((item) => item.percentile != null && item.percentile >= 80)
    .sort((a, b) => b.percentile - a.percentile)
    .slice(0, limit)
    .map((item) =>
      td ? localizePlayerStyleTag(item.key, td, item.tag) : item.tag,
    );
}

/** His highest and lowest centiles in one table: strengths first, then weaknesses. */
function TraitTable({ high, low, metrics }) {
  const { t, td, lang, locale } = useI18n();
  const glossary = useGlossary(lang);
  if (!high.length && !low.length)
    return <p className={s.note}>{td("player.overview.noRankable")}</p>;
  const row = (item) => {
    const metric = metrics.get(item.key);
    const percentile = metric?.percentile ?? item.percentile;
    const displayLabel = localizedLabel(item.key, t, td);
    return (
      <tr key={item.key} className={toneClass(percentile)}>
        <th scope="row">
          <RankingTrigger target={{ type: "metric", key: item.key }}>
            {displayLabel}
          </RankingTrigger>
          <Hint
            text={metricHint(item.key, glossary, lang)}
            label={displayLabel}
          />
        </th>
        <td>
          {formatLocalizedNumber(item.value, metric?.decimals ?? 2, locale, {
            unit: metric?.unit || "",
          })}
          {metric?.unit ? "" : " /90"}
        </td>
        <td>
          {percentile == null ? "—" : Math.round(percentile)}
          <i
            className={s.traitBar}
            style={{ "--w": `${percentile ?? 0}%` }}
            aria-hidden="true"
          />
        </td>
      </tr>
    );
  };
  return (
    <table className={s.traitTable}>
      <thead>
        <tr>
          <th scope="col">{td("player.stats.colIndicator")}</th>
          <th scope="col">{td("player.chart.value")}</th>
          <th scope="col">{td("player.chart.percentile")}</th>
        </tr>
      </thead>
      {high.length > 0 && <tbody>{high.map(row)}</tbody>}
      {low.length > 0 && <tbody>{low.map(row)}</tbody>}
    </table>
  );
}

const ordinalP = (value) => `P${Math.round(value)}`;

function ScoutReading({ profile, best, traits }) {
  const { t, td, locale } = useI18n();
  const goals = seasonMetric(profile, "goals", "per90");
  const assists = seasonMetric(profile, "assists", "per90");
  const andWord = td("player.overview.and");
  // Only the rates the player's matches know (VI-23 N8): an unknown one is not a zero.
  const production = [
    goals.value != null &&
      td("player.overview.readingGoalUnit", {
        value: formatLocalizedNumber(goals.value, 2, locale),
      }),
    assists.value != null &&
      td("player.overview.readingAssistUnit", {
        value: formatLocalizedNumber(assists.value, 2, locale),
      }),
  ].filter(Boolean);
  const lines = [
    best &&
      td("player.overview.readingBestRole", {
        role: localizeRoleProfile(best.id, td, best.label).toLowerCase(),
        value: Math.round(best.value),
        peers: localizePeerGroup(profile.role, td),
      }),
    traits.high.length > 0 &&
      td("player.overview.readingStrengths", {
        items: traits.high
          .slice(0, 2)
          .map(
            (item) =>
              `${localizedLabel(item.key, t, td).toLowerCase()} (${ordinalP(item.percentile)})`,
          )
          .join(andWord),
      }),
    production.length > 0 &&
      td("player.overview.readingProd", {
        items: production.join(andWord),
        grade:
          profile.grade != null
            ? td("player.overview.readingVegaGrade", {
                grade: formatLocalizedNumber(
                  matchGrade10(profile.grade),
                  1,
                  locale,
                ),
              })
            : "",
      }),
    traits.low.length > 0 &&
      td("player.overview.readingWatch", {
        item: `${localizedLabel(traits.low[0].key, t, td).toLowerCase()} (${ordinalP(traits.low[0].percentile)})`,
      }),
  ].filter(Boolean);
  if (!lines.length)
    return <p className={s.note}>{td("player.overview.notEnoughRanked")}</p>;
  return (
    <ul className={s.summary}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** A rated match as the form chart draws it, read from the player's side; a match the
 *  page has no details for keeps its grade but no invented opponent, score or result. */
function formItem(row, match) {
  const sides = match?.home && match?.away ? [match.home, match.away] : null;
  const own = sides?.find((side) => side.id === row.teamId);
  const other = own && sides.find((side) => side !== own);
  const score =
    other && [own.score, other.score].every(Number.isFinite)
      ? { for: own.score, against: other.score }
      : null;
  return {
    key: row.id || row.matchId,
    matchId: row.matchId,
    grade: row.grade,
    date: row.date,
    home: other ? own === match.home : null,
    opponent: other
      ? { name: other.name, imageUrl: other.imageUrl ?? null }
      : null,
    score,
    result: score
      ? score.for > score.against
        ? "V"
        : score.for < score.against
          ? "D"
          : "N"
      : null,
    competition: row.league || "",
    minutes: row.minutes,
    goalsAssists: goalsAndAssists(row),
  };
}

function RecentForm({ profile, index, onTab }) {
  const { td, locale } = useI18n();
  const recent = [...profile.rows]
    .filter((row) => Number.isFinite(row.grade))
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
    .slice(-10);
  // The period's grade: the grade of its minutes-weighted mean z (grades.js).
  const average = seasonGrade(recent).grade;
  return (
    <Card
      title={td("player.overview.recentForm")}
      term="Forme récente"
      text={td("player.overview.recentSub", {
        count: recent.length,
        avg: formatLocalizedNumber(matchGrade10(average), 1, locale),
      })}
      actions={
        onTab && (
          <button
            type="button"
            className="button button-ghost"
            onClick={() => onTab("games")}
          >
            {td("player.overview.allMatches")}
          </button>
        )
      }
    >
      {recent.length >= 2 ? (
        <FormBars
          items={recent.map((row) => formItem(row, index.get(row.matchId)))}
          average={average}
          ariaLabel={td("player.overview.recentAria")}
        />
      ) : (
        <p className={s.note}>{td("player.overview.notEnoughGraded")}</p>
      )}
    </Card>
  );
}

// The same selected appearance is highlighted in both the timeline and the log.
const ProductionTimeline = React.memo(function ProductionTimeline({
  subject,
  index,
  mode,
  actual,
  onActual,
  onTab,
  chosen,
  onChoose,
}) {
  const { t, td, locale } = useI18n();
  const f = useFootball();
  const group = subject.role?.group;
  // What a plan opens gives its place to the nearest figure everyone reads.
  const kept = useAccess("playerStats") !== "open";
  const pair = {
    G: [
      ["saves", "goalsConceded"],
      [kept ? "saves" : "xgotFaced", "goalsPrevented"],
      td("player.x.goalkeeping"),
      td("player.x.saves"),
      kept ? metricName("goalsPrevented", t, td) : "xGOT",
    ],
    D: [
      ["duelsWon", "interceptions"],
      kept ? ["tackles", "interceptions"] : ["recoveries", "clearances"],
      td("player.x.defence"),
      "Duels",
      kept ? metricName("tackles", t, td) : td("player.x.regains"),
    ],
    M: [
      [kept ? "passesAccurate" : "passesFinalThird", "chancesCreated"],
      [kept ? "tackles" : "recoveries", "duelsWon"],
      td("player.x.midfield"),
      td("player.x.creation"),
      td("player.x.defence"),
    ],
  }[group];
  const keys = pair
    ? pair[+actual]
    : actual
      ? ["goals", "assists"]
      : ["xg", "xa"];
  const labels = pair
    ? keys.map((k) => metricName(k, t, td))
    : actual
      ? [t("home.goals"), t("metrics.assists")]
      : ["xG", "xA"];
  const games = [...subject.rows]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .slice(-22)
    .map((row) => {
      const game = formItem(row, index.get(row.matchId));
      const values = keys.map((k) =>
        Number.isFinite(row[k])
          ? mode === "total"
            ? row[k]
            : (row[k] * 90) / row.minutes
          : null,
      );
      const numbers = values.map((v, i) =>
        Number.isFinite(v)
          ? formatLocalizedNumber(
              v,
              !isFraction(keys[i]) && mode === "total" ? 0 : 2,
              locale,
            )
          : "—",
      );
      return {
        ...game,
        values,
        numbers,
        label: [
          game.opponent?.name,
          shortDate(game.date, locale),
          ...labels.map((l, i) => l + " " + numbers[i]),
        ].join(" · "),
        leagueId: row.leagueId,
        season: row.season,
      };
    });
  const selected = games.find((g) => g.matchId === chosen) || games.at(-1);
  const href = selected?.matchId?.startsWith("m_")
    ? gameHref(f, selected)
    : null;
  const finite = games.flatMap((g) => g.values.filter(Number.isFinite));
  const max = Math.max(1, ...finite);
  const step = max <= 2 ? 0.5 : Math.ceil(max / 4);
  const floor = Math.floor(Math.min(0, ...finite) / step) * step;
  const scale = Math.ceil(max / step) * step - floor;
  const baseline = (-floor / scale) * 100;
  return (
    <section className="ps-chart">
      <div className="ps-heading">
        <h3>{pair?.[2] || td("player.family.creation")}</h3>
        <Segments
          label={td("player.stats.modeAria")}
          value={actual}
          onChange={onActual}
          items={[
            [false, pair?.[3] || "xG · xA"],
            [true, pair?.[4] || td("club.leagueTable.actual")],
          ]}
        />
      </div>
      <div className="ps-key">
        {labels.map((k) => (
          <span key={k}>{k}</span>
        ))}{" "}
        <small>
          {td(pluralKey("club.hero.lastMatches", games.length), {
            count: games.length,
          })}
        </small>
      </div>
      {selected && (
        <>
          <div className="ps-plot">
            {Array.from({ length: Math.round(scale / step) + 1 }, (_, i) => (
              <span
                className="ps-gridline"
                key={i}
                style={{ bottom: (100 * i * step) / scale + "%" }}
              >
                {formatLocalizedNumber(
                  floor + i * step,
                  Number.isInteger(floor + i * step) ? 0 : 1,
                  locale,
                )}
              </span>
            ))}
            <div className="ps-trend">
              {games.map((g) => (
                <button
                  type="button"
                  key={g.matchId}
                  data-match={g.matchId}
                  onFocus={() => onChoose(g.matchId)}
                  onClick={() => onChoose(g.matchId)}
                  aria-pressed={g === selected}
                  aria-label={g.label}
                  title={g.label}
                >
                  {g.values.map((v, j) => (
                    <i
                      key={j}
                      className={v === null ? "ps-absent" : ""}
                      style={{
                        height:
                          (v === null ? 0 : (100 * Math.abs(v)) / scale) + "%",
                        position: "relative",
                        bottom:
                          baseline -
                          (v < 0 ? (100 * Math.abs(v)) / scale : 0) +
                          "%",
                      }}
                    />
                  ))}
                  <span>
                    {g.opponent ? (
                      <Media
                        name={g.opponent.name}
                        url={g.opponent.imageUrl}
                        kind="club"
                        afterCode="phone"
                      />
                    ) : (
                      shortDate(g.date, locale)
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="ps-selected" data-match={selected.matchId}>
            {selected.opponent && (
              <Media
                kind="club"
                name={selected.opponent.name}
                url={selected.opponent.imageUrl}
                afterCode="phone"
              />
            )}
            {href ? (
              <Link href={href} prefetch={false}>
                <strong>
                  {selected.opponent?.name ||
                    selected.competition ||
                    td("player.tab.games")}
                </strong>
                <time>{shortDate(selected.date, locale)}</time>
              </Link>
            ) : (
              <>
                <strong>{selected.opponent?.name}</strong>
                <time>{shortDate(selected.date, locale)}</time>
              </>
            )}
            {selected.numbers.map((v, i) => (
              <b key={i} title={labels[i]}>
                {v}
              </b>
            ))}
            {href && <Icon name="arrow" />}
            <button
              type="button"
              className="ps-open"
              onClick={() => {
                onChoose(selected.matchId);
                onTab("games");
              }}
            >
              {td("player.tab.games")} →
            </button>
          </div>
        </>
      )}
    </section>
  );
});
function gameHref(f, row) {
  const upcoming = !row.matchId;
  return f.href("/matchs/", {
    tab: upcoming ? "upcoming" : "results",
    from: upcoming ? "upcoming" : "",
    id: row.matchId || row.id,
    competition: row.leagueId || row.league?.id,
    league: "",
    sourceSeason: row.season || f.season,
  });
}
function PerformanceTables({ subject, index, onTab, chosen }) {
  const f = useFootball();
  const { t, td, locale } = useI18n();
  const recent = [...subject.rows]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 7);
  const role = subject.role?.group;
  const cols =
    role === "G"
      ? ["saves", "goalsConceded"]
      : role === "D"
        ? ["duelsWon", "interceptions"]
        : role === "M"
          ? ["passesAccurate", "chancesCreated"]
          : null;
  const everyFigure = useAccess("playerStats") === "open";
  const keys = openKeys(
    cols
      ? PIZZA_KEYS[role]
      : [
          "goals",
          "xg",
          "assists",
          "xa",
          "shots",
          "shotsOnTarget",
          "chancesCreated",
          "dribbles",
          "touchesBox",
          "duelsWon",
        ],
    everyFigure,
  );
  const fmt = (v, n = 0) =>
    Number.isFinite(v) ? formatLocalizedNumber(v, n, locale) : "—";
  return (
    <div className="ps-cols">
      <section>
        <div className="ps-heading">
          <h3>{td("player.tab.games")}</h3>
          <button type="button" onClick={() => onTab("games")}>
            {td("player.overview.allMatches")} →
          </button>
        </div>
        <table className="ps-table">
          <thead>
            <tr>
              {[
                td("player.games.colOpponent"),
                td("player.games.colMin"),
                ...(cols
                  ? cols.map((k) => metricName(k, t, td))
                  : [
                      td("player.games.colGoalsShort"),
                      td("player.games.colAst"),
                    ]),
                td("player.cmp.gradeShort"),
              ].map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {recent.map((row) => {
              const g = formItem(row, index.get(row.matchId));
              const active = chosen === row.matchId;
              return (
                <tr className="ps-game" key={row.matchId} data-active={active}>
                  <th scope="row">
                    <Link prefetch={false} href={gameHref(f, row)}>
                      <time>{shortDate(row.date, locale)}</time>
                      {g.opponent && (
                        <Media
                          name={g.opponent.name}
                          url={g.opponent.imageUrl}
                          kind="club"
                          afterCode="phone"
                        />
                      )}
                      <span>{g.opponent?.name || "—"}</span>
                    </Link>
                  </th>
                  <td>{fmt(row.minutes)}</td>
                  <td>{fmt(row[cols?.[0] || "goals"])}</td>
                  <td>{fmt(row[cols?.[1] || "assists"])}</td>
                  <td>{fmt(matchGrade10(row.grade), 1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <section>
        <div className="ps-heading">
          <h3>{td("player.tab.stats")}</h3>
          <button type="button" onClick={() => onTab("stats")}>
            {td("player.stats.heading")} →
          </button>
        </div>
        <table className="ps-table">
          <thead>
            <tr>
              <th scope="col">{td("player.stats.colIndicator")}</th>
              <th scope="col">{td("player.mode.totalCol")}</th>
              <th scope="col">{td("player.mode.per90")}</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => {
              const all = seasonMetric(subject, key, "total");
              return (
                <tr
                  key={key}
                  title={td("player.observed.partialTitle", {
                    count: all.count,
                    total: subject.matches,
                  })}
                >
                  <th scope="row">{localizedLabel(key, t, td)}</th>
                  {SCOUT_METRICS[key]?.ratio ? (
                    <td colSpan={2}>
                      {all.value == null ? "—" : fmt(all.value, 1) + " %"}
                    </td>
                  ) : (
                    <>
                      <td>
                        {fmt(all.value, SCOUT_METRICS[key]?.decimals || 0)}
                      </td>
                      <td>
                        {fmt(seasonMetric(subject, key, "per90").value, 2)}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
/** Version C overview: season figures, percentile profile, role indices,
 *  strengths and recent form, all from published appearances. */
export default function PlayerScoutOverview({
  profile,
  cohorts,
  ready,
  first,
  season,
  matches: collected,
  fixtures,
  comparisonRef,
  onTab,
  competition = "all",
  chosen,
  onChoose,
}) {
  const { t, td, locale } = useI18n();
  const matchIndex = useMemo(
    () =>
      new Map(
        [...(fixtures || []), ...(collected || [])].map((match) => [
          match.id,
          match,
        ]),
      ),
    [fixtures, collected],
  );
  const group = profile.role?.group;
  const metrics = useMemo(() => {
    const keys = new Set(
      scoutFamilies(group).flatMap((section) => section.keys),
    );
    const result = new Map();
    for (const key of keys) {
      const metric = advancedMetric(profile, key, cohorts);
      if (metric) result.set(key, metric);
    }
    return result;
  }, [profile, cohorts, group]);
  // Until the peers are read, what the page brought of them (server/player-first.js).
  const shown = ready ? null : first;
  // The tabs below the charts change independently of the player's sample.
  const { peers, pizza } = useMemo(() => {
    const peers =
      shown?.peers ?? cohorts.groups.get(group)?.profiles.length ?? 0;
    const items = (shown?.ranks || percentileRanks(profile, cohorts)).map(
      (rank) => ({
        ...rank,
        label: localizedLabel(rank.key, t, td),
        per90: !SCOUT_METRICS[rank.key].ratio,
        decimals: SCOUT_METRICS[rank.key].unit ? 1 : 2,
        unit: SCOUT_METRICS[rank.key].unit || "",
      }),
    );
    return {
      peers,
      pizza: (
        <PercentilePizza items={items} cohort={peers} size={440} grow={1} />
      ),
    };
  }, [shown, cohorts, group, profile, t, td]);
  // Each role index with the player's rank among the peers of his position.
  const roles = useMemo(() => {
    const own = roleAssessments(profile, cohorts);
    return withRanks(own, profile, cohorts, peerRoleScore);
  }, [profile, cohorts, group]);
  const best = roles.find((role) => role.value != null);
  // Each skill score with the player's rank among the peers of his position.
  const families = useMemo(() => {
    const own = scoutFamilies(group).map((section) => ({
      ...section,
      label: section.title,
      value: familyScore(profile, cohorts, section),
    }));
    return withRanks(own, profile, cohorts, familyScore);
  }, [profile, cohorts, group]);
  const localizedRoles = roles.map((item) => ({
    ...item,
    termLabel: item.label,
    displayLabel: localizeRoleProfile(item.id, td, item.label),
  }));
  const localizedFamilies = families.map((item) => ({
    ...item,
    termLabel: item.label,
    displayLabel: localizePlayerFamily(item.id, td, item.label),
  }));
  const traits = useMemo(
    () => cohortTraits(profile, cohorts),
    [profile, cohorts],
  );
  const tags = playerStyleTags(metrics, 6, td);
  const enoughMinutes = profile.minutes >= cohorts.minMinutes;
  const [detail, setDetail] = useState("performance");
  const [mode, setMode] = useState("total");
  const [actual, setActual] = useState(false);

  const subject = useMemo(
    () =>
      competition === "all"
        ? profile
        : aggregateSeason(
            profile.rows.filter((row) => row.league === competition),
            profile.id,
          ),
    [profile, competition],
  );
  const active = useMemo(
    () =>
      subject.rows.some((r) => r.matchId === chosen)
        ? chosen
        : [...subject.rows].sort((a, b) =>
            String(b.date).localeCompare(String(a.date)),
          )[0]?.matchId,
    [subject, chosen],
  );
  return (
    <div className={s.overview + " ps-overview"}>
      <SeasonKpis subject={subject} season={season} mode={mode} />
      <div className="ps-kpi-tools">
        <small>
          {competition === "all" ? t("nav.allCompetitions") : competition} ·{" "}
          {season}
        </small>
        <Segments
          value={mode}
          onChange={setMode}
          label={t("players.basisAria")}
          items={[
            ["total", td("player.mode.total")],
            ["per90", td("player.mode.per90")],
          ]}
        />
      </div>
      <div className="ps-cols ps-lead" ref={comparisonRef}>
        <ProductionTimeline
          subject={subject}
          mode={mode}
          index={matchIndex}
          actual={actual}
          onActual={setActual}
          onTab={onTab}
          chosen={active}
          onChoose={onChoose}
        />
        <section className="ps-pizza">
          <div className="ps-heading">
            <h3>{td("player.stats.colPosPct")}</h3>
            {(ready || shown) && (
              <small>
                {td("player.mode.per90")} ·{" "}
                {td("player.cohort.summary", {
                  count: peers,
                  min: cohorts.minMinutes,
                })}
              </small>
            )}
          </div>
          <Pending ready={ready || shown || !enoughMinutes}>
            {enoughMinutes ? (
              <>
                {pizza}
                <ToneLegend />
                <div className="ps-cohort">
                  {td("player.overview.statProfileSub", {
                    peers: localizePeerGroup(profile.role, td),
                    sample:
                      competition === "all"
                        ? ""
                        : " · " + t("nav.allCompetitions"),
                  })}
                </div>
              </>
            ) : (
              <p className={s.note}>
                {td("player.overview.minMinutesNeeded", {
                  minutes: formatLocalizedNumber(profile.minutes, 0, locale),
                  min: formatLocalizedNumber(cohorts.minMinutes, 0, locale),
                })}
              </p>
            )}
          </Pending>
        </section>
      </div>
      <div className="ps-tabs">
        <Segments
          value={detail}
          label={td("player.tab.overview")}
          onChange={setDetail}
          items={[
            ["performance", t("players.performancesTab")],
            ["role", td("player.overview.vegaByRole")],
            ["info", td("player.rail.sheetLabel")],
          ]}
        />
      </div>
      {detail === "performance" && (
        <PerformanceTables
          subject={subject}
          index={matchIndex}
          chosen={active}
          onTab={onTab}
        />
      )}
      {detail === "info" && (
        <>
          <div className={s.block}>
            <PlayerScoutExtrasTiles />
          </div>
          <PlayerScoutExtrasHonours />
        </>
      )}
      {detail === "role" && (
        <>
          <div className={s.block}>
            <RecentForm profile={subject} index={matchIndex} onTab={onTab} />
          </div>
          <PlanGate
            feature="playerStats"
            title={td("player.overview.statProfile")}
            says="roles"
            art="orbit"
            parts={[
              td("player.overview.skillScores"),
              td("player.overview.traitsTitle"),
              td("player.overview.scoutReading"),
            ]}
          >
            <div className="ps-role">
              <Card title={td("player.overview.statProfile")}>
                <Pending ready={ready}>
                  <div className={s.profileSide}>
                    <div>
                      <h4 className={s.subTitle}>
                        {td("player.overview.vegaByRole")}
                      </h4>
                      {best ? (
                        <RankedBars items={localizedRoles} />
                      ) : (
                        <p className={s.note}>
                          {td("player.overview.noRoleIndex")}
                        </p>
                      )}
                    </div>
                    <div>
                      <h4 className={s.subTitle}>
                        {td("player.overview.skillScores")}
                      </h4>
                      {families.some((family) => family.value != null) ? (
                        <RankedBars items={localizedFamilies} />
                      ) : (
                        <p className={s.note}>
                          {td("player.overview.noSkillScore")}
                        </p>
                      )}
                    </div>
                  </div>
                  {(tags.length > 0 || onTab) && (
                    <div className={s.profileTags}>
                      <div className={c.tags}>
                        {tags.map((tag) => (
                          <span key={tag} className={c.tag}>
                            {tag}
                          </span>
                        ))}
                      </div>
                      {onTab && (
                        <button
                          type="button"
                          className={s.profileLink}
                          onClick={() => onTab("stats")}
                        >
                          {td("player.overview.seeAdvanced")}
                        </button>
                      )}
                    </div>
                  )}
                </Pending>
              </Card>
            </div>
            <div className={`${s.block} ${s.grid4}`}>
              <Card
                title={td("player.overview.traitsTitle")}
                term="Points forts et faibles"
                className={s.traitCard}
              >
                <Pending ready={ready}>
                  <TraitTable
                    high={traits.high}
                    low={traits.low}
                    metrics={metrics}
                  />
                </Pending>
              </Card>
              <Card
                title={td("player.overview.scoutReading")}
                term="Lecture du scout"
                text={td("player.overview.scoutReadingSub")}
              >
                <Pending ready={ready}>
                  <ScoutReading profile={profile} best={best} traits={traits} />
                </Pending>
              </Card>
              <PlayStyleCard id={profile.id} season={season} />
            </div>
          </PlanGate>
        </>
      )}
    </div>
  );
}

// The badge's shade by the grade's tail share of full matches (grades.js): 10 to 90.
const gradeShade = (grade) => [10, 30, 50, 70, 90][gradeTone(grade) - 1];

/**
 * The Matchs tab. « Par compétition » sums the profile's (finished) matches; the period's table and
 * its grade plot use every played observation in aggregateSeason's newest-first order (VI-23 stage 6, §15).
 */
export function PlayerGames({
  profile,
  matches,
  logRows = profile.rows,
  chosen,
  onChoose,
  competition = "all",
}) {
  const { t, td, lang, locale } = useI18n();
  const f = useFootball();
  const everyFigure = useAccess("playerStats") === "open";
  const zone = useVisitorTimeZone();
  const next = upcomingFixtures(usePlayerFixtures(), {
    week: { start: "", end: "9999-12-31" },
    now: Date.now(),
  })
    .filter(
      ({ fixture }) =>
        competition === "all" || fixture.league?.name === competition,
    )
    .slice(0, 3);
  const index = useMemo(
    () => new Map((matches || []).map((match) => [match.id, match])),
    [matches],
  );
  const rows = logRows.filter(
    (r) => competition === "all" || r.league === competition,
  );
  const selected = rows.find((r) => r.matchId === chosen) || rows[0];
  const group = profile.role?.group;
  const attack = !["M", "D", "G"].includes(group);
  const cols = attack
    ? ["goals", "assists", "xg", "xa"]
    : stripFor(group, everyFigure);
  const logCols = [
    ...new Set([
      ...cols,
      ...(attack ? ["shots", "dribbles"] : ["passesAccurate", "touches"]),
    ]),
  ];
  const nameOf = (k) => metricName(k, t, td);
  const headers = (keys) =>
    keys.map((k) => (
      <th key={k} className={s.num}>
        <Term label={label(k)}>{nameOf(k)}</Term>
      </th>
    ));
  const rated = [...rows].reverse().filter((row) => Number.isFinite(row.grade));
  const average = seasonGrade(rated).grade;
  const opponent = (row) => {
    const match = index.get(row.matchId);
    if (!match?.home || !match?.away) return { name: "—" };
    const home = match.home.id === row.teamId;
    const other = home ? match.away : match.home;
    const own = home ? match.home : match.away;
    const scored = Number.isFinite(own.score) && Number.isFinite(other.score);
    return {
      name: other.name,
      venue: home ? "D" : "E",
      score: scored ? `${match.home.score}-${match.away.score}` : null,
      result: scored
        ? own.score > other.score
          ? "V"
          : own.score < other.score
            ? "D"
            : "N"
        : null,
    };
  };
  const cell = (row, key, decimals = 0) =>
    Number.isFinite(row[key])
      ? formatLocalizedNumber(row[key], decimals, locale)
      : "—";
  const competitions = [
    ...new Set(
      profile.rows
        .map((row) => row.league)
        .filter(
          (name) => name && (competition === "all" || name === competition),
        ),
    ),
  ]
    .map((name) => ({
      name,
      split: aggregateSeason(
        profile.rows.filter((row) => row.league === name),
        profile.id,
      ),
    }))
    .sort((a, b) => b.split.minutes - a.split.minutes);
  const sum = (split, key, decimals = 0) => {
    const metric = appearanceMetric(split, key, "total");
    return metric.count
      ? formatLocalizedNumber(metric.value, decimals, locale)
      : "—";
  };
  return (
    <div className={s.overview}>
      <div className={`${s.block} ${s.tableCard}`}>
        <div className={s.tableHead}>
          <h3>{td("player.games.byComp")}</h3>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>
                  <Term label="Compétition">
                    {td("club.standings.compFallback")}
                  </Term>
                </th>
                <th className={s.num}>
                  <Term label="MJ">{td("player.games.colMp")}</Term>
                </th>
                <th className={s.num}>
                  <Term label="Min">{td("player.games.colMin")}</Term>
                </th>
                {headers(cols)}
                {attack && (
                  <th className={s.num}>
                    <Term label="Min / B+PD">
                      {td("player.games.colMinPerGA")}
                    </Term>
                  </th>
                )}
                <th className={s.num}>
                  <Term label="Note / match">{t("common.matchGrade")}</Term>
                </th>
              </tr>
            </thead>
            <tbody>
              {competitions.map(({ name, split }) => {
                const rate = contributionRate(split);
                return (
                  <tr key={name} data-selected={competition === name}>
                    <th scope="row">{name}</th>
                    <td className={s.num}>
                      {formatLocalizedNumber(split.matches, 0, locale)}
                    </td>
                    <td className={s.num}>
                      {formatLocalizedNumber(split.minutes, 0, locale)}
                    </td>
                    {cols.map((k) => (
                      <td key={k} className={s.num}>
                        {sum(split, k, isFraction(k) ? 2 : 0)}
                      </td>
                    ))}
                    {attack && (
                      <td className={s.num}>
                        {rate
                          ? formatLocalizedNumber(rate.minutes, 0, locale) + "′"
                          : "—"}
                      </td>
                    )}
                    <td className={s.num}>
                      {split.grade == null
                        ? "—"
                        : formatLocalizedNumber(
                            matchGrade10(split.grade),
                            1,
                            locale,
                          )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {next.length > 0 && (
        <section className={s.block}>
          <div className={s.tableHead}>
            <h3>{td("club.upcoming.title")}</h3>
          </div>
          <table className="ps-table ps-upcoming">
            <tbody>
              {next.map(({ fixture, day, kickoff }) => (
                <tr className="ps-game" key={fixture.id}>
                  <th scope="row">
                    <Link prefetch={false} href={gameHref(f, fixture)}>
                      <time>
                        {shortDate(
                          kickoff == null ? day : zonedDay(kickoff, zone),
                          locale,
                        )}
                      </time>
                      {fixture.home_team?.name} – {fixture.away_team?.name}
                    </Link>
                  </th>
                  <td>{fixture.league?.name}</td>
                  <td>
                    {kickoff == null
                      ? t("calendar.timeTbd")
                      : formatClock(kickoff, locale, zone)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <div className={`${s.block} ps-game-grid`}>
        <Card
          title={td("player.games.gradeByMatch")}
          term="Note par match"
          text={
            rated.length >= 2 &&
            average != null &&
            td("player.games.gradeByMatchSub", { count: rated.length })
          }
        >
          {rated.length >= 2 ? (
            <LineChart
              width={580}
              height={240}
              onPick={(point) => onChoose(point.row.matchId)}
              selected={rated.indexOf(selected)}
              points={rated.map((row) => ({
                x: shortDate(row.date, locale),
                y: matchGrade10(row.grade),
                row,
              }))}
              domain={[0, 10]}
              ticks={[2, 4, 6, 8, 10]}
              labelEvery={Math.max(1, Math.ceil(rated.length / 7))}
              reference={
                average != null && {
                  y: matchGrade10(average),
                  label: td("player.games.avgLabel", {
                    value: formatLocalizedNumber(
                      matchGrade10(average),
                      1,
                      locale,
                    ),
                  }),
                }
              }
              ariaLabel={td("player.games.gradeByMatch")}
              tip={(point) => (
                <TipBody
                  title={`${opponent(point.row).name} · ${shortDate(point.row.date, locale)}`}
                  rows={[
                    [
                      td("club.standings.compFallback"),
                      point.row.league || "—",
                    ],
                    [
                      t("common.matchGrade"),
                      formatLocalizedNumber(
                        matchGrade10(point.row.grade),
                        1,
                        locale,
                      ),
                    ],
                    [
                      attack ? td("player.games.goalsAstTip") : nameOf(cols[0]),
                      attack
                        ? goalsAndAssists(point.row)
                        : observed(point.row[cols[0]]),
                    ],
                  ]}
                />
              )}
            />
          ) : (
            <p className={s.note}>{td("player.overview.notEnoughGraded")}</p>
          )}
        </Card>
        <MatchReading
          key={profile.id}
          row={selected}
          group={group}
          profile={profile}
          match={index.get(selected?.matchId)}
          rows={rows}
          onChoose={onChoose}
          opponent={opponent}
          nameOf={nameOf}
        />
      </div>
      {index.get(selected?.matchId)?.status === "finished" && (
        <PlayerPassOrigins
          key={selected.matchId}
          match={index.get(selected.matchId)}
          row={selected}
          profile={profile}
        />
      )}
      <div className={`${s.block} ${s.tableCard} ps-match-log`}>
        <div className="table-scroll">
          <table className="data-table">
            <caption className="sr-only">
              {td("player.games.periodCaption")}
            </caption>
            <thead>
              <tr>
                <th>
                  <Term label="Date">{t("report.dateCol")}</Term>
                </th>
                <th>
                  <Term label="Compétition">
                    {td("club.standings.compFallback")}
                  </Term>
                </th>
                <th>
                  <Term label="Adversaire">
                    {td("player.games.colOpponent")}
                  </Term>
                </th>
                <th>
                  <Term label="Résultat">{td("player.games.colResult")}</Term>
                </th>
                <th className={s.num}>
                  <Term label="Min">{td("player.games.colMin")}</Term>
                </th>
                {/* Before the figures, which may be wider than the page: the grade is never the one cut. */}
                <th className={s.num}>
                  <Term label="Note /10">{t("common.matchGrade")}</Term>
                </th>
                {headers(logCols)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const other = opponent(row);
                const grade = Number.isFinite(row.grade)
                  ? formatLocalizedNumber(matchGrade10(row.grade), 1, locale)
                  : null;
                return (
                  <tr
                    key={row.matchId}
                    data-selected={row === selected}
                    className="ps-game"
                  >
                    <td>{shortDate(row.date, locale)}</td>
                    <td>{row.league || "—"}</td>
                    <td>
                      {other.venue && (
                        <span style={{ color: "var(--muted)" }}>
                          {other.venue === "D"
                            ? td("player.games.homePrefix")
                            : td("player.games.awayPrefix")}
                        </span>
                      )}
                      <Link prefetch={false} href={gameHref(f, row)}>
                        {other.name}
                      </Link>
                    </td>
                    <td>
                      {other.score
                        ? `${localizeResultLetter(other.result, lang)} · ${other.score}`
                        : "—"}
                    </td>
                    <td className={s.num}>{row.minutes}′</td>
                    <td className={s.num}>
                      {grade !== null ? (
                        <PercentileBadge
                          value={gradeShade(row.grade)}
                          label={grade}
                          title={td("player.games.gradeTitle", { grade })}
                        />
                      ) : (
                        "—"
                      )}
                    </td>
                    {logCols.map((k) => (
                      <td className={s.num} key={k}>
                        {cell(row, k, isFraction(k) ? 2 : 0)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** Version C statistics: one table per family with value, median, a
 *  percentile bar, the percentile and the rank in the position cohort. */
export function PlayerScoutStats({ profile, cohorts, mode, ready }) {
  const { t, td, lang, locale } = useI18n();
  const everyFigure = useAccess("playerStats") === "open";
  const [sort, setSort] = useState("family");
  const glossary = useGlossary(lang);
  const group = profile.role?.group;
  const families = scoutFamilies(group);
  const ranked = (key) => advancedMetric(profile, key, cohorts)?.percentile;
  // By percentile, every indicator is in one table; those without a rank close it.
  const sections =
    sort === "family" || !everyFigure || !ready
      ? families
      : [
          {
            id: "all",
            keys: [...new Set(families.flatMap((family) => family.keys))].sort(
              (a, b) => {
                const [p, q] = [ranked(a), ranked(b)];
                if (p == null || q == null) return (p == null) - (q == null);
                return sort === "desc" ? q - p : p - q;
              },
            ),
          },
        ];
  const sameUnit = (key, metric) =>
    mode === "per90" || metric.unit
      ? metric.dist[2]
      : median(
          (cohorts.groups.get(group)?.profiles || []).map((peer) => {
            const v = seasonMetric(peer, key, mode);
            return v.count === peer.matches && v.minutes === peer.minutes
              ? v.value
              : null;
          }),
        );
  const passes = profile.rows.filter(
    (r) => Number.isFinite(r.passesAttempted) && Number.isFinite(r.xa),
  );
  const sum = (k) => passes.reduce((v, r) => v + r[k], 0);
  const volume = sum("passesAttempted");
  if (!ready) return <Skeleton label={td("player.loadingPeers")} lines={2} />;
  return (
    <div className={s.overview}>
      <div className={s.block}>
        <div className={s.statTools}>
          <ToneLegend />
          {everyFigure && (
            <SelectPill
              label={td("player.adv.sort")}
              value={sort}
              onChange={setSort}
              options={[
                { value: "family", label: td("player.adv.sortFamily") },
                { value: "desc", label: td("player.adv.sortDesc") },
                { value: "asc", label: td("player.adv.sortAsc") },
              ]}
            />
          )}
        </div>
        {mode !== "per90" && (
          <p className={s.note}>{td("player.x.per90Note")}</p>
        )}
      </div>
      {sections.map((section) => {
        const all = section.keys.filter((key) => SCOUT_METRICS[key]),
          rows = openKeys(all, everyFigure),
          kept = all.filter((key) => !rows.includes(key));
        const metrics = rows.map((key) =>
          advancedMetric(profile, key, cohorts),
        );
        const average = averageScore(
          metrics.filter(Boolean).map((metric) => metric.percentile),
        );
        return (
          <section className={s.block} key={section.id}>
            <div className={s.sectionHead}>
              <h2>
                {section.id === "all"
                  ? td("player.adv.all")
                  : localizePlayerFamily(section.id, td, section.title)}
              </h2>
              <p>
                {average == null
                  ? td("player.stats.unranked")
                  : td("player.stats.avgPercentile", { value: average })}
              </p>
            </div>
            {section.id === "creation" && volume > 0 && (
              <div className="ps-pass-yield">
                <span>
                  <b>
                    {formatLocalizedNumber(
                      (volume * 90) / sum("minutes"),
                      1,
                      locale,
                    )}
                  </b>{" "}
                  {td("player.x.triedPasses")}
                </span>
                <span>
                  <b>
                    {formatLocalizedNumber(
                      (sum("xa") * 100) / volume,
                      2,
                      locale,
                    )}
                  </b>{" "}
                  xA / 100 {td("player.x.attempts")}
                </span>
                <small>
                  {formatLocalizedNumber(sum("xa"), 2, locale)} xA · {volume}{" "}
                  {td("player.x.passesOver")} {passes.length}/{profile.matches}{" "}
                  {td("player.tab.games").toLowerCase()}
                </small>
              </div>
            )}
            <div className={s.tableCard}>
              <div className="table-scroll">
                <table className="data-table ps-metrics-table">
                  <thead>
                    <tr>
                      <th>
                        <Term label="Indicateur">
                          {td("player.stats.colIndicator")}
                        </Term>
                      </th>
                      <th className={s.num}>{td("player.chart.value")}</th>
                      <th className={s.num}>{td("player.chart.median")}</th>
                      <th>
                        <Term label="Position dans la cohorte">
                          {td("player.stats.colCohortPos")}
                        </Term>
                      </th>
                      <th className={s.num}>{td("player.chart.percentile")}</th>
                      <th className={s.num}>
                        <Term label="Rang">{td("player.chart.rank")}</Term>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((key, index) => {
                      const definition = SCOUT_METRICS[key];
                      const metric = metrics[index];
                      const baseline = metric ? sameUnit(key, metric) : null;
                      const value = seasonMetric(profile, key, mode).value;
                      const displayLabel = localizedLabel(key, t, td);
                      const decimals =
                        mode === "total" && !definition.ratio
                          ? definition.decimals || 0
                          : definition.unit
                            ? 1
                            : 2;
                      // Where he stands among his peers: in its column, or under the row on a phone.
                      const spread = metric && everyFigure && (
                        <DistributionStrip
                          metric={{ ...metric, label: displayLabel }}
                          showLabels={false}
                        />
                      );
                      return (
                        <React.Fragment key={key}>
                          <tr>
                            <th scope="row">
                              {metric ? (
                                <RankingTrigger
                                  target={{ type: "metric", key }}
                                >
                                  {displayLabel}
                                </RankingTrigger>
                              ) : (
                                displayLabel
                              )}
                              <Hint
                                text={metricHint(key, glossary, lang)}
                                label={displayLabel}
                              />
                              {definition.lowerIsBetter && (
                                <span style={{ color: "var(--muted)" }}>
                                  {td("player.stats.lowerIsBetter")}
                                </span>
                              )}
                            </th>
                            <td className={s.num}>
                              {formatLocalizedNumber(value, decimals, locale, {
                                unit: definition.unit || "",
                              })}
                            </td>
                            <td
                              className={s.num}
                              style={{ color: "var(--muted)" }}
                            >
                              {Number.isFinite(baseline)
                                ? formatLocalizedNumber(
                                    baseline,
                                    mode === "per90"
                                      ? metric.decimals
                                      : Math.max(1, decimals),
                                    locale,
                                    {
                                      unit: metric.unit,
                                    },
                                  )
                                : "—"}
                            </td>
                            <td className={s.barCell}>
                              {spread ? (
                                spread
                              ) : metric ? (
                                <PercentileBar value={metric.percentile} />
                              ) : (
                                <span style={{ color: "var(--muted-light)" }}>
                                  {td("player.stats.unranked")}
                                </span>
                              )}
                            </td>
                            <td className={s.num}>
                              {metric ? (
                                <PercentileBadge
                                  value={metric.percentile}
                                  label={String(metric.percentile)}
                                />
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className={s.num}>
                              {metric ? (
                                <>
                                  {formatOrdinal(metric.rank, lang)}
                                  <span style={{ color: "var(--muted-light)" }}>
                                    {" "}
                                    / {metric.peers}
                                  </span>
                                </>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                          {spread && (
                            <tr className="ps-spread">
                              <td colSpan={5}>{spread}</td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {kept.length > 0 && (
                <PlanGate
                  row
                  feature="playerStats"
                  title={kept
                    .map((key) => localizedLabel(key, t, td))
                    .join(", ")}
                >
                  {null}
                </PlanGate>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const SERIES = ["var(--club)", "var(--chart-other)", "var(--chart-other)"];
const COMPARE_VIEW_KEYS = [
  ["radar", "player.scompare.radar"],
  ["table", "player.scompare.sideBySide"],
];

/** Version C comparison: automatic comparisons, up to two peers from the
 *  position cohort, then a radar or a side-by-side table. */
export function PlayerScoutCompare({ profile, cohorts, ready, sample }) {
  const f = useFootball();
  const { t, td, locale } = useI18n();
  const group = profile.role?.group;
  const peers = cohorts.groups.get(group)?.profiles || [];
  const suggestions = useMemo(
    () => comparablePlayers(profile, cohorts),
    [profile, cohorts],
  );
  const [chosen, setChosen] = useState(null);
  const [autoId, setAutoId] = useState(null);
  const [view, setView] = useState("radar");
  const [search, setSearch] = useState("");
  const axes =
    view === "radar"
      ? PIZZA_KEYS[group] || PIZZA_KEYS.O
      : scoutFamilies(group).flatMap((family) => family.keys);
  const base = {};
  for (const key of axes) {
    const value = percentileOf(profile, key, cohorts);
    if (value != null) base[key] = value;
  }
  const keys = Object.keys(base);
  // His previous season, read once asked for: same group, competitions and minutes floor.
  const previous = usePreviousSeason({
    profile,
    group,
    keys,
    minMinutes: cohorts.minMinutes,
    enabled: autoId === "previous",
    percentileOf,
  });
  const before = previous.result;
  const peersLabel = localizePeerGroup(profile.role, td);
  const autos = [
    previous.season && {
      id: "previous",
      label: td("player.scompare.prevSeason"),
      detail: before?.profile
        ? td("player.scompare.prevDetail", {
            season: seasonShort(previous.season),
            matches: formatLocalizedNumber(before.profile.matches, 0, locale),
            minutes: formatLocalizedNumber(before.profile.minutes, 0, locale),
            suffix: before.enough
              ? ""
              : td("player.scompare.lessThanMin", {
                  min: formatLocalizedNumber(cohorts.minMinutes, 0, locale),
                }),
          })
        : autoId !== "previous"
          ? seasonShort(previous.season)
          : previous.error
            ? td("player.scompare.prevUnavailable")
            : before?.missing
              ? td("player.scompare.prevAbsent", {
                  season: seasonShort(previous.season),
                })
              : td("player.scompare.loading"),
      name: `${profile.name} · ${seasonShort(previous.season)}`,
      values: before?.profile && before.enough ? before.values : {},
    },
    {
      id: "median",
      label: td("player.scompare.medianPlayer"),
      detail: profile.role?.peers
        ? peersLabel
        : td("player.scompare.samePosition"),
      name: td("player.scompare.medianPosName"),
      dashed: true,
      values: Object.fromEntries(keys.map((key) => [key, 50])),
    },
  ].filter(Boolean);
  const auto = autos.find((item) => item.id === autoId);
  const limit = auto ? 1 : 2;
  const selected = (chosen ?? suggestions.slice(0, 1).map((p) => p.id))
    .map((id) => peers.find((item) => item.id === id))
    .filter(Boolean)
    .slice(0, limit);
  const ids = selected.map((item) => item.id);
  const needle = normalizeText(search).trim();
  const matches =
    needle.length >= 1
      ? peers
          .filter(
            (item) =>
              item.id !== profile.id &&
              !ids.includes(item.id) &&
              normalizeText(item.name).includes(needle),
          )
          .slice(0, 6)
      : [];
  const columns = [
    {
      id: profile.id,
      name: profile.name,
      sub: td("player.scompare.basePlayerSub", {
        teams: profile.teams.join(" · "),
        minutes: formatLocalizedNumber(profile.minutes, 0, locale),
      }),
      values: base,
      source: profile,
    },
    ...(auto
      ? [
          {
            id: auto.id,
            name: auto.name,
            sub: auto.detail,
            values: auto.values,
            source: auto.id === "previous" ? before?.profile : null,
            dashed: auto.dashed,
            onRemove: () => setAutoId(null),
          },
        ]
      : []),
    ...selected.map((player) => ({
      id: player.id,
      name: player.name,
      sub: td("player.scompare.peerSub", {
        teams: player.teams.join(" · "),
        minutes: formatLocalizedNumber(player.minutes, 0, locale),
      }),
      values: Object.fromEntries(
        keys.map((key) => [key, percentileOf(player, key, cohorts)]),
      ),
      source: player,
      onRemove: () => setChosen(ids.filter((value) => value !== player.id)),
    })),
  ].map((column, index) => ({ ...column, color: SERIES[index] }));
  // The radar only plots axes ranked for every column: an unranked metric
  // must not read as a zero.
  const shared = keys.filter((key) =>
    columns.every((column) => column.values[key] != null),
  );
  const series = columns.map((column) => ({
    name: column.name,
    color: column.color,
    dashed: column.dashed,
    values: Object.fromEntries(shared.map((key) => [key, column.values[key]])),
  }));
  const switcher = (
    <Segments
      label={td("player.scompare.viewAria")}
      value={view}
      onChange={setView}
      items={COMPARE_VIEW_KEYS.map(([id, key]) => [id, td(key)])}
    />
  );
  if (!ready) return <Skeleton label={td("player.loadingPeers")} lines={2} />;
  return (
    <div className={s.overview}>
      <div className={s.viewSwitch}>
        {switcher}
        {sample}
      </div>
      <section
        className={s.block}
        aria-label={td("player.scompare.comparedTitle")}
      >
        <div className={s.lineup}>
          {columns.map((column) => (
            <div
              className={s.slot}
              key={column.id}
              style={{ "--tone": column.color }}
            >
              <div>
                <strong>{column.name}</strong>
                <small>{column.sub}</small>
              </div>
              {column.onRemove && (
                <button
                  type="button"
                  className="button button-ghost"
                  aria-label={td("player.scompare.removeAria", {
                    name: column.name,
                  })}
                  onClick={column.onRemove}
                >
                  {td("player.scompare.remove")}
                </button>
              )}
            </div>
          ))}
          {columns.length < 3 && (
            <div className={s.slotSearch}>
              <label className="home-settings-search">
                <Icon name="search" />
                <input
                  type="search"
                  aria-label={td("player.scompare.searchAria")}
                  placeholder={td("player.scompare.searchPlaceholder")}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <div className={s.quickPicks}>
                {!needle &&
                  !auto &&
                  autos.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      title={item.detail}
                      onClick={() => setAutoId(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                {needle.length > 0 &&
                  !matches.length &&
                  td("club.search.noResults")}
                {(needle
                  ? matches
                  : suggestions
                      .filter((item) => !ids.includes(item.id))
                      .slice(0, auto ? 3 : 1)
                ).map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => {
                      setChosen([...ids, item.id]);
                      setSearch("");
                    }}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
      {keys.length < 3 ? (
        <p className={`${s.block} ${s.note}`}>
          {td("player.scompare.notEnough")}
        </p>
      ) : view === "radar" ? (
        <section className={`${s.block} ${s.grid2}`}>
          <Card
            title={td("player.scompare.radarTitle")}
            term="Radar de centiles"
            text={td("player.scompare.sharedCount", { count: shared.length })}
          >
            {shared.length >= 3 ? (
              <>
                <RadarChart
                  axes={shared.map((key) => ({
                    key,
                    label: localizedLabel(key, t, td),
                  }))}
                  series={series}
                  showValues={false}
                  size={460}
                />
                <SeriesLegend series={series} />
              </>
            ) : (
              <p className={s.note}>{td("player.scompare.tooFewShared")}</p>
            )}
          </Card>
          <PercentileTable columns={columns} keys={keys} />
        </section>
      ) : (
        <SideBySide
          profile={profile}
          cohorts={cohorts}
          columns={columns}
          shared={shared}
        />
      )}
      {selected[0] && (
        <Link
          className="ps-duel"
          prefetch={false}
          href={f.href("/joueurs/", {
            duel: [profile.id, ...ids].join(","),
            id: "",
            playerView: "",
          })}
        >
          {td("player.x.detailed")} · {selected.map((p) => p.name).join(", ")} →
        </Link>
      )}
      {selected.length > 0 && (
        <PlanGate
          feature="simulator"
          title={td("player.swap.title")}
          says="swap"
          art="network"
        >
          <PlayerSwap player={profile} others={selected} />
        </PlanGate>
      )}
    </div>
  );
}

function bestOf(values) {
  const known = values.filter((value) => value != null);
  return known.length ? Math.max(...known) : null;
}

function percentileCells(columns, values) {
  const best = bestOf(values);
  return values.map((value, index) => (
    <td
      key={columns[index].id}
      className={s.num}
      style={
        value != null && value === best
          ? { color: "var(--ink-strong)", fontWeight: 700 }
          : undefined
      }
    >
      {value ?? "—"}
    </td>
  ));
}

function PercentileTable({ columns, keys }) {
  const { t, td, lang } = useI18n();
  const glossary = useGlossary(lang);
  return (
    <div className={`${s.tableCard} ${s.fillTable}`}>
      <div className="table-scroll">
        <table className="data-table ps-percentiles">
          <thead>
            <tr>
              <th>
                <Term label="Indicateur">
                  {td("player.stats.colIndicator")}
                </Term>
              </th>
              {columns.map((column) => (
                <th key={column.id} className={s.num}>
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => {
              const values = columns.map((column) => column.values[key]);
              const displayLabel = localizedLabel(key, t, td);
              return (
                <tr key={key}>
                  <th scope="row">
                    {displayLabel}
                    <Hint
                      text={metricHint(key, glossary, lang)}
                      label={displayLabel}
                    />
                  </th>
                  {percentileCells(columns, values)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** « Côte à côte »: every family of indicators, one column per profile. */
function SideBySide({ profile, cohorts, columns, shared }) {
  const { t, td, lang, locale } = useI18n();
  const glossary = useGlossary(lang);
  const families = scoutFamilies(profile.role?.group)
    .map((family) => ({
      ...family,
      keys: family.keys.filter((key) =>
        columns.some((column) => column.values[key] != null),
      ),
    }))
    .filter((family) => family.keys.length);
  const averages = columns.map((column) =>
    averageScore(shared.map((key) => column.values[key])),
  );
  return (
    <section className={`${s.block} ${s.tableCard}`}>
      <div className="table-scroll">
        <table className="data-table ps-percentiles">
          <thead>
            <tr>
              <th>
                <Term label="Indicateur">
                  {td("player.mode.per90Col")} · {td("player.stats.colPosPct")}
                </Term>
              </th>
              {columns.map((column) => (
                <th
                  key={column.id}
                  className={s.num}
                  style={{ "--tone": column.color }}
                >
                  <div className={s.compareHead}>
                    <strong>{column.name}</strong>
                    <i />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          {families.map((family) => (
            <tbody key={family.id}>
              <tr className={s.groupRow}>
                <th colSpan={columns.length + 1}>
                  {localizePlayerFamily(family.id, td, family.title)}
                </th>
              </tr>
              {family.keys.map((key) => {
                const values = columns.map((column) => column.values[key]);
                const top = bestOf(values);
                const own = advancedMetric(profile, key, cohorts);
                const displayLabel = localizedLabel(key, t, td);
                return (
                  <tr key={key}>
                    <th scope="row">
                      {displayLabel}
                      <Hint
                        text={metricHint(key, glossary, lang)}
                        label={displayLabel}
                      />
                    </th>
                    {values.map((value, index) => (
                      <td key={columns[index].id} className={s.num}>
                        <span className={s.compareCell}>
                          {value != null && own && (
                            <small>
                              {formatLocalizedNumber(
                                columns[index].source
                                  ? seasonMetric(
                                      columns[index].source,
                                      key,
                                      "per90",
                                    ).value
                                  : own.dist[2],
                                own.decimals,
                                locale,
                                {
                                  unit: own.unit,
                                },
                              )}
                            </small>
                          )}
                          {value == null ? (
                            "—"
                          ) : (
                            <span
                              className={
                                value === top ? s.bestBadge : undefined
                              }
                            >
                              <PercentileBadge
                                value={value}
                                label={String(value)}
                              />
                            </span>
                          )}
                        </span>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          ))}
          <tbody>
            <tr className={s.highlight}>
              <th scope="row">
                <Term label="Moyenne des centiles">
                  {td("player.scompare.avgRow")}
                </Term>
              </th>
              {percentileCells(columns, averages)}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
