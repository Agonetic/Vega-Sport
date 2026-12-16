"use client";
import React, { useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { shareTriplet } from "../services/forecasts.js";
import { replayShots } from "../services/match-summary.js";
import { useHoverBubble } from "./HoverCard.jsx";
import { shotCount } from "./MatchSummaryShots.jsx";
import { Hint, Term } from "./Hint.jsx";
import { Media } from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { interpretationStyles } from "./match-interpretation-styles.js";

const sides = ["home", "away"];
const pct = (p) =>
  p > 0 && p < 0.0005 ? "<" + number(0.1, 1) + " %" : number(p * 100, 1) + " %";
const bin = (n) => (n === 5 ? "5+" : n);

function Club({ team }) {
  return (
    <span className="ma-club">
      <Media kind="club" label name={team.name} url={team.imageUrl} />
      <span>{clubLabel(team.name)}</span>
    </span>
  );
}

function Split({ name, label, home, away }) {
  if (![home, away].every(Number.isFinite) || home + away <= 0) return null;
  const left = (home / (home + away)) * 100;
  const rounded = Math.round(left);
  return (
    <div data-stat={name} className="ma-split">
      <div>
        <b>{rounded} %</b>
        <span>{label}</span>
        <b>{100 - rounded} %</b>
      </div>
      <div
        className="ma-track"
        style={{ gridTemplateColumns: `${left}fr ${100 - left}fr` }}
        aria-hidden="true"
      >
        <i />
        <i />
      </div>
    </div>
  );
}

function SituationTotal({ shots, club }) {
  const { t, td } = useI18n();
  const detail = useHoverBubble({ width: 296, interactive: true });
  if (!shots.length) return <span>—</span>;
  const value = number(
    shots.reduce((sum, row) => sum + row.vegaXg, 0),
    2,
  );
  const count = shotCount(shots.length, t);
  const stamp = (row) =>
    row.minute + (row.minuteAdded ? "+" + row.minuteAdded : "") + "′";
  const sameMinute =
    shots.length > 1 && shots.every((r) => stamp(r) === stamp(shots[0]));
  const breakdown = (
    <div className="ma-attempt-list">
      <div>
        <b>{club}</b>
        <span>{count}</span>
        <b>{td("match.xgVega")}</b>
      </div>
      {shots.map((r) => (
        <div key={r.id} data-minute={r.minute}>
          <span>{stamp(r)}</span>
          <span>{r.player || "—"}</span>
          <b>{number(r.vegaXg, 3)}</b>
        </div>
      ))}
    </div>
  );
  return (
    <>
      <button
        type="button"
        className="ma-subtotal"
        aria-label={`${club}, ${count}, ${value} ${td("match.xgVega")}`}
        aria-expanded={detail.open}
        aria-controls={detail.open ? detail.id : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse")
            detail.show(event.currentTarget, breakdown);
        }}
        onPointerLeave={detail.hide}
        onClick={(event) => detail.pin(event.currentTarget, breakdown)}
        onFocus={(event) => {
          // Keyboard focus can scroll the subtotal into view. Measure it
          // after that scroll, so the scroll doesn't dismiss its own detail.
          const target = event.currentTarget;
          requestAnimationFrame(() => {
            if (document.activeElement === target)
              detail.show(target, breakdown);
          });
        }}
        onBlur={detail.close}
        onKeyDown={(event) => {
          if (event.key === "Escape") detail.close();
        }}
      >
        <b>{value}</b>
        {sameMinute && (
          <small>
            {stamp(shots[0])} × {shots.length}
          </small>
        )}
      </button>
      {detail.bubble}
    </>
  );
}

function Situations({ match, review, excluded, setExcluded }) {
  const { td, t } = useI18n();
  const groups = new Map();
  for (const row of review.rows) {
    if (!groups.has(row.situationKey))
      groups.set(row.situationKey, {
        home: [],
        away: [],
        label: row.situation || td("match.review.other"),
      });
    groups.get(row.situationKey)[row.side].push(row);
  }
  const title = td("match.review.situations");
  return (
    <div className="ma-situations" role="group" aria-label={title}>
      <div className="ma-source-title">
        <span>{title}</span>
        {excluded.length > 0 && (
          <button
            type="button"
            className="ma-reset"
            onClick={() => setExcluded([])}
          >
            {t("ui.reset")}
          </button>
        )}
      </div>
      {Array.from(groups, ([key, group]) => {
        const included = !excluded.includes(key);
        return (
          <div
            key={key}
            data-situation={key}
            data-excluded={!included || undefined}
          >
            <SituationTotal
              shots={group.home}
              club={clubLabel(match.home.name)}
            />
            <label>
              {groups.size > 1 && (
                <input
                  type="checkbox"
                  checked={included}
                  disabled={included && excluded.length === groups.size - 1}
                  onChange={() =>
                    setExcluded(
                      included
                        ? [...excluded, key]
                        : excluded.filter((k) => k !== key),
                    )
                  }
                />
              )}
              {group.label}
            </label>
            <SituationTotal
              shots={group.away}
              club={clubLabel(match.away.name)}
            />
          </div>
        );
      })}
    </div>
  );
}

