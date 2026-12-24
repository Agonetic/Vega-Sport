"use client";
// « Pépites »: who is really good, given how little he has played. Figures: services/finds.js;
// failure modes: docs/FAILURE_MODES_TOOLS.md § 5.
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { EUROPE_FOCUS } from "../../../../shared/competition-scope.js";
import { useFootballData } from "../../hooks/FootballContext.jsx";
import useToolState from "../../hooks/useToolState.js";
import { useTools } from "../../i18n/tools.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { cone, PROFILES, rate } from "../../services/finds.js";
import { json, useResource } from "../../services/resources.js";
import { duelHref } from "../../services/duel.js";
import { digitsOf, nameOf } from "../PlayerTruth.jsx";
import ToolView from "../ToolView.jsx";
import { Empty, Segments, Skeleton } from "../UI.jsx";
import {
  Block,
  Chart,
  Face,
  fmt,
  path,
  percent,
  scale,
  ticks,
} from "../analysis-kit.jsx";

const FIVE = EUROPE_FOCUS.slice(0, 5);
const LEAST = 90,
  SHOWN = 12;

/** Every player of the role in the five leagues, with his season's totals. */
function usePlayers(season, role) {
  return useResource(
    `tool-players:${season}:${role}`,
    () =>
      json(
        "/api/read/players?" +
          new URLSearchParams({
            season,
            leagues: FIVE.map((l) => l.id).join(","),
            detail: "profile",
            whole: "1",
            basis: "total",
            sort: "name",
            direction: "asc",
            minutes: "0",
            page: "1",
            limit: "100",
            group: role,
          }),
      ).then((body) =>
        (body.data?.players || [])
          .map((p) => p.profile)
          .filter((p) => p?.minutes >= LEAST),
      ),
    Boolean(season),
  );
}

function Funnel({ list, keys, role, most, shown, href, picked, onPick }) {
  const { tl } = useTools();
  const top = Math.max(3, ...list.map((r) => Math.min(6, r.raw))) + 0.3,
    low = Math.min(-2, ...list.map((r) => Math.max(-3, r.raw))) - 0.2,
    longest = Math.max(...list.map((r) => r.minutes)),
    names = new Set(shown.slice(0, 6).map((r) => r.player.id));
  return (
    <Chart
      height={400}
      fill
      label={tl("finds.funnel")}
      className="an-points tool-field"
      over={(w, h) => {
        const x = scale(0, longest, 34, w - 10),
          y = scale(low, top, h - 28, 12);
        return shown.map((r, i) => (
          <button
            type="button"
            key={r.player.id}
            data-tone={r.player.id === picked ? "me" : "plus"}
            aria-label={`${r.player.name}, ${percent(r.chance)}`}
            aria-pressed={r.player.id === picked}
            data-tip={`${r.player.name}\n${tl("finds.minutes", { count: fmt(r.minutes, 0) })}\n${tl("finds.chance", { chance: percent(r.chance) })}`}
            style={{
              left: x(r.minutes),
              top: y(Math.min(top, r.raw)),
              zIndex: SHOWN - i,
            }}
            onClick={() => onPick(r.player.id)}
          >
            <Face name={r.player.name} url={r.player.imageUrl} />
            {w > 700 && names.has(r.player.id) && (
              <em data-left={x(r.minutes) > w - 150 || undefined}>
                {r.player.name}
              </em>
            )}
          </button>
        ));
      }}
    >
      {(w, h) => {
        const x = scale(0, longest, 34, w - 10),
          y = scale(low, top, h - 28, 12),
          at = Array.from({ length: 60 }, (_, i) =>
            Math.max(LEAST, (longest * (i + 1)) / 60),
          ),
          held = (v) => y(Math.max(low, Math.min(top, v)));
        return (
          <>
            {ticks(low, top, 6).map((v) => (
              <g key={v}>
                <line
                  className={v ? "gl" : "zr"}
                  x1="34"
                  x2={w}
                  y1={y(v)}
                  y2={y(v)}
                />
                <text x="28" y={y(v) + 4} textAnchor="end">
                  {v > 0 ? "+" : ""}
                  {fmt(v, 0)}
                </text>
              </g>
            ))}
            <path
              d={`${path([
                ...at.map((m) => [x(m), held(cone(keys, role, m))]),
                ...at.map((m) => [x(m), held(-cone(keys, role, m))]).reverse(),
              ])}Z`}
              fill="var(--muted)"
              opacity=".13"
            />
            {most < longest && (
              <line
                className="md"
                x1={x(most)}
                x2={x(most)}
                y1="12"
                y2={h - 28}
              />
            )}
            {list.map((r) => (
              <circle
                key={r.player.id}
                cx={x(r.minutes)}
                cy={held(r.raw)}
                r="2.6"
                fill="var(--muted)"
                opacity={r.minutes <= most ? 0.6 : 0.22}
              />
            ))}
            {ticks(0, longest, w < 500 ? 3 : 6)
              .filter((v) => v > 0)
              .map((v) => (
                <text key={v} x={x(v)} y={h - 8} textAnchor="middle">
                  {fmt(v, 0)}′
                </text>
              ))}
          </>
        );
      }}
    </Chart>
  );
}

