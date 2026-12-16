"use client";
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";

const line = (width, height, className = "") => (
  <span
    className={`skeleton-line ${className}`.trim()}
    aria-hidden="true"
    style={{ width, height }}
  />
);
const NAME_WIDTHS = ["46%", "38%", "52%", "34%", "44%", "40%", "50%", "36%"];

/** Table-height loading shell matching a league standings card while /api/standings loads. */
export function StandingsTableSkeleton({
  label,
  rows = 18,
  standalone = true,
}) {
  return (
    <div
      className="competition-skeleton-table"
      data-skeleton-part="table"
      {...(standalone
        ? { role: "status", "aria-busy": "true", "data-page-loading": "" }
        : {})}
    >
      {standalone && label && <span className="sr-only">{label}</span>}
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="competition-skeleton-row"
          data-skeleton-part="row"
          aria-hidden={standalone ? "true" : undefined}
        >
          {line("14px")}
          <span className="skeleton-line competition-skeleton-crest" />
          {line(NAME_WIDTHS[i % NAME_WIDTHS.length])}
          {line("28px")}
        </div>
      ))}
    </div>
  );
}

/** Side-column loading shell holding the highlights slot above LeagueRoundCards while fixtures load. */
export function CompetitionHighlightsSkeleton({ standalone = true } = {}) {
  const Tag = standalone ? "aside" : "div";
  return (
    <Tag
      className="competition-skeleton-side"
      aria-hidden={standalone ? "true" : undefined}
      data-highlights-loading={standalone ? "" : undefined}
    >
      {[5, 7].map((rows, i) => (
        <div
          key={i}
          className="competition-skeleton-card"
          data-skeleton-part="card"
        >
          {line("44%", "1.1em")}
          {Array.from({ length: rows }, (_, j) => (
            <React.Fragment key={j}>
              {line(`${86 - (j % 3) * 12}%`)}
            </React.Fragment>
          ))}
        </div>
      ))}
    </Tag>
  );
}

/**
 * The competition page while it loads, in its shape since § 82 (piste B) and § 84: the logo and the name at the left,
 * the bar Saison · Compétition · Archives at the right, the views in a pill, the table on a 22 px card of the veil and
 * the two cards beside it. `detail`: the page's own title is already shown, the skeleton starts at the views.
 * Light on purpose: the site shell shows it before the page's code and data arrive.
 */
export default function CompetitionSkeleton({ label, detail = false }) {
  const { t } = useI18n();
  const text = label ?? t("skeleton.competition");
  return (
    <div
      className="competition-skeleton"
      role="status"
      aria-busy="true"
      data-page-loading=""
    >
      <span className="sr-only">{text}</span>
      {!detail && (
        <div className="competition-skeleton-heading" aria-hidden="true">
          <div
            className="competition-skeleton-title"
            data-skeleton-part="title"
          >
            <span
              className="skeleton-line competition-skeleton-logo"
              data-skeleton-part="logo"
            />
            {line("min(170px, 44vw)", "1.6em")}
          </div>
          <span
            className="skeleton-line skeleton-pill competition-skeleton-bar"
            data-skeleton-part="bar"
          />
        </div>
      )}
      <span
        className="skeleton-line skeleton-pill competition-skeleton-views"
        data-skeleton-part="views"
        aria-hidden="true"
      />
      <div className="competition-skeleton-body" aria-hidden="true">
        <StandingsTableSkeleton rows={20} standalone={false} />
        <CompetitionHighlightsSkeleton standalone={false} />
      </div>
    </div>
  );
}
