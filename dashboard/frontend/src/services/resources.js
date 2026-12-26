import { publicApiFetch } from "./public-api-fetch.js";
import { apiUrl } from "../data-url.js";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { createResourceCache } from "./resource-cache.js";
import { useResourceBootstrap } from "./resource-bootstrap.js";
import { acceptMediaPayload } from "./media-registry.js";
import { recordAcceptanceCacheRead } from "./acceptance-bridge.js";
import {
  compactCatalogueSeedKey,
  resolveBootstrapResource,
} from "./bootstrap-manifest.js";
const cache = createResourceCache({ onRead: recordAcceptanceCacheRead });
const unavailable = Object.freeze({ loading: true });
const COMPACT_COHORT_LIMIT = 4;
/**
 * How long (ms) a component's failed read stands for the components mounted after it. A block kept back while its
 * read runs is mounted by the read's end, and asks for the same read: after a failure, each asked again at once,
 * which took the block away, and so on, some forty times a second (FAILURE_MODES.md § 95).
 */
const FAILURE_STANDS_MS = 2000;
export async function json(url, options) {
  const response = await publicApiFetch(apiUrl(url), options);
  if (!response.ok) {
    const error = new Error(`Données indisponibles (HTTP ${response.status})`);
    error.status = response.status;
    throw error;
  }
  const body = await response.json();
  acceptMediaPayload(url, body);
  return body;
}
/** Seeds a request's SSR bootstrap map into the shared client resource cache. */
export function seedBootstrapResources(bootstrap) {
  if (!bootstrap?.resources) return;
  const updatedAt = bootstrap.createdAt || Date.now();
  for (const [key, value] of Object.entries(bootstrap.resources)) {
    if (value === undefined) continue;
    cache.seed(key, value, {
      updatedAt: bootstrap.resourceTimes?.[key] ?? updatedAt,
    });
    if (key === "manifest")
      acceptMediaPayload("/api/dashboard/manifest", value);
  }
  const catKey = compactCatalogueSeedKey(bootstrap.compactCatalogueSeed);
  if (catKey && !Object.hasOwn(bootstrap.resources, catKey)) {
    const derived = resolveBootstrapResource(bootstrap, catKey);
    if (derived !== undefined) cache.seed(catKey, derived, { updatedAt });
  }
  if (bootstrap.media)
    acceptMediaPayload("/api/read/home", { media: bootstrap.media });
}
/** When a resource's value was made: its answer's time, or the page's own for a value its HTML brought. */
export function resourceTime(key) {
  return cache.updatedAt(key);
}
/** Returns an already-resolved resource without initiating a request. */
export function cachedResource(key) {
  return cache.value(key);
}
/** Replaces a cached resource entry in-place and notifies mounted subscribers (e.g. live -> core handoff). */
export function updateResource(key, value) {
  cache.seed(key, value, { updatedAt: Date.now(), force: true });
}
/** Starts (or reuses) a resource outside a component, e.g. a background load. `keepError` (ms): its failure stands
 *  for the components that ask within that time (resource-cache.js). */
export function primeResource(key, loader, { keepError = 0 } = {}) {
  return cache.load(key, loader, { retain: true, keepError });
}
/**
 * Like `primeResource`, but binds the prefetch's ownership to `signal`: when `signal` aborts
 * (e.g. hover leave or scheduler stop), only this prefetch's subscription is released so the
 * cache aborts the in-flight read ONLY if no mounted consumer holds it, while preserving any
 * shared read a destination page already subscribed to.
 */
export function primeHeldResource(key, loader, { signal, keepError = 0 } = {}) {
  if (!signal) return primeResource(key, loader, { keepError });
  if (signal.aborted) return Promise.resolve();
  const release = cache.subscribe(key, () => {});
  const onAbort = () => release();
  signal.addEventListener("abort", onAbort, { once: true });
  return cache.load(key, loader, { retain: false, keepError }).finally(() => {
    signal.removeEventListener("abort", onAbort);
    release();
  });
}
/** Holds a resource for its caller (a page's navigation) until the returned release: a read nobody else holds is
 *  then cancelled (the cache's last leaver), one a component holds goes on. `keepError`: as primeResource. */
export function holdResource(key, loader, { keepError = 0 } = {}) {
  const release = cache.subscribe(key, () => {});
  cache.load(key, loader, { keepError }).catch(() => {});
  return release;
}
const onScreen = new Set();
/**
 * Takes for old the resources whose key passes `test`, however recent: those on screen are read again and keep their value
 * meanwhile, the others are forgotten.
 */
