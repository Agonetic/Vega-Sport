"use client";
import React, { useId } from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import {
  ACTION_MIN_MINUTES,
  actionRows,
  usePlayerActions,
} from "../services/player-actions.js";
import { PercentileBadge } from "./PlayerScoutCharts.jsx";
import { Hint } from "./Hint.jsx";
import { Missing } from "./UI.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import { localizePositionBucket } from "../i18n/domain.js";
import { formatLocalizedNumber } from "../i18n/formatters.js";
import s from "./PlayerScout.module.css";

/** The source's action values of the player's league season, among the players of his role there. */
export default function PlayerActionValues({ id }) {
  const f = useFootballData();
  const { t, td, lang, locale } = useI18n();
  const heading = useId();
  const read = usePlayerActions(f.season, id);
  const table = actionRows(read.value);
  if (!table) return <Missing read={read} title={td("player.actions.title")} />;
  const scale = Math.max(
    0.001,
    ...table.rows.flatMap((row) =>
      row.parts ? Object.values(row.parts).map(Math.abs) : [],
    ),
  );
  const signed = (value) =>
    formatLocalizedNumber(value, 2, locale, { signed: true });
  const posText = table.position
    ? ` (${localizePositionBucket(table.position, t).toLowerCase()})`
    : "";
  const cohort = td(pluralKey("player.actions.cohort", table.peers), {
    count: formatLocalizedNumber(table.peers, 0, locale),
    pos: posText,
  });
  return (
    <section
      className={s.panel + " ps-action-models"}
      aria-labelledby={heading}
    >
      <div className={s.panelTitle}>
        <h3 id={heading}>
          {td("player.actions.title")}
          {table.minutes != null &&
            " · " + formatLocalizedNumber(table.minutes, 0, locale) + " min"}
        </h3>
        <p>
          {td("player.actions.sub", {
            comp: table.competition
              ? td("player.actions.inComp", { comp: table.competition })
              : "",
            cohort,
            min: ACTION_MIN_MINUTES,
          })}
        </p>
      </div>
      <div className={s.distRows}>
        {table.rows.map((row) => {
          const rowLabel =
            row.key === "pv"
              ? td("player.actions.pvLabel")
              : row.key === "xt"
                ? td("player.actions.xtLabel")
                : row.label;
          const rowHint =
            row.key === "pv"
              ? td("player.actions.pvHint")
              : row.key === "xt"
                ? td("player.actions.xtHint")
                : lang === "en"
                  ? "How his actions change the chances of scoring and conceding"
                  : row.hint;
          return (
            <div className={s.distRow} key={row.key}>
              <div className={s.distLabel}>
                <strong>
                  {rowLabel}
                  {row.parts && <Hint text={rowHint} label={rowLabel} />}
                </strong>
                <small>
                  {row.rank
                    ? td("player.overview.rankOf", {
                        rank: formatOrdinal(row.rank, lang),
                        total: table.peers,
                      })
                    : null}
                </small>
              </div>
              <div
                className={s.note}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {row.parts
                  ? [row.parts.offensive, row.parts.defensive].map(
                      (value, index) => (
                        <div
                          key={index}
                          style={{
                            display: "grid",
                            alignItems: "center",
                            gridTemplateColumns: "108px 1fr 54px",
                            gap: 6,
                            paddingBlock: 3,
                          }}
                        >
                          {index
                            ? td("match.stat.vaepDef")
                            : td("match.stat.vaepOff")}
                          <span
                            style={{
                              position: "relative",
                              background: "var(--ps-tint)",
                              height: 5,
                            }}
                          >
                            <i
                              style={{
                                position: "absolute",
                                left: "50%",
                                height: 11,
                                top: -3,
                                borderLeft: "1px solid var(--muted)",
                              }}
                            />
                            <i
                              style={{
                                position: "absolute",
                                height: 5,
                                left:
                                  50 + (50 * Math.min(0, value)) / scale + "%",
                                width: (50 * Math.abs(value)) / scale + "%",
                                background:
                                  value < 0
                                    ? "var(--ps-gold)"
                                    : "var(--ps-blue)",
                              }}
                            />
                          </span>
                          <b
                            style={{ textAlign: "right", color: "var(--ink)" }}
                          >
                            {signed(value)}
                          </b>
                        </div>
                      ),
                    )
                  : rowHint}
              </div>
              <span className={s.distValue}>{signed(row.value)}</span>
              {row.percentile != null ? (
                <PercentileBadge value={row.percentile} />
              ) : (
                <span />
              )}
            </div>
          );
        })}
      </div>
      <div className={s.panelBody}>
        <p className={s.note}>
          {td("player.actions.note", {
            unplaced: table.placed ? "" : td("player.actions.unplaced"),
          })}
        </p>
      </div>
    </section>
  );
}
