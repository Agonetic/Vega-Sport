"use client";

import React from "react";
import useActorRead from "../hooks/useActorRead.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { actorReadParams } from "../services/actor-reads.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatLocalizedNumber } from "../i18n/details-client.js";
import { Skeleton } from "./UI.jsx";

const buckets = () => [0, 1, 2].map(() => ({ minutes: 0, shots: 0, xg: 0 }));
const index = (diff) => 1 - Math.sign(diff);

// The goal clock is only precise to the minute. Drop an ambiguous game as a
// whole so a missing shot cannot depress a rate while its minutes still count.
export function splitByScore(rows, matches) {
  const games = new Map(matches.map((m) => [m.id, m]));
  const totals = buckets();
  let covered = 0,
    ambiguous = 0;
  for (const row of rows) {
    const m = games.get(row.matchId);
    if (
      !m ||
      m.status !== "finished" ||
      !m.coverage?.shots ||
      !Array.isArray(m.shots) ||
      row.starter !== true ||
      !Number.isInteger(row.minutes) ||
      row.minutes < 1 ||
      row.minutes > 90
    )
      continue;
    const teams = [m.home?.id, m.away?.id];
    if (
      !row.playerId ||
      !row.teamId ||
      !teams.every(Boolean) ||
      !teams.includes(row.teamId) ||
      teams[0] === teams[1]
    )
      continue;
    const goal = (s) => s.isGoal || s.isOwnGoal;
    const goals = m.shots.filter(goal);
    const own = m.shots.filter(
      (s) => s.playerId === row.playerId && !s.isOwnGoal,
    );
    if (
      own.length !== row.shots ||
      own.some(
        (s) =>
          s.teamId !== row.teamId ||
          !Number.isFinite(s.xg) ||
          s.xg < 0 ||
          s.xg > 1,
      ) ||
      m.shots.some(
        (s) => s.period !== "first_half" && s.period !== "second_half",
      )
    )
      continue;
    // Own-goal shots carry the shooting team, not the beneficiary.
    const forTeam = (s, id) => (s.teamId === id) !== Boolean(s.isOwnGoal);
    if (
      goals.some((s) => !teams.includes(s.teamId)) ||
      [m.home, m.away].some(
        (team) =>
          goals.filter((s) => forTeam(s, team.id)).length !== team.score,
      )
    )
      continue;
    const events = [...new Set([...goals, ...own])];
    if (
      events.some(
        (s) =>
          !Number.isInteger(s.minute) ||
          s.minute < 0 ||
          (s.period === "second_half" && s.minute < 45) ||
          !Number.isInteger(s.minuteAdded ?? 0) ||
          (s.minuteAdded ?? 0) < 0,
      )
    )
      continue;
    const clock = (s) => s.minute + (s.minuteAdded || 0);
    const order = (a, b) =>
      a.period === b.period
        ? clock(a) - clock(b)
        : a.period === "first_half"
          ? -1
          : 1;
    if (own.some((s) => goals.some((g) => s !== g && !order(g, s)))) {
      ambiguous++;
      continue;
    }
    const minute = (s) =>
      Math.min(clock(s), s.period === "first_half" ? 45 : 90);
    if (own.some((s) => minute(s) > row.minutes)) continue;
    const game = buckets();
    let diff = 0,
      last = 0;
    for (const s of events.sort(order)) {
      const at = Math.min(minute(s), row.minutes);
      const b = game[index(diff)];
      b.minutes += at - last;
      last = at;
      if (s.playerId === row.playerId && !s.isOwnGoal) {
        b.shots++;
        b.xg += s.xg;
      }
      if (goal(s)) diff += forTeam(s, row.teamId) ? 1 : -1;
    }
    game[index(diff)].minutes += row.minutes - last;
    if (game.some((b) => b.shots && !b.minutes)) continue;
    game.forEach((b, i) => {
      totals[i].minutes += b.minutes;
      totals[i].shots += b.shots;
      totals[i].xg += b.xg;
    });
    covered++;
  }
  return { totals, covered, ambiguous };
}

export default function PlayerScoreContext({ profile }) {
  const f = useFootballData();
  const { lang, locale, t, td } = useI18n();
  const fr = lang === "fr";
  const deferred = f.manifest?.capabilities?.actorSummary === true;
  const details = useActorRead(
    f.manifest,
    "player",
    actorReadParams(f.manifest, "player", {
      id: profile.id,
      season: f.season,
      leagues: f.actorScope || "all",
      include: "shots",
    }),
    { enabled: deferred, refreshManifest: f.refreshManifest },
  );
  if (deferred && !details.value)
    return details.error ? (
      <p role="alert">
        {details.error}{" "}
        <button onClick={details.retry}>{t("errors.retry")}</button>
      </p>
    ) : (
      <Skeleton label={td("player.loadingShots")} lines={2} />
    );
  const matches = (deferred ? details.value : f.data)?.matches || [];
  const { totals, covered, ambiguous } = splitByScore(profile.rows, matches);
  if (!covered)
    return (
      <p className="psc-note">
        {fr
          ? "Aucune titularisation avec une chronologie des buts et des tirs exploitable."
          : "No starts with a reliable timeline of goals and shots."}
      </p>
    );
  const shots = fr ? "Tirs" : "Shots";
  const fmt = (n, d = 2) => formatLocalizedNumber(n, d, locale);
  const metrics = [
    ["Min. ≈", (b) => b.minutes, 0],
    [shots, (b) => b.shots, 0],
    ["xG", (b) => b.xg],
    [shots + " / 90", (b) => (90 * b.shots) / b.minutes],
    ["xG / 90", (b) => (90 * b.xg) / b.minutes],
    ["xG / " + (fr ? "tir" : "shot"), (b) => b.xg / b.shots],
  ];
  return (
    <>
      <table className="psc-table">
        <colgroup>
          <col style={{ width: "28%" }} />
          <col />
          <col />
          <col style={{ width: "24%" }} />
        </colgroup>
        <thead>
          <tr>
            {(fr
              ? ["Équipe", "Mène", "Égalité", "Menée"]
              : ["Team", "Ahead", "Level", "Behind"]
            ).map((label, i) => (
              <th key={i} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map(([label, read, d]) => {
            const values = totals.map((b) => (b.minutes ? read(b) : NaN));
            const max = Math.max(0, ...values.filter(Number.isFinite));
            return (
              <tr key={label}>
                <th scope="row">{label}</th>
                {values.map((v, i) => (
                  <td key={i}>
                    {Number.isFinite(v) ? fmt(v, d) : "—"}
                    {max > 0 && Number.isFinite(v) && (
                      <i
                        aria-hidden="true"
                        style={{
                          "--start": 0,
                          "--length": (v / max) * 100 + "%",
                        }}
                      />
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="psc-note">
        {covered}/{profile.rows.length}{" "}
        {fr
          ? "matchs · titularisations · minutes estimées hors temps additionnel"
          : "games · starts only · estimated regulation minutes"}
        {ambiguous > 0 &&
          (fr
            ? " · tir et autre but dans la même minute, " +
              ambiguous +
              (ambiguous === 1 ? " match exclu" : " matchs exclus")
            : " · shot and another goal in the same minute, " +
              ambiguous +
              (ambiguous === 1 ? " game excluded" : " games excluded"))}
      </p>
      <p className="psc-note">
        {fr
          ? "Score avant chaque tir. xG de la carte des tirs, temps additionnel inclus."
          : "Score before each shot. Shot map xG includes stoppage time."}
      </p>
    </>
  );
}
