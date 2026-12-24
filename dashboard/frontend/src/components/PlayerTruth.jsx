"use client";
// « Fiabilité »: what a player's figures are worth once luck is set aside. The figures come from
// services/true-level.js; failure modes: docs/FAILURE_MODES_RELIABILITY.md.
import React, { useMemo, useState } from "react";
import { localizeMetricLabel } from "../i18n/domain.js";
import { formatDayMonthIso } from "../i18n/details-client.js";
import { useTools } from "../i18n/tools.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { previousSeason } from "../services/club-scout.js";
import { again } from "../services/again.js";
import { json, useResource } from "../services/resources.js";
import {
  atLeastNext,
  belief,
  COUNTS,
  LEVELS,
  path as beliefs,
  place,
  sampleOf,
  STATS,
} from "../services/true-level.js";
import { ToolLink } from "./ToolLink.jsx";
import { ToolFailed } from "./ToolView.jsx";
import { Empty, Skeleton } from "./UI.jsx";
import {
  Analysis,
  Block,
  Chart,
  Findings,
  fmt,
  Legend,
  path,
  percent,
  scale,
  ticks,
} from "./analysis-kit.jsx";
import { truthStyles } from "./truth-styles.js";

const NEXT = 10;
const FIRST = { D: "interceptions", M: "chancesCreated", O: "goals" };
/** The won duels are read as a share: the count has the same name. */
export const SHOWN = STATS.filter((key) => key !== "duelsWon");
const RATE = new Set(["passAccuracy", "duelRate"]);
export const digitsOf = (key) =>
  RATE.has(key) ? 0 : LEVELS[key].O[0] > 5 ? 1 : 2;
export const nameOf = (key, t) =>
  localizeMetricLabel(key, t) + (RATE.has(key) ? " (%)" : "");

function Road({ steps, stat, role, at, onAt }) {
  const { t, lang } = useI18n();
  const { tl } = useTools();
  const digits = digitsOf(stat),
    [average] = LEVELS[stat][role],
    settled = steps.filter((s) => s.play >= Math.min(3, steps.at(-1).play)),
    top =
      Math.max(
        average,
        ...steps.map((s) => s.high),
        ...settled.map((s) => s.raw),
      ) * 1.08,
    low = RATE.has(stat)
      ? Math.max(
          0,
          Math.min(
            average,
            ...steps.map((s) => s.low),
            ...settled.map((s) => s.raw),
          ) - 4,
        )
      : 0;
  const pick = (event) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const i = ((event.clientX - left - 34) / (width - 44)) * steps.length - 0.5;
    onAt(Math.max(0, Math.min(steps.length - 1, Math.round(i))));
  };
  const now = steps[at];
  return (
    <>
      <p className="tool-read" aria-live="polite">
        <span>{formatDayMonthIso(now.row.date, lang)}</span>
        <span>
          <i data-mark="soft" /> {tl("truth.shown")}{" "}
          <b>{fmt(now.raw, digits)}</b>
        </span>
        <span>
          <i /> {tl("truth.likely")} <b>{fmt(now.value, digits)}</b>{" "}
          <small>
            {fmt(now.low, digits)} – {fmt(now.high, digits)}
          </small>
        </span>
      </p>
      <div
        className="tool-scrub"
        onPointerMove={(e) => e.pointerType === "mouse" && pick(e)}
        onPointerDown={pick}
        onPointerLeave={(e) => e.pointerType === "mouse" && onAt(null)}
      >
        <Chart height={270} label={tl("truth.road")}>
          {(w) => {
            const x = (i) => 34 + ((i + 0.5) / steps.length) * (w - 44),
              y = scale(low, top, 240, 14),
              held = (v) => y(Math.max(low, Math.min(top, v)));
            const band = [
              ...steps.map((s, i) => [x(i), held(s.high)]),
              ...steps.map((s, i) => [x(i), held(s.low)]).reverse(),
            ];
            return (
              <>
                {ticks(low, top, 5).map((v) => (
                  <g key={v}>
                    <line className="gl" x1="34" x2={w} y1={y(v)} y2={y(v)} />
                    <text x="28" y={y(v) + 4} textAnchor="end">
                      {fmt(v, v % 1 ? 1 : 0)}
                    </text>
                  </g>
                ))}
                <path d={`${path(band)}Z`} fill="var(--an-a)" opacity=".16" />
                <line
                  className="md"
                  x1="34"
                  x2={w}
                  y1={y(average)}
                  y2={y(average)}
                />
                <text x={w} y={y(average) - 5} textAnchor="end">
                  {tl("truth.average")}
                </text>
                <path
                  d={path(steps.map((s, i) => [x(i), held(s.raw)]))}
                  fill="none"
                  stroke="var(--muted)"
                  strokeWidth="1.5"
                  opacity=".8"
                />
                <path
                  d={path(steps.map((s, i) => [x(i), held(s.value)]))}
                  fill="none"
                  stroke="var(--an-a)"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
                <line
                  x1={x(at)}
                  x2={x(at)}
                  y1="14"
                  y2="240"
                  stroke="var(--ink-strong)"
                  opacity=".5"
                />
                <circle
                  cx={x(at)}
                  cy={held(now.raw)}
                  r="4"
                  fill="var(--muted)"
                  stroke="var(--bg)"
                  strokeWidth="2"
                />
                <circle
                  cx={x(at)}
                  cy={held(now.value)}
                  r="5.5"
                  fill="var(--an-a)"
                  stroke="var(--bg)"
                  strokeWidth="2"
                />
                <text x="34" y="260">
                  {tl("truth.firstMatch")}
                </text>
                <text x={w} y="260" textAnchor="end">
                  {tl("truth.matches", { count: steps.length })}
                </text>
              </>
            );
          }}
        </Chart>
      </div>
      <p className="an-note">
        <Legend
          items={[
            ["faint", tl("truth.legendShown", { stat: nameOf(stat, t) })],
            ["line", tl("truth.legendLikely")],
          ]}
        />
      </p>
    </>
  );
}

