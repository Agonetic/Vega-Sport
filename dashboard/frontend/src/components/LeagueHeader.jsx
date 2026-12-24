"use client";
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatDayMonthIso } from "../i18n/details-client.js";
import { localizeCompetitionCountry } from "../i18n/countries.js";
import { Media, Segments } from "./UI.jsx";
import { EditionPageHead } from "./EditionHeader.jsx";
import { leagueStyles } from "./league-styles.js";

export function LeagueHeader({
  competition,
  imageUrl,
  season,
  editions,
  onSeason,
  bar,
  views,
  view,
  changeView,
  matches,
}) {
  const { t, lang, locale } = useI18n();
  const date = matches?.reduce(
    (latest, m) =>
      m.status === "finished" && m.date > latest ? m.date : latest,
    "",
  );

  return (
    <>
      <style href="vega-league-standings" precedence="competition">
        {leagueStyles}
      </style>
      <EditionPageHead
        rowClassName="ls-head"
        label={t("competitions.seasonAria")}
        season={season}
        editions={editions}
        onSeason={onSeason}
        bar={bar}
        title={
          <div className="ls-title" data-league={competition.id}>
            <Media
              className="crest ls-watermark"
              url={imageUrl}
              initials={false}
            />
            <Media
              className="crest ls-crest edition-logo"
              url={imageUrl}
              initials={false}
            />
            <div>
              <h1>{competition.name}</h1>
              <span>
                {[
                  localizeCompetitionCountry(competition, lang),
                  season.replace(/\/(\d\d)(\d\d)$/, "/$2"),
                  formatDayMonthIso(date, locale),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
          </div>
        }
      >
        <Segments
          label={t("competitions.viewAria")}
          value={view}
          items={views}
          onChange={changeView}
        />
      </EditionPageHead>
    </>
  );
}
