"use client";
import React, { useState } from "react";
import { Media, Modal, Segments } from "./UI.jsx";
import { shotLabel, shotMinute, shotValue } from "./HomeCommon.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";

export default function ShotLog({
  match,
  timeline,
  rows,
  selected,
  onPick,
  onClose,
}) {
  const { t } = useI18n();
  const [scope, setScope] = useState("all");
  const filtered = rows.filter(
    (shot) =>
      scope === "all" || (scope === "goals" ? shot.goal : shot.side === scope),
  );
  const { home, away } = match;
  const scopeOptions = [
    ["all", t("ui.allMasculine") + " · " + rows.length],
    ["goals", t("home.goals")],
    ["home", home.name],
    ["away", away.name],
  ];
  return (
    <>
      <style href="vega-overview-shot-log" precedence="overview">
        {styles}
      </style>

      <Modal
        title={t("home.shotLog")}
        className="home-shot-log"
        onClose={onClose}
      >
        <div className="home-log-tools">
          <div className="home-log-score">
            <strong>
              <Media
                name={home.name}
                url={home.imageUrl}
                kind="club"
                size={30}
              />
              {home.name}
            </strong>
            <b>
              {home.score}–{away.score}
            </b>
            <strong>
              <Media
                name={away.name}
                url={away.imageUrl}
                kind="club"
                size={30}
              />
              {away.name}
            </strong>
          </div>
          <div className="home-log-totals">
            {timeline.events.length > 0 && (
              <>
                <b>{number(timeline.total.home, 2)}</b>
                <span>{t("home.cumXg")}</span>
                <b>{number(timeline.total.away, 2)}</b>
              </>
            )}
          </div>
          <Segments
            label={t("home.statShots")}
            value={scope}
            onChange={setScope}
            items={scopeOptions.filter(
              ([k]) =>
                k === "all" ||
                rows.some((shot) =>
                  k === "goals" ? shot.goal : k === shot.side,
                ),
            )}
          />
        </div>
        <div className="home-log-grid home-log-head">
          <span>{t("home.shotByMinute")}</span>
          <span>{t("home.shotResult")}</span>
          <span>{t("home.shotScore")}</span>
          <span>xG</span>
        </div>
        <div className="home-log-scroll" key={scope}>
          {filtered.map((shot) => (
            <button
              type="button"
              className="home-log-grid"
              key={shot.id}
              data-shot={shot.id}
              data-goal={shot.goal || undefined}
              aria-label={shotLabel(shot)}
              aria-pressed={shot.id === selected}
              onClick={() => onPick(shot)}
            >
              <span>
                <b>{shotMinute(shot)}</b>
                <Media
                  name={match[shot.side].name}
                  url={match[shot.side].imageUrl}
                  kind="club"
                  size={18}
                />
                {shot.player || "—"}
              </span>
              <span>{shot.outcome}</span>
              <span>{shot.score || "—"}</span>
              <span>{shotValue(shot)}</span>
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}

// The dialog and its layout load together on the first request for the full log.
const styles = /* CSS */ `
.home-shot-log .home-log-totals:empty {
  display: none;
}
dialog.modal.home-shot-log[open] {
  display: flex;
  flex-direction: column;
  position: fixed;
  inset: 0 0 0 auto;
  margin: 0;
  height: 100dvh;
  max-height: 100dvh;
  width: min(580px, 100vw);
  max-width: 100vw;
  border-radius: 0;
  border: 0;
  border-left: 1px solid var(--border);
  padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  background: var(--bg);
}
.home-shot-log .modal-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 16px 20px 0;
  overflow: hidden;
}
.home-shot-log .modal-header {
  padding: 14px 20px;
}
.home-shot-log .modal-header h2 {
  font-size: 17px;
}
.home-shot-log .home-log-score,
.home-shot-log .home-log-totals {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content minmax(0, 1fr);
  align-items: center;
  gap: 12px;
}
.home-shot-log .home-log-score {
  border-radius: 10px;
  background: var(--veil);
  padding: 17px 15px;
  line-height: 1.3;
}
.home-shot-log .home-log-score strong {
  display: flex;
  align-items: center;
  gap: 10px;
  overflow-wrap: anywhere;
  min-width: 0;
  font-weight: 600;
}
.home-shot-log .home-log-score strong:last-child {
  flex-direction: row-reverse;
  text-align: right;
}
.home-shot-log .home-log-score .crest {
  flex-shrink: 0;
}
.home-shot-log .home-log-score b {
  font-size: 22px;
  letter-spacing: -0.04em;
}
.home-shot-log .home-log-totals {
  padding: 13px 10px;
  color: var(--muted);
}
.home-shot-log .home-log-totals b {
  color: var(--ink-strong);
}
.home-shot-log .home-log-totals b:last-child {
  text-align: right;
}
.home-shot-log .home-log-tools {
  flex-shrink: 0;
  min-width: 0;
}
.home-shot-log .home-log-tools .segmented-control {
  display: flex;
  flex-wrap: wrap;
  width: 100%;
  gap: 3px;
  border-radius: 12px;
  padding: 4px;
}
.home-shot-log .segmented-control button {
  font-size: var(--text-sm);
  padding: 6px 8px;
  flex: auto;
  white-space: normal;
  overflow-wrap: anywhere;
  min-width: 0;
  line-height: 1.25;
}
.home-shot-log .home-log-scroll {
  overflow: auto;
  overscroll-behavior: contain;
  min-height: 0;
  padding-bottom: 14px;
  scrollbar-width: thin;
}
.home-shot-log .home-log-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 22% 12% 11%;
  align-items: center;
  gap: 5px;
  width: 100%;
  text-align: right;
  padding: 0 9px;
  border-bottom: 1px solid var(--border);
}
.home-shot-log .home-log-head {
  color: var(--muted);
  font-size: var(--text-xs);
  min-height: 39px;
  margin-top: 8px;
  line-height: 1.2;
}
.home-shot-log .home-log-grid span:first-child {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 9px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.home-shot-log .home-log-grid span:first-child b {
  min-width: 32px;
  color: var(--muted);
  font-weight: 500;
}
.home-shot-log .home-log-grid span:nth-child(2) {
  text-align: left;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.home-shot-log .home-log-grid span:nth-child(3) {
  text-align: center;
}
.home-shot-log button.home-log-grid {
  min-height: 43px;
  padding-block: 7px;
  line-height: 1.35;
  cursor: pointer;
}
.home-shot-log button.home-log-grid[data-goal] span:nth-child(2) {
  color: var(--home-win);
  font-weight: 650;
}
.home-shot-log .home-log-grid[aria-pressed="true"] {
  background: var(--veil);
  box-shadow: inset 2px 0 var(--accent);
}
.home-shot-log button.home-log-grid:hover {
  background: var(--surface-hover);
}
.home-shot-log button.home-log-grid:focus-visible {
  outline-offset: -2px;
}
@media (max-width: 640px) {
  .home-shot-log .home-log-tools .segmented-control button {
    font-size: var(--text-xs);
  }
  .home-shot-log .modal-header {
    padding: 10px 14px;
  }
  .home-shot-log .modal-body {
    padding: 12px 12px 0;
  }
  .home-shot-log .home-log-score strong,
  .home-shot-log .home-log-score strong:last-child {
    flex-direction: column;
    gap: 6px;
    text-align: center;
  }
  .home-shot-log .home-log-score {
    padding: 10px 5px;
  }
  .home-shot-log .home-log-grid {
    grid-template-columns: minmax(0, 1fr) 21% 13% 13%;
    font-size: var(--text-xs);
    padding-inline: 3px;
    gap: 3px;
  }
  .home-shot-log .home-log-grid span:first-child {
    gap: 4px;
  }
  .home-shot-log .home-log-grid span:first-child b {
    min-width: 25px;
  }
}
`;
