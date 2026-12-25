"use client";
import React, { useState } from "react";
import Link from "next/link";
import Icon from "./Icon.jsx";
import { Media, Segments } from "./UI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  Kicker,
  clubLabel,
  ordinal,
  fixtureHref,
  relativeDay,
} from "./HomeCommon.jsx";
import { countLabel } from "./HomeGrade.jsx";
import { playerLeaderboardHref } from "../services/player-leaderboard.js";
import { formatClock, useVisitorTimeZone } from "../i18n/formatters.js";
import { shortCompetition } from "../services/home-insights.js";
/** Goals scored against expected goals: who finishes above or below their chances. */
function Finishing({ leaders, scopeIds, favourites = null }) {
  const f = useFootballData(),
    { t } = useI18n(),
    [mode, setMode] = useState("clinical");
  const list = leaders[mode];
  if (!leaders.clinical.length && !leaders.wasteful.length) return null;
  const max = Math.max(1, ...list.map((p) => Math.max(p.goals, p.xg))) * 1.08;
  return (
    <article
      className="card home-trend home-finishing"
      aria-label={t("home.finishingKicker")}
    >
      <div className="home-trend-head">
        <Kicker>{t("home.finishingEfficiency")}</Kicker>
        <Segments
          label={t("home.finishingEfficiency")}
          value={mode}
          items={[
            ["clinical", t("home.finishingClinical")],
            ["wasteful", t("home.finishingWasteful")],
          ]}
          onChange={setMode}
        />
      </div>
      <div className="home-columns home-finish-head">
        <span>{t("home.colPlayer")}</span>
        <span>
          <i />
          xG
          <i />
          {t("home.goals")}
        </span>
        <span>G − xG</span>
      </div>
      <ol className="home-dumbbells">
        {list.map((p) => {
          const delta = p.goals - p.xg,
            lo = (Math.min(p.goals, p.xg) / max) * 100,
            hi = (Math.max(p.goals, p.xg) / max) * 100;
          return (
            <li
              key={p.playerId}
              data-player-id={p.playerId}
              data-followed={favourites?.has(p.playerId) || undefined}
            >
              <button
                type="button"
                onClick={() => f.setPlayer(p.lastId)}
                title={`${countLabel(t, "common.goal", p.goals)} · ${number(p.xg, 1)} xG`}
              >
                <Media
                  defer
                  name={p.name}
                  url={p.imageUrl}
                  className="player-avatar home-avatar-sm"
                />
                <span className="home-dumbbell-copy">
                  <span className="home-dumbbell-name">
                    <strong>{p.name}</strong>{" "}
                    <small>
                      {clubLabel(p.team)}
                      <span className="sr-only">
                        {" "}
                        · {countLabel(t, "common.goal", p.goals)},{" "}
                        {number(p.xg, 1)} xG
                      </span>
                    </small>
                  </span>
                  <span className="home-dumbbell-track" aria-hidden="true">
                    <i
                      className="home-dumbbell-line"
                      style={{ left: `${lo}%`, width: `${hi - lo}%` }}
                    />
                    <i
                      className="home-dumbbell-xg"
                      style={{ left: `${(p.xg / max) * 100}%` }}
                    />
                    <i
                      className={`home-dumbbell-goals${delta < 0 ? " is-below" : ""}`}
                      style={{ left: `${(p.goals / max) * 100}%` }}
                    />
                  </span>
                </span>
                <b className={delta >= 0 ? "is-up" : "is-down"}>
                  {delta >= 0 ? "+" : "−"}
                  {number(Math.abs(delta), 1)}
                </b>
              </button>
            </li>
          );
        })}
      </ol>
      <Link
        prefetch={false}
        className="inline-link home-trend-more"
        href={playerLeaderboardHref(f, mode, scopeIds)}
      >
        {t("nav.allPlayers")} <Icon name="arrow" />
      </Link>
    </article>
  );
}

/** Season scorers and assist providers, switched like the finishing card. A row opens
 * the player's page, not his last match. */
