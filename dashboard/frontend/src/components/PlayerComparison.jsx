"use client";
import React, { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useFootball } from "../hooks/FootballContext.jsx";
import { useResearch } from "../hooks/ResearchContext.jsx";
import {
  aggregateSeason,
  aggregateSeasonPlayers,
  finishedAppearances,
} from "../services/season-player.js";
import { matchContext } from "../services/duel-impact.js";
import { playerDirectoryScope } from "../services/player-directory.js";
import { EMPTY_ADVANCED } from "../services/advanced-filters.js";
import {
  buildCohorts,
  displayMetricPercentile,
  median,
  METRIC_PRESETS,
  profileValue,
  rankMetric,
  SCOUT_METRICS,
} from "../services/scouting.js";
import {
  comparisonKey,
  DEFAULT_SAMPLE,
  playerSelection,
} from "../services/research-storage.js";
import {
  loadPlayerSeason,
  playerRoutes,
} from "../services/scouting-history.js";
import { useResource } from "../services/resources.js";
import {
  compactGeneration,
  compactQuery,
  compactScope,
  playerReadParams,
  readCompactPages,
  supportsCompactRead,
} from "../services/compact-reads.js";
import { isNumber, number } from "../services/format.js";
import { usePlayerPower } from "../services/ballon-dor.js";
import {
  EUROPE_FOCUS,
  EUROPE_FOCUS_IDS,
} from "../../../shared/competition-scope.js";
import { AsyncState, Empty, Media, Modal } from "./UI.jsx";
import { MetricInfo, MetricPicker } from "./ResearchUI.jsx";
import PlayerDuelBoard, {
  OVERVIEW_RANKS,
  OVERVIEW_STATS,
} from "./PlayerDuelBoard.jsx";
import { REPORT_MINUTES } from "../services/directory-report.js";
import Icon from "./Icon.jsx";
import { duelStyles } from "./duel-board-styles.js";
import c from "./PlayerComparison.module.css";
import { CompetitionPicker } from "./CompetitionPicker.jsx";
import SelectPill from "./SelectPill.jsx";
import SeasonSelect from "./SeasonSelect.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  localizeMetricLabel,
  localizeMetricPreset,
  localizePositionBucket,
} from "../i18n/domain.js";
import {
  formatLocalizedNumber,
  localizePlayerMetricShort,
} from "../i18n/details-client.js";

const COLORS = ["#3b8eff", "#bc8a37", "#a579df", "#dc6d7a"];

