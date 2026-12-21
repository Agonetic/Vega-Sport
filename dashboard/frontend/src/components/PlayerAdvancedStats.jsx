"use client";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { technicalRates } from "../services/duel-technical.js";
import { Segments, Skeleton } from "./UI.jsx";
import SelectPill from "./SelectPill.jsx";
import { Hint } from "./Hint.jsx";
import { explain } from "../services/glossary.js";
import {
  advancedMetric,
  roleAssessments,
  SCOUT_METRICS,
} from "../services/scouting.js";
import { seasonSections } from "../services/season-player.js";
import {
  DistributionStrip,
  fmt,
  ordinal,
  PercentileBadge,
  PercentileBar,
  RadarChart,
  SeriesLegend,
  ToneLegend,
  toneClass,
} from "./PlayerScoutCharts.jsx";
import { RankingTrigger } from "./RankingDialog.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useGlossary } from "../i18n/glossary-client.js";
import { formatOrdinal } from "../i18n/engine.js";
import { localizeMetricLabel, localizePositionBucket } from "../i18n/domain.js";
import {
  formatLocalizedNumber,
  formatShortIsoDate,
  localizePeerGroup,
  localizePlayerFamily,
  localizeRoleProfile,
} from "../i18n/details-client.js";
import s from "./PlayerScout.module.css";

const VIEW_KEYS = [
  ["synthesis", "player.adv.view.synthesis"],
  ["telemetry", "player.adv.view.telemetry"],
  ["distribution", "player.adv.view.distribution"],
];
const UNIT_KEYS = [
  ["per90", "player.mode.per90"],
  ["total", "player.mode.total"],
];
const MINUTES = [450, 900, 1350, 1800];

const localizedMetricLabel = (key, t) => {
  const definition = SCOUT_METRICS[key];
  const base = localizeMetricLabel(key, t, definition?.label || key);
  return definition?.ratio ? `${base} (%)` : base;
};

function DistRow({ metric }) {
  const { t, td, lang, locale } = useI18n();
  const glossary = useGlossary(lang);
  const displayLabel = localizedMetricLabel(metric.key, t);
  const hintText =
    explain(SCOUT_METRICS[metric.key]?.label, glossary) ||
    explain(metric.label, glossary) ||
    (lang === "fr" ? SCOUT_METRICS[metric.key]?.description : null);
  const format = (value) =>
    formatLocalizedNumber(value, metric.decimals, locale, {
      unit: metric.unit,
    });
  return (
    <div className={s.distRow}>
      <div className={s.distLabel}>
        <strong>
          <RankingTrigger target={{ type: "metric", key: metric.key }}>
            {displayLabel}
            {metric.unit ? "" : " / 90"}
          </RankingTrigger>
          <Hint text={hintText} label={displayLabel} />
        </strong>
        <small>
          {td("player.adv.distSub", {
            median: format(metric.dist[2]),
            rank: formatOrdinal(metric.rank, lang),
            peers: formatLocalizedNumber(metric.peers, 0, locale),
            inverted: metric.inverted ? td("player.stats.lowerIsBetter") : "",
          })}
        </small>
      </div>
      <DistributionStrip metric={{ ...metric, label: displayLabel }} />
      <span className={s.distValue}>{format(metric.value)}</span>
      <PercentileBadge value={metric.percentile} />
    </div>
  );
}

function Panel({ title, text, children, body = true }) {
  return (
    <section className={s.panel}>
      <div className={s.panelTitle}>
        <h3>{title}</h3>
        {text && <p>{text}</p>}
      </div>
      {body ? <div className={s.panelBody}>{children}</div> : children}
    </section>
  );
}

