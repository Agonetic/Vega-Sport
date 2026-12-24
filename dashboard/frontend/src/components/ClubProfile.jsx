"use client";
import React, { useState } from "react";
import { Card, Media, Skeleton } from "./UI.jsx";
import { useResource } from "../services/resources.js";
import { loadClubFacts } from "../services/club-facts.js";
import { normalizeText } from "../services/format.js";
import StadiumDialog from "./StadiumDialog.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatShortDate } from "../i18n/formatters.js";

export function ClubFacts({ club, matches, more = [] }) {
  const { td, locale } = useI18n();
  const [stadiumOpen, setStadiumOpen] = useState(false);
  const finished = matches
    .filter((m) => m.status === "finished")
    .sort((a, b) =>
      (b.timeUtc || b.date || "").localeCompare(a.timeUtc || a.date || ""),
    );
  const latest = finished[0],
    home = finished.find((m) => m.home?.id === club.id);
  const result = useResource(
    `club-facts:${club.id}:${club.country || "none"}:${latest?.id || "none"}:${home?.id || "none"}`,
    () => loadClubFacts(club.id, matches, fetch),
  );
  const value = result.value,
    wiki = value?.wiki;
  const coach = wiki?.coach || value?.observedCoach;
  const isWikiCoach = Boolean(wiki?.coach);
  const stadium = wiki?.stadium || value?.observedStadium?.name;
  const photo = (isWikiCoach ? wiki.coach.photo : null) || value?.coachPhoto;
  const photoCredit = /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(
    photo?.sourceUrl || "",
  )
    ? photo.sourceUrl
    : null;
  const alias = wiki?.stadiumAlias;
  return (
    <Card fold title={td("club.facts.title")} className="club-facts-card">
      {result.loading ? (
        <Skeleton data-page-loading="" label={td("club.facts.loading")} />
      ) : (
        <>
          <div className="club-facts-grid">
            <div className="club-coach">
              {photoCredit && (photo.author || photo.license) ? (
                // The licence's credit: on the photo (hover), its file page behind it.
                <a
                  href={photoCredit}
                  target="_blank"
                  rel="noreferrer"
                  title={td("club.facts.photoCredit", {
                    credit: [photo.author, photo.license]
                      .filter(Boolean)
                      .join(" · "),
                  })}
                >
                  <Media
                    name={coach?.name || "?"}
                    url={photo?.url}
                    className="club-coach-photo"
                  />
                </a>
              ) : (
                <Media
                  name={coach?.name || "?"}
                  url={photo?.url}
                  className="club-coach-photo"
                />
              )}
              <div className="club-fact-copy">
                <span className="club-fact-label">
                  {td("club.facts.coach")}
                </span>
                <strong>
                  {coach?.name || td("club.facts.notSpecifiedMasc")}
                </strong>
                {!isWikiCoach && (
                  <small>
                    {coach
                      ? td("club.facts.observedOn", {
                          date: formatShortDate(coach.date, locale),
                        })
                      : td("club.facts.noData")}
                  </small>
                )}
              </div>
            </div>
            <div className="club-fact">
              <span className="club-fact-label">
                {td("club.facts.stadium")}
              </span>
              {stadium ? (
                <button
                  type="button"
                  className="stadium-link"
                  onClick={() => setStadiumOpen(true)}
                >
                  {stadium}
                  <span aria-hidden="true"> ↗</span>
                </button>
              ) : (
                <strong>{td("club.facts.notSpecifiedMasc")}</strong>
              )}
              {alias && normalizeText(alias) !== normalizeText(stadium) && (
                <small>{td("club.facts.alsoCalled", { alias })}</small>
              )}
              {!wiki?.stadium && (
                <small>
                  {stadium
                    ? td("club.facts.lastHomeMatch", {
                        date: formatShortDate(
                          value.observedStadium.date,
                          locale,
                        ),
                      })
                    : td("club.facts.noData")}
                </small>
              )}
            </div>
            <div className="club-fact">
              <span className="club-fact-label">
                {td("club.facts.founded")}
              </span>
              <strong>
                {wiki?.founded || td("club.facts.notSpecifiedFem")}
              </strong>
              {!wiki?.founded && <small>{td("club.facts.noData")}</small>}
            </div>
            {more.map((fact) => (
              <div key={fact.label} className="club-fact">
                <span className="club-fact-label">{fact.label}</span>
                <strong>{fact.value}</strong>
                {fact.note && <small>{fact.note}</small>}
              </div>
            ))}
          </div>
          {stadiumOpen && stadium && (
            <StadiumDialog
              name={stadium}
              id={wiki?.stadiumId}
              clubId={club.id}
              onClose={() => setStadiumOpen(false)}
            />
          )}
        </>
      )}
    </Card>
  );
}
