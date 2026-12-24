"use client";
// The visitor's level, and whether a feature of the plans' grid is open to them (services/plan-access.js). The server
// and the first client render say "pending", so hydration never mismatches; with the paywall off, always "open".
import { useSyncExternalStore } from "react";
import {
  accessTo,
  levelNow,
  paywallMode,
  playedPlan,
  subscribePlayed,
} from "../services/plan-access.js";
import { useAccount } from "./useAccount.js";

export function usePlayedPlan() {
  return useSyncExternalStore(subscribePlayed, playedPlan, () => undefined);
}
export function useLevel() {
  const account = useAccount();
  const plan = usePlayedPlan();
  return levelNow(account, paywallMode(), plan);
}
export function useAccess(feature) {
  const level = useLevel();
  return paywallMode() ? accessTo(feature, level) : "open";
}
