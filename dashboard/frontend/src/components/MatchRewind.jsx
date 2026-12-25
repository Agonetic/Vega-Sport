"use client";
import React, { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { minuteOutcome } from "../../../shared/inplay.js";
import { shareTriplet } from "../services/forecasts.js";
import { eventLens, windowOf, bySide, clock } from "../services/match-lens.js";
import { useEventWindows } from "./MatchPhases.jsx";
import { useLocalMarket } from "./MatchModels.jsx";
import { Momentum } from "./MatchLens.jsx";
import { studioStyles } from "./match-studio-styles.js";
import { lensStyles } from "./match-lens-styles.js";
import { summaryStyles } from "./match-summary-styles.js";
import { Skeleton } from "./UI.jsx";

function projected(past, minute, h, a, reds) {
  if (!past?.inplay?.profile || !past?.rates?.home || !past?.rates?.away)
    return null;
  const model = { ...past.inplay, version: past.model?.version };
  const p = minuteOutcome(
    past.rates.home,
    past.rates.away,
    minute,
    [h, a, ...reds],
    model,
    past.rho ?? 0,
    false,
    true,
  );
  return p ? shareTriplet(...p, true) : null;
}
export default function MatchRewind({ match, review, past, teamColours }) {
  const { td, t } = useI18n();
  const { data, loading } = useEventWindows(match, review?.rows);
  const local = useLocalMarket(match.id);
  const lens = useMemo(() => eventLens(data), [data]);
  const [minute, set] = useState(0),
    [running, play] = useState(false);
  const end = lens?.length ?? 90;
  useEffect(() => {
    const title = document.querySelector("title");
    if (!title) return;
    const prev = title.textContent;
    const text =
      clubLabel(match.home.name) +
      " – " +
      clubLabel(match.away.name) +
      " · Agonetic";
    title.textContent = text;
    return () => {
      if (title.textContent === text) title.textContent = prev;
    };
  }, [match.home.name, match.away.name]);
  useEffect(() => {
    if (!running || minute >= end) return;
    const timer = setTimeout(() => set(minute + 1), 1100);
    return () => clearTimeout(timer);
  }, [minute, running, end]);
  function close() {
    const url = new URL(location.href);
    url.searchParams.delete("rewind");
    url.hash = "models";
    window.history.replaceState(null, "", url);
  }
  const jump = (n) => {
    play(false);
    set(Math.max(0, Math.min(end, n)));
  };
  const view = lens
    ? windowOf(lens, { mode: "custom", lo: 0, hi: minute })
    : null;
  const goals = (s) =>
    view?.markers.filter((m) => m.side === s && m.kind === "goal").length ?? 0;
  const red = ["home", "away"].map(
    (s) =>
      bySide(view?.markers ?? [], s).filter((m) => m.kind === "red").length,
  );
  const p =
    minute < end && end === 90
      ? projected(past, minute, goals("home"), goals("away"), red)
      : null;
  const observed = local?.observations
    ?.filter((s) => s.minute <= minute)
    .at(-1);
  return (
    <section
      className="match-detail vx-replay"
      data-summary=""
      style={teamColours}
    >
      <style href="vega-match-lens" precedence="match-summary">
        {lensStyles}
      </style>
      <style href="vega-match-studio" precedence="match-summary">
        {studioStyles}
      </style>
      <style href="vega-rewind-base" precedence="match-summary">
        {summaryStyles}
      </style>
      <header className="vx-tools">
        <h2>{td("match.vx.rewind")}</h2>
        <button
          className="vx-rewind"
          type="button"
          onClick={close}
          data-return=""
        >
          {td("match.tab.analysis")}　×
        </button>
      </header>
      {loading || !review || review.loadingShots ? (
        <Skeleton label={td("match.loadingAnalyses")} lines={5} />
      ) : !view ? (
        <p>{td("match.mx.noEvents")}</p>
      ) : (
        <>
          <div className="vx-board">
            <span>{clubLabel(match.home.name)}</span>
            <b data-score-now="">
              {goals("home")}–{goals("away")}
            </b>
            <span>{clubLabel(match.away.name)}</span>
          </div>
          <div className="vx-transport">
            {[-15, -1, 0, 1, 15].map((n) => (
              <button
                type="button"
                key={n}
                data-jump={n}
                aria-label={
                  n === 0
                    ? td(running ? "match.mx.pause" : "match.mx.play")
                    : n + "′"
                }
                onClick={() => {
                  if (n) jump(minute + n);
                  else {
                    if (minute === end) set(0);
                    play(!running || minute === end);
                  }
                }}
              >
                {n === 0
                  ? running && minute < end
                    ? "Ⅱ"
                    : "▶"
                  : (n > 0 ? "+" : "") + n + "′"}
              </button>
            ))}
            <input
              aria-label={td("match.vx.period")}
              type="range"
              min="0"
              max={end}
              value={minute}
              onChange={(e) => jump(+e.target.value)}
            />
            <output>{minute}′</output>
          </div>
          <div className="vx-readout">
            {p && (
              <div>
                <span>{td("match.vx.recalc")}</span> 1 <b>{p.home}</b>{" "}
                {t("filters.result.draw")} <b>{p.draw}</b> 2 <b>{p.away}</b>
              </div>
            )}
            <span>
              {observed
                ? observed.minute + "′ · " + observed.prices.join(" · ")
                : td("match.vx.noOdds")}
            </span>
          </div>
          {!!minute && (
            <Momentum
              key={minute === 0 ? "start" : "play"}
              view={{ ...view, completeXg: Boolean(review.xgModel) }}
              maxTime={minute}
              compact
              match={match}
            />
          )}
          {view.finishes.some((f) => f.differentHalf) && (
            <div className="mx-warning">{td("match.mx.clockConflict")}</div>
          )}
          <div className="vx-log">
            {view.actions
              .filter(
                (e) => e.shot || e.ownGoal || e.entry || (e.win && e.x > 66),
              )
              .slice(-7)
              .reverse()
              .map((e) => (
                <span key={e.seq} data-club={e.side}>
                  <b>{clock(e)}</b> {e.name} ·{" "}
                  {e.ownGoal?.outcome ??
                    e.shot?.outcome ??
                    td(e.entry ? "match.vx.entries" : "match.mx.recovery")}
                </span>
              ))}
          </div>
        </>
      )}
    </section>
  );
}
