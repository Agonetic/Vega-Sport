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

/** Match highlights reserve their column while the calendar loads. */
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

/** Full-width league table. With detail the page already shows the heading. */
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
      <div aria-hidden="true">
        <StandingsTableSkeleton rows={20} standalone={false} />
      </div>
    </div>
  );
}
