import { startTransition, useCallback, useState } from "react";

/**
 * The view of a page with a bar of tabs (docs/FAILURE_MODES_SITE_SPEED.md, RD-1): `chosen` for the bar, `drawn` for all
 * the rest. `choose`, for a click: the bar moves at once, the view, long to draw, follows. `place`, for what is not a
 * click (the address, a view that gives way to another): both at once. Back from another page, a shorter view drawn
 * first would lose the place the browser returns to.
 */
export function useDrawnView(first) {
  const [chosen, setChosen] = useState(first);
  const [drawn, setDrawn] = useState(first);
  const choose = useCallback((next) => {
    setChosen(next);
    startTransition(() => setDrawn(next));
  }, []);
  const place = useCallback((next) => {
    setChosen(next);
    setDrawn(next);
  }, []);
  return { chosen, drawn, choose, place };
}
