"use client";
// « Recruter »: who would bring a club the most points in the place of one of its players, and at
// what price. The gain is the site's line-up model (/api/forecasts/swap), the price the latest
// Transfermarkt value. Failure modes: docs/FAILURE_MODES_TOOLS.md § 6.
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../../hooks/FootballContext.jsx";
import useToolState from "../../hooks/useToolState.js";
import { useTools } from "../../i18n/tools.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { duelHref } from "../../services/duel.js";
import { affordable, AGES, frontier, spaced } from "../../services/signing.js";
import { ageOn, isoDate } from "../../services/age.js";
import { usePlayerSwapRead } from "../../services/player-swap.js";
import { again } from "../../services/again.js";
import {
  useClubRanking,
  useWholeRanking,
} from "../../services/power-ranking.js";
import { json, useResource } from "../../services/resources.js";
import SelectPill from "../SelectPill.jsx";
import ToolView, { ToolFailed } from "../ToolView.jsx";
import { Empty, Skeleton } from "../UI.jsx";
import {
  Block,
  Chart,
  Crest,
  Face,
  Findings,
  fmt,
  path,
  scale,
  signed,
  ticks,
  toneOf,
} from "../analysis-kit.jsx";

const LEAST = 450;
/** Only the strongest clubs' players: a weak league flatters a score (SG-6). */
const STRONGEST = 100;
const SHAPE = {
  joueur: "",
  budget: [60, 5, 200],
  age: [AGES.start, AGES.least, AGES.most],
};

/** A club's regular outfield players, the most used first. */
function useSquad(season, club) {
  return useResource(
    `tool-squad:${season}:${club}`,
    () =>
      again(() =>
        json(
          "/api/read/club?" +
            new URLSearchParams({
              season,
              team: club,
              leagues: "all",
              include: "appearances",
              detail: "full",
              limit: "100",
            }),
        ),
      ).then((body) => {
        const players = new Map(),
          scores = body.data?.playerScores || {};
        for (const a of body.data?.appearances || []) {
          if (a.teamId !== club || a.positionId === 11 || a.positionId === 0)
            continue;
          const p = players.get(a.playerId) || {
            id: a.playerId,
            name: a.name,
            imageUrl: a.imageUrl,
            minutes: 0,
            score: scores[a.playerId] ?? 100,
          };
          p.minutes += a.minutes || 0;
          players.set(a.playerId, p);
        }
        return [...players.values()]
          .filter((p) => p.minutes >= LEAST)
          .sort((a, b) => b.minutes - a.minutes);
      }),
    Boolean(season && club),
  );
}

/** Each player's value, in millions of euros, and his age, from his sheet. */
function useSheets(ids) {
  const key = [...ids].sort().join(",");
  const read = useResource(
    `tool-sheets:${key}`,
    async ({ signal }) => {
      const out = {};
      let failed = 0;
      await Promise.all(
        ids.map((id) =>
          again(() => json(`/api/players/${id}`, { signal })).then(
            ({ data }) => {
              const born = isoDate(data?.birth_date),
                euros = data?.market_value_eur;
              out[id] = {
                // Without a price he is left out, not free (SG-4).
                value: euros > 0 ? euros / 1e6 : null,
                age: born ? ageOn(born) : null,
              };
            },
            () => failed++,
          ),
        ),
      );
      // Not one answer: the connection, not players without a value.
      if (failed === ids.length) throw new Error("No sheet");
      return out;
    },
    ids.length > 0,
  );
  return ids.length ? read : { value: {} };
}