function SeasonScorers({ leaders, scopeIds, favourites = null }) {
  const f = useFootballData(),
    { t } = useI18n(),
    [mode, setMode] = useState("goals");
  const list = leaders[mode] || [];
  if (!leaders.goals.length && !leaders.assists?.length) return null;
  const goals = mode === "goals";
  const heading = goals
    ? t("home.seasonScorersTitle")
    : t("home.seasonAssistersTitle");
  return (
    <article
      className="card home-trend home-season-scorers"
      aria-label={heading}
    >
      <div className="home-trend-head">
        <Kicker>{t("home.leaders")}</Kicker>
        <Segments
          label={t("home.rankingLabel")}
          value={mode}
          items={[
            ["goals", t("home.scorersTab")],
            ["assists", t("home.assistersTab")],
          ]}
          onChange={setMode}
        />
      </div>
      <div className="home-columns home-leaders-head">
        <span>{t("home.colPlayer")}</span>
        <span title={t("home.matchesPlayed")}>{t("home.apps")}</span>
        <span>{goals ? "xG" : "xA"}</span>
        <span>{t(goals ? "home.goals" : "home.assistsShort")}</span>
      </div>
      <ol className="home-scorers-list">
        {list.map((p, i) => (
          <li
            key={p.playerId}
            data-player-id={p.playerId}
            data-followed={favourites?.has(p.playerId) || undefined}
          >
            <Link
              prefetch={false}
              href={f.href("/joueurs/", { id: p.playerId })}
            >
              <span className="home-scorer-rank">{i + 1}</span>
              <Media
                defer
                name={p.name}
                url={p.imageUrl}
                className="player-avatar home-avatar-sm"
              />
              <strong title={p.team}>
                {p.name}
                <span className="sr-only"> · {p.team}</span>
              </strong>
              <small>{number(p.apps)}</small>
              <small>{number(goals ? p.xg : p.xa, 1)}</small>
              <b>{number(goals ? p.goals : p.assists)}</b>
            </Link>
          </li>
        ))}
      </ol>
      <Link
        prefetch={false}
        className="inline-link home-trend-more"
        href={playerLeaderboardHref(f, mode, scopeIds)}
      >
        {t("nav.allPlayers")} <Icon name="arrow" />
      </Link>
    </article>
  );
}

function WinStreak({ streak, competitions, next, now }) {
  const f = useFootballData();
  const { lang, t, locale } = useI18n();
  const timeZone = useVisitorTimeZone();
  if (!streak) return null;
  const c = competitions.get(streak.leagueId);
  return (
    <article className="card home-trend home-streak">
      <div className="home-trend-head">
        <Kicker>{t("home.streak")}</Kicker>
        <Media
          defer
          name={streak.name}
          url={streak.imageUrl}
          kind="club"
          size={24}
        />
      </div>
      <div className="home-record">
        <b>{streak.streak}</b>
        <div>
          <Link href={f.href("/clubs/", { id: streak.id })} prefetch={false}>
            {clubLabel(streak.name)}
          </Link>
          <small>
            {t("home.winsInARow")}
            {c?.name && ` · ${c.name}`}
          </small>
        </div>
      </div>
      <span className="home-streak-dots" aria-hidden="true">
        {Array.from({ length: Math.min(streak.streak, 20) }, (_, i) => (
          <i key={i} />
        ))}
      </span>
      <p className="home-trend-lead">
        {t("home.streakLead", {
          rank: ordinal(streak.rank, lang),
          comp: "",
          points: streak.points,
          played: streak.played,
        })}
      </p>
      {next && (
        <Link
          className="home-streak-next"
          href={fixtureHref(f, next.fixture)}
          prefetch={false}
        >
          <span>
            <small>{t("home.nextTest")}</small>
            <small>
              {relativeDay(next.time, now, lang, t, timeZone)} ·{" "}
              {formatClock(next.time, locale, timeZone)}
            </small>
          </span>
          <span>
            <span>
              <Media
                defer
                name={next.fixture.home_team.name}
                url={next.fixture.home_team.image_url}
                className="crest"
              />
              <strong>{next.fixture.home_team.name}</strong>
            </span>
            <span>–</span>
            <span>
              <strong>{next.fixture.away_team.name}</strong>
              <Media
                defer
                name={next.fixture.away_team.name}
                url={next.fixture.away_team.image_url}
                className="crest"
              />
            </span>
          </span>
        </Link>
      )}
    </article>
  );
}

