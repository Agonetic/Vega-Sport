"use client";
// The frame of an analysis tool: its question, then the tool once its texts are there.
import React from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useTools } from "../i18n/tools.js";
import { Analysis } from "./analysis-kit.jsx";
import { Skeleton } from "./UI.jsx";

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
  const { tl, ready } = useTools();
  return (
    <Analysis data-tool={name}>
      <ToolStyles />
      {nav}
      {ready ? (
        <>
          <h2 className="tool-ask">{tl(`ask.${name}`)}</h2>
          {children}
        </>
      ) : (
        <Skeleton label={t("ui.loading")} lines={10} />
      )}
    </Analysis>
  );
}
