"use client";
// Under a forecast: what became of the times the site said as much, and the bench of this match
// (docs/FAILURE_MODES_TOOLS.md, FR-9 and LK-5).
import React from "react";
import Link from "next/link";
import { FIVE_IDS } from "../../../shared/competition-scope.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useTools } from "../i18n/tools.js";
import { siteFile } from "../services/again.js";
import { track } from "../services/forecast-track.js";
import { above99, previewChances } from "../services/cup-matches.js";
import { useResource } from "../services/resources.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { ToolButton } from "./ToolLink.jsx";

export default function TrackRecord({ match, forecast, onBench }) {
  const f = useFootballData();
  const { td, lang } = useI18n();
  const { tl, ready } = useTools();
  const known = FIVE_IDS.has(match.leagueId);
  const table = useResource(
    "forecast-track",
    () => siteFile("/data/forecast-track.json"),
    known,
  );
  if (!ready) return null;
  const chance = Math.max(...previewChances(forecast));
  const past = known && track(table.value, chance),
    percent = new Intl.NumberFormat(lang, {
      style: "percent",
      maximumFractionDigits: 0,
    }).format;
  return (
    <>
      {past && (
        <div data-track-record="">
          <dt>
            {tl("track.said", {
              said: above99(chance)
                ? "> " + percent(0.99)
                : percent(Math.round(chance * 100) / 100),
            })}
          </dt>
          <dd>
            <Link
              prefetch={false}
              href={f.href("/matchs/", {
                tab: "record",
                ligue: match.leagueId,
              })}
            >
              {tl("track.was", { happened: percent(past.happened) })} →
            </Link>
            <small>
              {tl("track.cases", { count: past.count.toLocaleString(lang) })}
            </small>
          </dd>
        </div>
      )}
      {onBench && (
        <div data-bench-link="">
          <dt>{tl("link.bench")}</dt>
          <dd>
            <ToolButton onClick={onBench}>{td("match.bench")}</ToolButton>
          </dd>
        </div>
      )}
    </>
  );
}
