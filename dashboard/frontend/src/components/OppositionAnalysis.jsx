"use client";
import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeftRight } from "lucide-react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number, seasonLabel } from "../services/format.js";
import { oppositionRows } from "../services/opposition.js";
import { Card, ClubCrest, Segments, Skeleton } from "./UI.jsx";
import {
  firstThreat,
  liveAdjustment,
  planShown,
  useMatchPlan,
} from "../services/match-plan.js";
import OppositionPlan from "./OppositionPlan.jsx";
import History from "./OppositionHistory.jsx";
import Icon from "./Icon.jsx";
import s from "./OppositionAnalysis.module.css";
import PlanGate, { LockMark } from "./PlanGate.jsx";
import { useAccess } from "../hooks/useAccess.js";

function Focus({ row, label, attack, defence }) {
  const { td } = useI18n();
  const max = Math.max(
    0.01,
    ...[...row.attack.series, ...row.defence.series].map((p) => p.value ?? 0),
  );
  return (
    <div className={s.focus} data-opposition-focus={row.key}>
      <div className={s.headline} aria-live="polite">
        <h3>
          {label} <span>· {td("player.mode.perMatch")}</span>
        </h3>
        {row.matchesAtLevel !== null && (
          <p>
            {td("opposition.frequency", {
              attack: attack.name,
              defence: defence.name,
              value: number(row.attack.mean, row.digits ?? 1),
              hits: row.matchesAtLevel,
              count: row.defence.count,
            })}
          </p>
        )}
      </div>
      <History
        team={attack}
        sample={row.attack}
        digits={row.digits}
        reference={row.matchesAtLevel !== null ? row.attack.mean : null}
        role={td("match.inAttack")}
        max={max}
        colour="var(--att)"
      />
      <History
        team={defence}
        sample={row.defence}
        digits={row.digits}
        reference={row.matchesAtLevel !== null ? row.attack.mean : null}
        role={td("match.inDefence")}
        max={max}
        colour="var(--def)"
      />
    </div>
  );
}

function Mean({ sample, digits, limit, label }) {
  return (
    <span>
      <span className="sr-only">{label} </span>
      <b>{number(sample.mean, digits)}</b>
      {sample.count > 0 && sample.count < limit && (
        <small>
          {sample.count}/{limit}
        </small>
      )}
    </span>
  );
}

function aboveBoth(row) {
  return (
    row.attack.count >= 3 &&
    row.defence.count >= 3 &&
    row.current !== null &&
    row.current > Math.max(row.attack.mean, row.defence.mean)
  );
}

