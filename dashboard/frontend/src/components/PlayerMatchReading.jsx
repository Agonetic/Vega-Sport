"use client";
import React, { useState } from "react";
import Link from "next/link";
import { useFootball } from "../hooks/FootballContext.jsx";
import useMatchSection from "../hooks/useMatchSection.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatDayMonthIso,
  formatLocalizedNumber,
} from "../i18n/details-client.js";
import {
  followActions,
  passOrigins,
  matchReference,
} from "../services/player-match-reading.js";
import { Segments } from "./UI.jsx";

const measures = {
  G: ["saves", "goalsConceded", "xgotFaced", "goalsPrevented"],
  D: ["duelsWon", "interceptions", "clearances", "passesFinalThird"],
  M: ["passesFinalThird", "chancesCreated", "recoveries", "touches"],
};
const teamSide = (match, row) =>
  match?.home?.id === row.teamId
    ? "home"
    : match?.away?.id === row.teamId
      ? "away"
      : null;
function MatchSelect({ rows, row, onChoose, opponent }) {
  const { td, locale } = useI18n();
  return (
    <select
      aria-label={td("player.tab.games")}
      value={row.matchId}
      onChange={(e) => onChoose(e.target.value)}
    >
      {rows.map((r) => (
        <option key={r.matchId} value={r.matchId}>
          {formatDayMonthIso(r.date, locale)} · {opponent(r)?.name || "—"}
        </option>
      ))}
    </select>
  );
}
function Possessions({ match, row, player, fr }) {
  const [open, setOpen] = useState(false);
  const { data, loading, error } = useMatchSection(
    match,
    "advanced/actions",
    open,
  );
  const side = teamSide(match, row);
  const playerActions = data?.actions;
  const kind =
    Number.isFinite(row.saves) && row.positionId === 11
      ? "save"
      : row.dribbles > 0
        ? "dribble"
        : row.recoveries > 0
          ? "recovery"
          : "pass";
  const label = {
    dribble: fr ? "Dribbles réussis" : "Successful dribbles",
    save: fr ? "Arrêts" : "Saves",
    recovery: fr ? "Récupérations" : "Recoveries",
    pass: fr ? "Passes réussies" : "Completed passes",
  }[kind];
  const [picked, setPicked] = useState(null);
  const seq = followActions(playerActions, side, row.name || player, kind);
  const plays = seq.find((v) => v.action.seq === picked)?.tail || [];
  const count = {
    save: row.saves,
    dribble: row.dribbles,
    recovery: row.recoveries,
    pass: row.passesAccurate,
  }[kind];
  const fmt = (n) => String(n).padStart(2, "0");
  const caption = fr ? "Suite des actions" : "What followed";
  return (
    <details
      className="ps-chain"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {caption} · {label}
      </summary>
      {open &&
        (loading && !error ? (
          <p>…</p>
        ) : !seq.length ? (
          <p>
            {fr
              ? "Aucune séquence attribuable à ce joueur."
              : "No sequence available for this player."}
          </p>
        ) : (
          <>
            <p>
              {seq.length}
              {Number.isFinite(count) &&
                count !== seq.length &&
                " / " + count}{" "}
              {fr ? "gestes identifiés" : "identified actions"} ·{" "}
              {seq.filter((d) => d.shot).length}{" "}
              {fr
                ? "suivis d’un tir dans la même possession"
                : "followed by a shot in the same possession"}
            </p>
            <div className="ps-events">
              {seq.map(({ action: a, shot, next, box }) => (
                <button
                  type="button"
                  className="ps-step"
                  key={a.seq}
                  aria-pressed={a.seq === picked}
                  onClick={() => setPicked(a.seq === picked ? null : a.seq)}
                >
                  <time>
                    {fmt(Math.floor(a.at / 60))}:{fmt(a.at % 60)}
                  </time>
                  <svg viewBox="0 0 104 70" width="70" aria-hidden="true">
                    <g
                      stroke="currentColor"
                      strokeWidth="1.1"
                      fill="none"
                      opacity=".5"
                    >
                      <path d="M2 2H102V68H2Z M52 2V68 M102 15H86V55H102 M2 15H18V55H2" />
                      <circle cx="52" cy="35" r="9" />
                    </g>
                    {next && (
                      <path
                        d={
                          "M" +
                          a.x +
                          " " +
                          (100 - a.y) +
                          "L" +
                          next.x +
                          " " +
                          (100 - next.y)
                        }
                        transform="translate(2 2) scale(1 .66)"
                        stroke="var(--ps-blue)"
                        strokeDasharray="4 3"
                        fill="none"
                        strokeWidth="2"
                      />
                    )}
                    <circle
                      cx={2 + a.x}
                      cy={68 - a.y * 0.66}
                      r="4"
                      fill="var(--ps-blue)"
                    />
                    {next && (
                      <circle
                        cx={2 + next.x}
                        cy={68 - next.y * 0.66}
                        r="3"
                        fill="currentColor"
                      />
                    )}
                    {shot && (
                      <circle
                        cx={2 + shot.x}
                        cy={68 - shot.y * 0.66}
                        r="4"
                        fill="var(--ps-gold)"
                      />
                    )}
                  </svg>
                  <span>{next?.name || "—"}</span>
                  <b>
                    {shot
                      ? shot.goal
                        ? fr
                          ? "But"
                          : "Goal"
                        : fr
                          ? "Tir"
                          : "Shot"
                      : box
                        ? fr
                          ? "Surface"
                          : "Box"
                        : next
                          ? fr
                            ? "Sans tir"
                            : "No shot"
                          : "—"}
                  </b>
                </button>
              ))}
            </div>
            {picked != null && (
              <p aria-live="polite">
                {plays.length
                  ? plays
                      .map(
                        (x) =>
                          fmt(Math.floor(x.at / 60)) +
                          ":" +
                          fmt(x.at % 60) +
                          " " +
                          x.name,
                      )
                      .join(" → ")
                  : fr
                    ? "Fin de la séquence observée"
                    : "End of recorded sequence"}
              </p>
            )}
          </>
        ))}
    </details>
  );
}
export default function MatchReading({
  row,
  group,
  profile,
  match,
  rows,
  onChoose,
  opponent,
  nameOf,
}) {
  const { lang, td, locale } = useI18n(),
    fr = lang === "fr";
  const f = useFootball();
  const [mode, setMode] = useState("position");
  if (!row) return null;
  const ref = matchReference(profile.rows, row, mode);
  const keys = measures[group] || [
    "dribbles",
    "chancesCreated",
    "shots",
    "touchesBox",
  ];
  const show = (v, n = 0) =>
    Number.isFinite(v) ? formatLocalizedNumber(v, n, locale) : "—";
  const href =
    row.matchId?.startsWith("m_") &&
    f.href("/matchs/", {
      id: row.matchId,
      competition: row.leagueId,
      league: "",
      season: row.season || f.season,
      view: "analyses",
    });
  return (
    <section className="ps-reading" data-match={row.matchId}>
      <div className="ps-heading">
        <h3>{row.minutes}′</h3>
        <MatchSelect {...{ rows, row, onChoose, opponent }} />
      </div>
      <Segments
        label={fr ? "Matchs de référence" : "Reference matches"}
        value={mode}
        onChange={setMode}
        items={[
          ["position", fr ? "Même poste" : "Same position"],
          ["last", fr ? "5 précédents" : "Previous 5"],
          ["season", fr ? "Saison à date" : "Season to date"],
        ]}
      />
      <table className="ps-table">
        <thead>
          <tr>
            <th>{fr ? "Actions" : "Actions"}</th>
            <th>{fr ? "Match" : "Game"}</th>
            <th>
              {fr ? "Habituel" : "Usual"} · {row.minutes}′
            </th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const exp = ref.expected(k),
              n = k === "xgotFaced" || k === "goalsPrevented" ? 2 : 0;
            return (
              <tr key={k}>
                <th scope="row">{nameOf(k)}</th>
                <td>
                  <strong>{show(row[k], n)}</strong>
                </td>
                <td>{show(exp, n || 1)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="ps-reading-footer">
        <small>
          {ref.count < 3
            ? fr
              ? "Moins de 3 matchs comparables"
              : "Under 3 comparable games"
            : ref.count +
              (fr ? " matchs antérieurs · " : " prior games · ") +
              show(ref.minutes) +
              " min"}
        </small>
        {href && (
          <Link prefetch={false} href={href}>
            {fr ? "Analyse du match" : "Match analysis"} ↗
          </Link>
        )}
      </div>
      {match?.status === "finished" && (
        <Possessions
          key={row.matchId}
          match={match}
          row={row}
          fr={fr}
          player={profile.name}
        />
      )}
    </section>
  );
}

// Match-local action value includes the change on failed attempts. It is
// independent of the league models above and is never presented as xT.
export function PlayerPassOrigins({ profile, matches, chosen, onChoose }) {
  const { lang, locale } = useI18n(),
    fr = lang === "fr";
  const [open, setOpen] = useState(false),
    [zone, pick] = useState(null);
  const index = new Map((matches || []).map((m) => [m.id, m]));
  const rows = profile.rows
    .filter((r) => index.get(r.matchId)?.status === "finished")
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const row = rows.find((r) => r.matchId === chosen) || rows[0];
  const match = index.get(row?.matchId);
  const { data, loading } = useMatchSection(match, "advanced/actions", open);
  if (!match) return null;
  const passes = passOrigins(
    data?.actions,
    teamSide(match, row),
    row.name || profile.name,
  );
  const list = zone === null ? passes : passes.filter((p) => p.zone === zone);
  const total =
    list.every((p) => Number.isFinite(p.localValue)) && list.length
      ? list.reduce((v, p) => v + p.localValue, 0)
      : null;
  const fmt = (v) =>
    v == null ? "—" : formatLocalizedNumber(v, 3, locale, { signed: true });
  const ok = list.filter((p) => p.complete).length;
  return (
    <details
      className="ps-chain ps-pass-map ps-reading"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{fr ? "Passes par zone de départ" : "Passes by origin"}</summary>
      {open && (
        <>
          <MatchSelect
            rows={rows}
            row={row}
            onChoose={(id) => {
              onChoose(id);
              pick(null);
            }}
            opponent={(r) =>
              index.get(r.matchId)[
                teamSide(index.get(r.matchId), r) === "home" ? "away" : "home"
              ]
            }
          />
          {passes.length ? (
            <div className="ps-cols">
              <div style={{ position: "relative" }}>
                <svg viewBox="0 0 105 68" width="100%" aria-hidden="true">
                  <g
                    stroke="currentColor"
                    fill="none"
                    strokeWidth=".24"
                    opacity=".55"
                  >
                    <path d="M.2 .2H104.8V67.8H.2Z M52.5 0V68 M105 14H88.5V54H105 M0 14H16.5V54H0" />
                    <circle cx="52.5" cy="34" r="9.15" />
                  </g>
                  {list.map((p) => (
                    <g
                      key={p.seq}
                      fill={p.complete ? "var(--ps-blue)" : "var(--ps-gold)"}
                    >
                      <line
                        x1={p.x * 1.05}
                        y1={68 - p.y * 0.68}
                        x2={p.ex * 1.05}
                        y2={68 - p.ey * 0.68}
                        stroke={
                          p.complete ? "var(--ps-blue)" : "var(--ps-gold)"
                        }
                        strokeWidth=".45"
                        strokeDasharray={p.complete ? undefined : "1 1"}
                      />
                      <circle cx={p.ex * 1.05} cy={68 - p.ey * 0.68} r=".9" />
                    </g>
                  ))}
                </svg>
                <div className="ps-zones">
                  {Array.from({ length: 9 }, (_, i) => (
                    <button
                      type="button"
                      key={i}
                      aria-pressed={zone === i}
                      disabled={!passes.some((p) => p.zone === i)}
                      onClick={() => pick(i === zone ? null : i)}
                      aria-label={
                        (fr ? "Zone de départ " : "Starting zone ") + (i + 1)
                      }
                    />
                  ))}
                </div>
              </div>
              <div aria-live="polite">
                <div className="ps-heading">
                  <h3>
                    {list.length} / {passes.length}{" "}
                    {fr ? "passes localisées" : "mapped passes"}
                  </h3>
                  <button type="button" onClick={() => pick(null)}>
                    {fr ? "Tout le terrain" : "All zones"} →
                  </button>
                </div>
                <div className="ps-key">
                  <span>
                    {ok} {fr ? "réussies" : "completed"}
                  </span>
                  <span>
                    {list.length - ok} {fr ? "manquées" : "missed"}
                  </span>
                </div>
                <table className="ps-table">
                  <tbody>
                    <tr>
                      <th>
                        {fr ? "Valeur locale cumulée" : "Total local value"}
                      </th>
                      <td>{fmt(total)}</td>
                    </tr>
                    <tr>
                      <th>{fr ? "Par tentative" : "Per attempt"}</th>
                      <td>
                        {fmt(total === null ? null : total / list.length)}
                      </td>
                    </tr>
                  </tbody>
                </table>
                <p>
                  {fr
                    ? "Sélectionne une zone de départ. Le point marque la destination. La valeur mesure la variation depuis l’action précédente, pertes incluses."
                    : "Select a starting zone. Dots mark destinations. Value measures the change from the previous action, including failed attempts."}
                </p>
              </div>
            </div>
          ) : (
            <p>
              {loading
                ? "…"
                : fr
                  ? "Aucune passe localisée pour ce match."
                  : "No mapped passes for this game."}
            </p>
          )}
        </>
      )}
    </details>
  );
}
