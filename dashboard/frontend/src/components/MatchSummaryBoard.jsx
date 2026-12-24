"use client";
import React, { useMemo, useState } from "react";
import useMatchSection from "../hooks/useMatchSection.js";
import useMatchTeams from "../hooks/useMatchTeams.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { teamStatsByPeriod, teamStatsFlagged } from "../services/match-tabs.js";
import {
  creationComparison,
  matchXg,
  teamXg,
  xgName,
  replayShots,
  replayWithoutMinute,
  sharedActivity,
} from "../services/match-summary.js";
import { shareTriplet } from "../services/forecasts.js";
import { number } from "../services/format.js";
import { clubLabel } from "./HomeCommon.jsx";
import { Modal, Media } from "./UI.jsx";
import { Hint, Term } from "./Hint.jsx";
import Icon from "./Icon.jsx";
import { shotCount, minute } from "./MatchSummaryShots.jsx";
import { Activity } from "./MatchSummaryTrends.jsx";

const sides = ["home", "away"];
const show = (n, d = 0) => (Number.isFinite(n) ? number(n, d) : "—");

// The prematch forecast and a replay conditioned on the recorded shots
// answer different questions. Do not present them as successive live updates.
function Chances({ match, replay, start, onNetwork, without, active }) {
  const { td, t } = useI18n();
  const scenarios = [];
  if (start?.minute === 0)
    scenarios.push(["start", td("match.live.kickoff"), start]);
  if (replay) scenarios.push(["replay", td("match.review.fromShots"), replay]);
  if (without)
    scenarios.push([
      "without",
      td("match.review.without", { time: minute(active) }),
      without,
    ]);
  if (!scenarios.length) return null;
  const results = ["home", "draw", "away"];
  return (
    <section className="ms-baseline">
      <header>
        <h2>
          {td("match.review.outcomes")}
          {replay && (
            <Hint
              label={td("match.review.fromShots")}
              text={td(
                without
                  ? "match.review.whyWithout"
                  : "match.review.assumptions",
              )}
            />
          )}
        </h2>
        {onNetwork && (
          <button type="button" className="ms-network" onClick={onNetwork}>
            {td("match.review.open")} <Icon name="arrow" />
          </button>
        )}
      </header>
      <div className="ms-odds-table">
        <div className="ms-odds-labels">
          <span />
          {results.map((side) => (
            <span key={side} data-side={side}>
              {side === "draw"
                ? t("filters.result.draw")
                : clubLabel(match[side].name)}
            </span>
          ))}
        </div>
        {scenarios.map(([key, title, values]) => {
          const shares = shareTriplet(values.home, values.draw, values.away);
          return (
            <div key={key} data-scenario={key}>
              <span>{title}</span>
              {results.map((side) => (
                <b key={side} data-side={side}>
                  {shares[side]}
                  <i>
                    <i style={{ width: `${values[side] * 100}%` }} />
                  </i>
                </b>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function MatchReading({ review, chart, onNetwork, onStats, active }) {
  const { match } = review;
  const { td, t } = useI18n();
  const stats = useMatchSection(match, "stats");
  const advanced = useMatchTeams(match);
  const heat = useMatchSection(match, "heatmaps");
  const [open, setOpen] = useState(false);
  const counts = useMemo(
    () => teamStatsByPeriod(stats.data).All?.total_shots,
    [stats.data],
  );
  const replay = useMemo(
    () => (teamStatsFlagged(match) ? null : replayShots(review, counts)),
    [review, counts, match],
  );
  const without = useMemo(
    () => replay && replayWithoutMinute(review, counts, active),
    [replay, review, counts, active],
  );
  // The team figure needs no complete list of shots, as the replay does.
  const total = teamStatsFlagged(match) ? null : matchXg(review, replay);
  const comparison = creationComparison(replay, total);
  const data = Object.fromEntries(
    sides.map((side) => [
      side,
      advanced.data?.teams?.find((r) => r.team?.id === match[side].id),
    ]),
  );
  const cells = useMemo(() => sharedActivity(heat.data), [heat.data]);
  const fields = [
    [
      "field_tilt",
      "Field tilt",
      (side) => data[side]?.territory?.field_tilt,
      0,
      " %",
    ],
    [
      "box",
      td("match.review.box"),
      (side) => data[side]?.territory?.box_entries,
      0,
    ],
    [
      "xt",
      <Term label="xT">xT</Term>,
      (side) => data[side]?.possession_value?.xt_total,
      2,
    ],
    [
      "shots",
      t("home.statShots"),
      (side) =>
        replay?.counts[side] ??
        (!teamStatsFlagged(match) ? counts?.[side] : null),
      0,
    ],
    [
      "perShot",
      td("match.live.xgPerShot"),
      (side) =>
        total && (replay?.counts ?? counts)?.[side]
          ? total[side] / (replay?.counts ?? counts)[side]
          : null,
      3,
    ],
    [
      "xg",
      teamXg(match) ? "xG" : xgName(review, td),
      (side) => total?.[side],
      2,
    ],
  ].filter(([, , read]) => sides.some((side) => Number.isFinite(read(side))));
  const showOdds = replay || chart?.start?.minute === 0;
  // Without a shot or a figure there is nothing to analyse either: no link to an empty tab.
  const analyse = review.bare && !fields.length && !cells ? null : onNetwork;
  if (!fields.length && !showOdds && !analyse) return null;
  const headline = comparison
    ? td("match.review.efficiency", {
        team: clubLabel(match[comparison.side].name),
        gap: show(comparison.gap, 2),
        fewer: shotCount(comparison.fewer, t),
      })
    : td("match.review.profile");
  return (
    <div className="ms-reading">
      {fields.length > 0 && (
        <section className="ms-compare">
          <header>
            <h2>{headline}</h2>
            {onStats && (
              <button
                type="button"
                className="ms-see"
                title={td("match.tab.stats")}
                aria-label={td("match.tab.stats")}
                onClick={onStats}
              >
                <Icon name="external" />
              </button>
            )}
          </header>
          <div className="ms-clubs" style={{ "--columns": fields.length }}>
            <div className="ms-metrics">
              <span />
              {fields.map(([id, label]) => (
                <span key={id}>{label}</span>
              ))}
            </div>
            {sides.map((side) => (
              <div key={side} data-side={side}>
                <span>
                  <Media
                    name={match[side].name}
                    url={match[side].imageUrl}
                    kind="club"
                    label
                  />
                  {clubLabel(match[side].name)}
                </span>
                {fields.map(([id, , read, digits, unit = ""]) => {
                  const val = read(side),
                    other = read(side === "home" ? "away" : "home");
                  const ahead =
                    Number.isFinite(val) &&
                    Number.isFinite(other) &&
                    val > other;
                  return (
                    <b key={id} data-metric={id} data-lead={ahead || undefined}>
                      {show(val, digits)}
                      {Number.isFinite(val) && unit}
                    </b>
                  );
                })}
              </div>
            ))}
          </div>
          {cells && (
            <button
              type="button"
              className="ms-open-areas"
              onClick={() => setOpen(true)}
            >
              {td("match.zonesTitle")} <Icon name="external" />
            </button>
          )}
          {open && cells && (
            <Modal
              title={td("match.zonesTitle")}
              onClose={() => setOpen(false)}
              className="ms-zoom"
            >
              <Activity match={match} cells={cells} />
            </Modal>
          )}
        </section>
      )}
      {showOdds ? (
        <Chances
          match={match}
          active={active}
          without={without}
          replay={replay}
          start={chart?.start}
          onNetwork={analyse}
        />
      ) : (
        analyse && (
          <button type="button" className="ms-network" onClick={analyse}>
            {td("match.review.open")} <Icon name="arrow" />
          </button>
        )
      )}
    </div>
  );
}
