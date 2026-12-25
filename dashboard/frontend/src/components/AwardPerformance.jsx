"use client";
import React from "react";
import Link from "next/link";
import { formatDayMonthIso } from "../i18n/details-client.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useResource } from "../services/resources.js";
import {
  compactGeneration,
  readCompactPages,
} from "../services/compact-reads.js";
import { actorReadParams } from "../services/actor-reads.js";
import { usePlayerPower } from "../services/ballon-dor.js";
import { awardPlayerSummary } from "../services/award-player-summary.js";
import { matchGrade10 } from "../services/grades.js";
import { Media } from "./UI.jsx";
import { KeeperShots, RoleAxes } from "./PowerPlayerAnalysis.jsx";
import { Panel, fmt } from "./RatingBoard.jsx";

function useSeason(f, player, before) {
  const season = f.season,
    generation = compactGeneration(f.manifest);
  return useResource(
    `award-stats:${season}:${player}:${generation}:${before || ""}`,
    async ({ signal }) => {
      const { pages } = await readCompactPages(
        "player",
        // The player's page asks the same: one answer for both, at one address that no publication changes.
        actorReadParams(f.manifest, "player", { id: player, season }),
        { signal },
      );
      const summary = awardPlayerSummary(
        pages.flatMap((p) => p.appearances || []),
        player,
        season,
        before,
      );
      const matches = new Map(
        pages.flatMap((p) => p.matches || []).map((m) => [m.id, m]),
      );
      return {
        ...summary,
        recent: summary.recent.map((game) => {
          const match = matches.get(game.matchId);
          const opponent =
            match?.home?.id === game.teamId
              ? match?.away
              : match?.away?.id === game.teamId
                ? match?.home
                : null;
          return { ...game, opponent };
        }),
      };
    },
    Boolean(player && season),
  );
}

function RoleProfile({ player, season }) {
  const { t } = useI18n();
  const power = usePlayerPower(season, player);
  if (!power) return null;
  const position = power.positions?.find(
    (p) => p.judged && p.positionKey === power.role,
  );
  const keeper = power.role === "goalkeeper";
  if (!keeper && !position?.talents) return null;
  return (
    <div className="rb-analysis">
      <div className="rb-nav">
        <strong>
          {t("ranking.colScore")} · {fmt(power.score)}
          {power.provisional && (
            <small> · {t("ranking.provisionalRank")}</small>
          )}
        </strong>
        <span>
          {t(`ranking.position.${power.role}`)}{" "}
          {power.roleRank && (
            <>
              {" "}
              · #{fmt(power.roleRank, 0)} / {fmt(power.roleCount, 0)}
            </>
          )}
        </span>
      </div>
      {keeper ? (
        <KeeperShots season={season} id={player} />
      ) : (
        <RoleAxes position={position} />
      )}
    </div>
  );
}

