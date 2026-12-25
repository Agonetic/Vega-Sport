"use client";
import React, { useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { Hint } from "./Hint.jsx";
import { Teams } from "./MatchPhases.jsx";
import { minute } from "./MatchSummaryShots.jsx";
import { number } from "../services/format.js";
import { bySide, sides, sum } from "../services/match-lens.js";
import Icon from "./Icon.jsx";
import { ExportButton } from "./PlanGate.jsx";

const regions = [
  ["six", 24.84, 0, 18.32, 5.5],
  ["central", 24.84, 5.5, 18.32, 5.5],
  ["edge", 24.84, 11, 18.32, 5.5],
  ["left", 13.84, 0, 11, 16.5],
  ["right", 43.16, 0, 11, 16.5],
  ["outside", 0, 16.5, 68, 34.5],
];
const keyOf = (x, y) =>
  regions.find(
    ([, a, b, w, h]) =>
      y >= a && y <= a + w && 105 - x >= b && 105 - x <= b + h,
  )?.[0] ?? "outside";
/** « nice-paris-saint-germain-2026-11-21 ». */
const fileName = ({ home, away, date }) =>
  [home.name, away.name, String(date || "").slice(0, 10)]
    .join("-")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replaceAll(" ", "-")
    .toLowerCase();
const keys = ["all", "goals", "on", "off"];
const inGroup = (k, r) =>
  k === "all" ||
  (k === "goals" ? r.goal : k === "on" ? r.onTarget : r.onTarget === false);
function Half({ team, club, rows, focus, choose }) {
  const { td } = useI18n();
  const max = Math.max(1, ...rows.map((z) => z.shots.length));
  return (
    <section data-club={team}>
      <h3>
        <span>{clubLabel(club.name)}</span>
        <b data-total="">{rows.reduce((n, r) => n + r.shots.length, 0)}</b>
      </h3>
      <svg
        className="vx-half"
        viewBox="0 0 68 51"
        role="group"
        aria-label={club.name}
      >
        <g fill="none" stroke="var(--ms-pitch-line)" strokeWidth=".14">
          <path d="M0 0H68V51H0ZM24.85 51A9.15 9.15 0 0 1 43.15 51M13.84 0V16.5H54.16V0M24.84 0V5.5H43.16V0M30.34 0V1.25H37.66V0M26.69 16.5A9.15 9.15 0 0 0 41.31 16.5" />
          <circle cx="34" cy="11" r=".2" />
        </g>
        {regions.map(([k, a, b, w, h], i) => {
          const z = rows[i],
            n = z.shots.length;
          const x = a + w / 2,
            y = b + h / 2;
          const label = td(`match.vx.${k}`);
          return (
            <g
              role="button"
              aria-label={label + " · " + n + " · " + z.xg + " xG"}
              key={k}
              data-zone={k}
              aria-pressed={focus === k}
              tabIndex={0}
              onClick={() => choose(k)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  choose(k);
                }
              }}
            >
              <title>{label}</title>
              {k === "outside" ? (
                <path
                  d="M.18 .18H13.6V16.72H54.4V.18H67.82V50.82H.18Z"
                  fillOpacity={n ? 0.075 + (0.42 * n) / max : 0.025}
                />
              ) : (
                <rect
                  x={a + 0.17}
                  y={b + 0.17}
                  width={w - 0.34}
                  height={h - 0.34}
                  rx=".4"
                  fillOpacity={n ? 0.075 + (0.42 * n) / max : 0.025}
                />
              )}
              {!!n && (
                <>
                  <text x={x} y={y - 0.27}>
                    {n}
                  </text>
                  <text x={x} y={y + 1.69} className="vx-xg">
                    {z.xg} xG
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </section>
  );
}

export default function ShotZones({
  match,
  review,
  view,
  query,
  change,
  open,
}) {
  const { t, td, locale } = useI18n();
  const [copied, copy] = useState(false);
  const team = sides.includes(query.club) ? query.club : "all";
  const filter = keys.includes(query.outcome) ? query.outcome : "all";
  const zone = regions.some(([k]) => k === query.zone) ? query.zone : null;
  const choose = (key) => change({ zone: key === zone ? null : key });
  const all = review.rows.filter((r) => !r.ownGoal);
  const raw = new Map(view?.finishes.map((f) => [f.id, f.end]));
  const shots = all
    .filter((r) => r.point || raw.has(r.id))
    .map((r) => {
      const loc = raw.get(r.id);
      return {
        ...r,
        zone: loc
          ? keyOf(loc.x * 1.05, (100 - loc.y) * 0.68)
          : keyOf(r.point[0], 68 - r.point[1]),
      };
    });
  const selected = shots.filter((r) => team === "all" || r.side === team);
  const teams = sides.filter((s) => team === "all" || s === team);
  const tables = teams.map((side) => {
    const list = bySide(shots, side).filter((r) => inGroup(filter, r));
    const prior = view?.mode === "all" ? view.prior?.[side] : null;
    const rows = regions.map(([k]) => {
      const group = list.filter((r) => r.zone === k);
      const raw = group.every((r) => Number.isFinite(r.shotXg))
        ? sum(group, "shotXg")
        : null;
      const avg = prior?.length
        ? prior
            .flat()
            .filter(
              ([x, y, goal, onTarget]) =>
                keyOf(x * 1.05, (100 - y) * 0.68) === k &&
                inGroup(filter, { goal, onTarget }),
            ).length / prior.length
        : null;
      return {
        key: k,
        shots: group,
        raw,
        goals: group.filter((r) => r.goal).length,
        side,
        avg,
        xg: raw == null ? "—" : number(raw, 2),
      };
    });
    return { side, rows, n: prior?.length };
  });
  const focus = tables.flatMap((t) =>
    t.rows.filter((r) => r.key === zone).flatMap((r) => r.shots),
  );
  return (
    <div className="vx-zones mx-sequences">
      <div className="vx-tools">
        <Teams
          match={match}
          team={team}
          setTeam={(club) => change({ club })}
          both
        />
        <div className="vx-modes">
          {keys.map((k) => (
            <button
              type="button"
              key={k}
              data-outcome={k}
              aria-pressed={filter === k}
              onClick={() => change({ outcome: k })}
            >
              {td(`match.vx.${k}`)}{" "}
              <b>{selected.filter((r) => inGroup(k, r)).length}</b>
            </button>
          ))}
        </div>
        <div className="vx-icons">
          <button
            type="button"
            aria-label={td("match.vx.link")}
            title={td("match.vx.link")}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(location.href);
                copy(true);
                setTimeout(() => copy(false), 1800);
              } catch {
                window.prompt(td("match.vx.link"), location.href);
              }
            }}
          >
            {copied ? (
              "✓"
            ) : (
              <svg viewBox="0 0 24 24">
                <path d="M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7L11 5M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l3-3" />
              </svg>
            )}
          </button>
          <ExportButton
            data-export="zones"
            kind="shot-zones-file"
            name={`${fileName(match)}.csv`}
            question={() => ({
              comma: (0.5).toLocaleString(locale).includes(","),
              words: {
                team: t("report.teamCol"),
                home: match.home.name,
                away: match.away.name,
                ...Object.fromEntries(
                  [
                    "area",
                    "count",
                    "mean",
                    "goals",
                    ...regions.map(([zone]) => zone),
                  ].map((key) => [key, td(`match.vx.${key}`)]),
                ),
              },
              rows: tables.flatMap((t) =>
                t.rows.map((r) => ({
                  side: r.side,
                  zone: r.key,
                  shots: r.shots.length,
                  goals: r.goals,
                  mean: r.avg,
                  xg: r.raw,
                })),
              ),
            })}
          />
          <Hint label={td("match.vx.shots")} text={td("match.vx.zoneHelp")} />
        </div>
      </div>
      <div className="vx-zgrid" data-solo={teams.length === 1}>
        {tables.map(({ rows, side }) => (
          <Half
            key={side}
            club={match[side]}
            team={side}
            rows={rows}
            focus={zone}
            choose={choose}
          />
        ))}
        <div className="vx-zone-table">
          <table className="vx-table">
            <thead>
              <tr>
                {["area", "count", "mean", "goals"].map((k) => (
                  <th key={k}>{td(`match.vx.${k}`)}</th>
                ))}
                <th>xG</th>
              </tr>
            </thead>
            {tables.map(({ side, rows, n }) => (
              <tbody key={side} data-club={side}>
                <tr>
                  <th colSpan="5">
                    <i />
                    {clubLabel(match[side].name)}{" "}
                    {n > 0 && (
                      <small>
                        {" "}
                        · {n} {td("match.vx.prior")}
                      </small>
                    )}
                  </th>
                </tr>
                {rows.map((r) => (
                  <tr
                    key={r.key}
                    data-active={zone === r.key}
                    onClick={() => choose(r.key)}
                  >
                    <td>
                      <button type="button" aria-pressed={zone === r.key}>
                        {td(`match.vx.${r.key}`)}
                      </button>
                    </td>
                    <td>{r.shots.length}</td>
                    <td
                      data-diff={
                        r.avg == null
                          ? ""
                          : r.shots.length > r.avg + 0.5
                            ? "up"
                            : r.shots.length < r.avg - 0.5
                              ? "down"
                              : ""
                      }
                    >
                      {r.avg == null ? "—" : number(r.avg, 1)}
                    </td>
                    <td>{r.goals}</td>
                    <td>{r.xg}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </div>
      {shots.length < all.length && (
        <p>
          {shots.length} / {all.length} · {td("match.vx.located")}
        </p>
      )}
      {zone && (
        <div className="vx-shot-list">
          <b>{td(`match.vx.${zone}`)}</b>
          {focus.map((r) => (
            <button
              type="button"
              key={r.id}
              data-club={r.side}
              disabled={!view}
              onClick={() => open(r.id)}
            >
              <i />
              {minute(r)} {r.player} · {r.outcome} ·{" "}
              {Number.isFinite(r.shotXg) ? number(r.shotXg, 2) : "—"} xG{" "}
              {view && <Icon name="arrow" />}
            </button>
          ))}
          {!focus.length && <span>0 {td("match.vx.count")}</span>}
        </div>
      )}
    </div>
  );
}