export function rereadResources(test) {
  for (const key of [...cache.keys()]) if (test(key)) cache.forget(key);
  for (const reread of [...onScreen]) reread(test);
}
const answered = Object.freeze({ loading: false });
/**
 * The state of a shared read that another hook asks for: `loading` until it has a first value or an error.
 * For a component that must know whether an answer is in when the read's own hook only gives its value
 * (services/match-reserve.js). It never asks itself: a read nobody asks stays `loading`.
 */
export function useResourceState(key) {
  const bootstrap = useResourceBootstrap();
  // As useResource: the server and the hydration only see this request's bootstrap.
  const seeded = resolveBootstrapResource(bootstrap, key) !== undefined;
  const subscribe = useCallback(
    (listener) => cache.subscribe(key, listener),
    [key],
  );
  const fallback = seeded ? answered : unavailable;
  const snapshot = useCallback(() => {
    const state = cache.peek(key);
    return state && !state.loading ? state : fallback;
  }, [key, fallback]);
  return useSyncExternalStore(subscribe, snapshot, () => fallback);
}
export function useResource(key, loader, enabled = true) {
  const bootstrap = useResourceBootstrap();
  const loaderRef = useRef({ key, loader });
  // Only committed renders may replace a key's loader. An old subscription or
  // callback must never store the next route's response under its previous key.
  useEffect(() => {
    loaderRef.current = { key, loader };
  }, [key, loader]);
  const store = useMemo(() => {
    const seededValue = resolveBootstrapResource(bootstrap, key);
    const updatedAt = bootstrap?.resourceTimes?.[key] ?? bootstrap?.createdAt;
    const seeded =
      seededValue !== undefined
        ? {
            key,
            value: seededValue,
            loading: false,
            refreshing: false,
          }
        : null;
    let committed = false;
    return {
      getSnapshot() {
        if (!enabled) return unavailable;
        // Before commit, a request-specific seed may supply an absent/older
        // cache entry. Once subscribed, the cache owns pending/error states as
        // well as values; a seed must never hide a live refresh or publication.
        if (committed) return cache.peek(key) || unavailable;
        return seeded
          ? cache.peekSince(key, updatedAt) || seeded
          : cache.peek(key) || unavailable;
      },
      // SSR/hydration must only see this request's bootstrap, never a value
      // retained by another server request. Both fallbacks are stable objects.
      getServerSnapshot: () => (enabled ? seeded || unavailable : unavailable),
      subscribe(listener) {
        if (!enabled) return () => {};
        if (seeded) {
          cache.seed(key, seeded.value, { updatedAt });
          acceptMediaPayload(
            key === "manifest" ? "/api/dashboard/manifest" : "",
            seeded.value,
          );
        }
        if (key.startsWith("compact-cohort:")) {
          const others = [...cache.keys()].filter(
            (old) => old.startsWith("compact-cohort:") && old !== key,
          );
          while (others.length >= COMPACT_COHORT_LIMIT) {
            cache.forget(others.shift());
          }
        }
        committed = true;
        // The cache's immediate replay is kept. React compares its stable
        // snapshot with the one already rendered, so a warm subscription does
        // not schedule a second identical render.
        return cache.subscribe(key, listener);
      },
    };
  }, [key, enabled, bootstrap]);
  const result = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  const revalidate = useCallback(() => {
    if (!enabled) return Promise.resolve(undefined);
    const read =
      loaderRef.current.key === key ? loaderRef.current.loader : loader;
    // Capture the function before the cache schedules its Promise microtask.
    return cache.load(key, read, {
      force: true,
      keepError: FAILURE_STANDS_MS,
    });
  }, [key, enabled]);
  const retry = useCallback(() => revalidate().catch(() => {}), [revalidate]);
  useEffect(() => {
    if (!enabled) return;
    const refreshIfStale = () => {
      if (document.visibilityState === "hidden") return;
      const read =
        loaderRef.current.key === key ? loaderRef.current.loader : loader;
      cache.load(key, read, { keepError: FAILURE_STANDS_MS }).catch(() => {});
    };
    const reread = (test) => {
      if (test(key)) void retry();
    };
    refreshIfStale();
    onScreen.add(reread);
    window.addEventListener("focus", refreshIfStale);
    // What failed while the browser was offline comes back with the connection, without a tap.
    window.addEventListener("online", refreshIfStale);
    document.addEventListener("visibilitychange", refreshIfStale);
    return () => {
      onScreen.delete(reread);
      window.removeEventListener("focus", refreshIfStale);
      window.removeEventListener("online", refreshIfStale);
      document.removeEventListener("visibilitychange", refreshIfStale);
    };
  }, [key, enabled, retry]);
  return {
    ...result,
    retry,
    revalidate,
  };
}
export function download(name, body, type = "application/json") {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