function Recent({ games }) {
  const f = useFootballData(),
    { t, locale } = useI18n();
  if (!games.length) return null;
  return (
    <div className="award-recent">
      <span>{t("home.formGrades", { count: games.length })}</span>
      <div>
        {games.map((game) => {
          const grade = matchGrade10(game.grade);
          const day = formatDayMonthIso(game.date, locale);
          const description = [
            day,
            game.opponent?.name,
            game.league,
            game.minutes + " min",
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <Link
              key={game.matchId}
              prefetch={false}
              href={f.href("/matchs/", {
                id: game.matchId,
                competition: game.leagueId,
                sourceSeason: f.season,
                tab: "results",
              })}
              title={description}
              aria-label={
                description + " · " + t("directory.grade") + " " + fmt(grade)
              }
            >
              {game.opponent && (
                <Media
                  kind="club"
                  className="crest"
                  name={game.opponent.name}
                  url={game.opponent.imageUrl}
                />
              )}
              <small>{day}</small>
              <strong>{fmt(grade)}</strong>
              <span className="award-track">
                <i style={{ width: grade == null ? "0%" : grade * 10 + "%" }} />
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function Lines({ players, summary, keeper }) {
  const { t } = useI18n();
  const duel = players.length === 2;
  const keys = keeper
    ? [
        "saves",
        "goalsConceded",
        "longBallsAccurate",
        "passesAccurate",
        "recoveries",
      ]
    : [
        "goals",
        "xg",
        "assists",
        "xa",
        "chancesCreated",
        "duelsWon",
        "recoveries",
      ];
  return (
    <div
      className="award-lines"
      role="table"
      aria-label={t("report.seasonStatsCaption")}
    >
      <div className="award-stat-labels" role="row">
        <span role="columnheader">
          {duel ? t("directory.per90") : t("nav.allCompetitions")}
        </span>
        {duel ? (
          players.map((row) => (
            <span
              role="columnheader"
              key={row.playerId}
              className="rb-name"
              title={row.name}
            >
              {row.name}
            </span>
          ))
        ) : (
          <>
            <span role="columnheader">{t("players.basisTotal")}</span>
            <span role="columnheader">{t("directory.per90")}</span>
          </>
        )}
      </div>
      {duel && (
        <div role="row">
          <span role="rowheader">{t("report.minutes")}</span>
          {summary.map((s, i) => (
            <span role="cell" key={i}>
              {fmt(s?.minutes, 0)}
            </span>
          ))}
        </div>
      )}
      {keys.map((key) => {
        const metrics = summary.map((s) => s?.metric(key));
        if (!metrics.some(Boolean)) return null;
        const label =
          key === "xg"
            ? "xG"
            : key === "xa"
              ? "xA"
              : key === "goalsConceded"
                ? t("metrics.src.goalsConceded")
                : key === "longBallsAccurate"
                  ? t("metrics.src.accurateLongBalls")
                  : t(`metrics.${key}`);
        return (
          <div role="row" key={key}>
            <span role="rowheader">{label}</span>
            {!duel && (
              <span role="cell">
                {fmt(metrics[0].total, key === "xg" || key === "xa" ? 2 : 0)}
              </span>
            )}
            {metrics.map((metric, i) => (
              <span role="cell" key={i}>
                {fmt(metric?.rate, 2)}
                {metric && metric.minutes !== summary[i].minutes && (
                  <small> · {fmt(metric.minutes, 0)} min</small>
                )}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export default function AwardPerformance({ players, keeper, before }) {
  const { t, locale } = useI18n(),
    f = useFootballData();
  const [a, b] = players;
  const first = useSeason(f, a.playerId, before),
    second = useSeason(f, b?.playerId, before);
  const resources = b ? [first, second] : [first],
    failed = resources.find((r) => r.error);
  const data = first.value;
  return (
    <section className="award-stats">
      <Panel
        title={t("footer.performance")}
        tools={
          <span
            className="rb-sub"
            title={
              !b && data?.starts != null
                ? t("directory.starts") + " · " + fmt(data.starts, 0)
                : undefined
            }
          >
            {!b && data ? (
              <>
                {fmt(data.count, 0)} {t("ranking.matches").toLocaleLowerCase()}{" "}
                · {fmt(data.minutes, 0)} min
              </>
            ) : before ? (
              f.season + " · < " + formatDayMonthIso(before, locale)
            ) : (
              f.season
            )}
          </span>
        }
      >
        {failed ? (
          <span className="rb-pills">
            {t("errors.dataTempUnavailable")}
            <button type="button" onClick={failed.retry}>
              {t("errors.retry")}
            </button>
          </span>
        ) : resources.some((r) => !r.value) ? (
          <span className="rb-sub" role="status">
            {t("ui.loading")}
          </span>
        ) : resources.every((r) => !r.value.count) ? (
          <span className="rb-sub">{t("metrics.empty")}</span>
        ) : (
          <Lines
            {...{ players, keeper }}
            summary={resources.map((r) => r.value)}
          />
        )}
        {!b && data && <Recent games={data.recent} />}
      </Panel>
      {!b && <RoleProfile player={a.playerId} season={f.season} />}
    </section>
  );
}
