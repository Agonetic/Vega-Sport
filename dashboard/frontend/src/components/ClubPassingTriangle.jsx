"use client";
import React from "react";
import { passingFacts, useClubPassing } from "../services/club-passing.js";
import { Card } from "./ClubScoutUI.jsx";
import { Missing } from "./UI.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import s from "./ClubScout.module.css";

/** The players a club's passing runs through the most. */
export default function ClubPassingTriangle({ id, season }) {
  const { td, formatNumber } = useI18n();
  const read = useClubPassing(season, id);
  const facts = passingFacts(read.value);
  if (!facts) return <Missing read={read} title={td("club.passing.title")} />;
  return (
    <Card
      title={td("club.passing.title")}
      term="Circuits de passes"
      text={td("club.passing.text")}
    >
      <dl className={s.facts}>
        {facts.map((fact) => {
          const label =
            fact.label === "Triangle le plus utilisé"
              ? td("club.passing.triangle")
              : fact.label === "Duo le plus lié"
                ? td("club.passing.pair")
                : fact.label;
          return (
            <div key={fact.label}>
              <dt>{label}</dt>
              <dd>
                {formatNumber(fact.passes)}{" "}
                <small>{td("club.passing.passesUnit")}</small>
              </dd>
              <small>{fact.players}</small>
            </div>
          );
        })}
      </dl>
    </Card>
  );
}
