"use client";
import React, { useState } from "react";
import Link from "next/link";
import { useFootball } from "../hooks/FootballContext.jsx";
import useMatchSection from "../hooks/useMatchSection.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";
import {
  formatDayMonthIso,
  formatLocalizedNumber,
} from "../i18n/details-client.js";
import {
  followActions,
  passOrigins,
  matchReference,
} from "../services/player-match-reading.js";
import { Missing, Segments } from "./UI.jsx";
import PlanGate from "./PlanGate.jsx";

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
function Possessions({ match, row, player }) {
  const { td } = useI18n();
  const [open, setOpen] = useState(false);
  const { data, read } = useMatchSection(match, "advanced/actions", open);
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
    dribble: td("player.x.wonDribbles"),
    save: td("player.x.saves"),
    recovery: td("player.x.recoveries"),
    pass: td("player.x.donePasses"),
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
  const caption = td("player.x.after");
  return (
    <details
      className="ps-chain"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {caption} · {label}
      </summary>
      {open &&
        (read.error ? (
          <Missing read={read} />
        ) : read.value === undefined ? (
          <p>…</p>
        ) : !seq.length ? (
          <p>{td("player.x.noSequence")}</p>
        ) : (
          <>
            <p>
              {seq.length}
              {Number.isFinite(count) &&
                count !== seq.length &&
                " / " + count}{" "}
              {td("player.x.identified")} · {seq.filter((d) => d.shot).length}{" "}
              {td("player.x.thenShot")}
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
                        ? td("player.x.goal")
                        : td("player.x.shot")
                      : box
                        ? td("player.x.box")
                        : next
                          ? td("player.x.noShot")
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
                  : td("player.x.sequenceEnd")}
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
  const { td, locale } = useI18n();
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
        label={td("player.x.references")}
        value={mode}
        onChange={setMode}
        items={[
          ["position", td("player.x.samePosition")],
          ["last", td("player.x.last5")],
          ["season", td("player.x.toDate")],
        ]}
      />
      <table className="ps-table">
        <thead>
          <tr>
            <th>Actions</th>
            <th>{td("player.x.match")}</th>
            <th>
              {td("player.x.usual")} · {row.minutes}′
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
            ? td("player.x.under3")
            : ref.count + td("player.x.prior") + show(ref.minutes) + " min"}
        </small>
        {href && (
          <Link prefetch={false} href={href}>
            {td("player.x.matchAnalysis")} ↗
          </Link>
        )}
      </div>
      {match?.status === "finished" && (
        <PlanGate row feature="matchAnalysis" title={td("player.x.after")}>
          <Possessions
            key={row.matchId}
            match={match}
            row={row}
            player={profile.name}
          />
        </PlanGate>
      )}
    </section>
  );
}

// Match-local action value includes the change on failed attempts. It is
// independent of league models and is never presented as xT.
export function PlayerPassOrigins(props) {
  const { td } = useI18n();
  return (
    <PlanGate row feature="matchAnalysis" title={td("player.x.origins")}>
      <PassOrigins {...props} />
    </PlanGate>
  );
}
function PassOrigins({ profile, row, match }) {
  const { td, locale } = useI18n();
  const [open, setOpen] = useState(false),
    [zone, pick] = useState(null);
  const { data, read } = useMatchSection(match, "advanced/actions", open);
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
      className="ps-chain ps-pass-map"
      data-match={row.matchId}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{td("player.x.origins")}</summary>
      {open && (
        <>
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
                      aria-label={td("player.x.originZone") + (i + 1)}
                    />
                  ))}
                </div>
              </div>
              <div aria-live="polite">
                <div className="ps-heading">
                  <h3>
                    {list.length} / {passes.length} {td("player.x.mapped")}
                  </h3>
                  <button type="button" onClick={() => pick(null)}>
                    {td("player.x.wholePitch")} →
                  </button>
                </div>
                <div className="ps-key">
                  <span>
                    {td(pluralKey("player.x.done", ok), { count: ok })}
                  </span>
                  <span>
                    {td(pluralKey("player.x.missed", list.length - ok), {
                      count: list.length - ok,
                    })}
                  </span>
                </div>
                <table className="ps-table">
                  <tbody>
                    <tr>
                      <th>{td("player.x.localValue")}</th>
                      <td>{fmt(total)}</td>
                    </tr>
                    <tr>
                      <th>{td("player.x.perAttempt")}</th>
                      <td>
                        {fmt(total === null ? null : total / list.length)}
                      </td>
                    </tr>
                  </tbody>
                </table>
                <p>{td("player.x.originHelp")}</p>
              </div>
            </div>
          ) : read.error ? (
            <Missing read={read} />
          ) : (
            <p>{read.value === undefined ? "…" : td("player.x.noMapped")}</p>
          )}
        </>
      )}
    </details>
  );
}
