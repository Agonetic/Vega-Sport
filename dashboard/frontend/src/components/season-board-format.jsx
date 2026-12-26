"use client";
import React from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatDayMonthIso } from "../i18n/details-client.js";
import { number } from "../services/format.js";
import { Media } from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";

const finite = Number.isFinite;
export const fmt = (n, digits = 1) => (finite(n) ? number(n, digits) : "–");
export const signed = (n, digits = 1) => {
  if (!finite(n)) return "–";
  const half = 0.5 * 10 ** -digits;
  return (n >= half ? "+" : n <= -half ? "−" : "") + fmt(Math.abs(n), digits);
};
export const tone = (n) =>
  n >= 0.05 ? "sb-plus" : n <= -0.05 ? "sb-minus" : undefined;
/** Round, except where rounding would claim that an outcome is certain or impossible. */
export function percent(p, digits = 1) {
  if (!finite(p)) return "–";
  const edge = 0.5 * 10 ** -(digits + 2);
  const step = 10 ** -digits;
  if (p > 0 && p < edge) return "<" + fmt(step, digits) + "%";
  if (p < 1 && p > 1 - edge) return ">" + fmt(100 - step, digits) + "%";
  return fmt(100 * p, digits) + "%";
}
export const Crest = ({ club, ...props }) => (
  <Media
    className="crest"
    name={club.name}
    url={club.imageUrl || club.image_url}
    {...props}
  />
);

/** From red to green around the league's usual chance of winning. The figure is always printed too. */
export function oddsColor(win) {
  if (!finite(win)) return undefined;
  const t = Math.max(-1, Math.min(1, (win - 0.38) / 0.3));
  return `color-mix(in oklab,var(--sb-${t < 0 ? "minus" : "plus"}) ${Math.round(Math.abs(t) * 100)}%,var(--muted))`;
}

export function useMatchText() {
  const { td, locale } = useI18n();
  const f = useFootballData();
  const day = (match) => formatDayMonthIso(match.date, locale) || "–";
  const venue = (match) =>
    td(match.home ? "match.homeShort" : "match.awayShort");
  return {
    day,
    venue,
    odds: (m) =>
      m.win == null
        ? ""
        : `${td("club.upcoming.win")} ${percent(m.win, 0)} · ${td("club.upcoming.draw")} ${percent(m.draw, 0)} · ${td("club.upcoming.loss")} ${percent(m.loss, 0)}`,
    link: (match, competition, season) =>
      f.href("/matchs/", {
        id: match.id,
        competition: competition.id,
        sourceSeason: season,
        ...(match.points == null ? { view: "context" } : { tab: "results" }),
      }),
  };
}

/** An upcoming opponent: filled at home, outlined away. */
export function FixtureChip({ match, competition, season }) {
  const text = useMatchText();
  const name = clubLabel(match.opponent.name);
  const lines = [
    `${name} · ${text.venue(match)} · ${text.day(match)}`,
    text.odds(match),
  ];
  return (
    <Link
      className="sb-chip"
      prefetch={false}
      data-home={match.home}
      data-tip={lines.filter(Boolean).join("\n")}
      aria-label={lines.filter(Boolean).join(" · ")}
      href={text.link(match, competition, season)}
      style={{ "--sb-odds": oddsColor(match.win) }}
    >
      <Crest club={match.opponent} />
      {match.win == null ? "–" : Math.round(100 * match.win)}
    </Link>
  );
}