export async function comparisonSamples(
  f,
  entries,
  { signal, includePeers = true } = {},
) {
  const routing = await playerRoutes(
      f.manifest,
      { players: entries.map((entry) => entry.id) },
      fetch,
      { signal },
    ),
    cohorts = new Map();
  return Promise.all(
    entries.map(async (entry) => {
      const available = routing.routes[entry.id]?.[entry.season] || [],
        selectedIds = available.filter(
          (id) =>
            (entry.scope.league === "all" || entry.scope.league === id) &&
            (!entry.scope.leagues?.length ||
              entry.scope.leagues.includes(id)) &&
            (entry.scope.focus !== "europe" || EUROPE_FOCUS_IDS.has(id)),
        ),
        context = {
          ...EMPTY_ADVANCED,
          role: entry.scope.role,
          venue: entry.scope.venue,
          result: entry.scope.result,
          from: entry.scope.from,
          to: entry.scope.to,
        },
        empty = {
          ...entry,
          profile: { ...aggregateSeason([], entry.id), name: entry.name },
          profiles: [],
          available,
        };
      if (!selectedIds.length) return empty;
      // The inline directory table only needs the selected players. Retain the
      // full cohort for medians and percentiles in the comparison dialog.
      if (
        supportsCompactRead(f.manifest, "players") &&
        (includePeers || !supportsCompactRead(f.manifest, "player"))
      ) {
        const params = {
            ...playerReadParams(
              {
                manifest: f.manifest,
                season: entry.season,
                focus: entry.scope.focus,
                filters: {
                  league: "all",
                  leagues: selectedIds,
                  query: "",
                  minutes: 0,
                  basis: "total",
                  match: "all",
                  advanced: context,
                },
              },
              { cohort: true, limit: 100 },
            ),
            leagues: compactScope(selectedIds),
          },
          key = compactQuery(params);
        if (!cohorts.has(key))
          cohorts.set(
            key,
            readCompactPages("players", params, { signal }).then((value) =>
              value.pages.flatMap((page) =>
                page.players.map((row) => row.profile),
              ),
            ),
          );
        const profiles = await cohorts.get(key);
        return {
          ...entry,
          profile:
            profiles.find((profile) => profile.id === entry.id) ||
            empty.profile,
          profiles,
          available,
          competitionNames: [
            ...new Set(profiles.flatMap((profile) => profile.leagues || [])),
          ],
        };
      }
      const loaded = new Set(
          f.data.competitions.map((competition) => competition.id),
        ),
        canReuse =
          !f.compactMode &&
          entry.season === f.season &&
          selectedIds.every((id) => loaded.has(id)),
        data = canReuse
          ? f.data
          : (
              await loadPlayerSeason(
                f.manifest,
                entry.id,
                entry.season,
                "all",
                { routes: { [entry.id]: { [entry.season]: selectedIds } } },
                { signal },
              )
            ).data;
      if (!data) return empty;
      const matchIndex = new Map(
        [...(data.fixtures || []), ...data.matches].map((match) => [
          match.id,
          match,
        ]),
      );
      const scoped = playerDirectoryScope(
          data.appearances.filter(
            (row) =>
              (includePeers || row.playerId === entry.id) &&
              selectedIds.includes(row.leagueId),
          ),
          entry.season,
          {
            league: entry.scope.league,
            query: "",
            minutes: 0,
            match: "all",
            advanced: context,
          },
          matchIndex,
        ),
        // The compared season counts finished matches, reused or loaded alike (VI-23 stage 7, §16.1).
        rows = finishedAppearances(data, scoped),
        profiles = aggregateSeasonPlayers(rows);
      return {
        ...entry,
        profile:
          profiles.find((profile) => profile.id === entry.id) || empty.profile,
        profiles,
        available,
        cohortScope: JSON.stringify([
          entry.season,
          [...selectedIds].sort(),
          context,
        ]),
        gameRows: aggregateSeason(rows, entry.id).rows.map((row) => ({
          ...row,
          ...matchContext(row, matchIndex.get(row.matchId)),
        })),
        competitionNames: [...new Set(rows.map((row) => row.league))],
      };
    }),
  );
}

const DuelTruth = lazy(() => import("./DuelTruth.jsx"));
const BASE_KEYS = [
  ["perMatch", "player.cmp.basis.perMatch"],
  ["per90", "player.cmp.basis.per90"],
  ["total", "player.cmp.basis.total"],
  ["centiles", "player.cmp.basis.centiles"],
];

