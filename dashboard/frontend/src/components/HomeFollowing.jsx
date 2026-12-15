"use client";
import React, { useState } from "react";
import Link from "next/link";
import TopBarActions from "./TopBarActions.jsx";
import { Media, Modal } from "./UI.jsx";
import Icon from "./Icon.jsx";
import { useResearch } from "../hooks/ResearchContext.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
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

/** Same active list as the player directory. Keep the dialog outside the phone top bar. */
export default function HomeFollowing({ performances, season }) {
  const { currentList } = useResearch(),
    { t } = useI18n(),
    f = useFootballData();
  const [open, setOpen] = useState(false);
  const saved = currentList.entries
    .filter((entry) => entry.kind === "players")
    .map((entry) => ({ ...entry, playerId: entry.id }));
  const players = saved.length
    ? saved
    : [
        ...new Map(
          performances.filter((p) => p?.playerId).map((p) => [p.playerId, p]),
        ).values(),
      ].slice(0, 5);
  return (
    <>
      <TopBarActions>
        <button
          className="home-following"
          type="button"
          aria-label={t("home.following")}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <Star />
          <span>{t("home.following")}</span>
        </button>
      </TopBarActions>
      {open && (
        <Modal
          className="home-following-panel"
          title={t("home.following")}
          onClose={() => setOpen(false)}
        >
          <h3>{saved.length ? currentList.name : t("home.alsoShone")}</h3>
          {players.map((p) => (
            <div className="home-follow-row" key={p.playerId}>
              <Link
                prefetch={false}
                href={f.href("/joueurs/", { id: p.playerId, q: "" })}
              >
                <Media kind="player" name={p.name} url={p.imageUrl} size={32} />
                {p.name}
              </Link>
              <FollowPlayer player={{ ...p, season: p.season || season }} />
            </div>
          ))}
          <Link
            prefetch={false}
            className="inline-link"
            href={f.href("/joueurs/", { playersView: "lists" })}
          >
            {t("research.favorites")} <Icon name="arrow" />
          </Link>
        </Modal>
      )}
    </>
  );
}
