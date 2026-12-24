"use client";
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";

const line = (width, height) => (
  <span
    className="skeleton-line"
    aria-hidden="true"
    style={{ width, height }}
  />
);
const NAME_WIDTHS = ["46%", "38%", "52%", "34%", "44%", "40%", "50%", "36%"];

/** Reserve space for the filters and ranking while their data arrives. */
export default function RankingSkeleton({ kind = "ballon", label }) {
  const { t } = useI18n();
  const text = label ?? t("skeleton.ranking");
  const ballon = kind === "ballon";
  return (
    <div
      className={`ranking-skeleton ranking-skeleton--${kind}`}
      role="status"
      aria-busy="true"
      data-page-loading=""
    >
      <span className="sr-only">{text}</span>
      <div className="ranking-skeleton-heading" aria-hidden="true">
        <span
          className={`skeleton-line skeleton-pill ranking-skeleton-bar${ballon ? "" : " is-wide"}`}
          data-skeleton-part="bar"
        />
      </div>
      {!ballon && (
        <span
          className="skeleton-line skeleton-pill ranking-skeleton-views"
          data-skeleton-part="views"
          aria-hidden="true"
        />
      )}
      <div
        className={ballon ? "ranking-skeleton-une" : "ranking-skeleton-top3"}
        aria-hidden="true"
      >
        {[1, 2, 3].map((rank) => (
          <div
            key={rank}
            className={`ranking-skeleton-card ranking-skeleton-place-${rank}`}
            data-skeleton-part="card"
          >
            <span className="skeleton-line ranking-skeleton-avatar" />
            <div className="ranking-skeleton-lines">
              {line(rank === 1 && ballon ? "34%" : "56%")}
              {line(
                rank === 1 && ballon ? "62%" : "40%",
                rank === 1 && ballon ? "2em" : undefined,
              )}
              {rank === 1 && ballon && (
                <span className="skeleton-line skeleton-pill ranking-skeleton-score" />
              )}
            </div>
          </div>
        ))}
      </div>
      <div
        className="ranking-skeleton-board"
        data-skeleton-part="card"
        aria-hidden="true"
      >
        {Array.from({ length: 12 }, (_, i) => (
          <div
            key={i}
            className="ranking-skeleton-row"
            data-skeleton-part="row"
          >
            {line("20px")}
            <span className="skeleton-line ranking-skeleton-dot" />
            {line(NAME_WIDTHS[i % NAME_WIDTHS.length])}
            <span className="skeleton-line skeleton-pill ranking-skeleton-pill" />
          </div>
        ))}
      </div>
    </div>
  );
}
