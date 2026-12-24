"use client";
import React from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { rankMetric, SCOUT_METRICS } from "../services/scouting.js";
import { Media } from "./UI.jsx";
import { BookmarkButton, ComparePlayerButton } from "./ResearchUI.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeMetricLabel, localizePositionBucket } from "../i18n/domain.js";
import { formatLocalizedNumber } from "../i18n/formatters.js";
import scout from "./PlayerScout.module.css";

export default function PlayerNeighbours({
  profile,
  cohorts,
  active,
  answer,
  posCol,
  globalCol,
}) {
  const f = useFootballData();
  const { t, td, lang, locale } = useI18n();
  const fr = lang === "fr";
  const { who, local, raw, club } = active;
  const name = localizePositionBucket(
    who.role?.label || raw?.position || "",
    t,
  );
  const fmt = (v, n = 0) =>
    Number.isFinite(v) ? formatLocalizedNumber(v, n, locale) : "—";
  const metric = (k) => localizeMetricLabel(k, t, SCOUT_METRICS[k].label);
  // The figures compared, closest first: the two that match best, and the one furthest apart.
  const closest = local?.parts.slice(0, Math.min(2, local.parts.length - 1));
  const gap = local?.parts.at(-1);
  const format = (k, player) =>
    fmt(rankMetric(player, k, cohorts).value, 2) +
    (SCOUT_METRICS[k].ratio ? " %" : "");
  return (
    <section>
      <div className="ps-heading">
        <h3>{td("player.tab.similar")}</h3>
        <div className="research-toolbar">
          <ComparePlayerButton compact profile={who} season={f.season} />
          <BookmarkButton
            kind="players"
            id={who.id}
            name={who.name}
            imageUrl={who.imageUrl}
            season={f.season}
            compact
          />
        </div>
      </div>
      <div className="ps-peer-focus" aria-live="polite">
        <div className={scout.similarHead}>
          <Media name={who.name} url={who.imageUrl} className="player-avatar" />
          <Link
            prefetch={false}
            className={scout.similarName}
            href={f.href("/joueurs/", {
              id: who.id,
              q: "",
              gmin: "",
              smin: "",
              stats: "",
              minutes: "1",
              playerView: "overview",
              ...(local ? {} : { league: "" }),
            })}
          >
            <strong>{who.name} ↗</strong>
            <small>
              {[
                club,
                name,
                who.leagues?.join(", "),
                Number.isFinite(raw?.score)
                  ? (fr ? "Indice de saison " : "Season index ") +
                    fmt(raw.score)
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </Link>
        </div>
        {local ? (
          <>
            <div className={scout.similarMeta}>
              <span>
                {posCol} · {fmt(who.minutes)} min
              </span>
              {Number.isFinite(raw?.minutes) && raw.minutes !== who.minutes && (
                <span>
                  {globalCol} · {fmt(raw.minutes)} min
                </span>
              )}
              <span>
                {local.parts.length} {td("player.sim.sharedMetrics")}
              </span>
            </div>
            <div className={scout.tags}>
              {fr ? "Plus proches" : "Closest"} ·{" "}
              {closest.map((key) => (
                <span key={key}>{metric(key)}</span>
              ))}
            </div>
            <table className="ps-table">
              <thead>
                <tr>
                  <th>{td("player.mode.per90Col")}</th>
                  <th>{profile.name}</th>
                  <th>{who.name}</th>
                </tr>
              </thead>
              <tbody>
                {[...closest, gap].map((key) => (
                  <tr key={key}>
                    <th scope="row">{metric(key)}</th>
                    <td>{format(key, profile)}</td>
                    <td>{format(key, who)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <small>
              {fr ? "Écart principal" : "Largest gap"} · {metric(gap)}
            </small>
          </>
        ) : (
          <small>
            {fr
              ? "Profil global uniquement · comparaison au poste indisponible"
              : "Overall match only · position comparison unavailable"}
          </small>
        )}
        <div className={scout.note}>
          {answer?.similar?.length > 0 && (
            <div>
              {globalCol} ·{" "}
              {td("player.neighbours.sub", { count: fmt(answer.compared) })}
            </div>
          )}
          <div>
            {posCol} ·{" "}
            {td("player.sim.sub", {
              role: localizePositionBucket(profile.role?.label || "", t),
              min: cohorts.minMinutes,
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
