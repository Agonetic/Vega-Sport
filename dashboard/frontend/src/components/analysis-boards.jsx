"use client";
// Two boards the club, player and match analyses share: what one player in another's place is
// worth, and what each coming match changes in the season's goal.
import React, { useMemo } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { swapPosition } from "../services/level-analysis.js";
import { usePlayerSwapRead } from "../services/player-swap.js";
import { useWholeRanking } from "../services/power-ranking.js";
import { Missing, Skeleton } from "./UI.jsx";
import {
  Crest,
  Face,
  fmt,
  Legend,
  percent,
  scale,
  signed,
  ticks,
  toneOf,
} from "./analysis-kit.jsx";

const finite = Number.isFinite;
const NONE = { value: null };

/**
 * What the club gains with another player in `out`'s place: its own players (`own`: [{id,
 * name, imageUrl, team}]) and the best of the role in the ranking. The estimate comes from
 * /api/forecasts/swap; its range is the model's own error on what a line-up is worth.
 * Players of another role, or with too few minutes, have no estimate and are left out.
 */
export function SwapBoard({ season, out, position, own, club, limit = 12 }) {
  const f = useFootballData();
  const { t, td } = useI18n();
  // Any answer says which role the model reads him in; the ranking may hold him in another.
  const first = useWholeRanking(own.length || !position ? "" : season, {
    role: position || "",
  });
  const asked = useMemo(
    () =>
      own.length
        ? own.map((p) => p.id)
        : (first.value?.rows || [])
            .map((r) => r.playerId)
            .filter((id) => id !== out)
            .slice(0, 2),
    [own, first.value, out],
  );
  const matesRead = usePlayerSwapRead(season, out, asked);
  const mates = matesRead.value;
  const role = swapPosition(mates?.find((a) => a?.role)?.role, position);
  const waitingMates =
    (!own.length && Boolean(position) && first.loading) ||
    (asked.length > 0 && mates === undefined);
  const ranking = useWholeRanking(!waitingMates && role ? season : "", {
    role,
  });
  const others = useMemo(() => {
    const mine = new Set(own.map((p) => p.id));
    const rows = (ranking.value?.rows || []).filter(
      (r) => r.playerId !== out && !mine.has(r.playerId) && !r.provisional,
    );
    return rows
      .filter((r, i) => i < limit || r.teamId === club)
      .map((r) => ({
        id: r.playerId,
        name: r.name,
        imageUrl: r.imageUrl,
        team: { name: r.team, imageUrl: r.teamImageUrl },
        own: r.teamId === club,
      }));
  }, [ranking.value, own, out, club, limit]);
  const bestRead = usePlayerSwapRead(
    season,
    out,
    others.map((p) => p.id),
  );
  const best = bestRead.value;
  if (
    waitingMates ||
    (role && ranking.loading) ||
    (others.length && best === undefined)
  )
    return <Skeleton label={t("ui.loading")} lines={7} />;
  const known = new Map(
    [...others, ...own.map((p) => ({ ...p, own: true }))].map((p) => [p.id, p]),
  );
  const all = [...(own.length ? mates || [] : []), ...(best || [])]
    .filter((a) => known.has(a?.in?.id) && finite(a.estimate?.pointsPerSeason))
    .map((a) => ({
      ...known.get(a.in.id),
      gain: a.estimate.pointsPerSeason,
      elo: a.estimate.elo,
      error: Math.abs(
        (1.96 * a.model.error * a.estimate.pointsPerSeason) /
          a.model.eloPerUnit,
      ),
      matches: a.club.league.matches,
    }))
    .sort((a, b) => b.gain - a.gain);
  // The club's own players stay in the list, however far down.
  const outside = all.filter((p) => !p.own);
  const room = Math.max(4, limit - all.filter((p) => p.own).length);
  const rows = all.filter((p) => p.own || outside.indexOf(p) < room);
  if (!rows.length)
    return (
      <Missing
        read={
          [first, matesRead, ranking, bestRead].find((r) => r.error) || NONE
        }
      >
        {td("analysis.swap.none")}
      </Missing>
    );
  const low = Math.min(0, ...rows.map((p) => p.gain - p.error)),
    high = Math.max(0.5, ...rows.map((p) => p.gain + p.error)),
    x = scale(low, high, 0, 100);
  return (
    <div className="an-rows" data-swap="">
      {rows.map((p) => (
        <Link
          className="an-row"
          key={p.id}
          prefetch={false}
          href={f.href("/joueurs/", { id: p.id, q: "" })}
          data-own={p.own || undefined}
          data-tip={[
            p.name,
            td("analysis.swap.tip", {
              points: signed(p.gain),
              matches: p.matches,
              error: fmt(p.error),
            }),
            `${signed(p.elo, 0)} Elo`,
          ].join("\n")}
          style={{
            "--cols": "28px minmax(0,1.3fr) 22px minmax(0,2fr) 44px",
            "--phone": "26px minmax(0,1.9fr) 20px minmax(0,1fr) 34px",
          }}
        >
          <Face name={p.name} url={p.imageUrl} />
          <strong className="an-cut">{p.name}</strong>
          <Crest team={p.team} />
          <span className="an-axis" aria-hidden="true">
            <u style={{ left: `${x(0)}%` }} />
            <i
              data-down={p.gain < 0}
              style={{
                left: `${Math.min(x(0), x(p.gain))}%`,
                width: `${Math.abs(x(p.gain) - x(0))}%`,
              }}
            />
            <s
              style={{
                left: `${x(p.gain - p.error)}%`,
                width: `${x(p.gain + p.error) - x(p.gain - p.error)}%`,
              }}
            />
          </span>
          <output className={toneOf(p.gain)}>{signed(p.gain)}</output>
        </Link>
      ))}
    </div>
  );
}