/** A player's card: who, which season and competitions, his matches, minutes and note. */
function PlayerCard({
  entry,
  index,
  sample,
  seasons,
  competitions,
  onChange,
  onRemove,
  settingsOnly,
}) {
  const { t, td, locale } = useI18n();
  const profile = sample?.profile;
  const power = usePlayerPower(entry.season, entry.id);
  const vegaScore =
    power?.score != null && Number.isFinite(power.score)
      ? Math.round(power.score)
      : null;
  return (
    <article
      className={c.card}
      style={{ "--c": COLORS[index % 4] }}
      data-comparison-player={settingsOnly ? undefined : entry.id}
    >
      <div className={c.identity}>
        <Media
          name={entry.name}
          url={entry.imageUrl}
          className={`crest ${c.avatar}`}
        />
        <span>
          <strong>
            {entry.name}
            {entry.replaces && (
              <span className={c.tag}>{td("player.cmp.toReplace")}</span>
            )}
          </strong>
          <small>
            {[
              profile?.role?.label &&
                localizePositionBucket(profile.role.label, t),
              profile?.teams?.[0],
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
      </div>
      {onRemove && (
        <button
          type="button"
          className={c.remove}
          aria-label={td("player.cmp.removeCardAria", {
            name: entry.name,
            season: entry.season,
          })}
          onClick={onRemove}
        >
          ×
        </button>
      )}
      <div className={c.picks}>
        <SeasonSelect
          label={td("player.cmp.seasonOf", {
            name: entry.name,
            index: index + 1,
          })}
          value={entry.season}
          seasons={seasons}
          onChange={(season) => onChange({ season, scope: DEFAULT_SAMPLE })}
        />
        <CompetitionPicker
          label={td("player.cmp.compOf", {
            name: entry.name,
            index: index + 1,
          })}
          topEurope
          value={
            entry.scope.leagues?.length === 1
              ? entry.scope.leagues[0]
              : entry.scope.league === "all" && entry.scope.focus === "europe"
                ? "europe"
                : entry.scope.league
          }
          competitions={competitions}
          summary={
            entry.scope.leagues?.length > 1
              ? td("player.cmp.multiComps", {
                  count: entry.scope.leagues.length,
                })
              : undefined
          }
          onChange={(league) =>
            onChange({
              scope: {
                ...entry.scope,
                league: league === "europe" ? "all" : league,
                focus: league === "europe" ? "europe" : "all",
                leagues: [],
              },
            })
          }
        />
      </div>
      <dl className={c.facts}>
        <div>
          <dt>{td("player.tab.games")}</dt>
          <dd>
            {profile
              ? formatLocalizedNumber(
                  profileValue(profile, "matches"),
                  0,
                  locale,
                )
              : "—"}
          </dd>
        </div>
        <div>
          <dt>{t("report.minutes")}</dt>
          <dd>
            {profile
              ? formatLocalizedNumber(
                  profileValue(profile, "minutes"),
                  0,
                  locale,
                )
              : "—"}
          </dd>
        </div>
        <div>
          <dt>{t("players.colVegaScore")}</dt>
          <dd>
            {vegaScore != null
              ? formatLocalizedNumber(vegaScore, 0, locale)
              : "—"}
          </dd>
        </div>
      </dl>
    </article>
  );
}

/** Centiles among each player's role on the chosen axes; an axis read on hover, focus or tap. */
export function ComparisonRadar({
  keys,
  samples,
  centiles,
  withMedian,
  active,
  onActive,
}) {
  const { t, td } = useI18n();
  const W = 460,
    H = 360,
    cx = 230,
    cy = 185,
    R = 125,
    n = keys.length;
  const at = (i, v) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return [cx + Math.cos(a) * R * (v / 100), cy + Math.sin(a) * R * (v / 100)];
  };
  const polygon = (values) =>
    values
      .map((v, i) =>
        at(i, v ?? 0)
          .map((x) => x.toFixed(1))
          .join(","),
      )
      .join(" ");
  const ring = (k) => polygon(keys.map(() => k));
  return (
    <figure className={c.radar} data-comparison-radar="">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={td("player.cmp.radarAria")}
      >
        {[25, 50, 75, 100].map((k) => (
          <polygon key={k} className={c.grid} points={ring(k)} />
        ))}
        {withMedian && <polygon className={c.median} points={ring(50)} />}
        {samples.map((sample, i) => (
          <polygon
            key={i}
            points={polygon(keys.map((key) => centiles[i][key]))}
            style={{ "--c": COLORS[i % 4] }}
            className={c.series}
          />
        ))}
        {keys.map((key, i) => {
          const [x, y] = at(i, 122);
          const on = active === key;
          const fullLabel = localizeMetricLabel(
            key,
            t,
            SCOUT_METRICS[key].label,
          );
          const shortLabel = localizePlayerMetricShort(
            key,
            t,
            td,
            SCOUT_METRICS[key].short || fullLabel.split(" · ")[0],
          );
          return (
            <g
              key={key}
              className={`${c.axis} ${on ? c.axisOn : ""}`}
              tabIndex={0}
              role="button"
              aria-pressed={on}
              aria-label={`${fullLabel} : ${samples.map((sample, n) => `${sample.name} ${centiles[n][key] ?? "—"}`).join(", ")}`}
              data-radar-axis={key}
              // As the « i » (Hint.jsx): a finger's tap would open it before its click, which then closed it.
              onPointerEnter={(event) =>
                event.pointerType === "mouse" && onActive(key)
              }
              onFocus={(event) =>
                event.currentTarget.matches(":focus-visible") && onActive(key)
              }
              onClick={() => onActive(on ? null : key)}
            >
              <text x={x} y={y + 4} textAnchor="middle">
                {shortLabel}
              </text>
              {on && (
                <text x={x} y={y + 19} textAnchor="middle">
                  {samples.map((sample, n) => (
                    <tspan
                      key={n}
                      dx={n ? 6 : 0}
                      style={{ fill: COLORS[n % 4] }}
                    >
                      {centiles[n][key] ?? "—"}
                    </tspan>
                  ))}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

function ComparisonContent({
  samples,
  basis,
  keys,
  withMedian,
  minMinutes,
  duel,
  active,
  onActive,
}) {
  const { t, td, locale } = useI18n();
  const cohorts = useMemo(
    () => samples.map((item) => buildCohorts(item.profiles, minMinutes)),
    [samples, minMinutes],
  );
  const rank = (i, key) =>
    displayMetricPercentile(
      key,
      rankMetric(samples[i].profile, key, cohorts[i]).percentile,
    );
  const value = (item, i, key) =>
    basis === "centiles"
      ? rank(i, key)
      : profileValue(item.profile, key, basis);
  const precision = (key) =>
    basis === "centiles"
      ? 0
      : SCOUT_METRICS[key].ratio
        ? 1
        : basis === "total"
          ? (SCOUT_METRICS[key].decimals ?? 0)
          : 2;
  const centiles = samples.map((_, i) =>
    Object.fromEntries(keys.map((key) => [key, rank(i, key)])),
  );
  const peerMedian = (item, i, key) =>
    basis === "centiles"
      ? 50
      : median(
          (cohorts[i].groups.get(item.profile.role?.group)?.profiles || [])
            .filter((p) => rankMetric(p, key, cohorts[i]).percentile != null)
            .map((p) => profileValue(p, key, basis)),
        );
  const reference = samples.findIndex((sample) => sample.replaces);
  const rows = keys.map((key) => {
    const values = samples.map((item, i) => value(item, i, key));
    const medians = samples.map((item, i) => peerMedian(item, i, key));
    const counts = samples.map(
      (item, i) => rankMetric(item.profile, key, cohorts[i]).count,
    );
    const inverse = basis !== "centiles" && SCOUT_METRICS[key].lowerIsBetter;
    const ordered = values
      .map((v, i) => ({ v, i }))
      .filter(({ v }) => isNumber(v))
      .sort((a, b) => (inverse ? a.v - b.v : b.v - a.v));
    // Display a gap that reconciles with the precision of the two visible values.
    const shown = (n) => Number(n.toFixed(precision(key)));
    const gap =
      ordered.length > 1
        ? Math.abs(shown(ordered[0].v) - shown(ordered[1].v))
        : 0;
    const best = Number(gap.toFixed(precision(key))) > 0 ? ordered[0].i : -1;
    const max =
      Math.max(...values.filter(isNumber), ...medians.filter(isNumber), 0) *
        1.1 || 1;
    return { key, values, medians, best, gap, max, counts };
  });
  const leads = rows.filter((row) => row.best >= 0);
  const table = (
    <div className={c.tableWrap}>
      <table className={c.table}>
        <caption className="sr-only">{td("player.cmp.tableCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{td("player.stats.colIndicator")}</th>
            {samples.map((item, i) => (
              <th scope="col" key={i}>
                <span className={c.dot} style={{ "--c": COLORS[i % 4] }} />
                {item.name}
                <small>{item.season}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, values, medians, best, max }) => (
            <tr
              key={key}
              className={active === key ? c.rowOn : ""}
              data-comparison-row={key}
            >
              <th scope="row">
                {localizeMetricLabel(key, t, SCOUT_METRICS[key].label)}
                <MetricInfo metric={key} />
              </th>
              {samples.map((item, i) => {
                const result = rankMetric(item.profile, key, cohorts[i]);
                const v = values[i];
                const delta =
                  reference >= 0 &&
                  i !== reference &&
                  isNumber(v) &&
                  isNumber(values[reference])
                    ? v - values[reference]
                    : null;
                return (
                  <td key={i}>
                    <div
                      className={`${c.cell} ${i === best ? c.best : ""}`}
                      style={{ "--c": COLORS[i % 4] }}
                    >
                      <span className={c.value}>
                        <b>
                          {formatLocalizedNumber(v, precision(key), locale, {
                            unit:
                              SCOUT_METRICS[key].unit && basis !== "centiles"
                                ? SCOUT_METRICS[key].unit
                                : "",
                          })}
                        </b>
                        {delta !== null && (
                          <span className={delta >= 0 ? c.up : c.down}>
                            {delta >= 0 ? "+" : "−"}
                            {formatLocalizedNumber(
                              Math.abs(delta),
                              precision(key),
                              locale,
                            )}
                          </span>
                        )}
                        {result.count < item.profile.matches && (
                          <span
                            className={c.warn}
                            title={td("player.cmp.matchesWithMeasure")}
                          >
                            ⚠ {result.count}/{item.profile.matches}
                          </span>
                        )}
                      </span>
                      <span
                        className={c.bar}
                        style={{
                          "--w": `${isNumber(v) ? (100 * v) / max : 0}%`,
                          "--m": `${isNumber(medians[i]) ? (100 * medians[i]) / max : 0}%`,
                        }}
                        title={
                          withMedian
                            ? td("player.cmp.medianTooltip", {
                                median: formatLocalizedNumber(
                                  medians[i],
                                  precision(key),
                                  locale,
                                ),
                                peers: formatLocalizedNumber(
                                  result.peers,
                                  0,
                                  locale,
                                ),
                              })
                            : undefined
                        }
                      >
                        <i />
                        {withMedian && isNumber(medians[i]) && <u />}
                      </span>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <>
      {duel ? (
        <PlayerDuelBoard
          {...duel}
          samples={samples}
          cohorts={cohorts}
          rank={rank}
          rankKeys={duel.preset === "overview" ? OVERVIEW_RANKS : keys}
          rows={rows}
          precision={precision}
          active={active}
          onActive={onActive}
          withMedian={withMedian}
          minMinutes={minMinutes}
          basis={basis}
        >
          <Suspense fallback={null}>
            <DuelTruth samples={samples} />
          </Suspense>
        </PlayerDuelBoard>
      ) : (
        keys.length >= 3 && (
          <div className={c.overview}>
            <ComparisonRadar
              keys={keys}
              samples={samples}
              centiles={centiles}
              withMedian={withMedian}
              active={active}
              onActive={onActive}
            />
            <div className={c.leads}>
              <h3>{td("player.cmp.whoLeads")}</h3>
              {leads.map(({ key, gap, best }) => {
                return (
                  <button
                    key={key}
                    type="button"
                    className={`${c.lead} ${active === key ? c.leadOn : ""}`}
                    style={{ "--c": COLORS[best % 4] }}
                    onClick={() => onActive(active === key ? null : key)}
                    data-comparison-lead={key}
                  >
                    <span>
                      {localizeMetricLabel(key, t, SCOUT_METRICS[key].label)}
                    </span>
                    <span className={c.who}>
                      <span className={c.dot} />
                      {samples[best].name}
                    </span>
                    <em>
                      +{formatLocalizedNumber(gap, precision(key), locale)}
                    </em>
                  </button>
                );
              })}
            </div>
          </div>
        )
      )}
      {!duel && table}
    </>
  );
}

export default function PlayerComparison({ onClose, ids }) {
  const f = useFootball(),
    r = useResearch(),
    { t, td } = useI18n();
  const [preview, setPreview] = useState(null);
  const [previewKeys, setPreviewKeys] = useState(METRIC_PRESETS.overview.keys);
  const baseEntries = ids
    ? (preview ?? ids.map((id) => playerSelection({ id }, f)))
    : r.data.comparison;
  const paired = baseEntries.length === 2;
  const [leagues, setLeagues] = useState(null);
  const entries =
    paired && leagues
      ? baseEntries.map((item, i) => ({
          ...item,
          scope: {
            ...item.scope,
            league: leagues[i],
            leagues: [],
            focus: "all",
          },
        }))
      : baseEntries;
  const [basis, setBasis] = useState(
      paired ? "total" : f.filters.basis || "perMatch",
    ),
    [withMedian, setWithMedian] = useState(true),
    [minMinutes, setMinMinutes] = useState(paired ? REPORT_MINUTES : 450),
    [settings, setSettings] = useState(false),
    [active, setActive] = useState(null);
  const keys = ids ? previewKeys : r.data.settings.comparisonMetrics;
  const setKeys = (comparisonMetrics) => {
    setActive(null);
    if (ids) setPreviewKeys(comparisonMetrics);
    else r.setSettings({ comparisonMetrics });
  };
  useEffect(() => {
    if (!ids || !onClose) return;
    const close = (e) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !document.querySelector("dialog[open]")
      ) {
        if (settings) setSettings(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [ids, settings, onClose]);
  // Expanding the slim catalogue replaces FootballDataClient without
  // changing either compact read. Keep both mounted for that publication.
  // Local and unversioned reads still depend on the actual client instance.
  const compactPair =
    paired &&
    supportsCompactRead(f.manifest, "players") &&
    supportsCompactRead(f.manifest, "player");
  const generation = compactPair && compactGeneration(f.manifest);
  const source = generation
    ? "publication:" + generation
    : "client:" + f.client.id;
  const selection = source + ":" + entries.map(comparisonKey).join("|");
  const resource = useResource(
    `comparison:${selection}`,
    async ({ signal }) => {
      const samples = await comparisonSamples(f, entries, { signal });
      return samples.map((item) => ({
        ...item,
        name: item.name || item.profile.name || item.id,
        imageUrl: item.imageUrl || item.profile.imageUrl,
      }));
    },
    entries.length >= 2,
  );
  // Cohort responses omit match logs. Fetch just the two actors in the
  // background with the same competition and appearance filters.
  const gameLogs = useResource(
    `duel-games:${selection}`,
    async ({ signal }) => {
      const pair = await comparisonSamples(f, entries, {
        signal,
        includePeers: false,
      });
      return pair.map((item) => item.gameRows || []);
    },
    compactPair,
  );
  const change = (index, patch) => {
    setLeagues(null);
    if (ids)
      setPreview(
        entries.map((entry, i) =>
          i === index
            ? {
                ...entry,
                name: resource.value?.[i]?.name || entry.name,
                imageUrl: resource.value?.[i]?.imageUrl || entry.imageUrl,
                ...patch,
              }
            : entry,
        ),
      );
    else
      r.update((previous) => ({
        ...previous,
        comparison: previous.comparison.map((item, i) =>
          i === index ? { ...item, ...patch } : item,
        ),
      }));
  };
  const preset = Object.entries(METRIC_PRESETS).find(
    ([, item]) =>
      item.keys.length === keys.length &&
      item.keys.every((key, i) => key === keys[i]),
  )?.[0];
  const competitionsOf = (i, entry) =>
    (resource.value?.[i]?.available || [entry.scope.league])
      .filter((id) => id !== "all")
      .map((id) => ({
        id,
        name: td("player.cmp.archivedComp"),
        ...f.manifest.seasons
          .flatMap((s) => s.chunks.flatMap((chunk) => chunk.competitions || []))
          .find((item) => item.id === id),
      }));
  const scopeName = (entry, i) => {
    const { league, leagues, focus } = entry.scope;
    if (leagues?.length > 1)
      return td("player.cmp.multiComps", { count: leagues.length });
    const id = leagues?.[0] || league;
    if (id !== "all")
      return (
        competitionsOf(i, entry).find((c) => c.id === id)?.name ||
        td("player.cmp.archivedComp")
      );
    return focus === "europe" ? t("home.top7Europe") : t("nav.allCompetitions");
  };
  const domesticIds = resource.value?.map(
    ({ available }) =>
      EUROPE_FOCUS.find((c) => c.country !== "UEFA" && available.includes(c.id))
        ?.id,
  );
  const canSwitch =
    paired &&
    baseEntries.every(
      (entry) =>
        entry.scope.league === "all" &&
        !entry.scope.leagues?.length &&
        entry.scope.focus === baseEntries[0].scope.focus,
    ) &&
    domesticIds?.every(Boolean);
  const title = td("player.cmp.modalTitle");
  const season = [...new Set(entries.map((item) => item.season))].join(" · ");
  const options = paired && (
    <button
      className="pc-action"
      type="button"
      data-duel-options=""
      aria-label={t("directory.filters")}
      aria-expanded={settings}
      onClick={() => {
        setSettings(true);
      }}
    >
      <Icon name="filters" />
      <span>{t("directory.filters")}</span>
    </button>
  );
  const controls = (
    <div className={c.body} data-duel-settings={paired ? "" : undefined}>
      <div className={c.cards}>
        {entries.map((entry, i) => (
          <PlayerCard
            key={comparisonKey(entry)}
            entry={resource.value?.[i] || entry}
            index={i}
            settingsOnly={paired}
            sample={resource.value?.[i]}
            seasons={f.manifest.seasons.map((s) => s.id)}
            competitions={competitionsOf(i, entry)}
            onChange={(patch) => change(i, patch)}
            onRemove={
              ids
                ? paired
                  ? null
                  : () => setPreview(entries.filter((_, idx) => i !== idx))
                : () => {
                    r.toggleComparison(entry);
                    if (paired) onClose();
                  }
            }
          />
        ))}
      </div>
      <div className={c.toolbar}>
        <div className="pc-line">
          <span>{t("players.basisAria")}</span>
          <SelectPill
            label={td("player.cmp.valuesAria")}
            value={basis}
            options={BASE_KEYS.map(([value, key]) => ({
              value,
              label: td(key),
            }))}
            onChange={setBasis}
          />
        </div>
        <div className="pc-line">
          <span>{t("research.indicators")}</span>
          <SelectPill
            label={td("player.cmp.presetAria")}
            value={preset}
            display={!preset ? td("player.cmp.axesPicker") : null}
            options={Object.entries(METRIC_PRESETS).map(([value, item]) => ({
              value,
              label: localizeMetricPreset(value, t, item.label),
            }))}
            onChange={(id) => setKeys(METRIC_PRESETS[id].keys)}
          />
        </div>
        <div className={c.toolbarEnd}>
          <button
            type="button"
            className={c.pill}
            aria-pressed={withMedian}
            onClick={() => setWithMedian((v) => !v)}
          >
            {td("player.cmp.posMedianBtn")}
          </button>
          <label className={c.minutes}>
            {td("player.cmp.minShort")}
            <input
              type="number"
              aria-label={td("player.cmp.minPeersAria")}
              min="0"
              max="9000"
              step="90"
              value={minMinutes}
              onChange={(e) =>
                setMinMinutes(
                  Math.max(0, Math.min(9000, Number(e.target.value) || 0)),
                )
              }
            />
          </label>
          <MetricPicker
            label={td("player.cmp.axesPicker")}
            value={keys}
            onChange={setKeys}
          />
        </div>
      </div>
    </div>
  );
  const body =
    entries.length < 2 ? (
      <Empty>{td("player.cmp.selectAtLeastTwo")}</Empty>
    ) : (
      <div
        className={paired ? "pc-duel" : c.body}
        data-duel={paired ? "" : undefined}
      >
        <style href="vega-comparison" precedence="profile">
          {duelStyles}
        </style>
        {ids && (
          <div className="pc-top">
            {onClose && (
              <button
                type="button"
                data-duel-back=""
                aria-label={t("ui.close")}
                onClick={onClose}
              >
                <Icon name="back" />
              </button>
            )}
            <h1 className="sr-only">{title}</h1>
            <small>{season}</small>
            {options}
          </div>
        )}
        {paired
          ? settings && (
              <Modal
                title={t("directory.filters")}
                className="pc-sheet"
                onClose={() => setSettings(false)}
                footer={
                  <button
                    className="button button-primary"
                    data-duel-apply=""
                    onClick={() => setSettings(false)}
                  >
                    {t("ui.apply")}
                  </button>
                }
              >
                {controls}
              </Modal>
            )
          : controls}
        <AsyncState resource={resource}>
          {(samples) => (
            <ComparisonContent
              samples={samples}
              basis={basis}
              duel={
                paired
                  ? {
                      gameLogs,
                      quickScope: canSwitch && {
                        label: scopeName(baseEntries[0], 0),
                        domestic: !!leagues,
                        switchTo: (league) =>
                          setLeagues(league ? domesticIds : null),
                      },
                      setBasis,
                      preset,
                      setPreset: (id) => setKeys(METRIC_PRESETS[id].keys),
                      scope: [...new Set(entries.map(scopeName))].join(" / "),
                    }
                  : null
              }
              keys={paired && preset === "overview" ? OVERVIEW_STATS : keys}
              withMedian={withMedian}
              minMinutes={minMinutes}
              active={active}
              onActive={setActive}
            />
          )}
        </AsyncState>
      </div>
    );
  if (ids) return body;
  return (
    <Modal
      title={title}
      onClose={onClose}
      className={`research-wide-dialog pc-dialog ${c.dialog}`}
      header={
        paired ? (
          <>
            <h2>{title}</h2>
            {options}
          </>
        ) : null
      }
    >
      {body}
    </Modal>
  );
}
