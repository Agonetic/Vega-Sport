"use client";
import React from "react";
import { useResearch } from "../hooks/ResearchContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";

function Star() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m12 2.8 2.96 5.94 6.56.97-4.76 4.62 1.13 6.53L12 17.77l-5.89 3.09 1.13-6.53-4.76-4.62 6.56-.97Z" />
    </svg>
  );
}

export function FollowPlayer({ player }) {
  const research = useResearch(),
    { t } = useI18n();
  const id = player.playerId;
  if (!id) return null;
  const selected = research.isFavorite("players", id);
  return (
    <button
      type="button"
      className="research-bookmark home-star"
      aria-pressed={selected}
      disabled={!research.ready}
      aria-label={t(
        selected ? "research.removeFavoriteAria" : "research.addFavoriteAria",
        { name: player.name },
      )}
      onClick={() =>
        research.toggleFavorite({
          kind: "players",
          id,
          name: player.name,
          imageUrl: player.imageUrl,
          season: player.season,
        })
      }
    >
      <Star />
    </button>
  );
}
