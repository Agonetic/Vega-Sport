import Link from "next/link";
import React from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import {
  nationalFlagCode,
  nationalTeamName,
} from "../services/national-flags.js";
import Icon from "./Icon.jsx";
import NationalFlag from "./NationalFlag.jsx";
import { Media } from "./UI.jsx";
import MatchForecastBar from "./MatchForecastBar.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import {
  formatClock,
  formatShortDate,
  formatLocalizedDate,
  useVisitorTimeZone,
} from "../i18n/formatters.js";
import { localizeCountry } from "../i18n/countries.js";
import { measuredXg } from "../services/match-gaps.js";
const OFF_KEYS = {
  postponed: "calendar.postponed",
  canceled: "calendar.canceled",
  abandoned: "calendar.abandoned",
};

export function MatchLink({
  match,
  week,
  showKickoff = false,
  leagueLayout = false,
  externalHref,
  nationalTeams = false,
  liveTick = null,
  liveOdds = null,
}) {
  const f = useFootballData(),
    { t, td, lang, locale } = useI18n(),
    timeZone = useVisitorTimeZone(),
    m = match.home
      ? {
          ...match,
          home: { ...match.home, score: match.home.score ?? match.score_home },
          away: { ...match.away, score: match.away.score ?? match.score_away },
          status:
            match.status ||
            (match.finished === false ? "not_started" : undefined),
        }
      : f.client.normalizedRemote(match);
  const kickoffValue = match.time_utc || match.timeUtc || m.timeUtc;
  const kickoffTime = kickoffValue ? Date.parse(kickoffValue) : NaN;
  const kickoff = Number.isFinite(kickoffTime)
    ? formatClock(kickoffTime, locale, timeZone)
    : t("calendar.timeTbd");
  // A date without its time is the same day everywhere.
  const [dated, dateZone] = Number.isFinite(kickoffTime)
    ? [kickoffValue, timeZone]
    : [m.date, "UTC"];
  const hasCoreScore =
    Number.isFinite(m.home?.score) && Number.isFinite(m.away?.score);
  const activeLive = Boolean(liveTick?.tone && m.status !== "finished");
  const isLiveOver = Boolean(activeLive && liveTick.isOver);
  const isLiveAbandoned = Boolean(
    activeLive && liveTick.tone === "over" && !isLiveOver,
  );
  const isUpcomingRow = m.status === "not_started" && !activeLive;
  const offLabel =
    !activeLive && !hasCoreScore && OFF_KEYS[m.status]
      ? t(OFF_KEYS[m.status])
      : null;
  const linkable = Boolean(
    m.id &&
    !match.fixtureIdentityUncertain &&
    !String(m.id).startsWith("uefa:"),
  );
  const Tag = externalHref ? "a" : linkable ? Link : "div";
  const teamName = (team) => {
    if (!team?.name) return td("match.teamUnknown");
    if (leagueLayout) return clubLabel(team.name);
    if (!nationalTeams) return team.name;
    const named = nationalTeamName(team.name, m.season);
    return localizeCountry(named, lang) || named;
  };
  const teamLogo = (team) =>
    nationalTeams && nationalFlagCode(team?.name, m.season) ? (
      <NationalFlag name={team.name} season={m.season} />
    ) : (
      <Media name={team?.name} url={team?.imageUrl} />
    );
  const livePenSuffix = liveTick?.penalties
    ? ` (${number(liveTick.penalties[0])}–${number(liveTick.penalties[1])} ${t("common.penaltiesShort")})`
    : "";
  const scoreDisplay = isLiveOver
    ? liveTick.scores
      ? `${number(liveTick.scores[0])} – ${number(liveTick.scores[1])}${livePenSuffix}`
      : liveTick.clock
    : isLiveAbandoned
      ? liveTick.clock
      : activeLive
        ? liveTick.scores
          ? `${number(liveTick.scores[0])} – ${number(liveTick.scores[1])}${livePenSuffix} · ${liveTick.clock}`
          : liveTick.clock
        : m.status === "suspended"
          ? hasCoreScore
            ? `${number(m.home?.score)} – ${number(m.away?.score)} · ${t("calendar.suspended")}`
            : t("calendar.suspended")
          : offLabel
            ? offLabel
            : m.status === "not_started"
              ? showKickoff
                ? kickoff
                : t("calendar.upcoming")
              : `${number(m.home?.score)} – ${number(m.away?.score)}`;
  const showXg =
    leagueLayout &&
    m.status === "finished" &&
    measuredXg(match.xg_home, match.xg_away).every(
      (xg) => xg !== null && xg >= 0,
    );
  const rowForecast = isUpcomingRow
    ? match.forecast
    : activeLive && !isLiveOver && !isLiveAbandoned && liveOdds?.isLive
      ? liveOdds
      : null;
  return (
    <Tag
      className="match-row"
      data-live-tone={activeLive ? liveTick.tone : undefined}
      {...(externalHref
        ? { target: "_blank", rel: "noreferrer" }
        : linkable
          ? { prefetch: false }
          : {})}
      href={
        externalHref ||
        (linkable
          ? f.href("/matchs/", {
              tab: showKickoff && isUpcomingRow ? "upcoming" : "results",
              ...(showKickoff && isUpcomingRow ? { from: "upcoming" } : {}),
              ...(week ? { week } : {}),
              id: m.id,
              competition: match.league?.id || m.leagueId || "",
              sourceSeason: match.season || m.season || "",
            })
          : undefined)
      }
    >
      <span className="match-date">
        {leagueLayout
          ? formatLocalizedDate(dated, locale, {
              day: "numeric",
              month: "short",
              timeZone: dateZone,
            })
          : formatShortDate(dated, locale, dateZone)}
      </span>
      <span className="match-teams">
        <span className="team-name home-team">
          <span>{teamName(m.home)}</span>
          {teamLogo(m.home)}
        </span>
        <strong className="score">{scoreDisplay}</strong>
        <span className="team-name">
          {teamLogo(m.away)}
          <span>{teamName(m.away)}</span>
        </span>
        {showXg && (
          <span className="ls-game-xg">
            <span>{number(match.xg_home, 2)}</span>
            <span>xG</span>
            <span>{number(match.xg_away, 2)}</span>
          </span>
        )}
        {rowForecast && (
          <MatchForecastBar
            home={teamName(m.home)}
            away={teamName(m.away)}
            forecast={rowForecast}
          />
        )}
      </span>
      <span className="match-league">
        {typeof m.league === "string"
          ? m.league
          : m.league?.name || match.league?.name}
      </span>
      <Icon name="arrow" />
    </Tag>
  );
}