function Coming({ b }) {
  const { tl } = useTools();
  const spread = useMemo(() => atLeastNext(b, NEXT), [b]);
  const likely = Math.max(
    1,
    spread.findLastIndex((p) => p >= 0.5),
  );
  const [asked, setAsked] = useState(null);
  const n = asked ?? likely;
  const from = Math.max(1, Math.round(b.value * NEXT) - 6),
    shown = spread
      .map((p, i) => [i, p])
      .slice(from, from + 13)
      .filter(([, p]) => p > 0.004);
  return (
    <>
      <div className="an-big">
        <b>{percent(spread[n] ?? 0)}</b>
        <span>{tl("truth.nextText", { count: n, matches: NEXT })}</span>
      </div>
      <div className="tool-steps" role="group" aria-label={tl("truth.next")}>
        {shown.map(([i, p]) => (
          <button
            type="button"
            key={i}
            aria-pressed={i === n}
            aria-label={tl("truth.nextText", { count: i, matches: NEXT })}
            onClick={() => setAsked(i)}
          >
            <span>
              <i style={{ height: `${100 * p}%` }} />
            </span>
            {i}
          </button>
        ))}
      </div>
    </>
  );
}

/** Last season's matches, once: they weigh in what is believed, not in what is shown. */
const NO_SEASON = { value: [] };
function useLastSeason(id, season) {
  const last = previousSeason(season);
  const read = useResource(
    `player-last-season:${id}:${last}`,
    () =>
      again(() =>
        json(
          "/api/read/player?" +
            new URLSearchParams({
              season: last,
              player: id,
              leagues: "all",
              limit: "100",
            }),
        ),
      ).then(
        (body) => body?.data?.appearances ?? [],
        // The API has no such season for him; a cut read is another matter (CN-8).
        (error) => (error.status ? [] : Promise.reject(error)),
      ),
    Boolean(id && last),
  );
  return id && last ? read : NO_SEASON;
}

