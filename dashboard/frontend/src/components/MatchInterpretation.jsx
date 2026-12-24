"use client";
import React, { useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { shareTriplet } from "../services/forecasts.js";
import { matchXg, replayShots, xgName } from "../services/match-summary.js";
import { useHoverBubble } from "./HoverCard.jsx";
import SettingsPicker from "./SettingsPicker.jsx";
import { minute, shotCount } from "./MatchSummaryShots.jsx";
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

function SituationTotal({ shots, club, maximum }) {
  const { t, td } = useI18n();
  const detail = useHoverBubble({ width: 296, interactive: true });
  if (!shots.length) return <span className="ma-blank">—</span>;
  const name = xgName(shots[0], td);
  const sum = sumXg(shots);
  const value = number(sum, 2);
  const count = shotCount(shots.length, t);
  const breakdown = (
    <div className="ma-attempt-list">
      <div>
        <b>{club}</b>
        <span>{count}</span>
        <b>{name}</b>
      </div>
      {shots.map((r) => (
        <div key={r.id} data-minute={r.minute}>
          <span>{minute(r)}</span>
          <span>{r.player || "—"}</span>
          <b>{number(r.shotXg, 3)}</b>
        </div>
      ))}
    </div>
  );
  return (
    <>
      <button
        type="button"
        className="ma-subtotal"
        aria-label={`${club}, ${count}, ${value} ${name}`}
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
        <small>{count}</small>
        <i
          aria-hidden="true"
          style={{ width: `${maximum ? (sum / maximum) * 100 : 0}%` }}
        />
      </button>
      {detail.bubble}
    </>
  );
}

const sumXg = (shots) => shots.reduce((sum, row) => sum + row.shotXg, 0);

function situationGroups(rows, td) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.situationKey;
    if (!groups.has(key))
      groups.set(key, {
        key,
        label:
          key === "RegularPlay"
            ? td("match.review.inPlay")
            : row.situation || td("match.review.other"),
        home: [],
        away: [],
      });
    groups.get(key)[row.side].push(row);
  }
  return [...groups.values()].sort(
    (a, b) => b.home.length + b.away.length - a.home.length - a.away.length,
  );
}

function ShotFilter({ groups, excluded, setExcluded }) {
  const { t, td } = useI18n();
  const active = groups.filter((g) => !excluded.includes(g.key));
  if (groups.length < 2) return null;
  const all = td("match.review.allShots");
  const label = excluded.length ? active.map((g) => g.label).join(" · ") : all;
  return (
    <div className="ma-scope">
      {excluded.length > 0 && (
        <button
          type="button"
          className="ma-reset"
          onClick={() => setExcluded([])}
        >
          {t("ui.reset")}
        </button>
      )}
      <SettingsPicker
        pane="select"
        className="select-pill ma-filter"
        label={td("match.review.shotFilter")}
        text={label}
      >
        {(close) => {
          const apply = (next) => {
            setExcluded(next);
            close();
          };
          return (
            <div className="ma-options">
              <button
                type="button"
                className="ma-all"
                aria-pressed={!excluded.length}
                onClick={() => apply([])}
              >
                {all}
              </button>
              {groups.map(({ key, label, home, away }) => {
                const off = excluded.includes(key);
                const toggle = td(
                  off ? "match.review.add" : "match.review.remove",
                );
                const only = td("match.review.only");
                return (
                  <div
                    key={key}
                    className="ma-choice"
                    data-off={off || undefined}
                  >
                    <span>
                      {label}
                      <small>{shotCount(home.length + away.length, t)}</small>
                    </span>
                    <button
                      type="button"
                      aria-label={`${only} · ${label}`}
                      data-only={key}
                      aria-pressed={!off && active.length === 1}
                      onClick={() =>
                        apply(
                          groups.filter((g) => g.key !== key).map((g) => g.key),
                        )
                      }
                    >
                      {only}
                    </button>
                    <button
                      type="button"
                      aria-label={`${toggle} · ${label}`}
                      data-remove={key}
                      disabled={!off && active.length === 1}
                      onClick={() =>
                        apply(
                          off
                            ? excluded.filter((k) => k !== key)
                            : [...excluded, key],
                        )
                      }
                    >
                      {toggle}
                    </button>
                  </div>
                );
              })}
            </div>
          );
        }}
      </SettingsPicker>
    </div>
  );
}

