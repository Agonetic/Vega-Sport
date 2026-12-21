"use client";

import { useFootball } from "../hooks/FootballContext.jsx";
import Link from "next/link";
import React, { lazy, Suspense, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatDayMonthIso,
  formatLocalizedNumber,
  localizePlayerFamily,
  localizePlayerMetricShort,
} from "../i18n/details-client.js";
import { localizePositionBucket } from "../i18n/domain.js";
import { positionOf } from "../services/player-profile.js";
import {
  aggregateSeason,
  MIN_SEASON_MINUTES,
  seasonMetric,
} from "../services/season-player.js";
import { Segments, Skeleton } from "./UI.jsx";
import SelectPill from "./SelectPill.jsx";
import s from "./PlayerScout.module.css";

const PlayerScoreContext = lazy(() => import("./PlayerScoreContext.jsx"));

const families = {
  creation: ["assists", "xa", "chancesCreated", "passesAttempted"],
  finishing: ["goals", "xg", "shots", "touchesBox", "dribbles"],
  defending: ["duelsWon", "tackles", "interceptions", "recoveries"],
  progression: ["touches", "passesFinalThird", "dribbles", "chancesCreated"],
  keeper: ["saves", "goalsPrevented", "passesAccurate", "touches"],
  passing: ["passesAccurate", "passesAttempted", "touches", "clearances"],
};
const restMetrics = {
  D: families.defending,
  G: families.keeper,
  M: ["passesFinalThird", "chancesCreated", "recoveries", "duelsWon"],
  O: ["shots", "dribbles", "chancesCreated", "xa"],
};

const styles = `
.ps-context{font-variant-numeric:tabular-nums;min-width:0;container-type:inline-size}
.ps-context .psc-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}
.ps-context .psc-controls + .psc-controls{padding-top:8px}
.ps-context .settings-picker,.ps-context .home-settings,.ps-context .home-settings-segment{min-width:0;max-width:100%}
.ps-context .psc-controls .segmented-control{min-width:0;max-width:100%}
.ps-context .psc-table{width:100%;border-collapse:collapse;table-layout:fixed;margin:8px 0 0;font-size:13px}
.ps-context .psc-table :is(td,th){border-bottom:1px solid var(--ps-line);text-align:right;padding:8px 5px;line-height:1.35;overflow-wrap:anywhere;font-weight:500}
.ps-context .psc-table th:first-child{text-align:left;width:31%;padding-left:0}
.ps-context .psc-table :is(td,th):last-child{width:16%;padding-right:0}
.ps-context .psc-table thead th{color:var(--muted);font-size:12px}
.ps-context .psc-table small{display:block;color:var(--muted);font-size:11px;font-weight:400;margin-top:3px}
.ps-context .psc-table tr>:nth-child(2){color:var(--ps-blue)}
.ps-context .psc-table tr>:nth-child(3){color:var(--ps-gold)}
.ps-context .psc-table i{display:block;position:relative;margin:4px 0 1px;height:3px;background:var(--ps-tint)}
.ps-context .psc-table i::before{content:"";position:absolute;inset-block:0;left:var(--start);width:var(--length);background:currentColor}
.ps-context .psc-note{color:var(--muted);display:block;font-size:11.5px;margin:9px 0 0}
@container(max-width:520px){
 .ps-context .psc-table{font-size:12px}
 .ps-context .psc-table :is(td,th){padding:7px 3px}
 .ps-context .psc-table thead th,.ps-context .psc-table small{font-size:11px}
 .ps-context .psc-controls .segmented-control button{font-size:12px;padding-inline:9px;white-space:normal;line-height:1.2}
}
`;

const leagueKey = (row) => row.leagueId || row.league;
function competitions(rows) {
  const groups = new Map();
  for (const row of rows) {
    const value = leagueKey(row);
    if (!value || !row.league) continue;
    if (!groups.has(value))
      groups.set(value, { value, label: row.league, minutes: 0 });
    groups.get(value).minutes += row.minutes;
  }
  return [...groups.values()].sort((a, b) => b.minutes - a.minutes);
}