export default function PlayerTruth({ id, season, profile, nav }) {
  const { t } = useI18n();
  const { tl, ready, failed, retry } = useTools();
  const role = profile.role?.group,
    rows = profile.rows,
    before = useLastSeason(id, season),
    last = before.value;
  const list = useMemo(
    () =>
      LEVELS.goals[role]
        ? SHOWN.flatMap((key) => {
            const sample = sampleOf(key, rows),
              b = belief(key, role, sample, sampleOf(key, last || []));
            return sample.matches
              ? [{ key, b, spot: place(key, role, b), sample }]
              : [];
          }).sort((a, b) => b.spot.value - a.spot.value)
        : [],
    [rows, role, last],
  );
  const [asked, setAsked] = useState(null);
  const [at, setAt] = useState(null);
  const picked =
    list.find((s) => s.key === (asked ?? FIRST[role])) || list[0] || null;
  const steps = useMemo(
    () =>
      picked
        ? beliefs(picked.key, role, rows, sampleOf(picked.key, last || []))
        : [],
    [picked, role, rows, last],
  );
  const styles = (
    <style href="vega-truth" precedence="match-summary">
      {truthStyles}
    </style>
  );
  const waiting = !ready || last === undefined;
  if (waiting || !picked)
    return (
      <Analysis data-player-truth="">
        {styles}
        {nav}
        {failed || (before.error && !last) ? (
          <ToolFailed
            onRetry={() => {
              if (failed) retry();
              if (before.error) before.retry();
            }}
          />
        ) : !waiting ? (
          <Empty>{tl(role === "G" ? "truth.keeper" : "truth.none")}</Empty>
        ) : (
          <Skeleton label={t("ui.loading")} lines={9} />
        )}
      </Analysis>
    );
  const { key, b, spot } = picked,
    digits = digitsOf(key),
    stat = nameOf(key, t),
    solid = list.filter((s) => s.b.weight >= 2 / 3).length,
    per = (v) => fmt(v, digits);
  const choose = (next) => {
    setAsked(next);
    setAt(null);
  };
  return (
    <Analysis data-player-truth="">
      {styles}
      {nav}
      <Findings
        items={[
          {
            value: `${per(b.raw)} → ${per(b.value)}`,
            text: tl(RATE.has(key) ? "truth.findRate" : "truth.findValue", {
              stat,
            }),
            to: "truth-road",
          },
          {
            value: percent(spot.value),
            text: tl("truth.findPlace", {
              role: tl(`truth.role.${role}`),
              low: percent(spot.low),
              high: percent(spot.high),
            }),
            to: "truth-all",
          },
          {
            value: percent(b.weight),
            text: tl(RATE.has(key) ? "truth.findTries" : "truth.findMinutes", {
              count: fmt(b.needed, 0),
            }),
            to: "truth-road",
          },
          {
            value: `${solid}/${list.length}`,
            text: tl("truth.findSolid"),
            to: "truth-all",
          },
        ]}
      />
      <div className="an-grid">
        <Block id="truth-road" title={tl("truth.roadOf", { stat })}>
          <Road
            steps={steps}
            stat={key}
            role={role}
            at={Math.min(at ?? steps.length - 1, steps.length - 1)}
            onAt={setAt}
          />
        </Block>
        <Block id="truth-next" title={tl("truth.next")}>
          {COUNTS.has(key) ? (
            <Coming key={key} b={b} />
          ) : (
            <Empty>{tl("truth.nextNone")}</Empty>
          )}
          <p className="an-card">{tl("truth.finishing")}</p>
          <ToolLink
            to="/joueurs/"
            text="link.compare"
            playersView="compare"
            duel={id}
          />
        </Block>
      </div>
      <Block
        id="truth-all"
        title={tl("truth.all")}
        tools={
          <Legend
            items={[
              ["faint", tl("truth.range")],
              ["a", tl("truth.likely")],
            ]}
          />
        }
      >
        <div className="an-rows tool-truths">
          {list.map((s) => (
            <button
              type="button"
              className="an-row"
              key={s.key}
              data-stat={s.key}
              aria-pressed={s.key === key}
              onClick={() => choose(s.key)}
            >
              <strong className="an-cut">{nameOf(s.key, t)}</strong>
              <span className="an-axis" aria-hidden="true">
                <u style={{ left: "50%" }} />
                <em
                  style={{
                    left: `${100 * s.spot.low}%`,
                    width: `${100 * (s.spot.high - s.spot.low)}%`,
                  }}
                />
                <b data-mark="a" style={{ left: `${100 * s.spot.value}%` }} />
              </span>
              <span className="tool-was">
                {fmt(s.b.raw, digitsOf(s.key))} →{" "}
                <b>{fmt(s.b.value, digitsOf(s.key))}</b>
              </span>
              <span
                className="tool-trust"
                data-tip={tl("truth.trust", { share: percent(s.b.weight) })}
              >
                <i style={{ width: `${100 * s.b.weight}%` }} />
              </span>
            </button>
          ))}
        </div>
        <p className="an-note">
          {tl("truth.allNote", { role: tl(`truth.role.${role}`) })}{" "}
          {tl(last.length ? "truth.withLast" : "truth.noLast")}
        </p>
      </Block>
    </Analysis>
  );
}
