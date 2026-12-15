"use client";
import React from "react";
import Link from "next/link";
import Icon from "./Icon.jsx";
import { Media } from "./UI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { GradePill, tally } from "./HomeGrade.jsx";
import { Kicker, shortDay, relativeDay } from "./HomeCommon.jsx";
import { weekPeriodLabel } from "../services/home-insights.js";
const capitalized = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** « Vos joueurs cette semaine » (FAILURE_MODES § 90.3, Variant A): editorial hairline card
 * inside the home bento listing each followed player's week and next club match. */
export default function YourPlayers({ players, period, now }) {
  const f = useFootballData();
  const { lang, t } = useI18n();
  if (!players?.length) return null;
  return (
    <>
      <style href="vega-overview-your-players" precedence="overview">
        {styles}
      </style>

      <article
        className="card home-trend home-week-list"
        aria-labelledby="home-yours"
      >
        <div className="home-trend-head">
          <Kicker>
            <span id="home-yours">{t("home.yourPlayersTitle")}</span>
            {period && (
              <span className="home-kicker-meta">
                · {weekPeriodLabel(period, lang)}
              </span>
            )}
          </Kicker>
          <Link
            className="inline-link"
            href={f.href("/joueurs/", { playersView: "lists" })}
            prefetch={false}
          >
            {t("research.favorites")} <Icon name="arrow" />
          </Link>
        </div>
        <ol className="home-list">
          {players.map((p) => {
            const graded = p.matches.filter((m) => Number.isFinite(m.grade));
            return (
              <li key={p.playerId}>
                <Link
                  className="home-list-row"
                  href={f.href("/joueurs/", { id: p.playerId })}
                  prefetch={false}
                >
                  <Media
                    defer
                    name={p.name}
                    url={p.imageUrl}
                    kind="player"
                    size={32}
                    className="player-avatar home-list-avatar"
                  />
                  <span className="home-list-copy">
                    <span className="home-list-name">
                      <strong>{p.name}</strong> <small>{p.team}</small>
                    </span>
                    {p.matches.length ? (
                      p.matches.map((m) => (
                        <span
                          className="home-list-line is-week"
                          key={m.matchId}
                        >
                          <span className="home-list-group">
                            <span>{shortDay(m.date, lang)}</span>
                            <span className="home-list-opponent">
                              {t("common.against", { opponent: m.opponent })}
                            </span>
                            <b className="home-list-score">
                              {m.score?.[0] ?? "–"}–{m.score?.[1] ?? "–"}
                            </b>
                          </span>
                          <span className="home-list-group">
                            <span>{number(m.minutes || 0)}′</span>
                            {tally(t, m.goals || 0, m.assists || 0).map(
                              (fact) => (
                                <span key={fact}>{fact}</span>
                              ),
                            )}
                          </span>
                        </span>
                      ))
                    ) : (
                      <span className="home-list-line">
                        {t("home.noMatchThisWeek")}
                      </span>
                    )}
                    {p.next && p.next.time >= now && (
                      <span className="home-list-line is-next">
                        <Icon name="calendar" />
                        <span>
                          <b>
                            {capitalized(
                              relativeDay(p.next.time, now, lang, t),
                            )}
                          </b>{" "}
                          · {p.next.home.name} – {p.next.away.name}
                        </span>
                      </span>
                    )}
                  </span>
                  <GradePill
                    grade={
                      graded.length
                        ? Math.max(...graded.map((m) => m.grade))
                        : null
                    }
                  />
                </Link>
              </li>
            );
          })}
        </ol>
      </article>
    </>
  );
}

// Only readers with followed players need this table.
const styles = /* CSS */ `
:root .home-page .home-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 28px;
  row-gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
:root .home-page .home-list > li {
  min-width: 0;
  border-top: 1px solid var(--border);
}
:root .home-page .home-list > li:nth-child(-n + 2) {
  border-top: 0;
}
:root .home-page .home-list-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 0;
  padding: 8px 4px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.14s ease;
}
:root .home-page .home-list-row:hover {
  background: var(--pill-track);
}
:root .home-page .home-list-row:hover .home-list-name strong {
  color: var(--accent);
}
:root .home-page .home-list-row:focus-visible {
  outline: 2px solid var(--pill-focus);
  outline-offset: 0;
}
:root .home-page .home-list-avatar {
  width: var(--media-32);
  height: var(--media-32);
  border-radius: 50%;
  background: var(--surface-subtle);
}
:root .home-page .home-list-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}
:root .home-page .home-list-name {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}
:root .home-page .home-list-name strong {
  overflow: hidden;
  color: var(--ink-strong);
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .home-page .home-list-name small {
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .home-page .home-list-line {
  display: flex;
  align-items: center;
  gap: 0;
  min-width: 0;
  overflow: hidden;
  color: var(--muted-light);
  font-size: 12px;
  white-space: nowrap;
}
:root .home-page .home-list-line > span {
  overflow: hidden;
  text-overflow: ellipsis;
}
:root .home-page .home-list-line > span + span::before,
:root .home-page .home-list-group > span + span::before {
  content: "·";
  margin: 0 6px;
}
:root .home-page .home-list-group {
  display: flex;
  min-width: 0;
  overflow: hidden;
}
:root .home-page .home-list-group > span {
  flex: none;
}
:root .home-page .home-list-group > .home-list-opponent {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
:root .home-page .home-list-group > .home-list-score {
  flex: none;
  margin-left: 0.3em;
}
:root .home-page .home-list-line.is-next > span::before {
  content: none;
}
:root .home-page .home-list-line b {
  color: var(--ink);
  font-weight: 600;
}
:root .home-page .home-list-line.is-next {
  gap: 5px;
  color: var(--muted);
  font-size: 11.5px;
}
:root .home-page .home-list-line.is-next svg {
  flex: none;
  width: 13px;
  height: 13px;
}
@media (min-width: 1181px) {
  :root .home-page .home-span-6 .home-list {
    grid-template-columns: minmax(0, 1fr);
  }
  :root .home-page .home-span-6 .home-list > li:nth-child(-n + 2) {
    border-top: 1px solid var(--border);
  }
  :root .home-page .home-span-6 .home-list > li:first-child {
    border-top: 0;
  }
}
@media (max-width: 900px) {
  :root .home-page .home-list {
    grid-template-columns: minmax(0, 1fr);
  }
  :root .home-page .home-list > li:nth-child(-n + 2) {
    border-top: 1px solid var(--border);
  }
  :root .home-page .home-list > li:first-child {
    border-top: 0;
  }
}
@media (max-width: 640px) {
  :root .home-page .home-list-row {
    padding: 10px 4px;
  }
  :root .home-page .home-list-name {
    display: grid;
    gap: 0;
  }
  :root .home-page .home-list-line.is-week {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }
  :root .home-page .home-list-line.is-week > .home-list-group + .home-list-group::before {
    content: none;
  }
  :root .home-page .home-list-line.is-week > .home-list-group {
    max-width: 100%;
  }
}
`;