const summarize = (rows) => aggregateSeason(rows, rows[0]?.playerId);

function RateTable({ titles, samples, keys }) {
  const { t, td, lang, locale } = useI18n();
  const fr = lang === "fr";
  const fmt = (v, d = 2) => formatLocalizedNumber(v, d, locale);
  const groups = samples.map(summarize);
  const hasSubs = samples.some((rows) => rows.some((r) => r.starter === false));
  const short = groups.some(
    (item) => item.minutes > 0 && item.minutes < MIN_SEASON_MINUTES,
  );
  return (
    <>
      <table className="psc-table">
        <thead>
          <tr>
            <th scope="col">{td("player.mode.per90")}</th>
            {groups.map(({ matches, minutes }, i) => (
              <th key={i} scope="col">
                {titles[i]}
                <small>
                  {matches} {fr ? "m." : "GP"} · {fmt(minutes, 0)} min
                  {hasSubs &&
                    samples[i].every((r) => typeof r.starter === "boolean") && (
                      <>
                        {" "}
                        · {samples[i].filter((r) => r.starter).length}{" "}
                        {fr ? "tit." : "GS"}
                      </>
                    )}
                </small>
              </th>
            ))}
            <th scope="col">
              {fr ? "Écart" : "Change"}
              <small>B − A</small>
            </th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => {
            const rates = groups.map((g) => seasonMetric(g, key, "per90"));
            const [a, b] = rates.map((r) => r.value);
            const complete = rates.every(
              (r, i) => r.value != null && r.count === groups[i].matches,
            );
            const delta = complete ? b - a : null;
            const low = Math.min(a ?? 0, b ?? 0, 0),
              high = Math.max(a ?? 0, b ?? 0, 0);
            const span = high - low || 1;
            return (
              <tr key={key}>
                <th scope="row">{localizePlayerMetricShort(key, t, td)}</th>
                {rates.map(({ value, count, minutes }, i) => (
                  <td key={i}>
                    {value == null ? "—" : fmt(value)}
                    {value != null && complete && (
                      <i
                        aria-hidden="true"
                        style={{
                          "--length": (Math.abs(value) * 100) / span + "%",
                          "--start":
                            ((Math.min(0, value) - low) * 100) / span + "%",
                        }}
                      />
                    )}
                    {count !== groups[i].matches && (
                      <small>
                        {count}/{groups[i].matches} · {fmt(minutes, 0)} min
                      </small>
                    )}
                  </td>
                ))}
                <td>
                  {delta == null
                    ? "—"
                    : (delta >= 0.005 ? "+" : "") +
                      fmt(Math.abs(delta) < 0.005 ? 0 : delta)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {short && (
        <small className="psc-note">
          {fr ? "Échantillon réduit" : "Small sample"} · &lt;{" "}
          {MIN_SEASON_MINUTES} min
        </small>
      )}
    </>
  );
}

// The calendar was built before selecting a competition, position or starter.
// A substitute appearance still influences the next interval. Ignore ambiguous dates.
export function RestComparison({ rows, group, games, threshold }) {
  const { t, lang } = useI18n();
  const fr = lang === "fr";
  const [competition, setCompetition] = useState("");
  const [role, setRole] = useState("");
  const byDay = new Map();
  for (const game of games)
    byDay.set(game.date, byDay.has(game.date) ? null : game.rest);
  const interval = (row) => byDay.get(String(row.date).slice(0, 10));
  const starts = rows.filter(
    (row) => row.starter === true && interval(row) > 0,
  );
  const leagues = competitions(starts);
  const active = leagues.some((c) => c.value === competition)
    ? competition
    : "";
  const filtered = starts.filter((row) => !active || leagueKey(row) === active);
  const labels = [
    ...new Set(filtered.map((r) => positionOf(r)?.label).filter(Boolean)),
  ];
  const selected = labels.includes(role) && labels.length > 1 ? role : "";
  const scope = filtered.filter(
    (r) => !selected || positionOf(r)?.label === selected,
  );
  if (!starts.length) return null;
  const line =
    selected || labels.length === 1
      ? (positionOf(scope[0])?.group ?? group)
      : group;
  return (
    <section className={s.panel + " ps-context"}>
      <style>{styles}</style>
      <div className={s.panelTitle}>
        <h3>{fr ? "Intervalle entre matchs" : "Days between games"}</h3>
        <p>{fr ? "Titularisations" : "Starts"}</p>
      </div>
      {(leagues.length > 1 || labels.length > 1) && (
        <div className="psc-controls" style={{ marginTop: 8 }}>
          {leagues.length > 1 && (
            <SelectPill
              label={t("nav.competitions")}
              options={[
                { value: "", label: t("nav.allCompetitions") },
                ...leagues,
              ]}
              value={active}
              onChange={(v) => {
                setCompetition(v);
                setRole("");
              }}
            />
          )}
          {labels.length > 1 && (
            <SelectPill
              label={fr ? "Poste" : "Position"}
              value={selected}
              onChange={setRole}
              options={[
                { value: "", label: fr ? "Tous les postes" : "All positions" },
                ...labels.map((value) => ({
                  value,
                  label: localizePositionBucket(value, t),
                })),
              ]}
            />
          )}
        </div>
      )}
      <RateTable
        titles={[
          "A · ≤ " + threshold + (fr ? " j" : " d"),
          "B · ≥ " + (threshold + 1) + (fr ? " j" : " d"),
        ]}
        samples={[
          scope.filter((r) => interval(r) <= threshold),
          scope.filter((r) => interval(r) > threshold),
        ]}
        keys={restMetrics[line] || restMetrics.O}
      />
      <small className="psc-note">
        {fr
          ? "Depuis la dernière apparition observée, toutes compétitions confondues. Cet intervalle ne mesure pas la fatigue."
          : "Since the previous recorded appearance in any competition. This does not measure fatigue."}
      </small>
    </section>
  );
}

// Split on a date actually played so a double game day cannot sit in both windows.
export default function PlayerContextCompare({ profile }) {
  const { t, td, locale, lang } = useI18n();
  const fr = lang === "fr";
  const f = useFootball();
  const index = new Map((f.data?.matches || []).map((m) => [m.id, m]));
  const { rows } = profile;
  const [mode, setMode] = useState("league");
  const [family, setFamily] = useState(null);
  const [pair, setPair] = useState([]);
  const [cut, setCut] = useState("");
  const leagues = competitions(rows);
  const day = (r) => String(r.date || "").slice(0, 10);
  const dated = rows.filter((r) => Number.isFinite(Date.parse(day(r))));
  const dates = [...new Set(dated.map(day))].sort();
  const byPeriod =
    leagues.length < 2 || (dates.length >= 2 && mode === "period");
  if (leagues.length < 2 && dates.length < 2)
    return (
      <p className={s.note}>
        {fr
          ? "Deux matchs datés sont nécessaires pour comparer les périodes."
          : "Two dated games are needed to compare periods."}
      </p>
    );
  const group = profile.role?.group;
  const choices = [
    ...(leagues.length >= 2 ? [["league", t("nav.competitions")]] : []),
    ...(dates.length >= 2 ? [["period", fr ? "Périodes" : "Periods"]] : []),
    ...(group !== "G" ? [["score", "Score"]] : []),
  ];
  const score = mode === "score" && group !== "G";
  const tabs =
    group === "G"
      ? ["keeper", "passing"]
      : group === "D"
        ? ["defending", "progression"]
        : group === "M"
          ? ["progression", "creation", "defending"]
          : ["creation", "finishing"];
  const metric = tabs.includes(family) ? family : tabs[0];
  const options = dates.slice(0, -1);
  const pivot = options.includes(cut)
    ? cut
    : options[Math.ceil(dates.length / 2) - 1];
  const left = leagues.find((c) => c.value === pair[0]) || leagues[0];
  const right =
    leagues.find((c) => c.value === pair[1] && c !== left) ||
    leagues.find((c) => c !== left);
  const date = (d) => formatDayMonthIso(d, locale);
  const span = (a, b) => (a === b ? date(a) : date(a) + " – " + date(b));
  const names = byPeriod
    ? [
        span(dates[0], pivot),
        span(dates[dates.indexOf(pivot) + 1], dates.at(-1)),
      ]
    : [left.label, right.label];
  const samples = byPeriod
    ? [
        dated.filter((r) => day(r) <= pivot),
        dated.filter((r) => day(r) > pivot),
      ]
    : [left, right].map((c) => rows.filter((r) => leagueKey(r) === c.value));
  return (
    <section className={s.block + " ps-context"}>
      <style>{styles}</style>
      <div className="psc-controls">
        {choices.length > 1 ? (
          <Segments
            label={fr ? "Comparer par" : "Compare by"}
            value={score ? "score" : byPeriod ? "period" : "league"}
            items={choices}
            onChange={setMode}
          />
        ) : (
          <strong>{choices[0][1]}</strong>
        )}
        {!score && (
          <Segments
            label={td("player.filter.aria")}
            value={metric}
            onChange={setFamily}
            items={tabs.map((k) => [k, localizePlayerFamily(k, td)])}
          />
        )}
      </div>
      {score ? (
        <Suspense
          fallback={<Skeleton label={td("player.loadingShots")} lines={2} />}
        >
          <PlayerScoreContext profile={profile} />
        </Suspense>
      ) : (
        <>
          {byPeriod && dates.length > 2 ? (
            <div className="psc-controls">
              <SelectPill
                label={
                  fr ? "Fin de la première période" : "End of first period"
                }
                value={pivot}
                onChange={setCut}
                options={options.map((value) => ({
                  value,
                  label: (fr ? "A jusqu’au " : "A until ") + date(value),
                }))}
              />
            </div>
          ) : !byPeriod && leagues.length > 2 ? (
            <div className="psc-controls">
              {[left, right].map(({ value }, i) => (
                <SelectPill
                  key={i}
                  label={t("nav.competitions") + " " + (i ? "B" : "A")}
                  value={value}
                  options={leagues.map((c) => ({
                    ...c,
                    disabled: c.value === (i ? left : right).value,
                  }))}
                  onChange={(v) =>
                    setPair(i ? [left.value, v] : [v, right.value])
                  }
                />
              ))}
            </div>
          ) : null}
          <RateTable
            titles={names.map((v, i) => (i ? "B" : "A") + " · " + v)}
            samples={samples}
            keys={families[metric]}
          />
          <details className="ps-chain" style={{ marginTop: 12 }}>
            <summary>
              {td("player.tab.games")} · {names.join(" / ")}
            </summary>
            <div className="ps-cols">
              {samples.map((sample, i) => (
                <section key={i}>
                  <div className="ps-heading">
                    <h3>{names[i]}</h3>
                  </div>
                  <table className="ps-table">
                    <tbody>
                      {sample.map((r) => {
                        const m = index.get(r.matchId);
                        const opponent =
                          m?.home?.id === r.teamId ? m?.away : m?.home;
                        return (
                          <tr key={r.matchId}>
                            <th>
                              <Link
                                prefetch={false}
                                href={f.href("/matchs/", {
                                  id: r.matchId,
                                  competition: r.leagueId,
                                })}
                              >
                                {date(r.date)} · {opponent?.name || r.league} ↗
                              </Link>
                            </th>
                            <td>
                              {r.starter == null
                                ? "—"
                                : r.starter
                                  ? fr
                                    ? "Titulaire"
                                    : "Starter"
                                  : fr
                                    ? "Entré"
                                    : "Sub"}
                            </td>
                            <td>{r.minutes}′</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </section>
              ))}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
