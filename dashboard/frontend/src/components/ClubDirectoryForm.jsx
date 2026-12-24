"use client";
import React from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useActorRead from "../hooks/useActorRead.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatDayMonthIso } from "../i18n/formatters.js";
import {
  compactGeneration,
  supportsCompactRead,
} from "../services/compact-reads.js";
import { isExplicitPublication } from "../services/publication-change.js";
import { clubMatchIndex } from "../services/club-analysis.js";
import { teamRows } from "../services/club-scout.js";
import { goalsBesideXg, pairedPoints } from "../services/club-supported.js";
import { shortClub } from "../services/league-history.js";
import { fmt } from "./RatingBoard.jsx";
import { Media, Skeleton } from "./UI.jsx";

function Expected({ rows, total, season }) {
  const { t, td } = useI18n();
  const points = pairedPoints({ rows });
  const goals = goalsBesideXg({ rows });
  const pairs = [
    [td("club.expected.ptsXpts"), points, points.actual, points.expected],
    [td("club.expected.goalsXg"), goals.for, goals.for.goals, goals.for.xg],
    [
      td("club.goals.conceded") + " · xGA",
      goals.against,
      goals.against.goals,
      goals.against.xg,
    ],
  ].filter(([, pair]) => pair.matches);
  const title = [
    season,
    t("players.basisTotal"),
    td(pairs.length ? "club.expected.title" : "club.hero.record"),
  ].join(" · ");
  return (
    <table className="club-expected" aria-label={title} title={title}>
      {pairs.length > 0 && (
        <thead>
          <tr>
            <th scope="col">{t("home.seasonLabel")}</th>
            <th scope="col">{td("club.leagueTable.actual")}</th>
            <th scope="col">{td("player.transfer.estimate")}</th>
            <th scope="col">{td("club.leagueTable.gap")}</th>
          </tr>
        </thead>
      )}
      <tbody>
        {pairs.length
          ? pairs.map(([label, pair, actual, expected]) => {
              const delta = Number(pair.delta.toFixed(2)) || 0;
              const gain = pair === goals.against ? -delta : delta;
              return (
                <tr key={label}>
                  <th scope="row">
                    {label}
                    {pair.matches < total && (
                      <small>
                        {" "}
                        {pair.matches}/{total}
                      </small>
                    )}
                  </th>
                  <td title={td("club.leagueTable.actual")}>
                    {fmt(actual, 0)}
                  </td>
                  <td
                    title={
                      pair === points
                        ? td("chart.points.expectedPoints")
                        : t("calendar.expectedGoals")
                    }
                  >
                    {fmt(expected, 2)}
                  </td>
                  <td
                    title={t("nations.colResultsMinusExpected")}
                    className={gain > 0 ? "rb-up" : gain < 0 ? "rb-down" : ""}
                  >
                    {delta > 0 ? "+" : ""}
                    {fmt(delta, 2)}
                  </td>
                </tr>
              );
            })
          : [
              [t("home.goals"), rows.reduce((sum, r) => sum + r.gf, 0)],
              [t("home.goalsConceded"), rows.reduce((sum, r) => sum + r.ga, 0)],
              [t("home.cleanSheets"), rows.filter((r) => !r.ga).length],
            ].map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td colSpan={3}>{fmt(value, 0)}</td>
              </tr>
            ))}
      </tbody>
    </table>
  );
}

export default function ClubDirectoryForm({ club, competition = "all" }) {
  const { manifest, season, data, href, refreshManifest } = useFootballData();
  const { t, td, locale } = useI18n();
  const generation = compactGeneration(manifest);
  const compact = supportsCompactRead(manifest, "club");
  const read = useActorRead(
    manifest,
    "club",
    {
      season,
      team: club.id,
      leagues: "all",
      detail: "summary",
      limit: 100,
      generation,
      ...(manifest?.capabilities?.versionedReads?.club &&
      !isExplicitPublication(generation)
        ? { versioned: 1 }
        : {}),
    },
    {
      enabled: compact && Boolean(club.id && season && club.record.matches),
      refreshManifest,
    },
  );
  const source = compact ? read.value : data;
  if (!club.record.matches)
    return (
      <small className="rb-sub">{t("competitions.noFinishedSeason")}</small>
    );
  if (!source && read.error)
    return (
      <small className="rb-sub" role="status">
        {t("errors.dataTempUnavailable")}{" "}
        <button type="button" onClick={read.retry}>
          {t("errors.retry")}
        </button>
      </small>
    );
  if (!source) return <Skeleton className="club-form-loading" lines={4} />;

  // The European pool covers league + UEFA. Its exact sample takes precedence
  // over the domestic league filter used to find the club in the directory.
  const ids = club.matchIds ?? club.rows?.map((row) => row.match.id);
  const scope = ids && new Set(ids);
  const matches = clubMatchIndex(source).matches.filter((m) =>
    scope
      ? scope.has(m.id)
      : competition === "all" || m.leagueId === competition,
  );
  const rows = teamRows(matches, club.id);
  if (!rows.length)
    return (
      <small className="rb-sub">{td("club.standings.noDetailedStats")}</small>
    );
  return (
    <div className="club-directory-form">
      <div
        className="club-recent"
        role="group"
        aria-label={td("club.lastMatches.title")}
      >
        {rows.slice(-5).map(({ match, opponent, gf, ga, result, side }) => {
          const day = formatDayMonthIso(match.date, locale);
          const title = [
            day,
            `${club.name} ${gf}–${ga} ${opponent.name}`,
            side === "home" ? t("filters.venue.home") : t("filters.venue.away"),
          ].join(" · ");
          return (
            <Link
              key={match.id}
              prefetch={false}
              data-result={result}
              title={title}
              aria-label={title}
              href={href("/matchs/", {
                id: match.id,
                competition: match.leagueId,
                sourceSeason: season,
                tab: "results",
              })}
            >
              <small>{day}</small>
              <strong>
                {opponent.imageUrl && (
                  <Media
                    name={opponent.name}
                    kind="club"
                    url={opponent.imageUrl}
                    initials={false}
                  />
                )}
                {gf}–{ga}
              </strong>
              <span>{shortClub(opponent.name)}</span>
            </Link>
          );
        })}
      </div>
      <Expected
        rows={rows}
        season={season}
        total={scope ? club.record.matches : rows.length}
      />
    </div>
  );
}
