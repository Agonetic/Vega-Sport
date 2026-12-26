"use client";
import { useEffect, useRef } from "react";

/**
 * The waits between the reads (ms) and their number in all, for one visit of a page: a quarter of an hour. The edge keeps
 * a summary 15 s, then gives it once more while it asks for the new one: hence the third read, just after the second.
 */
export const FINAL_READS = {
  first: [16_000, 5_000, 27_000],
  every: 60_000,
  most: 18,
};

const away = () =>
  document.visibilityState === "hidden" || navigator.onLine === false;

/**
 * Asks `read(signal)` again until it answers true, FINAL_READS.most times at most, then calls `giveUp()`. It runs while
 * `key` is set and starts again when it changes, the number of reads kept; `delay`: before the very first one. A turn that
 * comes while the tab is hidden or the browser offline is taken as soon as the page is back.
 */
export default function useFinalRead(key, read, giveUp, { delay = 0 } = {}) {
  const latest = useRef(null);
  const count = useRef(0);
  useEffect(() => {
    latest.current = { read, giveUp, delay };
  });
  useEffect(() => {
    if (!key) return undefined;
    const ac = new AbortController();
    let timer = null,
      step = 0,
      due = false;
    const turn = async () => {
      timer = null;
      due = away();
      if (due) return;
      let done = false;
      if (count.current < FINAL_READS.most) {
        count.current += 1;
        done = await latest.current.read(ac.signal).catch(() => false);
      }
      if (ac.signal.aborted || done) return;
      if (count.current >= FINAL_READS.most) latest.current.giveUp();
      else
        timer = setTimeout(
          turn,
          FINAL_READS.first[step++] ?? FINAL_READS.every,
        );
    };
    const back = () => {
      if (due && !away()) turn();
    };
    timer = setTimeout(turn, count.current ? 0 : latest.current.delay);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      ac.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [key]);
}
