"use client";
/* A place the match page holds for a block that arrives after its first paint (services/match-reserve.js):
 * the frame of the block it stands for, empty and hidden from assistive technology, so the block takes the
 * place when it arrives instead of pushing the page. Its size is in match-analysis.css.
 *
 * This file is loaded both with the page and with the preview's code (MatchPreviewHeld.jsx): it imports no
 * component and no CSS module, because a CSS module shared between the two moves to an earlier stylesheet,
 * where the page's global rules then override it (the leaders' cards lost their side borders that way). */
import React from "react";

/** The upcoming match's strip, before its forecast and its form are in: one empty tile of the strip's height. */
export function PreviewStripPlaceholder() {
  return (
    <div
      className="match-kpis"
      data-upcoming=""
      data-reserved=""
      aria-hidden="true"
    >
      <div>
        <span>&nbsp;</span>
        <strong>&nbsp;</strong>
      </div>
    </div>
  );
}
