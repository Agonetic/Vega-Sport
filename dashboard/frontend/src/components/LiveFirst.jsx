import React from "react";
import { liveFirstScript } from "../services/live-first.js";

const EMPTY = { __html: "" };

/**
 * A place for the live score before the page's code (services/live-first.js): hidden, then filled by the inline
 * script with the goals of `side` ("home", "away", "both"); without a side, words it only uncovers. React leaves it
 * as it is and drops it once it has the score itself.
 */
export function LiveFirstPlace({
  id,
  side,
  as: Tag = "span",
  children,
  ...rest
}) {
  return (
    <Tag
      {...rest}
      hidden
      suppressHydrationWarning
      data-live-first={id}
      data-live-side={side}
      dangerouslySetInnerHTML={side ? EMPTY : undefined}
    >
      {children}
    </Tag>
  );
}

/** The script, after the places it fills; `kickoffs` (ms) of the matches drawn in play. In the server's HTML only: a
 * script React renders itself never runs. */
export function LiveFirstScript({ kickoffs, drawn }) {
  if (!kickoffs.length) return null;
  return (
    <div
      hidden
      suppressHydrationWarning
      dangerouslySetInnerHTML={
        typeof window === "undefined"
          ? {
              __html: `<script>${liveFirstScript([...new Set(kickoffs)], drawn)}</script>`,
            }
          : EMPTY
      }
    />
  );
}
