import { useCallback, useEffect, useState } from "react";
import { clearState, readState, writeState } from "../services/tool-state.js";

const rewrite = (change) => {
  const { pathname, search, hash } = window.location,
    next = change(search);
  if (next !== search)
    window.history.replaceState(null, "", pathname + next + hash);
};

/** A tool's state, read from the address, written back once the hand has stopped, taken out when the tool is left. */
export default function useToolState(shape) {
  // The address itself: Next's own copy of it is a render late when a page has just rewritten it.
  const [state, setState] = useState(() =>
    readState(
      shape,
      typeof window === "undefined"
        ? null
        : new URLSearchParams(window.location.search),
    ),
  );
  useEffect(() => {
    const timer = setTimeout(
      () => rewrite((search) => writeState(shape, state, search)),
      400,
    );
    return () => clearTimeout(timer);
  }, [shape, state]);
  useEffect(() => {
    const { pathname } = window.location;
    // Another page has its own address: only a change of view on this one is cleaned.
    return () => {
      if (window.location.pathname === pathname)
        rewrite((search) => clearState(shape, search));
    };
  }, [shape]);
  const patch = useCallback(
    (change) => setState((current) => ({ ...current, ...change })),
    [],
  );
  return [state, patch];
}
