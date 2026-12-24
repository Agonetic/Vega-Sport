"use client";
/* The teams' colours from the two crests (FAILURE_MODES § 64, § 66). Each crest is read once
 * per page load directly from CloudFront `/data/*` with CORS (`Access-Control-Allow-Origin: *`),
 * with cache-safe CORS retry and `/api/crest/…` same-origin fallback via `crest-loader.js`. */
import { useEffect, useState } from "react";
import { useResolvedMedia } from "../components/MediaContext.jsx";

// One file for every page that colours its teams, asked for as soon as such a page's code runs: the crests are only
// read after the first paint.
const load = () => import("../services/crest-loader.js");
if (typeof window !== "undefined") load().catch(() => {});

/**
 * `--home` / `--away` for a block's style; {} until the crests are read, or without colour. `charts`: the shared
 * charts' colours too, on the block and on `body` (the match page); the home's « choc de la semaine » draws its own
 * charts and leaves them (FAILURE_MODES § 66).
 */
export default function useCrestColours(home, away, { charts = true } = {}) {
  // A provider address resolves to its copy; an address already on the copies' host is kept.
  const homeUrl = useResolvedMedia(home?.imageUrl) || home?.imageUrl || "";
  const awayUrl = useResolvedMedia(away?.imageUrl) || away?.imageUrl || "";
  const [vars, setVars] = useState({});
  useEffect(() => {
    let live = true;
    const read = async () => {
      const { cachedCrestColours, crestTarget, matchColours } = await load();
      const [h, a] = await Promise.all(
        [homeUrl, awayUrl].map((url) =>
          cachedCrestColours(crestTarget(url)?.direct || ""),
        ),
      );
      if (!live) return;
      const colours = matchColours(h, a);
      // The shared charts (Charts.jsx: shot tooltip, cumulative xG) follow the same colours.
      if (charts && Object.keys(colours).length) {
        colours["--chart-home"] = colours["--home"] || "var(--home)";
        colours["--chart-away"] = colours["--away"] || "var(--away)";
      }
      setVars(colours);
    };
    // Without them the theme's own two colours stay.
    read().catch(() => {});
    return () => {
      live = false;
    };
  }, [homeUrl, awayUrl, charts]);
  // A shot's tooltip is drawn in document.body, outside the page (HoverCard.jsx): the charts' two
  // colours go there too while the page is open (Codex, § 64).
  useEffect(() => {
    if (!charts) return undefined;
    const style = document.body.style;
    for (const name of ["--chart-home", "--chart-away"])
      if (vars[name]) style.setProperty(name, vars[name]);
    return () => {
      style.removeProperty("--chart-home");
      style.removeProperty("--chart-away");
    };
  }, [vars, charts]);
  return vars;
}
