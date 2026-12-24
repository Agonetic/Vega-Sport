"use client";
// « Comparer »: two players chosen here, their duel underneath. Without them, the ranking's closest
// pairs; with one, the players nearest to him. Failure modes: docs/FAILURE_MODES_TOOLS.md § 8.
import React, { useCallback, useState } from "react";
import "../../i18n/details-client.js";
import { useFootballData } from "../../hooks/FootballContext.jsx";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { useTools } from "../../i18n/tools.js";
import { usePlayerPower } from "../../services/ballon-dor.js";
import { closest, pairs, replaceIn } from "../../services/duel.js";
import { useWholeRanking } from "../../services/power-ranking.js";
import { again } from "../../services/again.js";
import { json, useResource } from "../../services/resources.js";
import { PlayerPicker } from "../ClubPicker.jsx";
import { ToolFailed, ToolStyles } from "../ToolView.jsx";
import PlayerComparison from "../PlayerComparison.jsx";
import { Skeleton } from "../UI.jsx";
import { Analysis, Block, Face, fmt } from "../analysis-kit.jsx";

const item = (row) =>
  row && {
    id: row.playerId,
    name: row.name,
    imageUrl: row.imageUrl,
    meta: row.team,
  };

/** Who an id of the address is, from his last match of the season. */
function useIdentity(season, id, known) {
  const wanted = Boolean(season && id && !known);
  const read = useResource(
    `player-identity:${season}:${id}`,
    () =>
      again(() =>
        json(
          "/api/read/player?" +
            new URLSearchParams({
              season,
              player: id,
              leagues: "all",
              limit: "1",
            }),
        ),
      ).then(
        (body) => body.data?.appearances?.[0] || null,
        () => null,
      ),
    wanted,
  );
  return known || (id && { id, name: "…", ...item(read.value) }) || undefined;
}

export default function PlayerCompare({ ids }) {
  const f = useFootballData();
  const { t } = useI18n();
  const { tl, ready, failed, retry } = useTools();
  // A player picked here is known at once; one named by the address is read.
  const [picked, setPicked] = useState({});
  const slots = [
    useIdentity(f.season, ids[0], picked[ids[0]]),
    useIdentity(f.season, ids[1], picked[ids[1]]),
  ];
  const one = usePlayerPower(f.season, ids.length === 1 ? ids[0] : "");
  const top = useWholeRanking(f.season),
    role = one?.positionKey || "",
    page = Math.ceil((one?.positionRank || 1) / 50),
    peers = useWholeRanking(ids.length === 1 && role ? f.season : "", {
      role,
      page,
    });
  const select = useCallback(
    (index, player) => {
      setPicked((known) => ({ ...known, [player.id]: player }));
      const url = new URL(window.location.href);
      url.searchParams.set("playersView", "compare");
      url.searchParams.set(
        "duel",
        (Array.isArray(index) ? index : replaceIn(ids, index, player.id)).join(
          ",",
        ),
      );
      window.history.replaceState(null, "", url);
    },
    [ids],
  );
  const near = closest(peers.value?.rows, ids[0], 10),
    couples = ids.length ? [] : pairs(top.value?.rows, 10),
    cut = (ids.length ? [peers] : [top]).find((read) => read.error);
  const suggested = (
    near.length ? near : (top.value?.rows || []).slice(0, 8)
  ).map(item);
  return (
    <>
      <ToolStyles />
      <div className="tool-pickers">
        {ready &&
          ["duel.first", "duel.second"].map((label, i) => (
            <PlayerPicker
              key={label}
              label={tl(label)}
              value={slots[i]}
              exclude={ids[1 - i]}
              suggestions={suggested.filter((p) => !ids.includes(p.id))}
              onSelect={(player) => select(i, player)}
            />
          ))}
      </div>
      {failed && <ToolFailed onRetry={retry} />}
      {ids.length >= 2 ? (
        <PlayerComparison key={ids.join()} ids={ids} />
      ) : (
        <Analysis data-compare-start="">
          <Block
            id="compare-ideas"
            title={
              ids.length
                ? tl("duel.against", { player: slots[0].name })
                : tl("duel.close")
            }
          >
            {(ids.length ? one === undefined || peers.loading : top.loading) ? (
              <Skeleton label={t("ui.loading")} lines={6} />
            ) : cut ? (
              <ToolFailed onRetry={cut.retry} />
            ) : (
              <div className="an-rows tool-ideas">
                {near.map((row) => (
                  <button
                    type="button"
                    className="an-row"
                    key={row.playerId}
                    onClick={() => select(1, item(row))}
                  >
                    <Face name={row.name} url={row.imageUrl} />
                    <span>
                      <strong className="an-cut">{row.name}</strong>
                      <small className="an-cut">{row.team}</small>
                    </span>
                    <output>{fmt(row.score, 1)}</output>
                  </button>
                ))}
                {couples.map(([a, b]) => (
                  <button
                    type="button"
                    className="an-row"
                    data-pair=""
                    key={a.playerId}
                    aria-label={`${a.name}, ${b.name}`}
                    onClick={() => {
                      setPicked({
                        [a.playerId]: item(a),
                        [b.playerId]: item(b),
                      });
                      select([a.playerId, b.playerId], item(a));
                    }}
                  >
                    <Face name={a.name} url={a.imageUrl} />
                    <strong className="an-cut">{a.name}</strong>
                    <output>
                      {fmt(a.score, 1)} – {fmt(b.score, 1)}
                    </output>
                    <strong className="an-cut">{b.name}</strong>
                    <Face name={b.name} url={b.imageUrl} />
                  </button>
                ))}
              </div>
            )}
          </Block>
        </Analysis>
      )}
    </>
  );
}