/** The meanest defence of the followed leagues. */
function BestDefence({ defence, contenders = [], competitions }) {
  const f = useFootballData();
  const { lang, t } = useI18n();
  if (!defence) return null;
  const c = competitions.get(defence.leagueId);
  return (
    <article
      className="card home-trend home-defence"
      aria-label={t("home.defenceKicker")}
    >
      <div className="home-trend-head">
        <Kicker>{t("home.defence")}</Kicker>
        <Media
          defer
          name={defence.name}
          url={defence.imageUrl}
          kind="club"
          size={24}
        />
      </div>
      <Link
        className="home-record"
        href={f.href("/clubs/", { id: defence.id })}
        prefetch={false}
      >
        <b>{number(defence.perGame, 2)}</b>
        <div>
          <strong>{clubLabel(defence.name)}</strong>
          <small>{t("home.goalsConcededPerMatch")}</small>
        </div>
      </Link>
      <dl className="home-defence-stats">
        <div>
          <dt>{t("home.matchesPlayed")}</dt>
          <dd>{number(defence.played)}</dd>
        </div>
        <div>
          <dt>{t("home.goalsConceded")}</dt>
          <dd>{number(defence.goalsAgainst)}</dd>
        </div>
        <div>
          <dt>{t("home.cleanSheets")}</dt>
          <dd>{number(defence.cleanSheets)}</dd>
        </div>
        <div>
          <dt>{t("home.cleanSheetRate")}</dt>
          <dd>{number((100 * defence.cleanSheets) / defence.played)} %</dd>
        </div>
        <div>
          <dt>{t("home.rankingLabel")}</dt>
          <dd>
            {ordinal(defence.rank, lang)}
            {c?.name ? ` · ${shortCompetition(defence.leagueId, c.name)}` : ""}
          </dd>
        </div>
      </dl>
      {contenders.length > 0 && (
        <ol className="home-defence-rivals" start={2}>
          {contenders.map((team, index) => (
            <li key={team.id}>
              <Link href={f.href("/clubs/", { id: team.id })} prefetch={false}>
                <span className="home-defence-rank">{index + 2}</span>
                <Media
                  defer
                  name={team.name}
                  url={team.imageUrl}
                  className="crest home-crest-md"
                />
                <span className="home-table-club" title={team.name}>
                  {clubLabel(team.name)}
                  <span className="sr-only">
                    {t("home.defenceRivalMeta", {
                      goals: team.goalsAgainst,
                      played: team.played,
                    })}
                  </span>
                </span>
                <span className="home-defence-rate">
                  <b>{number(team.perGame, 2)}</b>
                  <small>{t("home.goalPerMatchShort")}</small>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

export default function SeasonTables({
  hasFinishing,
  hasScorers,
  leaders,
  favourites,
  scopeIds,
  streak,
  streakNext,
  defence,
  defences,
  competitions,
  now,
}) {
  const seasonCards =
    Number(hasFinishing) +
    Number(hasScorers) +
    Number(Boolean(streak || defence));
  const seasonSpan = (usual) =>
    seasonCards === 1
      ? "home-span-12"
      : seasonCards === 2
        ? "home-span-6"
        : usual;

  return (
    <>
      <style href="vega-overview-season-tables" precedence="overview">
        {styles}
      </style>

      <>
        {hasFinishing && (
          <div className={seasonSpan("home-span-5")}>
            <Finishing
              leaders={leaders}
              favourites={favourites}
              scopeIds={scopeIds}
            />
          </div>
        )}
        {hasScorers && (
          <div className={seasonSpan("home-span-4")}>
            <SeasonScorers
              leaders={leaders}
              favourites={favourites}
              scopeIds={scopeIds}
            />
          </div>
        )}
        {(streak || defence) && (
          <div className={`${seasonSpan("home-span-3")} home-stack`}>
            <WinStreak
              streak={streak}
              competitions={competitions}
              next={streakNext}
              now={now}
            />
            <BestDefence
              defence={defence}
              contenders={defences.slice(1)}
              competitions={competitions}
            />
          </div>
        )}
      </>
    </>
  );
}

// These tables load as a group when the selected season has player or club statistics.
const styles = /* CSS */ `
.home-dumbbells,
.home-scorers-list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.home-finishing .home-dumbbells {
  flex: 1;
  align-content: space-between;
}
.home-season-scorers .home-scorers-list {
  flex: 1;
  align-content: space-between;
}
.home-defence-rivals {
  display: grid;
  padding: 0;
  list-style: none;
}
.home-defence-rivals a {
  display: grid;
  grid-template-columns: 12px 22px minmax(0, 1fr) auto;
  align-items: center;
  border-top: 1px solid var(--border);
  color: inherit;
}
.home-defence-rivals small,
.home-defence-rank {
  color: var(--muted);
  font-size: var(--text-xs);
}
.home-defence-rate {
  text-align: right;
}
.home-dumbbells button,
.home-scorers-list a {
  display: grid;
  align-items: center;
  width: 100%;
  padding: 6px 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.home-dumbbells button:hover strong,
.home-scorers-list a:hover strong {
  color: var(--accent);
}
.home-dumbbell-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.home-dumbbell-name strong {
  color: var(--ink-strong);
}
.home-dumbbell-track {
  position: relative;
  display: block;
  height: 16px;
}
.home-dumbbell-track i {
  position: absolute;
}
.home-dumbbell-line {
  top: 7px;
  height: 2px;
  background: var(--border-strong);
}
.home-dumbbell-xg,
.home-dumbbell-goals {
  top: 3px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  transform: translateX(-50%);
}
.home-dumbbell-xg {
  border: 2px solid var(--muted);
  background: var(--surface);
}
.home-dumbbell-goals {
  background: var(--home-win);
}
.home-dumbbell-goals.is-below {
  background: var(--home-loss);
}
.home-dumbbells .is-up {
  color: var(--home-win);
}
.home-dumbbells .is-down {
  color: var(--home-loss);
}
.home-scorers-list strong {
  color: var(--ink-strong);
}
.home-scorers-list b {
  color: var(--ink-strong);
}
.home-streak-dots {
  display: flex;
  flex-wrap: wrap;
}
.home-streak-dots i {
  width: 14px;
  background: var(--home-win);
}
.home-streak-next {
  display: block;
  margin-top: auto;
  padding: 10px 12px;
  border: 0;
  border-top: 1px solid var(--border);
  background: none;
  color: inherit;
}
.home-streak-next:hover {
  border-color: var(--border-strong);
}
.home-streak-next > span {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.home-streak-next > span:first-child {
  color: var(--muted);
  font-size: var(--text-xs);
}
.home-streak-next > span:last-child {
  margin-top: 8px;
}
.home-streak-next > span > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.home-streak-next strong {
  overflow: hidden;
  color: var(--ink-strong);
  font-size: var(--text-md);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.home-defence {
  color: inherit;
}
.home-defence:hover {
  border-color: var(--border-strong);
}
.home-defence-stats {
  display: grid;
  gap: 0;
}
.home-defence-stats div {
  display: flex;
  justify-content: space-between;
  border-top: 1px solid var(--border);
}
.home-defence-stats dd {
  margin: 0;
  color: var(--ink-strong);
  font-weight: 600;
}
.home-scorer-rank {
  font-size: var(--text-xs);
}



@media (min-width: 760px) and (max-width: 979px) {
  .home-page .home-span-5:has(> .home-finishing),
  .home-page .home-span-4:has(> .home-season-scorers) {
    grid-column: span 6;
  }
}
:root main.workspace.home-page {
  .home-finishing {
    --diff-width: 52px;
  }
  .home-finish-head {
    grid-template-columns: minmax(0, 1fr) 40% var(--diff-width);
    gap: 8px;
  }
  .home-finish-head span:nth-child(2) {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    letter-spacing: 0;
    text-transform: none;
    font-weight: 450;
  }
  .home-finish-head i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1px solid currentColor;
  }
  .home-finish-head i + i {
    background: currentColor;
    margin-left: 10px;
  }
  .home-dumbbells,
  .home-scorers-list {
    gap: 0;
    align-content: stretch;
    grid-auto-rows: 1fr;
  }
  .home-dumbbells li,
  .home-scorers-list li {
    border-top: 1px solid var(--border);
  }
  .home-dumbbells button {
    height: 100%;
    min-height: 52px;
    grid-template-columns: 30px minmax(0, 1fr) var(--diff-width);
    gap: 9px;
    padding-block: 5px;
  }
  .home-dumbbell-copy {
    display: grid;
    grid-template-columns: 1fr 44%;
    gap: 6px;
    align-items: center;
    min-width: 0;
  }
  .home-dumbbell-name {
    min-width: 0;
  }
  .home-dumbbell-track {
    margin-inline: 4px;
  }
  .home-dumbbell-track > i {
    box-shadow: none;
  }
  .home-dumbbells button > b,
  .home-scorers-list a > b {
    font-size: 15px;
    text-align: right;
    font-weight: 620;
    letter-spacing: -0.02em;
  }
  .home-season-scorers {
    --leader-cols: 44px 39px 43px;
  }
  .home-leaders-head {
    grid-template-columns: minmax(0, 1fr) var(--leader-cols);
    gap: 8px;
  }
  .home-leaders-head span {
    white-space: nowrap;
    letter-spacing: 0.01em;
  }
  .home-scorers-list a {
    height: 100%;
    min-height: 42px;
    padding: 4px 0;
    grid-template-columns: 16px 28px minmax(0, 1fr) var(--leader-cols);
    gap: 8px;
  }
  .home-scorers-list small {
    text-align: right;
    font-size: 12px;
  }
  .home-scorer-rank {
    color: var(--overview-secondary);
    text-align: left;
  }
  .home-stack:has(.home-streak) {
    gap: 22px;
  }
  .home-stack .home-streak {
    flex: none;
  }
  .home-record {
    display: flex;
    align-items: center;
    gap: 15px;
    margin-bottom: 12px;
  }
  .home-record b {
    font-size: clamp(35px, 3.2vw, 45px);
    line-height: 1.02;
    letter-spacing: -0.055em;
    font-weight: 660;
    color: var(--home-win);
  }
  .home-record :is(strong, a) {
    display: block;
    font-weight: 580;
    font-size: 14px;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }
  .home-record small,
  .home-streak .home-trend-lead {
    display: block;
    color: var(--overview-secondary);
    font-size: 11.5px;
    font-weight: 430;
    line-height: 1.4;
    margin: 4px 0 0;
  }
  .home-streak-dots {
    gap: 4px;
    margin: 2px 0 5px;
  }
  .home-streak-dots i {
    flex: 1;
    height: 10px;
    border-radius: 1px;
    max-width: 23%;
  }
  .home-streak-next {
    margin: 8px 0 0;
  }
  .home-defence .home-record b {
    color: var(--overview-blue);
    font-size: clamp(31px, 2.7vw, 39px);
    font-weight: 550;
  }
  .home-defence-stats {
    margin: 4px 0 0;
  }
  .home-defence-stats div {
    padding: 5px 0;
    min-height: 28px;
    font-size: 12px;
  }
  .home-defence-stats dt {
    color: var(--overview-secondary);
  }
  .home-defence-rivals {
    margin: 0;
    gap: 0;
  }
  .home-defence-rivals a {
    min-height: 42px;
    padding: 6px 0;
    gap: 9px;
  }
  .home-defence-rivals .home-defence-rate small {
    display: none;
  }
  .home-defence-rate b {
    font-size: 14px;
    font-weight: 560;
  }
}
@media (max-width: 1180px) {
  :root main.workspace.home-page {
    .home-season-scorers {
      --leader-cols: 37px 32px 38px;
    }
    .home-scorers-list a,
    .home-leaders-head {
      gap: 5px;
    }
    .home-scorers-list strong,
    .home-dumbbell-name strong {
      font-size: 12px;
    }
    .home-finishing {
      --diff-width: 40px;
    }
  }
}
@media (min-width: 641px) and (max-width: 979px) {
  :root main.workspace.home-page {
    .home-stack:has(.home-streak) > .home-trend {
      flex: 1 1 270px;
    }
  }
}
@media (max-width: 640px) {
  :root main.workspace.home-page {
    .home-scorers-list > li:nth-child(n + 6),
    .home-dumbbells > li:nth-child(n + 6) {
      display: list-item;
    }
    .home-dumbbells button {
      gap: 6px;
    }
  }
}
@media (max-width: 359px) {
  :root main.workspace.home-page {
    .home-season-scorers {
      --leader-cols: 33px 30px 35px;
    }
  }
}
`;
