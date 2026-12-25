"use client";
import Link from "next/link";
import React from "react";
import Icon from "./Icon.jsx";
import { Media } from "./UI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import { zonedDay } from "../services/fixtures.js";
import { formatClock, useVisitorTimeZone } from "../i18n/formatters.js";
import {
  leagueOf,
  shortCompetition,
  upcomingDayOrder,
} from "../services/home-insights.js";
import {
  clubLabel,
  countdown,
  fixtureHref,
  Kicker,
  ordinal,
  shortDay,
} from "./HomeCommon.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";

/**
 * « À l'affiche » (VI-48): a countdown to the main game, then the others in kickoff order; only
 * matches to come (home-upcoming.js: chooseBillboard from the API's billboard, else today's choice).
 */
export function NextMatches({ highlights, ranks, competitions, now }) {
  const f = useFootballData();
  const { lang, t, locale } = useI18n();
  const timeZone = useVisitorTimeZone();
  if (!highlights.length) return null;
  const [main] = highlights,
    rest = highlights.slice(1, 5).sort(upcomingDayOrder);
  const competition = (fixture) =>
    competitions.get(leagueOf(fixture)) || { name: fixture.league?.name };
  const side = (team, featured = false) => {
    const rank = ranks.get(team.id);
    return (
      <span className="home-fixture-club" title={team.name}>
        <Media
          defer
          name={team.name}
          url={team.image_url}
          kind="club"
          size={featured ? 32 : 20}
        />
        <strong>{clubLabel(team.name)}</strong>
        {rank && (
          <span className="sr-only">
            {t("home.inLeague", { rank: ordinal(rank.rank, lang) })}
          </span>
        )}
      </span>
    );
  };
  const c = competition(main.fixture);
  const date = (time) => shortDay(zonedDay(time, timeZone), lang);
  return (
    <article className="card home-next">
      <div className="home-card-head">
        <Kicker>{t("home.nextBillboard")}</Kicker>
        <Link
          className="inline-link"
          href={f.href("/matchs/")}
          prefetch={false}
        >
          {t("nav.calendar")} <Icon name="arrow" />
        </Link>
      </div>
      <Link
        className="home-feature-game"
        href={fixtureHref(f, main.fixture)}
        prefetch={false}
      >
        {side(main.fixture.home_team, true)}
        <span title={countdown(main.time, now, t)}>
          <small data-league={shortCompetition(leagueOf(main.fixture))}>
            <Media
              defer
              name={c.name || ""}
              url={c.imageUrl}
              className="crest home-crest-xs"
            />
            {date(main.time)}
          </small>
          <b>{formatClock(main.time, locale, timeZone)}</b>
        </span>
        {side(main.fixture.away_team, true)}
      </Link>
      <ul className="home-fixtures">
        {rest.map(({ fixture, time }) => (
          <li key={fixture.id}>
            <Link href={fixtureHref(f, fixture)} prefetch={false}>
              <small>{date(time)}</small>
              {side(fixture.home_team)}
              <b>{formatClock(time, locale, timeZone)}</b>
              {side(fixture.away_team)}
              <small title={competition(fixture).name}>
                {shortCompetition(leagueOf(fixture), competition(fixture).name)}
              </small>
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}

/** Season progress while the full award standings are unavailable. */
export function BallonDorTeaser({ progress, raceOpen }) {
  const f = useFootballData(),
    { t } = useI18n();
  const share = Number.isFinite(progress)
    ? Math.min(100, Math.max(0, Math.round(progress * 100)))
    : null;
  return (
    <Link
      prefetch={false}
      className="home-award"
      href={f.href("/classement-joueurs/")}
    >
      <img
        src="/trophies/ballon-or.webp"
        width="96"
        height="104"
        loading="lazy"
        alt=""
      />
      <div className="home-award-copy">
        <h2>{t("home.awardTitle")}</h2>
        <span>{t(raceOpen ? "home.bdoDescOpen" : "home.awardHint")}</span>
      </div>
      {share !== null && (
        <span className="home-award-progress">
          {number(share)}% {t("home.bdoSeasonPlayed")}
          <i>
            <span style={{ width: `${share}%` }} />
          </i>
        </span>
      )}
      <span className="home-award-action">
        {t("home.viewRace")} <Icon name="arrow" />
      </span>
    </Link>
  );
}
