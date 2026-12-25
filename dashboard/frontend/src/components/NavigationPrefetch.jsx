"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useFootball } from "../hooks/FootballContext.jsx";
import {
  actorIntent,
  createIntentScheduler,
  matchIntent,
  prefetchNavigationIntent,
  routePrefetchTarget,
} from "../services/navigation-prefetch.js";
import { readOpenedMatchCode } from "../services/page-code.js";

const MAX_PREFETCHED_ROUTES = 96;
const HOVER_DELAY_MS = 100;

const linkOf = (event) => {
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.defaultPrevented
  )
    return null;
  const link = event.target?.closest?.("a[href]");
  if (
    !link ||
    link.hasAttribute("download") ||
    (link.target && link.target !== "_self")
  )
    return null;
  return link;
};

export default function NavigationPrefetch() {
  const football = useFootball();
  const router = useRouter();
  const footballRef = useRef(football);
  const routerRef = useRef(router);
  footballRef.current = football;
  routerRef.current = router;
  // An opened match's code is asked for with its data, not after it.
  useEffect(() => {
    const onClick = (event) => {
      const link = linkOf(event);
      if (!link || !matchIntent(link.href, location.href, footballRef.current))
        return;
      const tab = new URL(link.href).searchParams.get("tab");
      // After the router's own request, which draws the page's skeleton.
      setTimeout(() => readOpenedMatchCode(tab));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  useEffect(() => {
    const connection = navigator.connection;
    if (
      connection?.saveData ||
      /(^|-)2g$/.test(connection?.effectiveType || "")
    )
      return;
    const scheduler = createIntentScheduler(prefetchNavigationIntent, {
      limit: 1,
      maxQueued: 1,
    });
    const timers = new Map();
    const prefetchedRoutes = new Set();
    let clickedLink = null;
    const prefetchRoute = (href) => {
      const target = routePrefetchTarget(href, location.href);
      if (!target || prefetchedRoutes.has(target)) return;
      if (prefetchedRoutes.size >= MAX_PREFETCHED_ROUTES) {
        const oldest = prefetchedRoutes.values().next().value;
        if (oldest !== undefined) prefetchedRoutes.delete(oldest);
      }
      prefetchedRoutes.add(target);
      try {
        routerRef.current?.prefetch?.(target);
      } catch {}
    };
    const dataIntentOf = (link) =>
      actorIntent(link.href, location.href, footballRef.current) ||
      matchIntent(link.href, location.href, footballRef.current);
    const cancel = (link) => {
      const entry = timers.get(link);
      if (!entry) return;
      clearTimeout(entry.timer);
      if (clickedLink !== link && entry.intent)
        scheduler.cancel(entry.intent.key);
      timers.delete(link);
    };
    const onPointerDown = (event) => {
      const link = linkOf(event);
      if (!link) return;
      clickedLink = link;
      // Fire both route & entity data prefetch on pointerdown (~80-150ms ahead of click/tap). A finger only its
      // data: it may be starting a scroll, and the route brings the page's code (up to 210 KB for a player).
      if (event.pointerType !== "touch") prefetchRoute(link.href);
      const intent = dataIntentOf(link);
      if (intent) scheduler.add(intent, { pressed: true });
    };
    const enter = (event) => {
      const link = linkOf(event);
      if (
        !link ||
        link.contains(event.relatedTarget) ||
        event.pointerType === "touch" ||
        // The focus a tap leaves on its link.
        (event.type === "focusin" && link === clickedLink)
      )
        return;
      const routeTarget = routePrefetchTarget(link.href, location.href);
      const intent = dataIntentOf(link);
      if (!routeTarget && !intent) return;
      cancel(link);
      const run = () => {
        if (routeTarget) prefetchRoute(link.href);
        if (intent) scheduler.add(intent);
      };
      if (event.type === "focusin") {
        timers.set(link, { intent });
        run();
      } else {
        timers.set(link, {
          intent,
          timer: setTimeout(run, HOVER_DELAY_MS),
        });
      }
    };
    const leave = (event) => {
      const link = event.target?.closest?.("a[href]");
      if (link && !link.contains(event.relatedTarget)) cancel(link);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerover", enter);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", enter);
    document.addEventListener("focusout", leave);
    return () => {
      for (const item of timers.values()) clearTimeout(item.timer);
      scheduler.stop();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerover", enter);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusin", enter);
      document.removeEventListener("focusout", leave);
    };
  }, []);
  return null;
}
