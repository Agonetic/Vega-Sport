import React, { useState } from "react";
import { AsyncState, Empty, Segments } from "./UI.jsx";
import PlanGate from "./PlanGate.jsx";
import PlayerMetrics, { periodShort } from "./PlayerMetrics.jsx";
import { useAccess } from "../hooks/useAccess.js";
import useMatchPlayerStats from "../hooks/useMatchPlayerStats.js";
import useMatchSection from "../hooks/useMatchSection.js";
import { useI18n } from "../i18n/I18nProvider.jsx";

export default function PlayerData({ row, match }) {
  const { t, td } = useI18n();
  const [period, setPeriod] = useState("All");
  const fixture = match || { id: row.matchId };
  const full = useMatchPlayerStats(fixture);
  const open = useAccess("playerDepth") === "open";
  const halves = useMatchSection(fixture, "players/halves", open);
  // Not every match has its halves: none is locked over nothing.
  const about = useMatchSection(fixture, "territory", !open);
  const players = Array.isArray(full.data)
    ? full.data
    : full.data?.players || [];
  const player = players.find((item) => item.player?.id === row.playerId);
  const halfPeriods =
    halves.data?.players?.find((item) => item.player?.id === row.playerId)
      ?.periods || [];
  const periods = [
    ...(player?.stats?.length ? [{ ...player, period: "All" }] : []),
    ...halfPeriods,
  ];
  const selected = periods.find((item) => item.period === period) || periods[0];

  return (
    <AsyncState
      resource={{
        loading: !selected && (full.loading || (open && halves.loading)),
        error:
          full.error && (halves.error || !open)
            ? td("player.data.unavailable")
            : null,
        retry: () => {
          full.retry?.();
          halves.retry?.();
        },
        value: periods,
      }}
    >
      {() =>
        selected ? (
          <>
            {about.data?.topics?.halves !== false && (
              <PlanGate
                row
                feature="playerDepth"
                title={td("player.halves.title")}
              >
                {periods.length > 1 && (
                  <div className="pc-period">
                    <Segments
                      label={td("player.data.periodAria")}
                      value={selected.period}
                      onChange={setPeriod}
                      items={periods.map((item) => [
                        item.period,
                        periodShort(item.period, t),
                      ])}
                    />
                  </div>
                )}
              </PlanGate>
            )}
            <PlayerMetrics row={selected} showMissing />
          </>
        ) : (
          <Empty>{td("player.data.empty")}</Empty>
        )
      }
    </AsyncState>
  );
}
