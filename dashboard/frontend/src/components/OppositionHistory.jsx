"use client";
import React, { useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { date, number } from "../services/format.js";
import { ClubCrest } from "./UI.jsx";
import s from "./OppositionAnalysis.module.css";

export default function History({
  team,
  sample,
  role,
  digits,
  reference,
  max,
  colour,
  unit = "",
}) {
  const f = useFootballData();
  const { td } = useI18n();
  const [detail, setDetail] = useState(null);
  return (
    <div className={s.history} style={{ "--team": colour }}>
      <div className={s.legend}>
        <ClubCrest club={team} size={20} />
        <strong>{team.name}</strong>
        <span>{role}</span>
        <b>
          {number(sample.mean ?? sample.median, digits ?? 1)}
          {unit}
        </b>
      </div>
      <div
        className={s.bars}
        role="group"
        aria-label={`${team.name} · ${role} · ${td("club.formAria")}`}
      >
        {sample.series.map(({ value, match, opponent }) => {
          const label = [
            date(match.date || match.timeUtc),
            opponent.name,
            number(value, digits ?? 0) + (value !== null ? unit : ""),
          ].join(" · ");
          return (
            <Link
              key={match.id}
              href={f.href("/matchs/", {
                id: match.id,
                competition: match.leagueId || "",
                sourceSeason: match.season || "",
              })}
              prefetch={false}
              aria-label={label}
              onMouseEnter={() => setDetail(label)}
              onMouseLeave={() => setDetail(null)}
              onFocus={() => setDetail(label)}
              onBlur={() => setDetail(null)}
            >
              <span>
                {number(value, Number.isInteger(value) ? 0 : (digits ?? 0))}
              </span>
              <i
                data-missing={value === null || undefined}
                style={{
                  height: value > 0 ? `${(value / max) * 100}%` : "2px",
                }}
              />
            </Link>
          );
        })}
        {reference != null && (
          <i
            className={s.reference}
            style={{ bottom: `${(reference / max) * 100}%` }}
          />
        )}
        {detail && <span className={s.detail}>{detail}</span>}
      </div>
    </div>
  );
}
