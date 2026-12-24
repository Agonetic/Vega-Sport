"use client";
/* The Résumé of a match without shots (services/match-gaps.js): its goals with the running score, its cards and
 * its substitutions, each on its club's side. An own goal stands on the side it counts for. */
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { Media, Skeleton } from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { minute, scoringSide } from "./MatchSummaryShots.jsx";
import { placeOf } from "../services/match-clock.js";

const LABELS = {
  goal: "match.legendGoal",
  yellow: "match.yellowCard",
  red: "match.redCard",
  sub: "match.wcm.subOn",
};

function Event({ row }) {
  const { td } = useI18n();
  return (
    <li
      data-event={row.kind}
      data-side={row.kind === "goal" ? scoringSide(row) : row.side}
    >
      <time>{minute(row)}</time>
      <span className="ms-event-mark">
        <i aria-hidden="true">
          {row.kind === "goal" ? "⚽" : row.kind === "sub" ? "▲" : null}
        </i>
        <span className="sr-only">{td(LABELS[row.kind])}</span>
      </span>
      <span className="ms-event-who">
        {row.score && <b>{row.score}</b>}
        <strong>{row.player || "—"}</strong>
        {row.ownGoal && <small>{td("match.wcm.ownGoal")}</small>}
        {row.other && (
          <small>{td("match.forPlayer", { name: row.other })}</small>
        )}
      </span>
    </li>
  );
}

export default function MatchSummaryTimeline({ match, timeline }) {
  const { t, td } = useI18n();
  if (!timeline)
    return (
      <Skeleton
        data-page-loading=""
        label={td("match.loadingContext")}
        lines={6}
      />
    );
  const { rows, halfTime } = timeline;
  if (!rows.length) return <p className="ms-empty">{td("match.noEvents")}</p>;
  const second = rows.findIndex((row) => placeOf(row) !== "first"),
    extra = rows.findIndex((row) => row.extra);
  const parts = [
    { rows: rows.slice(0, second < 0 ? undefined : second) },
    second >= 0 && {
      title: `${t("common.halfTime")} ${halfTime || ""}`,
      rows: rows.slice(second, extra < 0 ? undefined : extra),
    },
    extra >= 0 && { title: td("match.extraTime"), rows: rows.slice(extra) },
  ].filter((part) => part && (part.title || part.rows.length));
  return (
    <section className="ms-timeline" data-match-timeline="">
      <header>
        {["home", "away"].map((side) => (
          <h2 key={side} data-side={side}>
            <Media
              name={match[side].name}
              url={match[side].imageUrl}
              kind="club"
              label
            />
            {clubLabel(match[side].name)}
          </h2>
        ))}
      </header>
      {parts.map((part, i) => (
        <React.Fragment key={i}>
          {part.title && <h3>{part.title}</h3>}
          <ol>
            {part.rows.map((row) => (
              <Event key={row.id} row={row} />
            ))}
          </ol>
        </React.Fragment>
      ))}
    </section>
  );
}
