"use client";
import React, { lazy, Suspense, useState, useMemo, useRef } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useFootball } from "../hooks/FootballContext.jsx";
import useCompactRead from "../hooks/useCompactRead.js";
import { useResearch } from "../hooks/ResearchContext.jsx";
import useFantasySquads from "../hooks/useFantasySquads.js";
import { FantasyBadges } from "./FantasyBadge.jsx";
import PageFeedback from "./PageFeedback.jsx";
import {
  DEFAULT_COLUMNS,
  playerSelection,
  comparisonKey,
  DEFAULT_SAMPLE,
} from "../services/research-storage.js";
import { SCOUT_METRICS, profileValue } from "../services/scouting.js";
import {
  compareStats,
  PAGE_SIZE,
  pairedFinishing,
  reportLeague,
  positionReport,
  REPORT_MINUTES,
} from "../services/directory-report.js";
import { number } from "../services/format.js";
import { aggregateSeasonPlayers } from "../services/season-player.js";
import { Empty, Media, Pager, Segments, Skeleton } from "./UI.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import Icon from "./Icon.jsx";
import SelectPill from "./SelectPill.jsx";
import { FORM_FILTERS, formFilter } from "../services/player-form.js";
import { POSITIONS, EMPTY_ADVANCED } from "../services/advanced-filters.js";
import {
  compactGeneration,
  playerReadParams,
  cohortGroupParams,
} from "../services/compact-reads.js";
import {
  MINUTE_THRESHOLDS,
  PLAYER_RANKINGS,
} from "../services/player-leaderboard.js";
import {
  BookmarkButton,
  MetricInfo,
  MetricPicker,
  SavedViews,
} from "./ResearchUI.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeMetricLabel, localizePositionBucket } from "../i18n/domain.js";
import { useResource } from "../services/resources.js";

const PlayerFormTrends = lazy(() => import("./PlayerFormTrends.jsx"));
const PlayerComparison = lazy(() => import("./PlayerComparison.jsx"));
const reportKeys = [
  "goals",
  "xg",
  "finishingDelta",
  "assists",
  "xa",
  "grade",
  "score",
];
const missing = "—";
const fmt = (n, d = 0) => (Number.isFinite(n) ? number(n, d) : missing);
const signed = (n) =>
  Number.isFinite(n) ? (n > 0 ? "+" : "") + number(n, 2) : missing;
const metric = (key, t) =>
  ({
    name: t("directory.player"),
    minutes: t("players.colAvgMin"),
    score: t("players.colVegaScore"),
    grade: t("directory.grade"),
    matches: t("ranking.matches"),
    finishingDelta: t("players.colFinishingDelta"),
  })[key] || localizeMetricLabel(key, t, SCOUT_METRICS[key]?.label || key);
