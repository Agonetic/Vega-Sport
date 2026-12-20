"use client";
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeCountry } from "../i18n/countries.js";
import { countryLabel } from "../services/competition-selector.js";
import { useClubSearch } from "../services/club-scout.js";
import { MenuItem, SearchMenu, clubStyles as c } from "./ClubScoutUI.jsx";

/** Search across all published competitions, excluding the other selection. */
export default function ClubPicker({
  value,
  exclude,
  label,
  suggestions,
  suggestionsLabel,
  onSelect,
  loading,
}) {
  const { t, td, lang } = useI18n();
  const search = useClubSearch();
  return (
    <SearchMenu
      label={label}
      placeholder={td("club.compare.placeholder")}
      suggestionsLabel={suggestionsLabel}
      suggestions={suggestions}
      search={async (query, signal) =>
        (await search(query, signal))
          .filter((club) => club.id !== exclude)
          .map((club) => ({
            id: club.id,
            name: club.name,
            imageUrl: club.imageUrl,
            meta: [
              club.country && (localizeCountry(club.country, lang) || countryLabel(club.country)),
              club.league,
            ]
              .filter(Boolean)
              .join(" · "),
          }))
      }
      button={
        value ? (
          <MenuItem item={value} meta={value.meta} />
        ) : (
          <span className={c.muted}>{loading ? t("clubs.loadingTeam") : td("club.compare.chooseClub")}</span>
        )
      }
      renderItem={(item) => <MenuItem item={item} meta={item.meta} />}
      onSelect={onSelect}
    />
  );
}