function Market({ rows, within, budget, picked, onPick, best }) {
  const { tl } = useTools();
  const dear = Math.max(10, ...rows.map((r) => r.value)) * 1.06,
    high = Math.max(0.5, ...rows.map((r) => r.gain)) * 1.15,
    low = Math.min(0, ...rows.map((r) => r.gain)) * 1.15 - 0.2;
  return (
    <Chart
      height={380}
      fill
      label={tl("signing.market")}
      className="an-points tool-field"
      over={(w, h) => {
        const x = scale(0, dear, 40, w - 14),
          y = scale(low, high, h - 30, 14);
        return rows.map((r) => (
          <button
            type="button"
            key={r.id}
            data-tone={
              r.id === picked ? "me" : best.includes(r) ? "plus" : undefined
            }
            aria-pressed={r.id === picked}
            aria-label={`${r.name}, ${signed(r.gain)}, ${fmt(r.value, r.value < 1 ? 1 : 0)} M€`}
            data-tip={`${r.name}\n${tl("signing.tip", { points: signed(r.gain), error: fmt(r.error) })}\n${fmt(r.value, r.value < 1 ? 1 : 0)} M€${r.age == null ? "" : ` · ${tl("signing.years", { age: r.age })}`}`}
            style={{
              left: x(r.value),
              top: y(r.gain),
              opacity: within.includes(r) ? 1 : 0.28,
            }}
            onClick={() => onPick(r.id)}
          >
            <Face name={r.name} url={r.imageUrl} />
          </button>
        ));
      }}
    >
      {(w, h) => {
        const x = scale(0, dear, 40, w - 14),
          y = scale(low, high, h - 30, 14);
        const steps = best.flatMap((r, i) => [
          [x(r.value), y(i ? best[i - 1].gain : Math.min(0, r.gain))],
          [x(r.value), y(r.gain)],
        ]);
        return (
          <>
            {ticks(low, high, 6).map((v) => (
              <g key={v}>
                <line
                  className={v ? "gl" : "zr"}
                  x1="40"
                  x2={w}
                  y1={y(v)}
                  y2={y(v)}
                />
                <text x="34" y={y(v) + 4} textAnchor="end">
                  {signed(v, v % 1 ? 1 : 0)}
                </text>
              </g>
            ))}
            {steps.length > 0 && (
              <path
                d={path([
                  ...steps,
                  [Math.min(w, x(budget)), y(best.at(-1).gain)],
                ])}
                fill="none"
                stroke="var(--an-plus)"
                strokeWidth="2"
                opacity=".6"
              />
            )}
            {budget < dear && (
              <line
                className="md"
                x1={x(budget)}
                x2={x(budget)}
                y1="14"
                y2={h - 30}
              />
            )}
            {ticks(0, dear, w < 500 ? 3 : 6).map((v) => (
              <text
                key={v}
                x={x(v)}
                y={h - 8}
                textAnchor={v ? "middle" : "start"}
              >
                {fmt(v, 0)} M€
              </text>
            ))}
          </>
        );
      }}
    </Chart>
  );
}