/** rows: [{id, href, team, label, odds: {now, win, draw, loss}}]. `now`: the published chance. */
export function StakesBoard({ rows, now }) {
  const { td } = useI18n();
  const values = rows.flatMap((r) => [r.odds.win, r.odds.loss]).concat(now);
  const low = Math.max(0, Math.floor(Math.min(...values) * 20) / 20),
    high = Math.min(1, Math.ceil(Math.max(...values) * 20) / 20),
    x = scale(low, high, 0, 100);
  const cols = "minmax(0,1.1fr) minmax(0,2fr) 34px";
  return (
    <div data-stakes="">
      <div className="an-rows">
        <div
          className="an-row an-head"
          style={{ "--cols": cols }}
          aria-hidden="true"
        >
          <span />
          <span className="an-axis">
            {ticks(low, high, 4).map((v) => (
              <span key={v} style={{ left: `${x(v)}%` }}>
                {fmt(100 * v, 0)} %
              </span>
            ))}
          </span>
          <span />
        </div>
        {rows.map((r) => (
          <Link
            className="an-row"
            key={r.id}
            prefetch={false}
            href={r.href}
            style={{ "--cols": cols }}
            data-tip={[
              r.team.name,
              `${td("club.upcoming.win")} : ${percent(r.odds.win)}`,
              `${td("club.upcoming.draw")} : ${percent(r.odds.draw)}`,
              `${td("club.upcoming.loss")} : ${percent(r.odds.loss)}`,
            ].join("\n")}
          >
            <span className="an-id">
              <Crest team={r.team} />
              <span>
                <strong className="an-cut">{r.label}</strong>
                {r.venue && <small className="an-cut">{r.venue}</small>}
              </span>
            </span>
            <span className="an-axis" aria-hidden="true">
              <u data-now="" style={{ left: `${x(now)}%` }} />
              <em
                style={{
                  left: `${x(r.odds.loss)}%`,
                  width: `${x(r.odds.win) - x(r.odds.loss)}%`,
                }}
              />
              <b data-down="true" style={{ left: `${x(r.odds.loss)}%` }} />
              <b style={{ left: `${x(r.odds.win)}%` }} />
            </span>
            <output aria-label={td("analysis.stakes.gap")}>
              {fmt(100 * (r.odds.win - r.odds.loss), 0)}
            </output>
          </Link>
        ))}
      </div>
      <p className="an-note">
        <Legend
          items={[
            ["minus", td("club.upcoming.loss")],
            ["plus", td("club.upcoming.win")],
            ["now", td("analysis.stakes.now", { share: percent(now) })],
          ]}
        />
      </p>
    </div>
  );
}