function MatchLeaders({ metric, rows }) {
  const f = useFootballData();
  const { lang, locale } = useI18n();
  const value = (row) =>
    metric.key === "passAccuracy"
      ? row.passesAttempted > 0 && Number.isFinite(row.passesAccurate)
        ? (100 * row.passesAccurate) / row.passesAttempted
        : null
      : row[metric.key];
  const observations = rows
    .filter((r) => r.matchId && r.date && Number.isFinite(value(r)))
    .sort((a, b) => a.date.localeCompare(b.date));
  const top = observations
    .filter((r) => value(r) > 0)
    .sort((a, b) => value(b) - value(a) || b.minutes - a.minutes)
    .slice(0, 2);
  if (!top.length) return null;
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "4px 14px",
        padding: "0 16px 10px",
        color: "var(--muted)",
        fontSize: "var(--text-xs)",
      }}
    >
      <div className="ps-role-history">
        {observations.map((row) => (
          <Link
            key={row.matchId}
            prefetch={false}
            aria-label={
              formatShortIsoDate(row.date, locale) + " · " + value(row)
            }
            title={
              formatShortIsoDate(row.date, locale) +
              " · " +
              formatLocalizedNumber(
                value(row),
                Number.isInteger(value(row)) ? 0 : 2,
                locale,
              )
            }
            href={f.href("/matchs/", {
              id: row.matchId,
              competition: row.leagueId,
              sourceSeason: row.season,
              view: "analyses",
            })}
            style={{
              "--h": Math.max(2, (value(row) * 100) / value(top[0])) + "%",
            }}
            data-lead={top.includes(row)}
          />
        ))}
      </div>
      {lang === "fr" ? "Meilleurs totaux" : "Top totals"}
      {top.map((row) => (
        <Link
          key={row.matchId}
          prefetch={false}
          style={{ color: "var(--ps-blue)", paddingBlock: 6 }}
          href={f.href("/matchs/", {
            id: row.matchId,
            competition: row.leagueId,
            sourceSeason: row.season,
            view: "analyses",
          })}
        >
          {formatShortIsoDate(row.date, locale)} ·{" "}
          <b>
            {metric.key === "passAccuracy"
              ? row.passesAccurate + "/" + row.passesAttempted
              : formatLocalizedNumber(
                  value(row),
                  Number.isInteger(value(row)) ? 0 : 2,
                  locale,
                )}
          </b>{" "}
          ↗
        </Link>
      ))}
    </div>
  );
}