function stat(key, n, mode) {
  if (!Number.isFinite(n)) return missing;
  if (key === "finishingDelta") return signed(n);
  if (key === "score" || key === "matches") return fmt(n);
  if (key === "grade" || key === "minutes") return fmt(n, 1);
  return (
    fmt(n, SCOUT_METRICS[key]?.decimals ?? (mode === "total" ? 0 : 2)) +
    (SCOUT_METRICS[key]?.unit || "")
  );
}
function setParam(key, value) {
  const u = new URL(location.href);
  if (value) u.searchParams.set(key, value);
  else u.searchParams.delete(key);
  history.replaceState(null, "", u);
}
function Group({ title, children }) {
  return (
    <div className="pd-heading">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
function Names({ row, teams, small }) {
  const id = row.profile.teamIds[0] || row.profile.identity?.teamId;
  const club = teams.find((t) => t.id === id);
  return (
    <span className="pd-club" title={row.team}>
      {!small && club && (
        <Media name={club.name} url={club.imageUrl} kind="club" size={16} />
      )}
      <span>{clubLabel(row.team)}</span>
    </span>
  );
}
function Gap({ pair, max }) {
  const { t } = useI18n();
  if (!pair) return missing;
  const x = (v) => 5 + (108 * v) / max,
    a = x(pair.xg),
    b = x(pair.goals);
  return (
    <svg
      className="pd-gap"
      viewBox="0 0 118 18"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={
        t("metrics.goals") +
        " " +
        fmt(pair.goals, 2) +
        " · xG " +
        fmt(pair.xg, 2)
      }
      data-sign={Math.sign(pair.gap)}
    >
      <line x1="5" x2="113" y1="9" y2="9" stroke="var(--pd-line)" />
      <line x1={a} x2={b} y1="9" y2="9" stroke="currentColor" />
      <circle cx={a} cy={9} r="3" stroke="var(--pd-blue)" fill="var(--bg)" />
      <circle cx={b} cy={9} r="2.4" fill="currentColor" />
    </svg>
  );
}
function DirectoryTable({
  rows,
  sort,
  onSort,
  focus,
  pick,
  mode,
  columns,
  leaders = false,
  teams,
  selected,
}) {
  const { t } = useI18n(),
    f = useFootball(),
    fantasy = useFantasySquads();
  const pairs = rows.map((r) => pairedFinishing(r.profile, mode));
  const max = Math.max(
    0.01,
    ...pairs.flatMap((p) => (p ? [p.goals, p.xg] : [])),
  );
  const fixed = leaders ? ["club", "matches"] : ["club", "role", "time"];
  const fields = [
    "name",
    ...fixed,
    ...columns.flatMap((k) => (k === "finishingDelta" ? ["chart", k] : [k])),
  ];
  const short = {
    goals: t("metrics.goals"),
    assists: t("directory.assists"),
    xg: "xG",
    xa: "xA",
    score: "Vega",
    finishingDelta: "Δ",
    time: "Min",
    club: t("home.club"),
    matches: t("ranking.matches"),
    role: t("directory.role"),
    chart: t("directory.finishing"),
  };
  const phone = leaders
    ? ["goals", "xg", "finishingDelta"]
    : [
        ...new Set(
          [
            sort.key,
            ...columns.filter((k) => k !== "finishingDelta"),
            ...columns,
          ].filter((k) => k !== "name"),
        ),
      ].slice(0, 4);
  return (
    <div className="pd-scroll">
      <table
        className={leaders ? "pd-table pd-leaders" : "pd-table pd-roster"}
        aria-label={
          leaders ? t("directory.finishing") : t("players.performancesTab")
        }
      >
        <thead>
          <tr>
            {fields.map((k) => {
              const canSort = !leaders && k !== "chart" && !fixed.includes(k),
                active = sort?.key === k;
              const label =
                k === "time"
                  ? t("directory.minutes")
                  : fixed.includes(k) || k === "chart"
                    ? short[k]
                    : metric(k, t);
              return (
                <th
                  scope="col"
                  key={k}
                  data-field={k}
                  data-phone={phone.includes(k)}
                  aria-sort={
                    active
                      ? sort.direction === "desc"
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                  title={label}
                >
                  {canSort ? (
                    <button
                      type="button"
                      aria-label={label}
                      onClick={() =>
                        onSort({
                          key: k,
                          direction: active
                            ? sort.direction === "desc"
                              ? "asc"
                              : "desc"
                            : k === "name"
                              ? "asc"
                              : "desc",
                        })
                      }
                    >
                      {short[k] || label}
                      {active ? (sort.direction === "desc" ? " ↓" : " ↑") : ""}
                    </button>
                  ) : (
                    short[k] || label
                  )}
                  {!reportKeys.includes(k) && SCOUT_METRICS[k] && (
                    <MetricInfo metric={k} />
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const pair = pairs[i],
              p = row.profile,
              id = row.playerId;
            const person = (
              <>
                <Media
                  kind="player"
                  name={row.name}
                  url={row.imageUrl}
                  size={28}
                />
                <span>
                  <b title={row.name}>{row.name}</b>
                  <FantasyBadges badges={fantasy.badgesForPlayer(id)} />
                  <small>
                    <Names row={row} teams={teams} small />
                  </small>
                </span>
              </>
            );
            return (
              <tr
                key={id}
                data-player-id={id}
                data-selected={id === selected}
                onClick={pick ? () => pick(id) : undefined}
              >
                <td data-field="name">
                  {pick ? (
                    <button
                      ref={id === selected ? focus : null}
                      type="button"
                      className="pd-person"
                      aria-pressed={id === selected}
                    >
                      {person}
                    </button>
                  ) : (
                    <Link
                      className="pd-person"
                      prefetch={false}
                      href={f.href("/joueurs/", {
                        id,
                        q: "",
                        league: "",
                        leagues: "",
                        focus: "all",
                      })}
                    >
                      {person}
                    </Link>
                  )}
                </td>
                {fields.slice(1).map((k) => {
                  const observed =
                    k === "grade"
                      ? p.gradeCount
                      : k === "chart" || k === "finishingDelta"
                        ? pair?.count
                        : (p.stats[k]?.count ?? p.ratios?.[k]?.count);
                  const role = localizePositionBucket(row.position, t);
                  return (
                    <td
                      key={k}
                      data-field={k}
                      data-phone={phone.includes(k)}
                      data-sign={
                        k === "finishingDelta" && pair
                          ? Math.sign(pair.gap)
                          : undefined
                      }
                      title={
                        k === "role"
                          ? role
                          : observed != null
                            ? t("players.matchesRecorded", {
                                observed,
                                total: p.matches,
                              })
                            : undefined
                      }
                    >
                      {k === "club" ? (
                        <Names row={row} teams={teams} />
                      ) : k === "role" ? (
                        role
                      ) : k === "time" ? (
                        fmt(p.minutes)
                      ) : k === "chart" ? (
                        <Gap pair={pair} max={max} />
                      ) : k === "finishingDelta" ? (
                        signed(pair?.gap)
                      ) : (
                        stat(k, row[k], mode)
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
function Rates({ mode, onMode }) {
  const { t } = useI18n();
  return (
    <Segments
      label={t("players.basisAria")}
      value={mode}
      onChange={onMode}
      items={[
        ["total", t("players.basisTotal")],
        ["perMatch", t("players.basisPerMatch")],
        ["per90", t("directory.per90")],
      ]}
    />
  );
}
function Report({ row, sort, mode, summaryRows, detail, back }) {
  const { t } = useI18n(),
    f = useFootball(),
    r = useResearch(),
    p = row.profile;
  const id = reportLeague(p.leagueIds || []),
    group = p.role?.group;
  const league =
    f.allCompetitions?.find((c) => c.id === id)?.name ||
    p.leagues?.[p.leagueIds?.indexOf(id)] ||
    row.league;
  const query = {
    ...playerReadParams(f, {
      cohort: true,
      limit: 100,
      minTotalMinutes: REPORT_MINUTES,
    }),
    ...cohortGroupParams(f.manifest, group),
    leagues: id,
  };
  const cohort = useCompactRead("players", query, {
    enabled: !!(id && group && f.compactMode),
    allPages: true,
    parallelPages: true,
    refreshManifest: f.refreshManifest,
    clock: compactGeneration(f.manifest),
  });
  const peers = useMemo(
    () =>
      f.compactMode
        ? cohort.value?.data.players.map((x) => x.profile) || []
        : aggregateSeasonPlayers(
            summaryRows.filter((item) => item.leagueId === id),
          ),
    [cohort.value, summaryRows, id, f.compactMode],
  );
  const info = useMemo(() => positionReport(peers, p.id), [peers, p.id]);
  const mark = f.data.teams.find((c) => c.id === p.teamIds?.[0]);
  const entry = playerSelection(p, f),
    selected = r.isComparing(entry);
  const src = f.href("/joueurs/", { id: p.id, q: "" });
  const value = sort.key === "name" ? "" : stat(sort.key, row[sort.key], mode);
  const peerLabel = t(`directory.peers.${group || "default"}`);
  return (
    <aside tabIndex={-1} ref={detail} className="pd-report" data-id={p.id}>
      <Group title={t("directory.report")}>
        {value && (
          <span>
            {metric(sort.key, t)} · {value}
          </span>
        )}
        <button
          type="button"
          className="pd-return"
          aria-label={t("players.performancesTab")}
          onClick={back}
        >
          <Icon name="chevron" />
        </button>
      </Group>
      <div className="pd-banner">
        {mark && (
          <Media
            className="pd-watermark"
            kind="club"
            name={mark.name}
            url={mark.imageUrl}
            initials={false}
          />
        )}
        <Link href={src} prefetch={false}>
          <Media
            className="pd-bust"
            kind="player"
            name={p.name}
            url={p.imageUrl}
            size={96}
          />
          <span>
            <b>{p.name}</b>
            <small>
              <Names row={row} teams={f.data.teams} /> ·{" "}
              {localizePositionBucket(row.position, t)}
            </small>
          </span>
        </Link>
        <BookmarkButton
          kind="players"
          id={p.id}
          name={p.name}
          imageUrl={p.imageUrl}
          season={f.season}
          compact
        />
      </div>
      <div className="pd-summary">
        <span>
          {t("report.minutes")}
          <b>{fmt(p.minutes)}</b>
        </span>
        <span>
          {t("directory.starts")}
          <b>
            {p.knownStarts
              ? fmt(p.starts) + " / " + fmt(p.knownStarts)
              : missing}
          </b>
        </span>
        <span>
          {t("directory.grade")}
          <b>{fmt(p.grade, 1)}</b>
        </span>
      </div>
      <Group title={t("directory.percentiles")}>
        <span title={peerLabel}>
          {t("directory.per90")} · {info?.count ?? missing}
        </span>
      </Group>
      {f.compactMode && cohort.loading ? (
        <Skeleton lines={6} />
      ) : cohort.error ? (
        <p role="alert">
          {t("players.comparisonsUnavailable")}{" "}
          <button type="button" onClick={cohort.retry}>
            {t("errors.retry")}
          </button>
        </p>
      ) : info?.metrics.some((m) => m.percentile != null) ? (
        info.metrics.map((m) => (
          <div
            key={m.key}
            className="pd-rate"
            title={
              m.peers +
              " " +
              peerLabel +
              " · " +
              metric(m.key, t) +
              " " +
              stat(m.key, m.value, "per90")
            }
          >
            <span>{metric(m.key, t)}</span>
            <i>
              {m.percentile != null && (
                <i
                  data-high={m.percentile >= 75}
                  style={{ width: m.percentile + "%" }}
                />
              )}
            </i>
            <b>{fmt(m.percentile)}</b>
          </div>
        ))
      ) : (
        <p className="pd-empty">
          {t("directory.sample")} · {REPORT_MINUTES}+ min
        </p>
      )}
      <div className="pd-foot">
        <span>
          {league} · {REPORT_MINUTES}+ min
        </span>
        <button
          type="button"
          className="pd-add"
          disabled={!r.ready}
          aria-pressed={selected}
          onClick={() => r.toggleComparison(entry)}
        >
          {selected ? t("directory.remove") : t("research.compare")}{" "}
          <Icon name="arrow" />
        </button>
      </div>
    </aside>
  );
}

function Comparison({ mode, onMode, rows }) {
  const { t } = useI18n(),
    f = useFootball(),
    r = useResearch();
  const entries = r.data.comparison;
  const visible = new Map(
    rows.map((row) => [
      comparisonKey(playerSelection(row.profile, f)),
      row.profile,
    ]),
  );
  const need = entries.filter((e) => !visible.has(comparisonKey(e)));
  const extra = useResource(
    "directory-compare:" +
      compactGeneration(f.manifest) +
      ":" +
      need.map(comparisonKey).join("|"),
    async ({ signal }) => {
      const { comparisonSamples } = await import("./PlayerComparison.jsx");
      return comparisonSamples(f, need, { signal, includePeers: false });
    },
    need.length > 0,
  );
  const samples = entries.map(
    (e) =>
      visible.get(comparisonKey(e)) ||
      extra.value?.find((v) => comparisonKey(v) === comparisonKey(e))?.profile,
  );
  if (!entries.length) return null;
  return (
    <section className="pd-comparison">
      <Group title={t("directory.compare")}>
        <Rates mode={mode} onMode={onMode} />
      </Group>
      <div className="pd-chips">
        {entries.map((e) => (
          <button
            type="button"
            key={comparisonKey(e)}
            onClick={() => r.toggleComparison(e)}
            aria-label={t("research.removeFromComparisonAria", e)}
          >
            <Media name={e.name} kind="player" url={e.imageUrl} size={28} />
            {e.name} {e.season !== f.season && e.season}
            <Icon name="close" />
          </button>
        ))}
      </div>
      {extra.error && need.length > 0 && (
        <p role="alert">
          {t("players.comparisonsUnavailable")}{" "}
          <button type="button" onClick={extra.retry}>
            {t("errors.retry")}
          </button>
        </p>
      )}
      <div className="pd-scroll">
        <table className="pd-compare-table">
          <thead>
            <tr>
              <th>{t("players.performancesTab")}</th>
              {entries.map((e) => (
                <th key={comparisonKey(e)}>
                  {e.name}
                  {e.season !== f.season && " · " + e.season}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {compareStats.map((k) => (
              <tr key={k}>
                <th scope="row">{metric(k, t)}</th>
                {samples.map((sample, i) => (
                  <td key={comparisonKey(entries[i])}>
                    {!sample && extra.loading
                      ? "…"
                      : stat(k, profileValue(sample, k, mode), mode)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pd-foot">
        <button
          type="button"
          onClick={() => r.update((prev) => ({ ...prev, comparison: [] }))}
        >
          {t("research.clear")}
        </button>
        {entries.length >= 2 && (
          <button
            type="button"
            className="pd-open"
            onClick={() => r.setComparing(true)}
          >
            {t("research.compare")} <Icon name="arrow" />
          </button>
        )}
      </div>
    </section>
  );
}

function Scorers() {
  const f = useFootball(),
    { t } = useI18n();
  const params = playerReadParams(
    {
      manifest: f.manifest,
      season: f.season,
      focus: "all",
      filters: {
        league: "all",
        query: "",
        minutes: 1,
        basis: "total",
        match: "all",
        advanced: EMPTY_ADVANCED,
      },
    },
    { sort: PLAYER_RANKINGS.goals.sort, ranking: "goals", limit: 8 },
  );
  const read = useCompactRead("players", params, {
    enabled: f.compactMode,
    refreshManifest: f.refreshManifest,
    clock: compactGeneration(f.manifest),
  });
  const rows =
    read.value?.data.players.map((row) => ({
      ...row,
      score: row.power?.score,
    })) || [];
  if (!f.compactMode || (!rows.length && !read.loading && !read.error))
    return null;
  return (
    <section className="pd-scorers">
      <Group title={t("directory.finishing")}>
        <span>
          {t("nav.allCompetitions")} · {t("players.ranking.goals")}
        </span>
      </Group>
      {read.error ? (
        <p role="alert">
          {read.error}{" "}
          <button type="button" onClick={read.retry}>
            {t("errors.retry")}
          </button>
        </p>
      ) : read.loading ? (
        <Skeleton lines={5} />
      ) : (
        <DirectoryTable
          teams={read.value.data.teams || f.data.teams}
          rows={rows}
          columns={["goals", "xg", "finishingDelta", "assists", "score"]}
          leaders
          mode="total"
        />
      )}
    </section>
  );
}

function LinkedComparison({ duel }) {
  const f = useFootball(),
    { t } = useI18n();
  const entries = useMemo(
    () =>
      [
        ...new Set(
          duel
            .split(",")
            .filter((id) => /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(id)),
        ),
      ]
        .slice(0, 4)
        .map((id) => ({
          id,
          season: f.season,
          scope: {
            ...DEFAULT_SAMPLE,
            focus: f.focus,
            league: f.filters.league,
            leagues: f.filters.leagues,
          },
        })),
    [duel, f.season, f.focus, f.filters.league, f.filters.leagues],
  );
  return entries.length >= 2 ? (
    <Suspense
      fallback={<Skeleton label={t("players.loadingComparisons")} lines={2} />}
    >
      <PlayerComparison
        initialEntries={entries}
        onClose={() => setParam("duel", "")}
      />
    </Suspense>
  ) : null;
}
export default function PlayerDirectory({
  rows,
  summaryRows,
  sort,
  onSort,
  mode,
  onMode,
  ranking = "",
  onRanking,
  pagination,
  onPage,
  fantasyOnly = false,
  onFantasyOnly,
  minimum,
}) {
  const f = useFootball(),
    r = useResearch(),
    { t } = useI18n(),
    params = useSearchParams(),
    fantasy = useFantasySquads();
  const [more, setMore] = useState(null);
  const [chosen, setChosen] = useState(""),
    [page, setPage] = useState({ rows: null, value: 1 });
  const detail = useRef(null),
    active = useRef(null),
    form = formFilter(params),
    expanded = more ?? (form !== "all" || fantasyOnly);
  const pages =
    pagination?.pages ?? Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current =
    pagination?.page ?? (page.rows === rows ? Math.min(page.value, pages) : 1);
  const first = (current - 1) * PAGE_SIZE;
  const visible = pagination ? rows : rows.slice(first, first + PAGE_SIZE);
  const selected = visible.find((row) => row.playerId === chosen) || visible[0];
  const settings = r.data.settings.columns;
  const standard = settings.join() === DEFAULT_COLUMNS.join();
  const columns = [
    ...new Set([
      ...(standard
        ? reportKeys
        : [...(PLAYER_RANKINGS[ranking]?.columns || []), ...settings]),
      ...(sort.key !== "name" ? [sort.key] : []),
    ]),
  ];
  const pos = f.filters.advanced.positions;
  const options = [
    ...new Set([
      "goals",
      "xg",
      "assists",
      "xa",
      "grade",
      "score",
      "finishingDelta",
      ...columns,
      sort.key,
    ]),
  ];
  const showReport = (id) => {
    setChosen(id);
    if (window.matchMedia("(max-width: 1040px)").matches) {
      detail.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView({ block: "start" });
    }
  };
  const showPlayer = () => {
    active.current?.focus({ preventScroll: true });
    active.current?.scrollIntoView({ block: "center" });
  };
  const labs =
    process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_VEGA_LABS === "1";
  return (
    <div className="pd-root">
      <div className="pd-tools">
        <SelectPill
          controlId="pd-position"
          label={t("filters.position")}
          value={pos.join(",")}
          options={[
            { value: "", label: t("ranking.allPositions") },
            ...POSITIONS.map(([value, name]) => ({
              value,
              label: localizePositionBucket(name, t),
            })),
            ...(pos.length > 1
              ? [
                  {
                    value: pos.join(","),
                    label: pos
                      .map((k) =>
                        localizePositionBucket(
                          POSITIONS.find((p) => p[0] === k)?.[1],
                          t,
                        ),
                      )
                      .join(", "),
                  },
                ]
              : []),
          ]}
          onChange={(v) =>
            f.setFilters((old) => ({
              ...old,
              advanced: { ...old.advanced, positions: v ? v.split(",") : [] },
            }))
          }
        />
        {(!f.compactMode || f.manifest?.capabilities?.playerCohortFilters) && (
          <SelectPill
            controlId="pd-minimum"
            label={t("directory.minutes")}
            value={minimum}
            display={minimum ? undefined : t("directory.minutes")}
            options={MINUTE_THRESHOLDS.map((n) => ({
              value: n,
              label: n ? n + "+ min" : t("directory.all"),
            }))}
            onChange={(v) =>
              f.setFilters((current) => ({
                ...current,
                minTotalMinutes: Number(v),
              }))
            }
          />
        )}
        <Rates mode={mode} onMode={onMode} />
        <button
          type="button"
          className="pd-more"
          aria-label={t("players.columns") + " · " + t("common.form")}
          aria-expanded={expanded}
          aria-controls="pd-secondary"
          onClick={() => setMore(!expanded)}
        >
          <Icon name="filters" />
        </button>
        <div
          className="pd-secondary"
          id="pd-secondary"
          data-expanded={expanded}
        >
          <SelectPill
            controlId="pd-form"
            label={t("common.form")}
            value={form}
            options={FORM_FILTERS.map(([value]) => ({
              value,
              label: t(`players.form.${value}`),
            }))}
            display={
              form === "all" ? t("common.form") : t(`players.form.${form}`)
            }
            onChange={(value) => {
              if (params.get("playersView") === "form")
                setParam("playersView", "");
              setParam("forme", value === "all" ? "" : value);
            }}
          />
          {fantasy.hasFantasyPlayers && (
            <button
              type="button"
              className="fantasy-filter-pill"
              aria-pressed={fantasyOnly}
              onClick={() => onFantasyOnly(!fantasyOnly)}
            >
              {t("account.fantasy.filterMySquad")}
            </button>
          )}
          <SavedViews />
          <MetricPicker
            label={t("players.columns")}
            value={settings}
            includeMeta
            onChange={(columns) => r.setSettings({ columns })}
          />
          {labs && (
            <a className="pd-discover" href="/labs/#/discover">
              {t("directory.discover")} <Icon name="arrow" />
            </a>
          )}
        </div>
      </div>
      {selected && form === "all" && (
        <button
          type="button"
          className="pd-compact"
          onClick={() => showReport(selected.playerId)}
        >
          <Media
            kind="player"
            name={selected.name}
            url={selected.imageUrl}
            size={32}
          />
          <span>
            <b>{selected.name}</b>
            <small>{clubLabel(selected.team)}</small>
          </span>
          {["goals", "xg"].map((k) => (
            <span key={k}>
              <b>{stat(k, selected[k], mode)}</b>
              <small>{k === "goals" ? t("metrics.goals") : "xG"}</small>
            </span>
          ))}
        </button>
      )}
      {form !== "all" ? (
        <Suspense fallback={<Skeleton kind="table" lines={8} />}>
          <PlayerFormTrends trend={form} />
        </Suspense>
      ) : (
        <>
          <div className="pd-grid">
            <section>
              <Group title={t("players.performancesTab")}>
                <SelectPill
                  controlId="player-ranking-filter"
                  label={t("home.rankingLabel")}
                  value={ranking}
                  options={[
                    { value: "", label: t("nav.allPlayers") },
                    ...Object.keys(PLAYER_RANKINGS).map((value) => ({
                      value,
                      label: t(`players.ranking.${value}`),
                    })),
                  ]}
                  onChange={onRanking}
                />
                <SelectPill
                  controlId="pd-sort"
                  label={t("directory.sort")}
                  value={sort.key}
                  options={options.map((value) => ({
                    value,
                    label:
                      metric(value, t) +
                      (sort.key === value && sort.direction === "asc"
                        ? " ↑"
                        : " ↓"),
                  }))}
                  onChange={(key) =>
                    onSort({
                      key,
                      direction:
                        sort.key === key && sort.direction === "desc"
                          ? "asc"
                          : "desc",
                    })
                  }
                />
              </Group>
              {visible.length ? (
                <>
                  <DirectoryTable
                    rows={visible}
                    teams={f.data.teams}
                    columns={columns}
                    mode={mode}
                    sort={sort}
                    onSort={onSort}
                    selected={selected.playerId}
                    pick={showReport}
                    focus={active}
                  />
                  <div className="pd-foot">
                    <span>
                      {fmt(first + 1)}–{fmt(first + visible.length)} /{" "}
                      {fmt(pagination?.total ?? rows.length)}
                    </span>
                    <Pager
                      page={current}
                      total={pages}
                      label={t("players.paginationAria")}
                      onChange={onPage || ((value) => setPage({ rows, value }))}
                    />
                  </div>
                </>
              ) : (
                <Empty>{t("players.emptyFiltered")}</Empty>
              )}
            </section>
            {selected && (
              <Report
                row={selected}
                summaryRows={summaryRows}
                detail={detail}
                back={showPlayer}
                sort={sort}
                mode={mode}
              />
            )}
          </div>
        </>
      )}
      <Comparison mode={mode} onMode={onMode} rows={rows} />
      {form === "all" && visible.length > 0 && <Scorers />}
      {params.get("duel") && (
        <LinkedComparison key={params.get("duel")} duel={params.get("duel")} />
      )}
      {fantasyOnly && fantasy.hasFantasyPlayers && (
        <PageFeedback
          entityType="fantasy"
          entityName={
            Object.values(fantasy.squads || {})
              .map((s) => s?.teamName)
              .filter(Boolean)
              .join(", ") || "Fantasy"
          }
          fallbackPath="/joueurs"
        />
      )}
    </div>
  );
}
