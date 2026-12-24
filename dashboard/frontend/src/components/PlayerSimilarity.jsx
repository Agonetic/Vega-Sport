"use client";
import React, { useMemo, useState } from "react";
import PlayerNeighbours from "./PlayerNeighbours.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import {
  similarPlayers,
  roleAssessments,
  rankMetric,
} from "../services/scouting.js";
import {
  neighbourRows,
  usePlayerNeighbours,
} from "../services/player-neighbours.js";
import { Empty, Segments } from "./UI.jsx";
import SelectPill from "./SelectPill.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeRoleProfile } from "../i18n/details-client.js";
import { formatLocalizedNumber } from "../i18n/formatters.js";
import scout from "./PlayerScout.module.css";

// Match a tactical brief against the same cohort, requiring every role
// component. The season-wide neighbour score remains on its own scale.
function roleMatches(profile, cohorts, role) {
  if (!role) return similarPlayers(profile, cohorts, Infinity);
  const peers = cohorts.groups.get(profile.role?.group)?.profiles || [];
  return peers
    .flatMap((peer) => {
      if (peer.id === profile.id) return [];
      const parts = role.parts.map(({ key, value, percentile }) => {
        const other = rankMetric(peer, key, cohorts);
        return other.percentile == null
          ? null
          : {
              key,
              target: value,
              other: other.value,
              difference: Math.abs(percentile - other.percentile),
            };
      });
      if (parts.includes(null)) return [];
      const mean = parts.reduce((s, p) => s + p.difference, 0) / parts.length;
      return [
        {
          profile: peer,
          similarity: 100 - mean,
          parts: parts.sort((a, b) => a.difference - b.difference),
        },
      ];
    })
    .sort(
      (a, b) =>
        b.similarity - a.similarity || a.profile.id.localeCompare(b.profile.id),
    );
}

