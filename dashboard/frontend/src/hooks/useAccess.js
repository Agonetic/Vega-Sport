"use client";
// The visitor's level, and whether a feature of the plans' grid is open to them (services/plan-access.js). The server
// and the first client render say "pending", so hydration never mismatches; with the paywall off, always "open".
import { createContext, useContext, useSyncExternalStore } from "react";
import { FEATURES, freeUntil } from "../../../shared/plan-access.js";
import {
  accessTo,
  levelNow,
  paywallMode,
  playedMatch,
  playedPlan,
  subscribePlayed,
} from "../services/plan-access.js";
import { useAccount } from "./useAccount.js";
import { useManifest } from "./manifest-context.js";

export function usePlayedPlan() {
  return useSyncExternalStore(subscribePlayed, playedPlan, () => undefined);
}
export function useLevel() {
  const account = useAccount();
  const plan = usePlayedPlan();
  return levelNow(account, paywallMode(), plan);
}
/** The match a page is about: a free account opens one whole a week. */
export const MatchOfPage = createContext(null);
/** { match, until } of the week's match, or null. */
export function useWeekly() {
  const { weekly } = useAccount();
  const played = useSyncExternalStore(subscribePlayed, playedMatch, () => null);
  return paywallMode() !== "preview" ? weekly : played && { match: played };
}
export function useAccess(feature) {
  const level = useLevel();
  const plan = usePlayedPlan();
  const match = useContext(MatchOfPage);
  const weekly = useWeekly()?.match;
  if (!paywallMode()) return "open";
  // Everyone's for a while: once the browser draws the page, the account has nothing to add.
  if (plan !== undefined && freeUntil(FEATURES[feature])) return "open";
  return accessTo(feature, level, { match, weekly });
}
/**
 * A feature whose read has a public half (`depth` in the plans' grid): whether the plan opens the rest, and the `depth` to
 * ask for it with. An API that has one answer only is asked as before.
 */
export function useDepth(feature, manifest) {
  const open = useAccess(feature) === "open";
  const read = useManifest() || manifest;
  const split = read?.capabilities?.depth === true;
  return { open, depth: open && split ? "full" : "" };
}
