"use client";
import React, { useEffect, useMemo, useRef, useState, useId } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { xgName } from "../services/match-xg.js";
import { number } from "../services/format.js";
import { useAccess } from "../hooks/useAccess.js";
import useMatchSection from "../hooks/useMatchSection.js";
import { minuteOf } from "../services/match-clock.js";
import { matchPhases } from "../services/match-phases.js";
import { Markings, TeamKey } from "./MatchStudio.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { Hint, Term } from "./Hint.jsx";
import { shotCount } from "./MatchSummaryShots.jsx";
import { Media, Skeleton } from "./UI.jsx";
import SelectPill from "./SelectPill.jsx";

const sides = ["home", "away"],
  kinds = ["recovery", "tackle", "intercept"];
const actionKey = (kind) => `match.mx.${kind}`;
const PERIODS = [
  null,
  "first_half",
  "second_half",
  "extra_first_half",
  "extra_second_half",
];
// The event clock runs on past the end of a half before it resets at the interval.
const stepMinute = (step) =>
  minuteOf({
    minute: Math.floor(step.at / 60),
    period: PERIODS[step.period],
  });
const eventMinute = (step) => `${stepMinute(step)}′`;
const clock = (step) =>
  `${stepMinute(step)}:${String(step.at % 60).padStart(2, "0")}`;
const num = (v, d = 0) => (Number.isFinite(v) ? number(v, d) : "—");
const position = (step, side, end = false) => {
  const x = end ? step.ex : step.x,
    y = end ? step.ey : step.y;
  return step.side === side ? [x, 100 - y] : [100 - x, y];
};

export function useEventWindows(match, rows) {
  // Without shots the actions are not asked, and a read not asked stays `loading`.
  const useful = match?.status === "finished" && !!rows?.length;
  const access = useAccess("matchAnalysis");
  const asked = useful && access === "open";
  const section = useMatchSection(match, "advanced/actions", asked);
  const data = useMemo(
    () => matchPhases(section.data, rows),
    [section.data, rows],
  );
  return {
    data,
    loading: (asked && section.loading) || (useful && access === "pending"),
    read: section.read,
  };
}

export function Teams({ match, team, setTeam, both = false }) {
  const { td } = useI18n();
  return (
    <div className="mx-teams" role="group" aria-label={td("match.bothTeams")}>
      {both && (
        <button
          type="button"
          data-team="all"
          aria-pressed={team === "all"}
          onClick={() => setTeam("all")}
        >
          {td("match.bothTeams")}
        </button>
      )}
      {sides.map((side) => (
        <button
          type="button"
          key={side}
          data-team={side}
          aria-pressed={side === team}
          onClick={() => setTeam(side)}
        >
          <Media
            name={match[side].name}
            url={match[side].imageUrl}
            kind="club"
            size={18}
          />
          <span>{clubLabel(match[side].name)}</span>
        </button>
      ))}
    </div>
  );
}

