"use client";
/* The upcoming match's preview and strip, drawn at once when their first reads are in, instead of card by
 * card: each card that arrived pushed the ones already drawn, the absents card first (layout shift,
 * services/match-reserve.js). Until then the panel shows its loading mark and the strip its held place.
 * Loaded with the preview's own code (MatchDetail.jsx). */
import React from "react";
import MatchPreview, { PreviewStrip } from "./MatchPreview.jsx";
import { useMatchContext } from "./MatchContext.jsx";
import { useUpcomingAbsences } from "./Absences.jsx";
import { PreviewStripPlaceholder } from "./MatchReserved.jsx";
import { Skeleton } from "./UI.jsx";
import {
  isUpcomingForOdds,
  useMatchForecast,
  useMatchOdds,
  useMatchWinProbability,
} from "../services/forecasts.js";
import { useMatchPreviewInsights } from "../services/match-preview-insights.js";
import { useResourceState } from "../services/resources.js";
import {
  PLACE_HOLD_MS,
  anyPending,
  forecastKey,
  useHoldWindow,
} from "../services/match-reserve.js";
import { useI18n } from "../i18n/I18nProvider.jsx";

/**
 * The preview's reads, asked here as the preview asks them and shared with it: all leave together, as they
 * did when the preview was drawn from its first render, and none starts later for being waited on.
 */
function usePreviewReads(match) {
  useMatchForecast(match.id);
  useUpcomingAbsences(match);
  // Nothing waits for these two: their blocks are lower in the preview, or in its own code's next piece.
  useMatchWinProbability(match.id);
  useMatchOdds(match.id, isUpcomingForOdds(match));
  return {
    forecast: useResourceState(forecastKey(match.id)),
    context: useMatchContext(match),
    insights: useMatchPreviewInsights(match.id),
    open: useHoldWindow(match.id),
  };
}

/** The strip's tiles come from the forecast and the clubs' season. Its place stays while they are out. */
export function HeldPreviewStrip({ match }) {
  const { forecast, context } = usePreviewReads(match);
  const open = useHoldWindow(match.id, PLACE_HOLD_MS);
  return open && anyPending(forecast, context) ? (
    <PreviewStripPlaceholder />
  ) : (
    <PreviewStrip match={match} />
  );
}

/**
 * The preview also waits for its insights (/api/matches/{id}/preview): its style card opens on the teams'
 * profiles only if they are in when it is first drawn, and on the face-to-face figures otherwise.
 */
export default function HeldMatchPreview({ match }) {
  const { td } = useI18n();
  const { forecast, context, insights, open } = usePreviewReads(match);
  return open && anyPending(forecast, context, insights) ? (
    <Skeleton
      data-page-loading=""
      label={td("match.preview.loading")}
      lines={6}
    />
  ) : (
    <MatchPreview match={match} />
  );
}
