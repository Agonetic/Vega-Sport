"use client";
// Under a forecast: what became of the times the site said as much, and the bench of this match
// (docs/FAILURE_MODES_TOOLS.md, FR-9 and LK-5).
import React from "react";
import Link from "next/link";
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useTools } from "../i18n/tools.js";
import { track } from "../services/forecast-track.js";
import { useResource } from "../services/resources.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { ToolButton } from "./ToolLink.jsx";

export default function TrackRecord({ match, chance, onBench }) {
  const f = useFootballData();
  const { td, lang } = useI18n();
  const { tl, ready } = useTools();
  const known = EUROPE_FOCUS.slice(0, 5).some((l) => l.id === match.leagueId);
  const table = useResource(
    "forecast-track",
    () =>
      fetch("/data/forecast-track.json").then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(r.status)),
      ),
    known,
  );
  if (!ready) return null;
  const past = known && track(table.value, chance),
    percent = new Intl.NumberFormat(lang, {
      style: "percent",
      maximumFractionDigits: 0,
    }).format;
  return (
    <>
      {past && (
        <div data-track-record="">
          <dt>{tl("track.said", { said: percent(chance) })}</dt>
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