function SigningTool({ club }) {
  const f = useFootballData();
  const { t } = useI18n();
  const { tl } = useTools();
  const [state, patch] = useToolState(SHAPE),
    { joueur: out, budget, age } = state,
    [picked, setPicked] = useState(null);
  const squad = useSquad(f.season, club),
    leaving =
      squad.value?.find((p) => p.id === out) ||
      // Opens on the weakest link of the usual eleven.
      squad.value?.slice(0, 11).sort((a, b) => a.score - b.score)[0] ||
      null;
  // Any answer of the model says which role it reads him in.
  const probing = usePlayerSwapRead(
    f.season,
    leaving?.id || "",
    leaving
      ? squad.value
          .filter((p) => p.id !== leaving.id)
          .slice(0, 2)
          .map((p) => p.id)
      : [],
  );
  const probe = probing.value,
    role = probe?.find((a) => a?.role)?.role || "",
    ranking = useWholeRanking(role ? f.season : "", { role }),
    strong = useClubRanking(f.season);
  const candidates = useMemo(() => {
    if (strong.loading) return [];
    const known = new Set(
      (strong.value || []).slice(0, STRONGEST).map((c) => c.teamId),
    );
    return spaced(
      (ranking.value?.rows || []).filter(
        (r) =>
          !r.provisional &&
          r.teamId !== club &&
          (!known.size || known.has(r.teamId)),
      ),
      20,
    );
  }, [ranking.value, club, strong.loading, strong.value]);
  const ids = candidates.map((r) => r.playerId),
    swapping = usePlayerSwapRead(f.season, leaving?.id || "", ids),
    reading = useSheets(ids),
    swaps = swapping.value,
    sheets = reading.value;
  // « No estimate » is an answer of the model; a read that failed is asked again (CN-6).
  const broken = [squad, strong, probing, ranking, swapping, reading].filter(
    (read) => read.error,
  );
  const rows = useMemo(() => {
    if (!swaps || !sheets) return null;
    const who = new Map(candidates.map((r) => [r.playerId, r]));
    return swaps
      .filter((a) => Number.isFinite(a?.estimate?.pointsPerSeason))
      .map((a) => {
        const r = who.get(a.in.id);
        return {
          id: a.in.id,
          name: r.name,
          imageUrl: r.imageUrl,
          team: { name: r.team, imageUrl: r.teamImageUrl },
          gain: a.estimate.pointsPerSeason,
          error: Math.abs(
            (1.96 * a.model.error * a.estimate.pointsPerSeason) /
              a.model.eloPerUnit,
          ),
          ...sheets[a.in.id],
        };
      })
      .filter((r) => r && Number.isFinite(r.value))
      .sort((a, b) => b.gain - a.gain);
  }, [swaps, sheets, candidates]);
  const within = affordable(rows || [], { budget, age }),
    best = frontier(within),
    top = within[0],
    one = rows?.find((r) => r.id === picked) || top;
  const waiting =
    squad.loading ||
    strong.loading ||
    (role && ranking.loading) ||
    (leaving && (probe === undefined || (role && !rows)));
  return (
    <>
      <div className="tool-bar">
        {leaving && (
          <SelectPill
            label={tl("signing.leaving")}
            value={leaving.id}
            options={squad.value.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(joueur) => patch({ joueur })}
          />
        )}
        <label className="tool-range">
          <span>
            {tl("signing.budget")} <b>{fmt(budget, 0)} M€</b>
          </span>
          <input
            type="range"
            min="5"
            max="200"
            step="5"
            value={budget}
            style={{ "--v": `${((budget - 5) / 195) * 100}%` }}
            onChange={(e) => patch({ budget: +e.target.value })}
          />
        </label>
        <label className="tool-range">
          <span>
            {tl("signing.age")}{" "}
            <b>
              {age >= AGES.most
                ? tl("signing.anyAge")
                : tl("signing.years", { age })}
            </b>
          </span>
          <input
            type="range"
            min={AGES.least}
            max={AGES.most}
            step="1"
            value={age}
            style={{
              "--v": `${((age - AGES.least) / (AGES.most - AGES.least)) * 100}%`,
            }}
            onChange={(e) => patch({ age: +e.target.value })}
          />
        </label>
      </div>
      {broken.length ? (
        <ToolFailed onRetry={() => broken.forEach((read) => read.retry())} />
      ) : waiting ? (
        <Skeleton label={t("ui.loading")} lines={10} />
      ) : !rows?.length ? (
        <Empty>{tl("signing.none")}</Empty>
      ) : (
        <>
          <Findings
            items={[
              top && {
                value: top.name,
                text: tl("signing.findBest", {
                  budget: fmt(budget, 0),
                  points: signed(top.gain),
                }),
                to: "signing-market",
              },
              best.length > 1 && {
                value: best[0].name,
                text: tl("signing.findCheap", {
                  value: fmt(best[0].value, best[0].value < 1 ? 1 : 0),
                  points: signed(best[0].gain),
                }),
                to: "signing-market",
              },
              {
                value: `${within.filter((r) => r.gain - r.error > 0).length}/${rows.length}`,
                text: tl("signing.findSure", { player: leaving.name }),
                to: "signing-list",
              },
            ]}
          />
          <div className="an-grid">
            <Block
              id="signing-market"
              title={tl("signing.marketOf", { player: leaving.name })}
            >
              <Market
                rows={rows}
                within={within}
                budget={budget}
                picked={one?.id}
                onPick={setPicked}
                best={best}
              />
              <p className="an-note">{tl("signing.note")}</p>
            </Block>
            <Block id="signing-list" title={tl("signing.list")}>
              <div className="an-rows tool-signings">
                {within.slice(0, 10).map((r) => (
                  <button
                    type="button"
                    className="an-row"
                    key={r.id}
                    aria-pressed={r === one}
                    onClick={() => setPicked(r.id)}
                  >
                    <Face name={r.name} url={r.imageUrl} />
                    <span>
                      <strong className="an-cut">{r.name}</strong>
                      <small className="an-id">
                        <Crest team={r.team} />
                        <span className="an-cut">
                          {r.age != null &&
                            `${tl("signing.years", { age: r.age })} · `}
                          {fmt(r.value, r.value < 1 ? 1 : 0)} M€
                        </span>
                      </small>
                    </span>
                    <output className={toneOf(r.gain)}>
                      {signed(r.gain)}
                      <small> ± {fmt(r.error)}</small>
                    </output>
                  </button>
                ))}
              </div>
              {!within.length && <Empty>{tl("signing.poor")}</Empty>}
              {one && (
                <div className="an-card">
                  <strong>
                    {one.name} · {one.team.name}
                  </strong>
                  <span className="tool-links">
                    <Link
                      href={f.href("/joueurs/", { id: one.id })}
                      prefetch={false}
                    >
                      {tl("link.profile")} →
                    </Link>
                    <Link
                      href={duelHref(f, leaving.id, one.id)}
                      prefetch={false}
                    >
                      {tl("link.versus", { player: leaving.name })} →
                    </Link>
                  </span>
                </div>
              )}
            </Block>
          </div>
        </>
      )}
    </>
  );
}

/** `club`: the page's club; `nav`: the views of its « Analyse » tab. */
export default function Signing({ club, nav }) {
  return (
    <ToolView name="signing" nav={nav}>
      <SigningTool club={club} />
    </ToolView>
  );
}
