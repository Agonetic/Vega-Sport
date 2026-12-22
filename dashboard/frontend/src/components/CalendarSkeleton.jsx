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

/** Fixture groups while the selected day loads. */
export function CalendarBodySkeleton({ label }) {
  const { t } = useI18n();
  const text = label ?? t("skeleton.matches");
  return (
    <div
      className="calendar-skeleton calendar-skeleton-body"
      role="status"
      aria-busy="true"
      data-page-loading=""
    >
      <span className="sr-only">{text}</span>
      <div className="calendar-skeleton-card" aria-hidden="true">
        {[0, 1].map((group) => (
          <div className="calendar-skeleton-group" key={group}>
            <div className="calendar-skeleton-grouphead">
              <span className="skeleton-line calendar-skeleton-logo" />
              {line(group ? "96px" : "140px", "0.8em")}
            </div>
            {Array.from({ length: group ? 2 : 3 }, (_, i) => (
              <div className="calendar-skeleton-row" key={i}>
                {line(
                  `${[52, 44, 58][i % 3]}%`,
                  "0.8em",
                  "calendar-skeleton-home",
                )}
                <span className="skeleton-line skeleton-pill calendar-skeleton-mid" />
                {line(
                  `${[46, 56, 40][i % 3]}%`,
                  "0.8em",
                  "calendar-skeleton-away",
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One toolbar followed by the same groups used when changing dates. */
export default function CalendarSkeleton({ label }) {
  const { t } = useI18n();
  const text = label ?? t("skeleton.calendar");
  return (
    <div
      className="calendar-skeleton"
      role="status"
      aria-busy="true"
      data-page-loading=""
    >
      <span className="sr-only">{text}</span>
      <div className="calendar-skeleton-head" aria-hidden="true">
        {line("min(100%, 290px)", "32px", "skeleton-pill")}
        {line("min(100%, 500px)", "32px", "skeleton-pill")}
        {line("min(100%, 88px)", "32px", "skeleton-pill")}
      </div>
      <CalendarBodySkeleton label="" />
    </div>
  );
}