function Situations({ match, groups, replay }) {
  const { td, t } = useI18n();
  const maximum = Math.max(
    ...groups.flatMap((g) => sides.map((side) => sumXg(g[side]))),
  );
  // A common clock is not proof of a shared possession. Group only by team,
  // situation, period and displayed minute, without inferring the order.
  const clusters = [];
  for (const group of groups) {
    for (const side of sides) {
      const byTime = new Map();
      for (const row of group[side]) {
        if (!Number.isFinite(row.minute)) continue;
        const key = row.chain ?? `${row.period}-${minute(row)}`;
        if (!byTime.has(key)) byTime.set(key, []);
        byTime.get(key).push(row);
      }
      for (const shots of byTime.values()) {
        const value = sumXg(shots);
        if (shots.length > 1 && value > 0)
          clusters.push({ shots, side, label: group.label, value });
      }
    }
  }
  const peak = clusters.sort((a, b) => b.value - a.value)[0];
  return (
    <div className="ma-situations">
      <h3>{td("match.review.situations")}</h3>
      {groups.map((group) => (
        <div key={group.key} data-situation={group.key}>
          <SituationTotal
            shots={group.home}
            club={clubLabel(match.home.name)}
            maximum={maximum}
          />
          <span className="ma-origin">{group.label}</span>
          <SituationTotal
            shots={group.away}
            club={clubLabel(match.away.name)}
            maximum={maximum}
          />
        </div>
      ))}
      {peak && (
        <div className="ma-highlight" data-side={peak.side}>
          <b>{minute(peak.shots[0])}</b>
          <div>
            {clubLabel(match[peak.side].name)} · {peak.label} ·{" "}
            {shotCount(peak.shots.length, t)}
            <small>
              {td("match.review.fraction", {
                share: number((100 * peak.value) / replay.total[peak.side], 0),
              })}
            </small>
          </div>
          <b>{number(peak.value, 2)} xG</b>
        </div>
      )}
    </div>
  );
}