function Profile({ match, teams, replay, children }) {
  const { counts } = replay;
  const { t, td } = useI18n();
  const [home, away] = sides.map((side) =>
    teams?.find((row) => row.team?.id === match[side].id),
  );
  const averages = sides.map((side) =>
    counts[side] ? replay.total[side] / counts[side] : null,
  );
  const figures = [
    ["shots", t("home.statShots"), counts.home, counts.away, 0],
    ["vega", td("match.xgVega"), replay.total.home, replay.total.away, 2],
    ["per_shot", td("match.review.perShot"), ...averages, 3],
  ];
  return (
    <section className="ma-profile">
      <header>
        <h2>{td("match.review.profile")}</h2>
      </header>
      <div className="ma-sides">
        {sides.map((side) => (
          <Club team={match[side]} key={side} />
        ))}
      </div>
      <Split
        name="field_tilt"
        label={<Term label="Field tilt">{td("match.stat.fieldTilt")}</Term>}
        home={home?.territory?.field_tilt}
        away={away?.territory?.field_tilt}
      />
      <Split
        name="vega_share"
        label={td("match.review.share")}
        {...replay.total}
      />
      <div className="ma-figures">
        {figures.map(
          ([key, label, left, right, digits]) =>
            [left, right].some(Number.isFinite) && (
              <div key={key} data-stat={key}>
                <b>{Number.isFinite(left) ? number(left, digits) : "—"}</b>
                <span>{label}</span>
                <b>{Number.isFinite(right) ? number(right, digits) : "—"}</b>
              </div>
            ),
        )}
      </div>
      {children}
    </section>
  );
}

function Replay({ match, replay, filtered }) {
  const { t, td } = useI18n();
  const { matrix, actual, mode } = replay;
  const peak = Math.max(...matrix.flat());
  const shares = shareTriplet(replay.home, replay.draw, replay.away);
  const [selection, select] = useState(null);
  const [h, a] = sides.map((side) => Math.min(5, replay.goals[side]));
  const outcome = selection ?? actual;
  const axes = `${clubLabel(match.home.name)} ↓ · ${clubLabel(match.away.name)} →`;
  return (
    <section className="ms-replay">
      <header>
        <h2>
          {td("match.review.replay")}{" "}
          <Hint
            text={td("match.review.method")}
            label={td("match.review.replay")}
          />
        </h2>
        <span>{shotCount(replay.counts.home + replay.counts.away, t)}</span>
      </header>
      <div className="ma-outcomes">
        <div>
          <Club team={match.home} />
          <b>{shares.home}</b>
        </div>
        <div>
          <span>{t("filters.result.draw")}</span>
          <b>{shares.draw}</b>
        </div>
        <div>
          <b>{shares.away}</b>
          <Club team={match.away} />
        </div>
      </div>
      <div
        className="ma-track"
        aria-hidden="true"
        style={{
          gridTemplateColumns: `${replay.home}fr ${replay.draw}fr ${replay.away}fr`,
        }}
      >
        <i />
        <i />
        <i />
      </div>
      <table className="ms-matrix" aria-label={axes}>
        <thead>
          <tr>
            <th scope="col">%</th>
            {matrix.map((_, j) => (
              <th
                scope="col"
                key={j}
                aria-label={match.away.name + " " + bin(j)}
              >
                {bin(j)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((line, i) => (
            <tr key={i}>
              <th scope="row" aria-label={match.home.name + " " + bin(i)}>
                {bin(i)}
              </th>
              {line.map((probability, j) => {
                const score = bin(i) + "–" + bin(j);
                const isActual = i === h && j === a;
                const isSelected = selection
                  ? selection.score === score
                  : isActual;
                const exact = isActual && i < 5 && j < 5;
                return (
                  <td
                    key={j}
                    data-actual={isActual || undefined}
                    data-outcome={i > j ? "home" : i < j ? "away" : "draw"}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={`${match.home.name} ${bin(i)}, ${match.away.name} ${bin(j)}, ${pct(probability)}`}
                      style={{
                        "--weight": `${4 + Math.sqrt(probability / peak) * 47}%`,
                      }}
                      onClick={() =>
                        select(
                          isSelected || exact ? null : { score, probability },
                        )
                      }
                    >
                      {probability === 0
                        ? "–"
                        : pct(probability).replace(" %", "")}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ma-axes" aria-hidden="true">
        <span>{clubLabel(match.home.name)} ↓</span>
        <span>{clubLabel(match.away.name)} →</span>
      </div>
      <div className="ma-scores">
        <div>
          <span>{td("match.review.mode")}</span>
          <b>{mode.score}</b>
          {pct(mode.probability)}
        </div>
        <output aria-live="polite">
          <span>
            {selection
              ? td("match.review.selected")
              : filtered
                ? td("match.review.filtered")
                : td("match.review.actual")}
          </span>
          <b>{outcome.score}</b>
          {pct(outcome.probability)}
        </output>
      </div>
    </section>
  );
}

export default function MatchInterpretation({ match, teams, review, full }) {
  const [excluded, setExcluded] = useState([]);
  const filtered = excluded.length > 0;
  const replay = filtered
    ? (replayShots(review, full.counts, excluded) ?? full)
    : full;
  return (
    <div className="ma-review">
      <style href="vega-match-interpretation" precedence="match-summary">
        {interpretationStyles}
      </style>
      <Profile match={match} teams={teams} replay={replay}>
        <Situations
          match={match}
          review={review}
          excluded={excluded}
          setExcluded={setExcluded}
        />
      </Profile>
      <Replay
        key={excluded.join(",")}
        match={match}
        replay={replay}
        filtered={filtered}
      />
    </div>
  );
}