/** One reading from either attacking perspective, also for clubs without a fixture. */
export default function OppositionAnalysis({
  home,
  away,
  live,
  season,
  appearances,
  available,
  standalone = false,
}) {
  const f = useFootballData();
  const { t, td } = useI18n();
  const [side, setSide] = useState("home");
  const [limit, setLimit] = useState(10);
  const [metric, setMetric] = useState(null);
  // The plan first, unless the visitor's own plan does not open it: then the figures, and the lock behind its button.
  const [chosen, setView] = useState(null);
  const access = useAccess("matchPlan");
  const view =
    chosen ?? (access === "locked" || access === "error" ? "stats" : "plan");
  // Worked out by the site's server for the plans that open it: a locked visitor asks nothing and gets nothing.
  const answer = useMatchPlan({ home, away }, appearances, access === "open");
  const rows = oppositionRows({ home, away }, { side, limit, live });
  if (!rows.length)
    return standalone ? <p role="status">{td("opposition.empty")}</p> : null;

  const [attack, defence] = side === "home" ? [home, away] : [away, home];
  const against = side === "home" ? "away" : "home";
  const reading = answer.value?.[side]?.[limit];
  const plan = planShown(reading, { home, away }, { side, live });
  const adjustments = live
    ? {
        attack: liveAdjustment(reading?.range, { side, live }),
        defence: liveAdjustment(answer.value?.[against]?.[limit]?.range, {
          side: against,
          live,
        }),
      }
    : {};
  // Until the answer is there, and for a visitor whose plan does not open it, the plan keeps its button.
  const waiting =
    access === "pending" || (access === "open" && answer.loading && !reading);
  const hasPlan = Boolean(
    access !== "open" ||
    waiting ||
    plan.attack.length ||
    plan.defence.length ||
    adjustments.attack ||
    adjustments.defence,
  );
  const showPlan = hasPlan && view === "plan";
  const squad = Array.isArray(appearances)
    ? appearances
    : appearances?.[against];
  const eligible =
    available &&
    new Set(available.filter((p) => p.side === against).map((p) => p.id));
  // The opponent's own list: his threats are those of the other side.
  const threat =
    showPlan &&
    firstThreat(answer.value?.[against]?.[limit]?.threats, {
      club: defence,
      appearances: squad,
      eligible,
      live: live && { lineup: live.lineups?.[against], events: live.events },
    });
  const active =
    rows.find((row) => row.key === metric) ??
    rows.find((row) => row.matchesAtLevel !== null) ??
    rows[0];
  const label = (row) => (row.label ? td(row.label) : t("home.goals"));
  const swap = td("opposition.swap");
  const title = td("opposition.title");
  const selectedSeason = seasonLabel(season || f.season);
  const forLabel = td("club.xg.forShort");
  const againstLabel = td("club.xg.againstShort");
  return (
    <Card
      title={title}
      className={s.card}
      data-opposition={side}
      data-window={limit}
      action={
        <div className={s.actions}>
          {hasPlan && (
            <div data-opposition-view="">
              <Segments
                label={title}
                value={view}
                onChange={setView}
                items={[
                  [
                    "plan",
                    <React.Fragment key="plan">
                      {td("opposition.plan")}
                      <LockMark feature="matchPlan" />
                    </React.Fragment>,
                  ],
                  ["stats", td("match.tab.stats")],
                ]}
              />
            </div>
          )}
          <Segments
            label={td("club.lastMatches.title")}
            value={limit}
            onChange={setLimit}
            items={[5, 10].map((n) => [
              n,
              <React.Fragment key={n}>
                <span className={s.fullWindow}>
                  {td("club.hero.lastMatches_other", { count: n })}
                </span>
                <span className={s.shortWindow} aria-hidden="true">
                  {n}
                </span>
              </React.Fragment>,
            ])}
          />
          {!standalone && (
            <Link
              className={s.compare}
              prefetch={false}
              href={f.href("/clubs/", {
                clubsView: "opposition",
                season: selectedSeason,
                teamA: attack.id,
                teamB: defence.id,
              })}
            >
              {td("opposition.compare")} <Icon name="external" />
            </Link>
          )}
        </div>
      }
    >
      <div className={s.perspective}>
        <h3>
          <ClubCrest club={defence} size={28} />
          {td("opposition.versus", { team: defence.name })}
        </h3>
        <button
          type="button"
          className={s.swap}
          onClick={() => setSide(against)}
          data-opposition-swap=""
        >
          <ClubCrest club={attack} size={20} />
          {attack.name}
          <ArrowLeftRight size={15} aria-hidden="true" />
          {swap}
        </button>
      </div>
      {showPlan ? (
        <PlanGate
          feature="matchPlan"
          title={td("opposition.plan")}
          art="network"
        >
          {waiting ? (
            <Skeleton label={td("opposition.plan")} lines={8} />
          ) : (
            <OppositionPlan
              key={side + limit}
              us={attack}
              them={defence}
              adjustments={adjustments}
              plan={plan}
              live={live}
              threat={threat}
              season={selectedSeason}
            />
          )}
        </PlanGate>
      ) : (
        <div className={s.body}>
          <div className={s.metrics} data-live={live ? "true" : undefined}>
            <div className={s.columns}>
              <span>{td("player.mode.perMatch")}</span>
              <span>
                <ClubCrest club={attack} size={20} label />
                {forLabel}
              </span>
              <span>
                <ClubCrest club={defence} size={20} label />
                {againstLabel}
              </span>
              {live && (
                <span title={live.status.label} data-tone={live.status.tone}>
                  {live.status.clock}
                </span>
              )}
            </div>
            <div role="group" aria-label={t("players.basisPerMatch")}>
              {rows.map((row) => {
                const digits = row.digits ?? 1;
                return (
                  <button
                    key={row.key}
                    type="button"
                    className={s.row}
                    data-opposition-metric={row.key}
                    aria-pressed={row === active}
                    onClick={() => setMetric(row.key)}
                  >
                    <span>
                      {label(row)}
                      <Icon name="right" />
                    </span>
                    <Mean
                      label={`${attack.name} · ${forLabel}`}
                      sample={row.attack}
                      digits={digits}
                      limit={limit}
                    />
                    <Mean
                      label={`${defence.name} · ${againstLabel}`}
                      sample={row.defence}
                      digits={digits}
                      limit={limit}
                    />
                    {live && (
                      <strong data-above={aboveBoth(row) || undefined}>
                        <span className="sr-only">{live.status.label} </span>
                        <span data-opposition-current="">
                          {number(row.current, row.digits ?? 0)}
                        </span>
                        {aboveBoth(row) && (
                          <i aria-label={td("opposition.above")}>↑</i>
                        )}
                      </strong>
                    )}
                  </button>
                );
              })}
            </div>
            {live && rows.some(aboveBoth) && (
              <div className={s.above}>↑ {td("opposition.above")}</div>
            )}
          </div>
          <Focus
            key={side + active.key + limit}
            row={active}
            label={label(active)}
            attack={attack}
            defence={defence}
          />
        </div>
      )}
    </Card>
  );
}