function Comparison({ match, teams, metrics, title }) {
  const { td } = useI18n();
  const ordered = sides.map((side) =>
    teams?.find((t) => t.team?.id === match[side].id),
  );
  const rows = metrics.flatMap(([label, group, key, digits, unit]) => {
    const values = ordered.map((team) => team?.[group]?.[key]);
    if (!values.some(Number.isFinite)) return [];
    return [{ label, key, digits, unit, values }];
  });
  if (!rows.length) return null;
  return (
    <section className="mx-compare">
      <header>
        <h2>{title}</h2>
        <TeamKey match={match} />
      </header>
      {rows.map(({ label, key, values, digits, unit }) => {
        const max = Math.max(...values.filter(Number.isFinite)) || 1;
        const val = (v, side) => (
          <b data-club={side}>
            {num(v, digits)}
            {Number.isFinite(v) ? unit : ""}
          </b>
        );
        return (
          <div className="mx-compare-row" key={key}>
            <div>
              {val(values[0], "home")}
              <span>
                {key === "ppda" ? (
                  <Term label="PPDA">{td(label)}</Term>
                ) : (
                  td(label)
                )}
              </span>
              {val(values[1], "away")}
            </div>
            <div className="mx-pair-meter" aria-hidden="true">
              {sides.map((side, i) => (
                <div key={side}>
                  <i
                    data-club={side}
                    style={{
                      width: `${Math.min(100, (100 * (values[i] ?? 0)) / max)}%`,
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

const pressing = [
  ["match.stat.ppda", "defending", "ppda", 2],
  ["match.stat.highTurnovers", "defending", "high_turnovers"],
  ["match.stat.counterpress5s", "defending", "counterpress_regains_5s"],
  ["match.mx.timeToWin", "defending", "ball_recovery_time", 1, " s"],
];
const attacks = [
  ["match.stat.directAttacks", "tempo", "direct_attacks"],
  ["match.mx.buildup", "tempo", "buildup_attacks"],
  ["match.stat.passesPerSeq", "tempo", "passes_per_sequence", 2],
  ["match.mx.duration", "tempo", "sequence_time", 1, " s"],
  ["match.stat.finalThirdEntries", "territory", "final_third_entries"],
  ["match.review.box", "territory", "box_entries"],
];

function PressChart({ match, events, kind, pickKind }) {
  const { td } = useI18n();
  const [team, setTeam] = useState("home");
  const [which, pick] = useState(null);
  const list = events.filter((e) => e.side === team);
  const markers = list.filter((e) => kind === "all" || e.kind === kind);
  const current = markers.includes(which)
    ? which
    : markers.reduce((a, b) => (a && a.x >= b.x ? a : b), null);
  const avg = markers.length
    ? markers.reduce((sum, e) => sum + e.x, 0) / markers.length
    : 0;
  const title = (e) => `${clock(e)} · ${e.name} · ${td(actionKey(e.kind))}`;
  return (
    <section data-club={team}>
      <header>
        <h2>
          {td("match.mx.interventions")}{" "}
          <Hint
            text={td("match.mx.defMethod")}
            label={td("match.mx.interventions")}
          />
        </h2>
        <Teams {...{ match, team, setTeam }} />
      </header>
      <div
        className="mx-kind"
        role="group"
        aria-label={td("match.mx.interventions")}
      >
        {["all", ...kinds].map((k) => (
          <button
            type="button"
            key={k}
            data-kind={k}
            aria-pressed={kind === k}
            onClick={() => pickKind(k)}
          >
            {td(actionKey(k))}{" "}
            <b>{list.filter((e) => k === "all" || k === e.kind).length}</b>
          </button>
        ))}
      </div>
      <div className="mx-field mx-defence">
        <Markings />
        {current && <div className="mx-average" style={{ left: `${avg}%` }} />}
        {markers.map((e, i) => (
          <button
            type="button"
            key={i}
            data-event={i}
            data-kind={e.kind}
            style={{ left: `${e.x}%`, top: `${100 - e.y}%` }}
            aria-label={title(e)}
            title={title(e)}
            aria-pressed={e === current}
            onFocus={() => pick(e)}
            onClick={() => pick(e)}
          >
            <i />
          </button>
        ))}
      </div>
      <div className="mx-caption">
        <span>
          {td("match.mx.height")}{" "}
          <b>{current ? num(avg * 1.05, 1) + " m" : "—"}</b>
        </span>
        <span>{clubLabel(match[team].name)} →</span>
      </div>
      {current && (
        <div className="mx-picked">
          <SelectPill
            label={td("match.mx.interventions")}
            value={markers.indexOf(current)}
            onChange={(i) => pick(markers[i])}
            options={markers.map((e, i) => ({ label: title(e), value: i }))}
          />
          <span>
            {markers.indexOf(current) + 1} / {markers.length}
          </span>
        </div>
      )}
    </section>
  );
}

// Only compare mapped actions with the same definition on both sides.
// The team totals use a different classification of tackles and interceptions.
function Pressing({ data, match, teams, supplement }) {
  const { td } = useI18n();
  const [kind, pickKind] = useState("all");
  const events = data?.defence;
  const stats = (
    <Comparison
      {...{ match, teams }}
      metrics={pressing}
      title={td("match.mx.pressing")}
    />
  );
  if (!events?.length)
    return (
      <div className="mx-studio mx-press">
        {stats}
        {supplement}
      </div>
    );
  return (
    <div className="mx-studio mx-press">
      <div>
        <PressChart {...{ match, events, kind, pickKind }} />
        <section className="mx-heights">
          <h3>{td(actionKey(kind === "all" ? "interventions" : kind))}</h3>
          <table>
            <thead>
              <tr>
                <th />
                <th>{td("match.mx.height")}</th>
                <th>{td("match.oppositionHalf")}</th>
              </tr>
            </thead>
            <tbody>
              {sides.map((side) => {
                const set = events.filter(
                  (e) => e.side === side && (kind === "all" || e.kind === kind),
                );
                const high = set.filter((e) => e.x > 50).length;
                return (
                  <tr key={side} data-club={side}>
                    <th>{clubLabel(match[side].name)}</th>
                    <td>
                      {set.length
                        ? num(
                            (set.reduce((sum, e) => sum + e.x, 0) * 1.05) /
                              set.length,
                            1,
                          ) + " m"
                        : "—"}
                    </td>
                    <td>{set.length ? high + " / " + set.length : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
      <aside>
        {stats}
        {supplement}
      </aside>
    </div>
  );
}

function actionName(step, td) {
  if (step.shot) return step.shot.outcome;
  if (step.kind === "corner") return td("chart.sit.corner");
  if (step.kind === "pass" && !step.complete) return td("match.mx.missed");
  return td(actionKey(step.kind));
}

export function RoutePitch({ steps, index, team, choose }) {
  const { td } = useI18n();
  const marker = useId().replace(/[^a-z0-9]/gi, "");
  const active = steps[index];
  return (
    <div className="mx-field mx-route" data-club={team}>
      <Markings />
      <svg viewBox="0 0 840 544" className="mx-arrows" aria-hidden="true">
        <defs>
          <marker
            id={marker}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="4"
            markerHeight="4"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" fill="context-stroke" />
          </marker>
        </defs>
        {steps.map((e, i) => {
          if (e.ex == null) return null;
          const [x, y] = position(e, team),
            [ex, ey] = position(e, team, true);
          return (
            <line
              key={i}
              data-pass={i}
              data-club={e.side}
              x1={x * 8.4}
              y1={y * 5.44}
              x2={ex * 8.4}
              y2={ey * 5.44}
              stroke="var(--mx-team)"
              strokeWidth={i === index ? 4 : 2.6}
              opacity={i > index ? 0.16 : i === index ? 1 : 0.82}
              strokeDasharray={e.complete ? undefined : "5 5"}
              markerEnd={`url(#${marker})`}
            />
          );
        })}
      </svg>
      {steps.map((e, i) => {
        const [x, y] = position(e, team);
        const label = `${clock(e)} · ${e.name} · ${actionName(e, td)}`;
        return (
          <button
            type="button"
            key={i}
            data-club={e.side}
            data-shot-marker={!!e.shot}
            data-future={i > index}
            aria-pressed={i === index}
            title={label}
            aria-label={label}
            onClick={() => choose(i)}
            style={{ left: `${x}%`, top: `${y}%` }}
          >
            <i />
          </button>
        );
      })}
      {active && (
        <span
          className="mx-tagline"
          style={{
            left: `${Math.min(82, Math.max(18, position(active, team)[0]))}%`,
            top: `${position(active, team)[1]}%`,
          }}
          data-below={position(active, team)[1] < 20}
        >
          {active.name}
        </span>
      )}
    </div>
  );
}

export function Route({ entry, match }) {
  const { td } = useI18n();
  const { steps, end, row } = entry;
  const [index, setIndex] = useState(steps.length - 1);
  const [playing, setPlaying] = useState(false);
  const choose = (i) => {
    setPlaying(false);
    setIndex(i);
  };
  const toggle = () => {
    if (index === steps.length - 1) setIndex(0);
    setPlaying(!playing);
  };
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (index + 1 >= steps.length - 1) setPlaying(false);
      setIndex(Math.min(index + 1, steps.length - 1));
    }, 950);
    return () => clearTimeout(timer);
  }, [playing, index, steps.length]);
  const scroller = useRef(null);
  useEffect(() => {
    const list = scroller.current,
      button = list.children[index];
    if (
      button.offsetTop < list.scrollTop ||
      button.offsetTop + button.offsetHeight >
        list.scrollTop + list.clientHeight
    )
      list.scrollTop =
        button.offsetTop - (list.clientHeight - button.offsetHeight) / 2;
  }, [index]);
  const step = steps[index];
  const origin = steps.find((e) => e.side === end.side) ?? steps[0],
    duration = end.at - origin.at;
  const speed = duration
    ? (((end.complete && end.ex != null ? end.ex : end.x) -
        position(origin, end.side)[0]) *
        1.05) /
      duration
    : null;
  const passes = steps.filter((e) => e.side === end.side && e.complete).length;
  return (
    <div className="mx-studio">
      <section>
        <header>
          <h2>
            {row.player || end.name} · {row.outcome}
          </h2>
          <TeamKey match={match} />
        </header>
        <RoutePitch
          steps={steps}
          index={index}
          team={end.side}
          choose={choose}
        />
        <div className="mx-caption">
          <span>
            {td("match.passes")} <b>{passes}</b> · {end.at - steps[0].at} s
          </span>
          <span>{clubLabel(match[end.side].name)} →</span>
        </div>
        <div className="vx-native">
          <span>
            {td("match.vx.origin")}{" "}
            <b>
              {origin.name} · {num(origin.x * 1.05)} m
            </b>
          </span>
          <span>
            {td("match.vx.speed")}{" "}
            <b>{speed == null ? "—" : num(speed, 1) + " m/s"}</b>
          </span>
        </div>
        <div className="mx-stepper">
          {steps.length > 1 && (
            <button
              type="button"
              className="mx-play"
              aria-pressed={playing}
              aria-label={td(playing ? "match.mx.pause" : "match.mx.play")}
              onClick={toggle}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="currentColor"
                aria-hidden="true"
              >
                <path
                  d={
                    playing
                      ? "M3 2h3v12H3zM10 2h3v12h-3z"
                      : "M4 1.5l10 6.5-10 6.5z"
                  }
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            aria-label={td("match.mx.previous")}
            disabled={!index}
            onClick={() => choose(index - 1)}
          >
            ‹
          </button>
          <div aria-live="polite">
            <b>{clock(step)}</b> {step.name} · {actionName(step, td)}
          </div>
          <button
            type="button"
            aria-label={td("match.mx.next")}
            disabled={index === steps.length - 1}
            onClick={() => choose(index + 1)}
          >
            ›
          </button>
        </div>
      </section>
      <aside>
        <header>
          <h2>
            {td("match.actionsLabel")} · {index + 1} / {steps.length}
          </h2>
          <b>
            {row.xt == null
              ? num(row.shotXg, 2) + " " + xgName(row, td)
              : "+" + num(row.xt, 2) + " xT"}
          </b>
        </header>
        <div className="mx-steps" ref={scroller}>
          {steps.map((e, i) => (
            <button
              type="button"
              key={i}
              data-club={e.side}
              onClick={() => choose(i)}
              aria-pressed={index === i}
            >
              <span>{clock(e)}</span>
              <b>{e.name || "—"}</b>
              <span>
                {actionName(e, td)}
                {Number.isFinite(e.shot?.shotXg) &&
                  ` · ${num(e.shot.shotXg, 2)}`}
              </span>
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}

function Sequences({ match, data, selected }) {
  const { td, t } = useI18n();
  const [team, setTeam] = useState("all");
  const [id, select] = useState(selected ?? null);
  const items = data.finishes.filter(
    (f) => team === "all" || f.row.side === team,
  );
  const active =
    items.find((f) => f.id === id) ??
    items.find((f) => f.row.goal && f.steps.length >= 3) ??
    items[0];
  const strip = useRef(null);
  useEffect(() => {
    const rail = strip.current,
      selected = rail?.querySelector('[aria-pressed="true"]');
    if (
      selected &&
      (selected.offsetLeft < rail.scrollLeft ||
        selected.offsetLeft + selected.offsetWidth >
          rail.scrollLeft + rail.clientWidth)
    )
      rail.scrollLeft =
        selected.offsetLeft - (rail.clientWidth - selected.offsetWidth) / 2;
  }, [active, team]);
  const label = (f) =>
    `${clock(f.end)} · ${f.row.player || f.end.name} · ${f.row.outcome}`;
  return (
    <div className="mx-sequences">
      <div className="mx-toolbar">
        <Teams {...{ match, team, setTeam }} both />
        {active && (
          <SelectPill
            label={td("match.mx.sequences")}
            value={active.id}
            onChange={select}
            options={items.map((f) => ({ value: f.id, label: label(f) }))}
          />
        )}
      </div>
      {active ? (
        <>
          <div
            ref={strip}
            className="mx-finishes"
            role="group"
            aria-label={td("match.tab.shots")}
          >
            {items.map((f, i) => (
              <button
                type="button"
                key={f.id}
                data-break={i > 0 && items[i - 1].end.period !== f.end.period}
                data-finish={f.id}
                data-club={f.row.side}
                data-goal={!!f.row.goal}
                aria-label={label(f)}
                title={label(f)}
                aria-pressed={f === active}
                onClick={() => select(f.id)}
              >
                <i style={{ height: `${4 + (f.row.shotXg ?? 0) * 46}px` }} />
                <span>{eventMinute(f.end)}</span>
              </button>
            ))}
          </div>
          <div className="mx-caption">
            <span>
              {shotCount(items.length, t)} · {td("match.mx.shotHeight")}
            </span>
            <span>
              {td("match.mx.rebuilt")}{" "}
              <Hint
                label={td("match.mx.sequences")}
                text={td("match.mx.method")}
              />
            </span>
          </div>
          <Route key={active.id} entry={active} match={match} />
          {data.conflict && (
            <div className="mx-warning">{td("match.mx.clockConflict")}</div>
          )}
        </>
      ) : (
        <div>{shotCount(0, t)}</div>
      )}
    </div>
  );
}

export default function MatchPhases({
  topic,
  review,
  teams,
  match,
  data,
  loading,
  supplement,
  selected,
}) {
  const { td } = useI18n();
  if (loading || review.loadingShots)
    return <Skeleton lines={5} label={td("match.loadingAnalyses")} />;
  if (topic === "pressing")
    return <Pressing {...{ data, teams, match, supplement }} />;
  if (data) return <Sequences data={data} match={match} selected={selected} />;
  return (
    <div className="mx-studio mx-sequence-fallback">
      <Comparison
        {...{ match, teams }}
        metrics={attacks}
        title={td("match.mx.sequences")}
      />
      <div className="mx-warning">{td("match.mx.noEvents")}</div>
    </div>
  );
}