function Profile({
  match,
  review,
  teams,
  replay,
  children,
  filtered,
  filter,
  partial,
}) {
  const { counts } = replay;
  const { t, td } = useI18n();
  const [home, away] = sides.map((side) =>
    teams?.find((row) => row.team?.id === match[side].id),
  );
  // The team figure for the whole match; its shots add up to something else (XG-1).
  const total = filtered || partial ? replay.total : matchXg(review, replay),
    apart = sides.some((s) => Math.abs(total[s] - replay.total[s]) > 0.02);
  const averages = sides.map((side) =>
    counts[side] ? total[side] / counts[side] : null,
  );
  const figures = [
    ["shots", t("home.statShots"), counts.home, counts.away, 0],
    [
      "xg",
      total === replay.total ? xgName(review, td) : "xG",
      total.home,
      total.away,
      2,
    ],
    ["per_shot", td("match.review.perShot"), ...averages, 3],
    ...(apart
      ? [
          [
            "sum",
            td("match.review.shotSum"),
            replay.total.home,
            replay.total.away,
            2,
          ],
        ]
      : []),
    ...(replay.possessionStats
      ? [
          ["chains", "count", 0],
          ["npxg", "npxg", 2],
          ["average", "average", 2],
          ["peak", "peak", 1],
          ["adjusted", "adjusted", 2],
        ].map(([label, key, n]) => [
          label === "chains" ? "possessions" : label,
          td(`match.vx.${label}`),
          ...sides.map((s) => replay.possessionStats[s][key]),
          n,
        ])
      : []),
  ];
  return (
    <section className="ma-profile">
      <header>
        <h2>{td("match.review.quality")}</h2>
        {filter}
      </header>
      <div className="ma-sides">
        {sides.map((side) => (
          <Club team={match[side]} key={side} />
        ))}
      </div>
      {!filtered && !partial && (
        <Split
          name="field_tilt"
          label={<Term label="Field tilt">{td("match.stat.fieldTilt")}</Term>}
          home={home?.territory?.field_tilt}
          away={away?.territory?.field_tilt}
        />
      )}
      <Split name="xg_share" label={td("match.review.share")} {...total} />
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
  const title = td(
    replay.possessionStats ? "match.vx.corrected" : "match.review.replay",
  );
  const peak = Math.max(...matrix.flat());
  const shares = shareTriplet(replay.home, replay.draw, replay.away);
  const [selection, select] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [h, a] = sides.map((side) => Math.min(5, replay.goals[side]));
  const outcome = selection ?? actual;
  const rest =
    replay.likely.length < 5
      ? 0
      : Math.max(
          0,
          1 - replay.likely.reduce((sum, item) => sum + item.probability, 0),
        );
  const axes = `${clubLabel(match.home.name)} ↓ · ${clubLabel(match.away.name)} →`;
  return (
    <section className="ms-replay">
      <header>
        <h2>
          {title}{" "}
          <Hint
            text={td(
              replay.possessionStats
                ? "match.vx.adjustHelp"
                : "match.review.method",
            )}
            label={title}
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
      <div className="ma-distribution">
        <h3>{td(expanded ? "match.review.matrix" : "match.review.likely")}</h3>
        <button
          type="button"
          className="ma-matrix-toggle"
          aria-pressed={expanded}
          onClick={() => {
            select(null);
            setExpanded(!expanded);
          }}
        >
          {td(expanded ? "match.review.likely" : "match.review.matrix")}
        </button>
      </div>
      {!expanded ? (
        <div className="ma-likely">
          {replay.likely.map(({ score, probability, outcome }) => (
            <div key={score} data-score={score} data-outcome={outcome}>
              <b>{score}</b>
              <div>
                <i
                  style={{
                    width: `${(probability / mode.probability) * 100}%`,
                  }}
                />
              </div>
              <b>{pct(probability)}</b>
            </div>
          ))}
        </div>
      ) : (
        <>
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
                              isSelected || exact
                                ? null
                                : { score, probability },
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
        </>
      )}
      <div className="ma-scores">
        {expanded ? (
          <div>
            <span>{td("match.review.mode")}</span>
            <b>{mode.score}</b>
            {pct(mode.probability)}
          </div>
        ) : (
          <div>
            <span>{td("match.review.remaining")}</span>
            <b>{pct(rest < 1e-12 ? 0 : rest)}</b>
          </div>
        )}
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

export default function MatchInterpretation({
  match,
  teams,
  review,
  full,
  corrected,
  partial,
}) {
  const { td } = useI18n();
  const [excluded, setExcluded] = useState([]);
  const groups = situationGroups(review.rows, td);
  const filteredReplay = excluded.length
    ? replayShots(review, full.counts, excluded, corrected)
    : null;
  const replay = filteredReplay ?? full;
  const filtered = !!filteredReplay;
  const hidden = filtered ? excluded : [];
  return (
    <div className="ma-review">
      <style href="vega-match-interpretation" precedence="match-summary">
        {interpretationStyles}
      </style>
      <Profile
        match={match}
        review={review}
        teams={teams}
        replay={replay}
        filtered={filtered}
        partial={partial}
        filter={
          <ShotFilter
            groups={groups}
            excluded={hidden}
            setExcluded={setExcluded}
          />
        }
      >
        <Situations
          match={match}
          groups={groups.filter((g) => !hidden.includes(g.key))}
          replay={replay}
        />
      </Profile>
      <Replay
        key={excluded.join(",")}
        match={match}
        replay={replay}
        filtered={filtered || partial}
      />
    </div>
  );
}