const SHAPE = { poste: "O", profil: "", moins: [900, 180, 2100] };

function FindsTool() {
  const f = useFootballData();
  const { t } = useI18n();
  const { tl } = useTools();
  const [state, patch] = useToolState(SHAPE),
    { profil: profile, moins: most } = state,
    role = Object.hasOwn(PROFILES, state.poste) ? state.poste : "O",
    [picked, setPicked] = useState(null);
  const read = usePlayers(f.season, role);
  const kinds = Object.keys(PROFILES[role]),
    kind = kinds.includes(profile) ? profile : kinds[0],
    keys = PROFILES[role][kind];
  const list = useMemo(
    () => (read.value ? rate(read.value, keys, role) : null),
    [read.value, keys, role],
  );
  const few = list?.filter((r) => r.minutes <= most) || [],
    shown = few.slice(0, SHOWN),
    one = shown.find((r) => r.player.id === picked) || shown[0],
    // The role's surest name in this profile: what the find is measured against.
    peak = list?.find((r) => r.minutes > most && r !== one);
  const href = (id) => f.href("/joueurs/", { id, playerView: "reliability" });
  return (
    <>
      <div className="tool-bar">
        <Segments
          label={t("filters.position")}
          value={role}
          onChange={(poste) => patch({ poste, profil: "" })}
          items={["O", "M", "D"].map((r) => [r, tl(`finds.role.${r}`)])}
        />
        <Segments
          label={tl("finds.profile")}
          value={kind}
          onChange={(profil) => patch({ profil })}
          items={kinds.map((k) => [k, tl(`finds.kind.${k}`)])}
        />
        <label className="tool-range">
          <span>
            {tl("finds.under")} <b>{fmt(most, 0)}′</b>
          </span>
          <input
            type="range"
            min="180"
            max="2100"
            step="60"
            value={most}
            style={{ "--v": `${((most - 180) / 1920) * 100}%` }}
            onChange={(e) => patch({ moins: +e.target.value })}
          />
        </label>
      </div>
      {read.error ? (
        <Empty>{tl("tool.failed")}</Empty>
      ) : !list ? (
        <Skeleton label={t("ui.loading")} lines={10} />
      ) : (
        <div className="an-grid">
          <Block
            id="finds-funnel"
            title={tl("finds.funnel")}
            tools={
              <span className="an-key">
                {tl("finds.count", { count: list.length })}
              </span>
            }
          >
            <Funnel
              list={list}
              keys={keys}
              role={role}
              most={most}
              shown={shown}
              href={href}
              picked={one?.player.id}
              onPick={setPicked}
            />
            <p className="an-note">{tl("finds.note")}</p>
          </Block>
          <Block
            id="finds-list"
            title={tl("finds.list", { count: fmt(most, 0) })}
          >
            <div className="an-rows tool-finds">
              {shown.map((r) => (
                <button
                  type="button"
                  className="an-row"
                  key={r.player.id}
                  aria-pressed={r === one}
                  onClick={() => setPicked(r.player.id)}
                >
                  <Face name={r.player.name} url={r.player.imageUrl} />
                  <span>
                    <strong className="an-cut">{r.player.name}</strong>
                    <small className="an-cut">
                      {r.player.teams?.at(-1)} · {fmt(r.minutes, 0)}′
                    </small>
                  </span>
                  <output>{percent(r.chance)}</output>
                </button>
              ))}
            </div>
            {!shown.length && <Empty>{tl("finds.none")}</Empty>}
            {one && (
              <div className="an-card">
                <strong>{one.player.name}</strong>
                {one.parts.map((p) => (
                  <span className="an-line tool-part" key={p.key}>
                    <span>{nameOf(p.key, t)}</span>
                    <span>
                      {fmt(p.shown, digitsOf(p.key))} →{" "}
                      <b>{fmt(p.believed, digitsOf(p.key))}</b>
                    </span>
                  </span>
                ))}
                <span className="tool-links">
                  <Link href={href(one.player.id)} prefetch={false}>
                    {tl("finds.open")} →
                  </Link>
                  {peak && (
                    <Link
                      href={duelHref(f, one.player.id, peak.player.id)}
                      prefetch={false}
                    >
                      {tl("link.versus", { player: peak.player.name })} →
                    </Link>
                  )}
                </span>
              </div>
            )}
          </Block>
        </div>
      )}
    </>
  );
}

export default function Finds() {
  return (
    <ToolView name="finds">
      <FindsTool />
    </ToolView>
  );
}