function Synthesis({ profile, cohorts, sections, metrics }) {
  const { td, lang, locale } = useI18n();
  const [roleId, setRoleId] = useState(null);
  const fr = lang === "fr";
  const roles = roleAssessments(profile, cohorts).filter(
    (role) => role.value != null,
  );
  const active = roles.find((role) => role.id === roleId) || roles[0];
  const rates = technicalRates(profile);
  const context = {
    creation: [td("player.cmp.xaPer100"), rates.xaPer100],
    dribbling: [td("player.cmp.dribblesPer100"), rates.dribblesPer100],
    finishing: [
      fr ? "xG des bilans / tir" : "Player xG / shot",
      rates.xgPerShot,
    ],
  }[active?.id];
  const series = [
    {
      name: profile.name,
      values: Object.fromEntries(
        roles.map((role) => [role.id, Math.round(role.value)]),
      ),
      color: "var(--mq-series-1)",
    },
    {
      name: fr ? "Repère 50 / 100" : "Reference 50 / 100",
      values: Object.fromEntries(roles.map((role) => [role.id, 50])),
      dashed: true,
    },
  ];
  const keyMetrics = active
    ? active.keys
        .map((key) => metrics.get(key) || advancedMetric(profile, key, cohorts))
        .filter(Boolean)
    : sections
        .slice(0, 2)
        .flatMap((section) => section.keys)
        .map((key) => metrics.get(key))
        .filter(Boolean);
  return (
    <>
      <div className={s.cols2 + " ps-role-analysis"}>
        <Panel
          title={td("player.adv.footprint")}
          text={
            fr
              ? "Moyenne des centiles à poids égal"
              : "Equally weighted percentiles"
          }
        >
          {roles.length ? (
            <>
              {roles.length >= 3 && (
                <div style={{ maxWidth: 404, marginInline: "auto" }}>
                  <RadarChart
                    axes={roles.map((role) => ({
                      key: role.id,
                      label: localizeRoleProfile(role.id, td, role.label),
                    }))}
                    series={series}
                    onAxisSelect={setRoleId}
                    selectedAxis={active?.id}
                    size={400}
                    showValues={false}
                  />
                  <SeriesLegend series={series} />
                </div>
              )}
              <ul className={s.roles} style={{ marginTop: 14 }}>
                {roles.map((role) => (
                  <li key={role.id} style={{ alignItems: "center" }}>
                    <button
                      type="button"
                      aria-pressed={active === role}
                      data-role-index={role.id}
                      onClick={() => setRoleId(role.id)}
                      style={{
                        background: "none",
                        padding: 0,
                        border: 0,
                        color: active === role ? "var(--ps-blue)" : "inherit",
                        font: "inherit",
                        textAlign: "left",
                        cursor: "pointer",
                        minHeight: 32,
                      }}
                    >
                      {localizeRoleProfile(role.id, td, role.label)} ›
                    </button>
                    <b>{Math.round(role.value)}</b>
                    <div>
                      <PercentileBar value={Math.round(role.value)} />
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className={s.note}>{td("player.adv.noRoleCalc")}</p>
          )}
        </Panel>
        <Panel
          title={
            active
              ? localizeRoleProfile(active.id, td, active.label) +
                " · " +
                Math.round(active.value) +
                " / 100"
              : td("player.adv.posDist")
          }
          text={td("player.adv.posDistSub")}
          body={false}
        >
          <div
            className={s.distRows}
            data-role-parts={active?.id}
            aria-live="polite"
          >
            {keyMetrics.length ? (
              keyMetrics.map((metric) => (
                <div
                  key={metric.key}
                  style={{ borderBottom: "1px solid var(--border)" }}
                >
                  <DistRow metric={metric} />
                  {active && (
                    <MatchLeaders metric={metric} rows={profile.rows || []} />
                  )}
                </div>
              ))
            ) : (
              <p className={s.panelBody}>{td("player.overview.noRankable")}</p>
            )}
          </div>
          {context?.[1] && (
            <div className={s.panelBody}>
              <p className={s.note}>
                {fr ? "Hors indice" : "Outside the score"} · {context[0]}
              </p>
              <strong>
                {formatLocalizedNumber(
                  context[1].value,
                  active.id === "finishing" ? 3 : 2,
                  locale,
                )}
              </strong>
              <span className={s.note}>
                {" "}
                ·{" "}
                {formatLocalizedNumber(
                  context[1].numerator,
                  active.id === "dribbling" ? 0 : 2,
                  locale,
                )}{" "}
                / {formatLocalizedNumber(context[1].denominator, 0, locale)}
              </span>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

function Telemetry({ sections, metrics, unit }) {
  const { t, td, lang, locale } = useI18n();
  const glossary = useGlossary(lang);
  return (
    <div className={s.pillarsWrap}>
      <div className={s.pillars}>
        {sections.map((section) => {
          const items = section.keys
            .map((key) => metrics.get(key))
            .filter(Boolean);
          if (!items.length) return null;
          const average = Math.round(
            items.reduce((sum, item) => sum + item.percentile, 0) /
              items.length,
          );
          const sectionTitle = localizePlayerFamily(
            section.id || section.title,
            td,
            section.title,
          );
          return (
            <section
              className={s.pillar}
              key={section.id}
              aria-label={sectionTitle}
            >
              <div className={s.pillarHead}>
                <strong>{sectionTitle}</strong>
                <PercentileBadge
                  value={average}
                  label={td("player.adv.avgP", { value: average })}
                />
              </div>
              <div className={s.tiles}>
                {items.map((item) => {
                  const displayLabel = localizedMetricLabel(item.key, t);
                  const hintText =
                    explain(SCOUT_METRICS[item.key]?.label, glossary) ||
                    explain(item.label, glossary) ||
                    (lang === "fr"
                      ? SCOUT_METRICS[item.key]?.description
                      : null);
                  const value =
                    unit === "total" && !item.unit ? item.total : item.value;
                  return (
                    <div
                      className={`${s.tile} ${toneClass(item.percentile)}`}
                      key={item.key}
                    >
                      <span title={displayLabel}>
                        {displayLabel}
                        <Hint text={hintText} label={displayLabel} />
                      </span>
                      <div className={s.tileFoot}>
                        <strong>
                          {formatLocalizedNumber(
                            value,
                            unit === "total" && !item.unit
                              ? SCOUT_METRICS[item.key].decimals || 0
                              : item.decimals,
                            locale,
                            { unit: item.unit },
                          )}
                        </strong>
                        <small>
                          <b>P{item.percentile}</b> ·{" "}
                          {formatOrdinal(item.rank, lang)}/{item.peers}
                        </small>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Distribution({ sections, metrics }) {
  const { td } = useI18n();
  const [family, setFamily] = useState("all");
  const [sort, setSort] = useState("family");
  const grouped = sort === "family";
  const rows = sections
    .filter((section) => family === "all" || section.id === family)
    .flatMap((section) =>
      section.keys
        .map((key) => metrics.get(key))
        .filter(Boolean)
        .map((metric) => ({ ...metric, section })),
    );
  if (sort === "desc") rows.sort((a, b) => b.percentile - a.percentile);
  if (sort === "asc") rows.sort((a, b) => a.percentile - b.percentile);
  return (
    <>
      <div className={s.toolbar}>
        <Segments
          label={td("player.adv.familyAria")}
          value={family}
          onChange={setFamily}
          items={[
            ["all", td("player.adv.all")],
            ...sections.map((section) => [
              section.id,
              localizePlayerFamily(
                section.id || section.title,
                td,
                section.title,
              ),
            ]),
          ]}
        />
        <div
          className={s.control}
          style={{ display: "flex", gap: 8, alignItems: "center" }}
        >
          <span>{td("player.adv.sort")}</span>
          <SelectPill
            label={td("player.adv.sort")}
            value={sort}
            onChange={setSort}
            options={[
              { value: "family", label: td("player.adv.sortFamily") },
              { value: "desc", label: td("player.adv.sortDesc") },
              { value: "asc", label: td("player.adv.sortAsc") },
            ]}
          />
        </div>
      </div>
      <section className={s.panel}>
        <div className={s.distRows}>
          {rows.map((metric, index) => (
            <React.Fragment key={metric.key}>
              {grouped &&
                (index === 0 ||
                  rows[index - 1].section.id !== metric.section.id) && (
                  <div className={s.distGroup}>
                    {localizePlayerFamily(
                      metric.section.id || metric.section.title,
                      td,
                      metric.section.title,
                    )}
                  </div>
                )}
              <DistRow metric={metric} />
            </React.Fragment>
          ))}
        </div>
      </section>
    </>
  );
}

export default function PlayerAdvancedStats({
  profile,
  cohorts,
  minMinutes,
  onMinMinutes,
  ready = true,
}) {
  const { t, td, locale } = useI18n();
  const [view, setView] = useState("synthesis");
  const [unit, setUnit] = useState("per90");
  const role = profile.role;
  const cohort = cohorts.groups.get(role?.group);
  const sections = useMemo(
    () =>
      seasonSections(role?.group).map((section) => ({
        ...section,
        keys: section.keys.filter((key) => SCOUT_METRICS[key]?.rankable),
      })),
    [role?.group],
  );
  const metrics = useMemo(() => {
    const result = new Map();
    for (const section of sections)
      for (const key of section.keys) {
        const metric = advancedMetric(profile, key, cohorts);
        if (metric) result.set(key, metric);
      }
    return result;
  }, [profile, cohorts, sections]);
  const peers = cohort?.profiles.length || 0;
  const enoughMinutes = profile.minutes >= minMinutes;
  const enoughPeers = peers >= cohorts.minPeers;
  const peersLabel = role?.peers ? localizePeerGroup(role, td) : "";
  return (
    <section className={s.advanced} aria-label={td("player.adv.aria")}>
      <div className={s.panelHead}>
        <div>
          <h2>{td("player.tab.advanced")}</h2>
          <p>{td("player.adv.lead")}</p>
        </div>
      </div>
      <div
        className={s.context}
        role="group"
        aria-label={td("player.adv.refAria")}
      >
        <div className={s.control}>
          {td("player.adv.evalPos")}
          <strong>
            {role?.label
              ? localizePositionBucket(role.label, t)
              : td("player.posPitch.unknown")}
          </strong>
        </div>
        <div className={s.control}>
          <span>{td("player.cohort.minMinutes")}</span>
          <SelectPill
            label={td("player.cohort.minMinutes")}
            value={minMinutes}
            onChange={(value) => onMinMinutes(Number(value))}
            options={[...new Set([...MINUTES, minMinutes])]
              .sort((a, b) => a - b)
              .map((value) => ({
                value,
                label: `${value} min`,
              }))}
          />
        </div>
        {view === "telemetry" && (
          <div className={s.control}>
            {td("player.adv.unit")}
            <Segments
              label={td("player.adv.unitAria")}
              value={unit}
              onChange={setUnit}
              items={UNIT_KEYS.map(([id, key]) => [id, td(key)])}
            />
          </div>
        )}
        <div className={s.sample}>
          <span>
            {ready ? (
              <>
                {td("player.adv.samplePrefix")}
                <b>
                  {td("player.adv.samplePlayers", {
                    count: formatLocalizedNumber(peers, 0, locale),
                  })}
                </b>
              </>
            ) : (
              td("player.adv.sampleLoading")
            )}
            {peersLabel ? ` · ${peersLabel}` : ""}
            {td("player.adv.minSuffix", {
              min: formatLocalizedNumber(minMinutes, 0, locale),
            })}
          </span>
          <span className={s.scale}>
            P0
            <i />
            P100
          </span>
        </div>
      </div>
      {!ready ? (
        <Skeleton label={td("player.adv.loadingCohort")} lines={2} />
      ) : !role ? (
        <p className={s.notice}>{td("player.adv.noPosition")}</p>
      ) : !enoughMinutes ? (
        <p className={s.notice}>
          {td("player.adv.tooFewMinutes", {
            minutes: formatLocalizedNumber(profile.minutes, 0, locale),
            min: formatLocalizedNumber(minMinutes, 0, locale),
          })}
        </p>
      ) : !enoughPeers ? (
        <p className={s.notice}>
          {td("player.adv.tooFewPeers", {
            peers: formatLocalizedNumber(peers, 0, locale),
            minPeers: formatLocalizedNumber(cohorts.minPeers, 0, locale),
          })}
        </p>
      ) : (
        <>
          <div className={s.subnav + " ps-adv-tabs"}>
            <Segments
              label={td("player.adv.viewAria")}
              value={view}
              onChange={setView}
              items={VIEW_KEYS.map(([id, key]) => [id, td(key)])}
            />
            <ToneLegend />
          </div>
          {view === "synthesis" && (
            <Synthesis
              profile={profile}
              cohorts={cohorts}
              sections={sections}
              metrics={metrics}
            />
          )}
          {view === "telemetry" && (
            <Telemetry sections={sections} metrics={metrics} unit={unit} />
          )}
          {view === "distribution" && (
            <Distribution sections={sections} metrics={metrics} />
          )}
        </>
      )}
    </section>
  );
}
