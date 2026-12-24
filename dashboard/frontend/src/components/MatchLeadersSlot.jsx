"use client";
/* The finished match's leaders (its best grade and three markers) and the place the Résumé holds for them
 * while they load, so that they no longer push the charts below (layout shift, services/match-reserve.js).
 * The place's size is in match-analysis.css. Loaded with the page only (MatchDetail.jsx): see the note in
 * MatchReserved.jsx before importing it from code that is loaded on demand. */
import React from "react";
import { MatchLeaders } from "./MatchPlayersBoard.jsx";
import useMatchPlayerStats from "../hooks/useMatchPlayerStats.js";
import { useMatchGrades } from "../services/match-grades.js";
import { useResourceState } from "../services/resources.js";
import {
  PLACE_HOLD_MS,
  anyPending,
  expectsLeaders,
  gradesKey,
  useHoldWindow,
} from "../services/match-reserve.js";
import s from "./MatchTabs.module.css";

/**
 * The place is held only when the summary announces the players' statistics: a match without them never
 * draws the block, and a held place would close on nothing.
 */
export default function MatchLeadersSlot({ match }) {
  // Keep the reads mounted across the loading state. Remounting a consumer
  // on a failed display feed retries it and can hide the base players again.
  const players = useMatchPlayerStats(match);
  const matchGrades = useMatchGrades(match.id);
  const grades = useResourceState(gradesKey(match.id));
  const open = useHoldWindow(match.id, PLACE_HOLD_MS);
  if (!(expectsLeaders(match) && open && anyPending(players, grades)))
    return (
      <MatchLeaders
        match={match}
        playerData={players.data}
        grades={matchGrades}
      />
    );
  return (
    <div
      className={`${s.leaders} match-leaders-strip`}
      data-reserved=""
      aria-hidden="true"
    >
      <div className={`card ${s.panel}`} />
      <div className={`card ${s.panel}`} />
      <div className={`card ${s.panel}`} />
      <div className={`card ${s.panel}`} />
    </div>
  );
}
