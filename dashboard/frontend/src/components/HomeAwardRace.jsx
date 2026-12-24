"use client";
import React from "react";
import Link from "next/link";
import Icon from "./Icon.jsx";
import { Media } from "./UI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { number } from "../services/format.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import BallonDorIcon from "./BallonDorIcon.jsx";

/** From the end of the Champions League quarter-finals, once the ranking exists: podium and top ten. */
export default function BallonDorRace({ ranking }) {
  const f = useFootballData();
  const { t } = useI18n();
  if (!ranking || ranking.length < 3) return null;
  const at = (rank) => ranking.find((e) => e.rank === rank);
  const podium = (p, rank) =>
    p && (
      <Link
        prefetch={false}
        className={`home-pod home-pod-${rank}`}
        href={f.href("/classement-joueurs/")}
      >
        <span className="home-pod-medal">{rank}</span>
        <Media
          defer
          name={p.name}
          url={p.imageUrl}
          className={`player-avatar${rank === 1 ? " home-avatar-xl" : " home-avatar-lg"}`}
        />
        <strong>{p.name}</strong>
        <small>{p.team}</small>
        <b>{number(p.score, 1)}</b>
        {p.position && <small>{p.position}</small>}
      </Link>
    );
  return (
    <>
      <style href="vega-overview-award-race" precedence="overview">
        {styles}
      </style>

      <section className="card home-bdo">
        <div className="home-bdo-intro">
          <span className="home-chip home-chip-gold">
            <BallonDorIcon className="home-bdo-icon" />
            {t("home.bdoRaceChip")}
          </span>
          <h2>{t("home.bdoRaceTitle")}</h2>
          <p>{t("home.bdoRaceDesc")}</p>
          <div className="home-podium">
            {podium(at(2), 2)}
            {podium(at(1), 1)}
            {podium(at(3), 3)}
          </div>
        </div>
        <div className="home-bdo-list">
          <div className="home-bdo-row is-head">
            <span>#</span>
            <span />
            <span>{t("home.colPlayer")}</span>
            <span>{t("home.colPosition")}</span>
            <span>{t("home.colScore")}</span>
          </div>
          {ranking
            .filter((e) => e.rank >= 4 && e.rank <= 10)
            .sort((a, b) => a.rank - b.rank)
            .map((p) => (
              <Link
                prefetch={false}
                key={p.rank}
                className="home-bdo-row"
                href={f.href("/classement-joueurs/")}
              >
                <span>{p.rank}</span>
                <Media
                  defer
                  name={p.name}
                  url={p.imageUrl}
                  className="player-avatar home-avatar-sm"
                />
                <span>
                  <strong>{p.name}</strong>
                  <small>{p.team}</small>
                </span>
                <span>{p.position || ""}</span>
                <b>{number(p.score, 1)}</b>
              </Link>
            ))}
          <div className="home-bdo-actions">
            <Link
              prefetch={false}
              className="button button-primary"
              href={f.href("/classement-joueurs/")}
            >
              {t("home.fullStandings")} <Icon name="arrow" />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

// The podium only loads when the award race is open.
const styles = /* CSS */ `
.home-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 22px;
  background: var(--surface-subtle);
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 500;
}
.home-chip-gold {
  background: color-mix(in srgb, var(--gold) 16%, transparent);
  color: var(--gold);
}
.home-bdo-icon {
  width: 12px;
  height: 14px;
}
.home-avatar-lg {
  width: var(--media-48);
  height: var(--media-48);
}
.home-bdo {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  gap: 24px;
  padding: 22px;
  background:
    radial-gradient(
      70% 120% at 0% 0%,
      color-mix(in srgb, var(--gold) 14%, transparent),
      transparent 60%
    ),
    var(--surface);
}
.home-bdo-intro h2 {
  margin: 10px 0 6px;
  color: var(--ink-strong);
  font-size: 28px;
  letter-spacing: -0.025em;
}
.home-bdo-intro p {
  max-width: 54ch;
  margin: 0;
  color: var(--muted);
}
.home-podium {
  display: grid;
  grid-template-columns: 1fr 1.1fr 1fr;
  align-items: end;
  gap: 10px;
  margin-top: 18px;
}
.home-pod {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 12px 10px;
  border: 0;
  border-top: 1px solid var(--border);
  background: none;
  color: inherit;
  font: inherit;
  text-align: center;
  cursor: pointer;
}
.home-pod-1 {
  padding-top: 20px;
  border-color: color-mix(in srgb, var(--gold) 45%, var(--border));
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--gold) 12%, transparent),
    var(--surface-raised) 70%
  );
}
.home-pod-medal {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  color: #111;
  font-size: 11px;
  font-weight: 700;
}
.home-pod-1 .home-pod-medal {
  background: var(--gold);
}
.home-pod-2 .home-pod-medal {
  background: var(--silver);
}
.home-pod-3 .home-pod-medal {
  background: var(--bronze);
}
.home-pod strong {
  color: var(--ink-strong);
  font-size: 13.5px;
}
.home-pod small {
  color: var(--muted);
  font-size: var(--text-xs);
}
.home-pod b {
  color: var(--ink-strong);
  font-size: 28px;
  font-weight: 800;
  line-height: 1.05;
}
.home-bdo-row {
  display: grid;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 0;
  border: 0;
  border-bottom: 1px solid var(--border);
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.home-bdo-row > :nth-child(n + 4) {
  text-align: right;
}
.home-bdo-row.is-head {
  padding-top: 0;
  color: var(--muted-light);
  font-size: var(--text-xs);
  cursor: default;
}
.home-bdo-row strong {
  display: block;
  color: var(--ink-strong);
  font-weight: 600;
}
.home-bdo-row small {
  color: var(--muted);
  font-size: 11.5px;
}
.home-bdo-row:not(.is-head):hover strong {
  color: var(--accent);
}
.home-bdo-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}
@media (max-width: 979px) {
  .home-bdo {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 640px) {
  .home-bdo {
    padding: 16px;
  }
  .home-bdo-intro h2 {
    font-size: 23px;
  }
  .home-bdo-row > :last-child {
    display: none;
  }
}
.home-bdo-row {
  grid-template-columns: 22px 28px minmax(0, 1fr) 110px 56px;
}
.home-bdo-row > :nth-child(4) {
  overflow: hidden;
  color: var(--muted);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 640px) {
  .home-bdo-row {
    grid-template-columns: 22px 28px minmax(0, 1fr) 56px;
  }
  .home-bdo-row > :nth-child(4) {
    display: none;
  }
  .home-bdo-row > :last-child {
    display: block;
  }
}

:root .home-page .home-chip {
  padding: 3px 10px;
  border-radius: 999px;
}
`;