export default function PlayerSimilarity({ profile, cohorts }) {
  const f = useFootballData();
  const { t, td, lang, locale } = useI18n();
  const fr = lang === "fr";
  const [choice, choose] = useState(null);
  const [mode, setMode] = useState("all");
  const [picked, setPicked] = useState("");
  const answer = usePlayerNeighbours(f.season, profile.id);
  const roles = useMemo(
    () => roleAssessments(profile, cohorts).filter((r) => r.value != null),
    [profile, cohorts],
  );
  const role = roles.find((r) => r.id === picked);
  const peers = useMemo(
    () => roleMatches(profile, cohorts, role),
    [profile, cohorts, role],
  );
  const global = neighbourRows(answer)
    .filter((r) => r.id !== profile.id)
    .slice(0, 8);
  const rawById = new Map((answer?.similar || []).map((r) => [r.id, r]));
  const ranked = new Map(
    peers.map((r, i) => [r.profile.id, { ...r, rank: i + 1 }]),
  );
  const all = [
    ...new Set([
      ...peers.slice(0, 8).map((r) => r.profile.id),
      ...global.map((r) => r.id),
    ]),
  ].map((id) => {
    const local = ranked.get(id),
      remote = global.find((r) => r.id === id);
    const raw = rawById.get(id);
    return {
      id,
      local,
      raw,
      remote,
      club: local?.profile.teams?.join(" · ") || raw?.team?.name,
      who: local?.profile || remote,
      both: !!remote && local?.rank <= 8,
    };
  });
  if (!all.length)
    return answer === undefined ? null : (
      <Empty>{td("player.sim.empty")}</Empty>
    );
  const both = all.filter((r) => r.both);
  const narrowed = mode === "both" && both.length > 0;
  const rows = narrowed ? both : all;
  const active = rows.find((r) => r.id === choice) || rows[0];
  const fmt = (v, n = 0) =>
    Number.isFinite(v) ? formatLocalizedNumber(v, n, locale) : "—";
  const posCol = role ? (fr ? "Rôle" : "Role") : fr ? "Au poste" : "Position";
  const globalCol = fr ? "Global" : "Overall";
  return (
    <div className="ps-cols ps-peers">
      <style>{`
 .ps-peers .ps-heading{flex-wrap:wrap;margin:6px 0}
 .ps-peers table{font-size:13px}
 .ps-peer-scroll{overflow:auto;max-height:390px}
 .ps-peer-scroll thead{position:sticky;top:0;background:var(--surface);z-index:1}
 .ps-peers .ps-peer-scroll button{height:44px;min-width:0}
 .ps-peer-scroll table{table-layout:fixed}
 .ps-peer-scroll th:first-child{width:44%}
 .ps-peers .ps-peer-scroll button span{max-width:100%;min-width:0;display:block}
 .ps-peer-scroll small{display:block;color:var(--muted);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .ps-peers .ps-table tr[data-active=true] td{color:var(--ps-blue)}
 .ps-peers [data-both] th{box-shadow:inset 2px 0 var(--ps-blue)}
 .ps-peers .ps-peer-focus{padding:10px 0;display:grid;gap:14px}
 .ps-peers .ps-peer-focus .ps-table{table-layout:fixed;overflow-wrap:anywhere}
 .ps-peers .ps-peer-focus .ps-table th:first-child{width:46%}
 .ps-peers .ps-peer-focus td:nth-child(2){color:var(--ps-blue)}
 .ps-peers .ps-peer-focus td:last-child{color:var(--ps-gold)}
 @media(max-width:640px){.ps-peers .ps-peer-scroll{max-height:256px}.ps-peers .ps-peer-scroll table{font-size:12px}.ps-peers .ps-peer-scroll th:first-child{width:40%}}
 `}</style>
      <section>
        <div className="ps-heading">
          <SelectPill
            label={td("player.overview.vegaByRole")}
            value={role?.id || ""}
            options={[
              { value: "", label: fr ? "Profil complet" : "Full profile" },
              ...roles.map((r) => ({
                value: r.id,
                label: localizeRoleProfile(r.id, td, r.label),
              })),
            ]}
            onChange={(k) => {
              setPicked(k);
              choose(null);
            }}
          />
          {both.length > 0 && (
            <Segments
              value={narrowed ? "both" : "all"}
              onChange={(k) => {
                setMode(k);
                choose(null);
              }}
              label={td("player.tab.similar")}
              items={[
                ["all", fr ? "Tous" : "All"],
                ["both", (fr ? "En commun" : "In both") + " · " + both.length],
              ]}
            />
          )}
        </div>
        <div className="ps-peer-scroll">
          <table className="ps-table">
            <thead>
              <tr>
                <th>{t("home.colPlayer")}</th>
                <th title={td("player.neighbours.scoreTitle")}>{globalCol}</th>
                <th title={td("player.sim.scoreTitle")}>{posCol}</th>
                <th>{td("player.games.colMin")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  data-both={r.both || undefined}
                  data-active={active.id === r.id}
                >
                  <th scope="row">
                    <button
                      type="button"
                      onClick={() => choose(r.id)}
                      aria-pressed={active.id === r.id}
                    >
                      <span>
                        {r.who.name}
                        <small>{r.club}</small>
                      </span>
                    </button>
                  </th>
                  <td>
                    {answer === undefined ? "…" : fmt(r.remote?.similarity)}
                  </td>
                  <td>{fmt(r.local?.similarity, 1)}</td>
                  <td>{fmt(r.local?.profile.minutes ?? r.raw?.minutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {both.length > 0 && (
          <p className={scout.note}>
            {fr
              ? "En commun · parmi les huit premiers des deux recherches."
              : "In both · top eight in both searches."}
          </p>
        )}
      </section>
      <PlayerNeighbours
        profile={profile}
        cohorts={cohorts}
        active={active}
        answer={answer}
        posCol={posCol}
        globalCol={globalCol}
      />
    </div>
  );
}
