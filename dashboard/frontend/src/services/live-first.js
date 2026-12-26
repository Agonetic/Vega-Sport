/**
 * The live score before the page's code. While the HTML of a page with a match in play loads, a small inline script
 * (components/LiveFirst.jsx) asks for the live settings and the scores together and writes each score in the place the
 * server left for it. services/live-client.js then starts from the same two answers instead of asking again.
 *
 * It reads GET /live/scores, on the match page too: GET /live/matches/{id} tells the feed that someone has the match
 * open (backend/api/src/live.mjs, maybeTouch), which a visitor who leaves before the page works must not do.
 */
import { LIVE_SPAN_MS } from "./live-client.js";
import { STALE_FEED_MS } from "./match-live.js";

const ORIGIN = process.env.NEXT_PUBLIC_API_ORIGIN || "";
const TIMEOUT_MS = 15_000;
// Without the page's code nothing follows the match: the score written goes away, as services/live-client.js forgets
// a score it did not refresh (WARM_PEEK_MS). A page that slept (phone locked, kept for « back ») counts that time too.
const KEEP_MS = 60_000;

/**
 * Plain DOM and self-contained: its source is the inline script. `kickoffs`: the matches the server drew in play.
 * `drawn`: what the page was drawn for (query name → value) when its HTML does not know its address; an address that
 * asks for anything else is left to the page. Only the score of a match under way is written: one that needs other
 * words (over, stopped, shoot-out, feed paused) or that the base has taken over waits for the page.
 */
function liveFirst(origin, kickoffs, drawn, span, stale, timeout, keep) {
  var now = Date.now(),
    other = false;
  if (drawn)
    new URLSearchParams(location.search).forEach(function (value, name) {
      if (drawn[name] !== value) other = true;
    });
  if (
    other ||
    document.hidden ||
    window.__vegaLiveFirst ||
    !kickoffs.some(function (at) {
      return now >= at && now <= at + span;
    })
  )
    return;
  var stop = new AbortController(),
    ask = function (path, cache) {
      return fetch(origin + path, {
        cache: cache,
        signal: stop.signal,
        headers: { Accept: "application/json" },
      })
        .then(function (response) {
          return response.ok ? response.json() : null;
        })
        .catch(function () {
          return null;
        });
    },
    first = (window.__vegaLiveFirst = {
      origin: origin,
      at: now,
      config: ask("/live/config"),
      scores: ask("/live/scores", "no-store"),
    });
  setTimeout(function () {
    stop.abort();
  }, timeout);
  function old() {
    return Date.now() - now > keep;
  }
  function hide() {
    document.querySelectorAll("[data-live-first]").forEach(function (place) {
      place.hidden = true;
    });
  }
  function wake() {
    if (old()) hide();
  }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pageshow", wake);
  Promise.all([first.config, first.scores]).then(function (answers) {
    var matches = answers[0]?.enabled && answers[1]?.matches;
    if (!matches || old()) return;
    document.querySelectorAll("[data-live-first]").forEach(function (place) {
      var live = matches[place.getAttribute("data-live-first")],
        score = live?.score,
        side = place.getAttribute("data-live-side");
      if (
        !Number.isInteger(score?.home) ||
        !Number.isInteger(score.away) ||
        !/^(in_play|half_time)$/.test(live.status) ||
        live.suspended ||
        live.period === "penalties" ||
        live.penalties ||
        live.families?.score === "core" ||
        (live.status === "in_play" &&
          Date.now() - Date.parse(live.freshAt || live.updatedAt) > stale)
      )
        return;
      if (side)
        place.textContent =
          side === "both" ? score.home + " – " + score.away : score[side];
      place.hidden = false;
    });
    setTimeout(hide, keep);
  });
}

export const liveFirstScript = (kickoffs, drawn = null) =>
  `(${liveFirst})(${[ORIGIN, kickoffs, drawn, LIVE_SPAN_MS, STALE_FEED_MS, TIMEOUT_MS, KEEP_MS].map((value) => JSON.stringify(value).replace(/</g, "\\u003c")).join()})`;
