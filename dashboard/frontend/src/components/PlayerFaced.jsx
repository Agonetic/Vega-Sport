"use client";
import React, { useId } from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { usePlayerFaced } from "../services/player-faced.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeFacedSummary } from "../i18n/details-client.js";
import { Missing } from "./UI.jsx";
import s from "./PlayerScout.module.css";

/** A goalkeeper's shots on target faced in the season, and the goals he kept out of them. */
export default function PlayerFaced({ id }) {
  const f = useFootballData();
  const { td, lang, locale } = useI18n();
  const heading = useId();
  const read = usePlayerFaced(f.season, id);
  const summary = localizeFacedSummary(read.value, td, lang, locale);
  if (!summary) return <Missing read={read} title={td("player.faced.title")} />;
  return (
    <section className={s.card} aria-labelledby={heading}>
      <div className={s.cardHead}>
        <div>
          <h3 id={heading}>{td("player.faced.title")}</h3>
          <p>{td("player.x.trackedShots") + summary.headline}</p>
        </div>
      </div>
      <p className={s.note}>{summary.reading}</p>
    </section>
  );
}
