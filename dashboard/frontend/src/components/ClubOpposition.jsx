"use client";
import React from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
// A direct comparison URL can open without ever mounting a club profile.
// Register the detail dictionary on this lazy route as well.
import "../i18n/details-client.js";
import useCrestColours from "../hooks/useCrestColours.js";
import useOppositionClub from "../hooks/useOppositionClub.js";
import { ClubCrest, Skeleton } from "./UI.jsx";
import ClubPicker from "./ClubPicker.jsx";
import OppositionCard from "./OppositionCard.jsx";
import SeasonSelect from "./SeasonSelect.jsx";
import s from "./ClubOpposition.module.css";

export default function ClubOpposition({ teamA, teamB, suggestions, loading }) {
  const f = useFootballData();
  const { t, td } = useI18n();
  const a = useOppositionClub(teamA);
  const b = useOppositionClub(teamB);
  const colours = useCrestColours(a.club, b.club, { charts: false });
  const missing = !teamA ? "teamA" : !teamB ? "teamB" : null;
  const failed = [a, b].filter((state) => state.error);
  const options = suggestions.filter((c) => c.id !== teamA && c.id !== teamB);
  function select(key, club) {
    const url = new URL(window.location.href);
    url.searchParams.set(key, club.id);
    window.history.replaceState(null, "", url);
  }

  return (
    <div className={s.root} style={colours} data-club-opposition="">
      <div className={s.toolbar}>
        {[
          ["teamA", a, teamB],
          ["teamB", b, teamA],
        ].map(([key, state, other]) => (
          <div className={s.picker} key={key} data-picker={key}>
            <ClubPicker
              label={td(`opposition.${key}`)}
              value={state.club}
              exclude={other}
              loading={state.loading}
              suggestions={options.slice(0, 6)}
              onSelect={(club) => select(key, club)}
            />
          </div>
        ))}
        <SeasonSelect
          value={f.season}
          seasons={f.manifest.seasons.map(({ id }) => id)}
          onChange={f.changeSeason}
        />
      </div>
      {failed.length > 0 && (
        <p role="alert">
          {td("club.loading.failed")}{" "}
          <button
            className="inline-link"
            onClick={() => failed.forEach((state) => state.retry())}
          >
            {t("errors.retry")}
          </button>
        </p>
      )}
      {missing ? (
        <>
          <h2 className={s.title}>{td("opposition.title")}</h2>
          {loading && <Skeleton label={t("clubs.loadingClubs")} lines={5} />}
          <div
            className={s.suggestions}
            role="group"
            aria-label={td(`opposition.${missing}`)}
          >
            {options.map((club) => (
              <button
                type="button"
                key={club.id}
                onClick={() => select(missing, club)}
              >
                <ClubCrest club={club} size={24} />
                <span>{club.name}</span>
              </button>
            ))}
          </div>
        </>
      ) : a.loading || b.loading ? (
        <Skeleton label={t("research.loadingComparison")} lines={6} />
      ) : (
        !failed.length && (
          <OppositionCard
            key={teamA + teamB}
            home={a.club}
            away={b.club}
            appearances={{ home: a.appearances, away: b.appearances }}
            standalone
          />
        )
      )}
    </div>
  );
}
