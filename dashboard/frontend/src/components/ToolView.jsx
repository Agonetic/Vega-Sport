"use client";
// The frame of an analysis tool: its question, then the tool once its texts are there.
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useTools } from "../i18n/tools.js";
import { Analysis } from "./analysis-kit.jsx";
import { Skeleton } from "./UI.jsx";

/** What a tool shows when its reads failed: the button asks for them again, in place (CN-5). */
export function ToolFailed({ onRetry }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="chart-empty tool-failed">
      <span>{t("errors.loadFailed")}</span>
      <button
        type="button"
        className="button button-secondary"
        onClick={onRetry}
      >
        {t("errors.retry")}
      </button>
    </div>
  );
}

/** A file of its own, not text in the JavaScript: every page that holds a tool would carry it. */
export const ToolStyles = () => (
  <link
    rel="stylesheet"
    href="/styles/analysis-tools.css"
    precedence="match-summary"
  />
);

export default function ToolView({ name, nav, children }) {
  const { t } = useI18n();
  const { tl, ready, failed, retry } = useTools();
  return (
    <Analysis data-tool={name}>
      <ToolStyles />
      {nav}
      {ready ? (
        <>
          <h2 className="tool-ask">{tl(`ask.${name}`)}</h2>
          {children}
        </>
      ) : failed ? (
        <ToolFailed onRetry={retry} />
      ) : (
        <Skeleton label={t("ui.loading")} lines={10} />
      )}
    </Analysis>
  );
}
