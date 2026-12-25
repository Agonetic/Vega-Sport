"use client";
/* The players' board of « Compositions »: every player who came on in one table, sorted by grade, sortable by any
 * column, filtered by team and by a search on the name; every player opens his performance of the match. */
import React, { useMemo, useState } from "react";
import { Empty, Media, Segments, Skeleton } from "./UI.jsx";
import { Hint } from "./Hint.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useFantasySquads from "../hooks/useFantasySquads.js";
import { FantasyBadges } from "./FantasyBadge.jsx";
import useMatchSection from "../hooks/useMatchSection.js";
import useMatchPlayerStats from "../hooks/useMatchPlayerStats.js";
import { useMatchGrades } from "../services/match-grades.js";
import { boardRows, sortRows, BOARD_COLUMNS } from "../services/match-tabs.js";
import { explain } from "../services/glossary.js";
import { normalizeText, number } from "../services/format.js";
import Icon from "./Icon.jsx";
import { GRADE_HIGH, matchGrade10 } from "../services/grades.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useGlossary } from "../i18n/glossary-client.js";
import { localizeMatchStatLabel } from "../i18n/details-client.js";
import s from "./MatchTabs.module.css";
import o from "./MatchPlayerOpen.module.css";

const tone = (grade) =>
  grade == null
    ? ""
    : grade >= GRADE_HIGH
      ? s.gradeHigh
      : grade < 45
        ? s.gradeLow
        : "";

function Cell({ row, column, best }) {
  const { t } = useI18n();
  const value = row[column.key];
  const text =
    value == null ? (
      <small className={s.muted}>{t("metrics.missing")}</small>
    ) : column.key === "grade" ? (
      <span className={`${s.grade} ${tone(row.displayGrade)}`}>
        {number(matchGrade10(row.displayGrade), 1)}
      </span>
    ) : (
      <>
        {number(value, column.digits || 0)}
        {column.total && row[column.total] != null && (
          <small className={s.muted}> / {number(row[column.total])}</small>
        )}
        {column.extra && row[column.extra] != null && (
          <small className={s.muted}> ({number(row[column.extra])})</small>
        )}
      </>
    );
  return (
    <td
      className={
        best && value != null && value === best && column.key !== "minutes"
          ? s.best
          : undefined
      }
    >
      {text}
    </td>
  );
}

export default function MatchPlayersBoard({ match }) {
  const f = useFootballData();
  const fantasy = useFantasySquads();
  const { t, td, lang } = useI18n();
  const glossary = useGlossary(lang);
  const players = useMatchPlayerStats(match);
  const events = useMatchSection(match, "events");
  const grades = useMatchGrades(match.id);
  const [team, setTeam] = useState("all");
  const [sort, setSort] = useState({ key: "grade", direction: "desc" });
  const [search, setSearch] = useState("");
  const rows = useMemo(
    () => boardRows(players.data, events.data?.events, grades),
    [players.data, events.data, grades],
  );
  if (players.loading && !players.data)
    return <Skeleton label={t("players.loadingPlayers")} lines={5} />;
  if (!rows.length) return <Empty>{td("match.noPerformanceCollected")}</Empty>;
  const teamName = (id) =>
    id === match.home.id
      ? match.home.name
      : id === match.away.id
        ? match.away.name
        : "";
  const shown = sortRows(
    rows.filter((r) => team === "all" || r.teamId === team),
    sort,
  );
  const query = normalizeText(search.trim()).toLowerCase();
  const found = query
    ? shown.filter((r) =>
        normalizeText(r.name || "")
          .toLowerCase()
          .includes(query),
      )
    : shown;
  const best = Object.fromEntries(
    BOARD_COLUMNS.map((c) => [
      c.key,
      Math.max(...rows.map((r) => r[c.key] ?? -Infinity)),
    ]),
  );
  const open = (row) => row.id && f.setPlayer(`${match.id}:${row.id}`);
  return (
    <div className={s.stack}>
      <section className={`card ${s.panel}`}>
        <div className={s.toolbar}>
          <Segments
            label={t("report.teamCol")}
            value={team}
            onChange={setTeam}
            items={[
              ["all", td("match.bothTeams")],
              [match.home.id, match.home.name],
              [match.away.id, match.away.name],
            ]}
          />
          <label className={s.search}>
            <Icon name="search" />
            <input
              type="search"
              aria-label={td("match.searchPlayer")}
              placeholder={td("match.searchPlayer")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="table-scroll">
          <table className={`data-table ${s.board}`}>
            <thead>
              <tr>
                <th scope="col">{t("home.colPlayer")}</th>
                {BOARD_COLUMNS.map((c) => {
                  const colLabel = localizeMatchStatLabel(c.label, t, td);
                  const colHint =
                    explain(c.label, glossary) ||
                    localizeMatchStatLabel(c.hint, t, td);
                  return (
                    <th
                      scope="col"
                      key={c.key}
                      aria-sort={
                        sort.key === c.key
                          ? sort.direction === "desc"
                            ? "descending"
                            : "ascending"
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        className={`${s.sortButton} ${sort.key === c.key ? s.sorted : ""}`}
                        onClick={() =>
                          setSort((current) => ({
                            key: c.key,
                            direction:
                              current.key === c.key &&
                              current.direction === "desc"
                                ? "asc"
                                : "desc",
                          }))
                        }
                      >
                        {colLabel}
                        {sort.key === c.key
                          ? sort.direction === "desc"
                            ? " ↓"
                            : " ↑"
                          : ""}
                      </button>
                      <Hint text={colHint} label={colLabel} />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {found.map((row) => (
                <tr
                  key={row.id || row.name}
                  className={s.clickable}
                  onClick={() => open(row)}
                >
                  <th scope="row">
                    <span className={s.playerCell}>
                      <i
                        className={s.teamBar}
                        style={{
                          background:
                            row.teamId === match.home.id
                              ? "var(--home)"
                              : "var(--away)",
                        }}
                      />
                      <Media
                        name={row.name}
                        url={row.imageUrl}
                        className={`player-avatar ${s.subAvatar}`}
                      />
                      <span>
                        {row.id ? (
                          <button
                            type="button"
                            className={`${o.open} ${o.name}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              open(row);
                            }}
                          >
                            {row.name}
                          </button>
                        ) : (
                          row.name
                        )}
                        <FantasyBadges
                          badges={fantasy.badgesForPlayer(row.id)}
                        />
                        <small className={s.muted}>
                          {row.keeper ? t("positions.G") : teamName(row.teamId)}
                          {row.on && <span className={s.on}> ▲ {row.on}′</span>}
                          {row.off && (
                            <span className={s.off}> ▼ {row.off}′</span>
                          )}
                        </small>
                      </span>
                    </span>
                  </th>
                  {BOARD_COLUMNS.map((c) => (
                    <Cell key={c.key} row={row} column={c} best={best[c.key]} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!found.length && (
          <Empty>{td("match.noPlayerQuery", { query: search.trim() })}</Empty>
        )}
      </section>
    </div>
  );
}
