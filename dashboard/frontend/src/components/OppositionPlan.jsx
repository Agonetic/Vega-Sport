"use client";
import React, { useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { pluralKey } from "../i18n/engine.js";
import { ClubCrest, PlayerAvatar } from "./UI.jsx";
import History from "./OppositionHistory.jsx";
import s from "./OppositionAnalysis.module.css";

const measures = {
  press: ["opposition.press", 1],
  territory: ["club.metric.fieldTilt", 1],
  cross: ["club.metric.crosses", 1],
  long: ["opposition.long", 1],
  box: ["club.metric.boxShots", 1],
  set: ["club.adv.mirror.xgSet", 2],
  quality: ["match.live.xgPerShot", 3],
};

// Both strips share a scale. The full charts under Evidence expose each
// observation as a keyboard-accessible link to its source match.
function MiniHistory({ team, label, sample, digits, unit, max, colour }) {
  return (
    <div style={{ "--series": colour }}>
      <ClubCrest club={team} size={16} label />
      <span>{label}</span>
      <b>
        {number(sample.median, digits)}
        {unit}
      </b>
      <span className={s.strip} aria-hidden="true">
        {sample.series.map(({ value, match }) => (
          <i
            key={match.id}
            data-missing={value === null || undefined}
            style={{ height: value > 0 ? `${(100 * value) / max}%` : "2px" }}
          />
        ))}
      </span>
    </div>
  );
}

function Advice({ entry, us, them, phase, live, odd }) {
  const { td } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const {
    key,
    subject,
    baseline,
    higher,
    pressure,
    delta,
    strength,
    hits,
    current,
  } = entry;
  const [metric, digits] = measures[key];
  const play = `opposition.${phase}.${key}.${higher ? "high" : "low"}`;
  const style = ["press", "long", "territory", "cross"].includes(key);
  const unit = key === "territory" || key === "long" ? "%" : "";
  const attacking = phase === "attack";
  const first =
    pressure != null
      ? td("opposition.similar")
      : style
        ? them.name
        : td(attacking ? "club.xg.againstShort" : "club.xg.forShort");
  const second =
    pressure != null
      ? td("opposition.rest")
      : style
        ? td("opposition.typical", { team: us.name })
        : td(attacking ? "club.xg.forShort" : "club.xg.againstShort");
  const max = Math.max(...subject.values, ...baseline.values);
  const comparisonColour = pressure != null ? "var(--muted)" : "var(--att)";
  return (
    <article
      className={s.advice}
      data-advice={key}
      data-odd={odd ? "" : undefined}
    >
      <div className={s.adviceHeading}>
        <h5>
          {odd && (
            <small>
              {td(attacking ? "match.inAttack" : "match.inDefence")}
            </small>
          )}
          {td(play)}
        </h5>
        <span className={s.strength} data-strength={strength}>
          {td(`opposition.${strength}`)}
        </span>
      </div>
      <p>{td(play + ".move")}</p>
      <div className={s.measure}>
        <span>
          {td(metric)} <span>· {td("club.col.median")}</span>
        </span>
        {current !== null && (
          <strong data-plan-current="">
            {live.status.clock} · {number(current, key === "box" ? 0 : digits)}
          </strong>
        )}
      </div>
      <div className={s.pair}>
        <MiniHistory
          team={them}
          label={first}
          sample={subject}
          digits={digits}
          unit={unit}
          max={max}
          colour="var(--def)"
        />
        <MiniHistory
          team={pressure != null ? them : us}
          label={second}
          sample={baseline}
          digits={digits}
          unit={unit}
          max={max}
          colour={comparisonColour}
        />
      </div>
      <details onToggle={(e) => setExpanded(e.currentTarget.open)}>
        <summary>
          {td("opposition.evidence")}{" "}
          <ChevronDown size={14} aria-hidden="true" />
          <span>
            {td(higher ? "opposition.higher" : "opposition.lower", {
              value: number(baseline.median, digits) + unit,
              hits,
              count: subject.count,
            })}
          </span>
        </summary>
        {expanded && (
          <div className={s.evidence}>
            {key === "territory" && <p>{td("club.metricInfo.fieldTilt")}</p>}
            {key === "press" && <p>{td("club.metricInfo.ppda")}</p>}
            {pressure != null && (
              <p>
                {td("opposition.similar")} · {td("opposition.press")}{" "}
                {number(pressure, 1)} ±20%
              </p>
            )}
            <History
              team={them}
              sample={subject}
              role={style && !pressure ? td(metric) : first}
              unit={unit}
              digits={digits}
              max={max}
              reference={baseline.median}
              colour="var(--def)"
            />
            <History
              team={pressure != null ? them : us}
              sample={baseline}
              role={style && !pressure ? td("club.opponents") : second}
              unit={unit}
              digits={digits}
              max={max}
              reference={baseline.median}
              colour={comparisonColour}
            />
            <p>
              <b>
                δ {delta > 0 ? "+" : ""}
                {number(delta, 2)} · n = {subject.count} / {baseline.count}
              </b>
              <br />
              {td("opposition.method")}
            </p>
          </div>
        )}
      </details>
    </article>
  );
}

function Threat({ player, season }) {
  const { td } = useI18n();
  const f = useFootballData();
  const { id, xg, xa, minutes, goals } = player;
  return (
    <div className={s.threat} data-opposition-threat={id}>
      <Link
        prefetch={false}
        href={f.href("/joueurs/", { id, season, league: "", q: "" })}
      >
        <PlayerAvatar player={player} size={40} />
        <span>
          {td("opposition.leader")}
          <b>{player.name}</b>
        </span>
      </Link>
      <p>{td(xg >= xa ? "opposition.scorer" : "opposition.creator")}</p>
      <div>
        <b>{number(((xg + xa) * 90) / minutes, 2)} (xG + xA) / 90</b>
        <span>
          {goals !== null && (
            <>
              {td(pluralKey("report.thread.goals", goals), { count: goals })}{" "}
              ·{" "}
            </>
          )}
          {number(xg, 2)} xG · {number(xa, 2)} xA · {minutes} min
        </span>
      </div>
    </div>
  );
}

function Adjustment({ change, phase, status }) {
  const { td } = useI18n();
  const { current, shots, low, high, higher } = change;
  // High-quality chances *against* us call for tighter central cover.
  const key = `opposition.${phase}.quality.${higher ? "high" : "low"}`;
  return (
    <div className={s.adjust} data-adjustment={phase} aria-live="polite">
      <strong>
        {status.clock} · {number(current, 3)} {td("match.live.xgPerShot")} ·{" "}
        {shots} {td("match.tab.shots")}
      </strong>
      <h5>{td(key)}</h5>
      <p>{td(key + ".move")}</p>
      <span>
        {td("opposition.liveRange")} · {number(low, 3)}–{number(high, 3)}
      </span>
    </div>
  );
}

export default function OppositionPlan({
  us,
  them,
  adjustments,
  plan,
  threat,
  live,
  season,
}) {
  const { td } = useI18n();
  const entries = Object.fromEntries(
    ["attack", "defence"].map((phase) => [
      phase,
      plan[phase].filter(
        (entry) => !adjustments[phase] || entry.key !== "quality",
      ),
    ]),
  );
  // Side by side while both have one; what is left spans both columns, never a hole beside it.
  const level = Math.min(
    ...["attack", "defence"].map(
      (phase) => entries[phase].length + (adjustments[phase] ? 1 : 0),
    ),
  );
  return (
    <div data-opposition-plan="">
      <div className={s.plan}>
        {["attack", "defence"].map((phase) => {
          const attacking = phase === "attack";
          const change = adjustments[phase];
          if (!plan[phase].length && !change) return null;
          return (
            <section key={phase} data-phase={phase}>
              <h4>{td(attacking ? "match.inAttack" : "match.inDefence")}</h4>
              {change && (
                <Adjustment
                  change={change}
                  phase={phase}
                  status={live.status}
                />
              )}
              {entries[phase].map((entry, i) => (
                <Advice
                  key={entry.key}
                  odd={level > 0 && i + (change ? 1 : 0) >= level}
                  entry={entry}
                  phase={phase}
                  live={live}
                  us={us}
                  them={them}
                />
              ))}
            </section>
          );
        })}
      </div>
      {threat && <Threat player={threat} season={season} />}
    </div>
  );
}
