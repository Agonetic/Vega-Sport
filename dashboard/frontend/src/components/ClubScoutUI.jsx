"use client";
import { withoutResult } from "../services/fixtures.js";
import React, { useId, useState } from "react";
import Link from "next/link";
import ClubSkeleton from "./ClubSkeleton.jsx";
import { Grade, Media, Skeleton } from "./UI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useBoxWidth from "../hooks/useBoxWidth.js";
import { nearestIndex, PercentileBar } from "./PlayerScoutCharts.jsx";
import { RankingTrigger } from "./RankingDialog.jsx";
import { Hint, Term } from "./Hint.jsx";
import { explain } from "../services/glossary.js";
import { clubLabel } from "../services/club-names.js";
import {
  median,
  METRICS,
  SITUATION_LABELS,
  STYLE_AXES,
} from "../services/club-scout.js";
import {
  pairedPoints,
  pairedXg,
  sumKnown,
} from "../services/club-supported.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { useGlossary } from "../i18n/glossary-client.js";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import { localizePositionBucket } from "../i18n/domain.js";
import {
  formatClubMetric,
  formatLocalizedDate,
  localizeClubMetricInfo,
  localizeClubMetricLabel,
  localizeClubPhase,
  localizePartOf,
  localizeResultLetter,
  localizeShotSituation,
  localizeSituationKey,
  localizeStyleAxis,
  normalizeSpaces,
} from "../i18n/details-client.js";
import s from "./ClubScout.module.css";

export const clubStyles = s;

/** What a club read in progress says to screen readers. */
export function loadingLabel(state, td) {
  const p = state?.progress;
  if (p?.step === "league") {
    const league = p.league ? ` · ${p.league}` : "";
    return td("club.loading.referential", {
      league,
      done: p.done,
      total: p.total,
    });
  }
  return td("club.loading.club");
}

export function ClubLoading({ state, compact = false, children }) {
  const { t, td } = useI18n();
  if (state.status === "error")
    return (
      <div className={s.loading} role="alert">
        <strong>{td("club.loading.failed")}</strong>
        {children}
        {state.retry && (
          <button
            type="button"
            className="button button-secondary"
            onClick={state.retry}
          >
            {t("errors.retry")}
          </button>
        )}
      </div>
    );
  const label = loadingLabel(state, td);
  return compact ? (
    <Skeleton label={label} lines={4} />
  ) : (
    <ClubSkeleton label={label} />
  );
}

/* ------------------------------------------------------------- basics */

/**
 * A club the base knows in the season without any match statistics: its
 * results may be known (`played`), but there is nothing to rank yet.
 */
export function ClubEmptySeason({ dossier, played = 0, children }) {
  const { td } = useI18n();
  const games = td(pluralKey("club.empty.gamesPlayed", played), {
    count: played,
  });
  return (
    <div className={s.loading} role="status" data-empty-season="">
      <Crest club={dossier} />
      <strong>{dossier.name}</strong>
      <span>
        {[dossier.league?.name, dossier.season].filter(Boolean).join(" · ")}
      </span>
      <span>
        {played
          ? td("club.empty.resultsNoStats", { games })
          : td("club.empty.noMatches")}
      </span>
      {played > 0 && <span>{td("club.empty.willFill")}</span>}
      {children}
    </div>
  );
}

/** The club pages' image is the site's Media (lazy, queued, decoded before it shows). */
export function Picture({
  name = "",
  url,
  className = "crest",
  round = false,
  label,
  priority = false,
}) {
  return (
    <Media
      key={url || ""}
      name={name}
      url={url}
      kind={round ? "player" : "club"}
      className={`${className} ${s.picture}`}
      label={label}
      priority={priority}
    />
  );
}

export const Crest = ({ club, ...props }) => (
  <Picture {...props} name={club?.name || ""} url={club?.imageUrl} />
);

export function Card({
  title,
  term,
  text,
  action,
  children,
  className = "",
  id,
}) {
  return (
    <section className={`${s.card} ${className}`} id={id}>
      {(title || action) && (
        <div className={s.cardHead}>
          <div>
            {title && (
              <h3>
                <Term label={term}>{title}</Term>
              </h3>
            )}
            {text && <p>{text}</p>}
          </div>
          {action && <div className={s.cardAction}>{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpis({ items }) {
  return (
    <div className={s.kpis}>
      {items.map(([label, value, meta, tone, term]) => (
        <div key={term || label}>
          <span>
            <Term label={term}>{label}</Term>
          </span>
          <strong className={tone ? s[tone] : undefined}>{value}</strong>
          {meta && <small>{meta}</small>}
        </div>
      ))}
    </div>
  );
}

export function FormStrip({ rows, limit = 5 }) {
  const { td, lang, locale } = useI18n();
  return (
    <span className={s.form} aria-label={td("club.formAria")}>
      {rows.slice(-limit).map((row) => (
        <span
          key={row.match.id}
          data-result={row.result}
          title={`${dateShort(row.match.date, locale)} · ${td(row.side === "home" ? "club.vsShort" : "club.atShort")} ${row.opponent.name} · ${row.gf}–${row.ga}`}
        >
          {localizeResultLetter(row.result, lang)}
        </span>
      ))}
    </span>
  );
}

/** The « i » of a value: its own note, else the glossary's sentence for its French name (`label`); `name`, as the
 * page writes it, is what a screen reader says. */
export function Info({ text, label, name = label }) {
  const { lang } = useI18n();
  const glossary = useGlossary(lang);
  return <Hint text={text || explain(label, glossary)} label={name} />;
}

export const dateShort = (value, locale = "fr-FR") =>
  value
    ? formatLocalizedDate(value, locale, {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : "";
export const fmtNum = (value, digits = 0, signed = false, locale = "fr-FR") =>
  value == null || Number.isNaN(value)
    ? "—"
    : `${signed && value > 0 ? "+" : ""}${normalizeSpaces(
        Number(value).toLocaleString(locale, {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        }),
      )}`;
/** "1er", "15e"; a dash when there is no rank. */
export const ordinal = (n, lang = "fr") =>
  n == null ? "—" : formatOrdinal(n, lang);

/* ------------------------------------------------------- metric table */

function NeutralBar({ value }) {
  return (
    <div
      style={{
        width: `${value}%`,
        height: 8,
        borderRadius: "0 3px 3px 0",
        background: "var(--chart-other)",
      }}
      aria-hidden="true"
    />
  );
}

/** Indicator, value, league median, rank and centile, one row per metric. */
export function MetricTable({ dossier, keys, club = dossier.self, caption }) {
  const { td, lang, locale } = useI18n();
  const total = dossier.clubs.length;
  return (
    <div className={s.tableScroll}>
      <table className={s.table}>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            <th scope="col">
              <Term label="Indicateur">{td("club.col.indicator")}</Term>
            </th>
            <th scope="col">{club.name}</th>
            <th scope="col">
              <Term label="Médiane des clubs">{td("club.col.median")}</Term>
            </th>
            <th scope="col">
              <Term label="Rang">{td("club.col.rank")}</Term>
            </th>
            <th scope="col">
              <Term label="Centile du club">{td("club.col.centile")}</Term>
            </th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => {
            const metric = METRICS[key],
              c = club.centiles?.[key],
              rank = club.ranks?.[key];
            const label = localizeClubMetricLabel(key, td, metric.label);
            const info = localizeClubMetricInfo(key, td, metric.info);
            const format = (value) =>
              formatClubMetric(metric, value, locale, { total: metric.total });
            return (
              <tr key={key}>
                <th scope="row">
                  <RankingTrigger target={{ type: "metric", key }}>
                    {label}
                    {metric.better === -1 ? " ↓" : ""}
                  </RankingTrigger>
                  <Info
                    text={info}
                    label={
                      metric.family === "physical"
                        ? "Suivi du club"
                        : metric.label
                    }
                    name={label}
                  />
                </th>
                <td>{format(club.values[key])}</td>
                <td className={s.muted}>
                  {format(dossier.stats[key]?.median)}
                </td>
                <td>{rank ? `${ordinal(rank, lang)} / ${total}` : "—"}</td>
                <td>
                  {c == null ? (
                    "—"
                  ) : (
                    <span className={s.centileCell}>
                      {metric.better === 0 ? (
                        <NeutralBar value={c} />
                      ) : (
                        <PercentileBar value={c} />
                      )}
                      <span>{c}</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* --------------------------------------------------------- phase bars */

function PhaseRank({ clubs, phase, value }) {
  const { td, lang } = useI18n();
  if (value == null) return td("club.unranked");
  const rank =
    1 + clubs.filter((club) => (club.phases[phase.key] ?? -1) > value).length;
  return td("shared.rankOfTotal", {
    rank: ordinal(rank, lang),
    total: clubs.length,
  });
}

export function PhaseBars({
  dossier,
  phases,
  club = dossier.self,
  base = false,
}) {
  const { td, lang } = useI18n();
  const glossary = useGlossary(lang);
  return (
    <div className={s.phases}>
      {phases.map((phase) => {
        const value = club.phases?.[phase.key];
        const name = localizeClubPhase(phase.key, td, phase.label);
        return (
          <div className={s.phase} key={phase.key}>
            <span>
              <RankingTrigger target={{ type: "phase", key: phase.key, base }}>
                {name}
              </RankingTrigger>
              <Hint
                text={explain(
                  { defence: "Défense du club", pressing: "Duels gagnés" }[
                    phase.key
                  ] || phase.label,
                  glossary,
                )}
                label={name}
              />
              <small>
                <PhaseRank clubs={dossier.clubs} phase={phase} value={value} />
              </small>
            </span>
            {value == null ? <span /> : <PercentileBar value={value} />}
            <strong>{value ?? "—"}</strong>
          </div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------- mirror bars */

/**
 * For / against reading, the core of a team: what the club produces on the
 * left, what it concedes on the right, league median as a tick on each side.
 */
export function MirrorBars({ dossier, rows, club = dossier.self }) {
  const { td, locale } = useI18n();
  const values = dossier.clubs;
  return (
    <div className={s.mirror}>
      <div className={s.mirrorHead}>
        <span />
        <span>{club.name}</span>
        <span />
        <span>{td("club.opponents")}</span>
        <span />
      </div>
      {rows.map(({ label, own, opp, digits = 1 }) => {
        const ownValue = club.values[own],
          oppValue = club.values[opp];
        const all = values
          .flatMap((c) => [c.values[own], c.values[opp]])
          .filter((v) => v != null);
        const max = Math.max(...all, ownValue || 0, oppValue || 0) || 1;
        const ownMedian = dossier.stats[own]?.median,
          oppMedian = dossier.stats[opp]?.median;
        const pct = (v) =>
          `${Math.max(0, Math.min(100, (100 * (v || 0)) / max))}%`;
        return (
          <div className={s.mirrorRow} key={label}>
            <span>{fmtNum(ownValue, digits, false, locale)}</span>
            <span className={s.mirrorTrack} data-side="own">
              <i style={{ width: pct(ownValue) }} />
              {ownMedian != null && (
                <b
                  style={{ right: pct(ownMedian) }}
                  title={td("club.leagueMedian")}
                />
              )}
            </span>
            <span className={s.mirrorLabel}>{label}</span>
            <span className={s.mirrorTrack} data-side="opp">
              <i style={{ width: pct(oppValue) }} />
              {oppMedian != null && (
                <b
                  style={{ left: pct(oppMedian) }}
                  title={td("club.leagueMedian")}
                />
              )}
            </span>
            <span>{fmtNum(oppValue, digits, false, locale)}</span>
          </div>
        );
      })}
      <p className={s.note}>{td("club.medianLineNote")}</p>
    </div>
  );
}

/* --------------------------------------------------------- league plot */

export function StylePlot({ dossier }) {
  const { td } = useI18n();
  return (
    <LeaguePlot
      dossier={dossier}
      x="possession"
      y="directness"
      fill
      quadrants={[
        [td("club.style.qDirectNoBall"), "top-left"],
        [td("club.style.qDirectBall"), "top-right"],
        [td("club.style.qShortNoBall"), "bottom-left"],
        [td("club.style.qPatientPoss"), "bottom-right"],
      ]}
    />
  );
}

/** Every league club placed on two indicators, crests as marks. */
export function LeaguePlot({
  dossier,
  x,
  y,
  invertY = false,
  xLabel,
  yLabel,
  quadrants = [],
  ratio,
  fill = false,
}) {
  const { td, locale } = useI18n();
  const [hover, setHover] = useState(null);
  const resolvedXLabel =
    xLabel || localizeClubMetricLabel(x, td, METRICS[x].label);
  const resolvedYLabel =
    yLabel || localizeClubMetricLabel(y, td, METRICS[y].label);
  const clubs = dossier.clubs.filter(
    (c) => Number.isFinite(c.values[x]) && Number.isFinite(c.values[y]),
  );
  if (!clubs.length)
    return <p className={s.muted}>{td("club.facts.noData")}</p>;
  const xs = clubs.map((c) => c.values[x]),
    ys = clubs.map((c) => c.values[y]);
  const pad = (lo, hi) => (hi - lo || 1) * 0.1;
  const x0 = Math.min(...xs) - pad(Math.min(...xs), Math.max(...xs)),
    x1 = Math.max(...xs) + pad(Math.min(...xs), Math.max(...xs));
  const y0 = Math.min(...ys) - pad(Math.min(...ys), Math.max(...ys)),
    y1 = Math.max(...ys) + pad(Math.min(...ys), Math.max(...ys));
  const m = { l: 8, r: 3, t: 4, b: 10 };
  const px = (v) => {
    const t = (v - x0) / (x1 - x0);
    return m.l + t * (100 - m.l - m.r);
  };
  const py = (v) => {
    const t = (v - y0) / (y1 - y0);
    return m.t + (invertY ? t : 1 - t) * (100 - m.t - m.b);
  };
  const mx = dossier.stats[x]?.median,
    my = dossier.stats[y]?.median;
  const ticks = (lo, hi) => [0.15, 0.5, 0.85].map((t) => lo + (hi - lo) * t);
  const guide = (axis, value, median = false) => {
    const vertical = axis === "x";
    const p = vertical ? px(value) : py(value);
    return (
      <line
        key={axis + (median ? "median" : value)}
        x1={vertical ? p : m.l}
        x2={vertical ? p : 100 - m.r}
        y1={vertical ? m.t : p}
        y2={vertical ? 100 - m.b : p}
        className={median ? s.plotMedian : s.plotGrid}
        vectorEffect="non-scaling-stroke"
      />
    );
  };
  return (
    <div
      className={fill ? `${s.plot} ${s.plotFill}` : s.plot}
      style={ratio && !fill ? { aspectRatio: ratio } : undefined}
      onMouseLeave={() => setHover(null)}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {ticks(x0, x1).map((v) => guide("x", v))}
        {ticks(y0, y1).map((v) => guide("y", v))}
        {mx != null && guide("x", mx, true)}
        {my != null && guide("y", my, true)}
      </svg>
      {ticks(x0, x1).map((v) => (
        <span
          key={`xl${v}`}
          className={s.plotAxis}
          style={{
            left: `${px(v)}%`,
            top: `${100 - m.b + 2}%`,
            transform: "translateX(-50%)",
          }}
        >
          {fmtNum(v, METRICS[x].digits, false, locale)}
        </span>
      ))}
      {ticks(y0, y1).map((v) => (
        <span
          key={`yl${v}`}
          className={s.plotAxis}
          style={{
            left: 0,
            top: `${py(v)}%`,
            transform: "translateY(-50%)",
          }}
        >
          {fmtNum(v, METRICS[y].digits, false, locale)}
        </span>
      ))}
      <span
        className={s.plotAxis}
        style={{
          right: `${m.r}%`,
          bottom: 0,
        }}
      >
        {resolvedXLabel} →
      </span>
      <span
        className={s.plotAxis}
        style={{
          left: `${m.l + 1}%`,
          top: 0,
        }}
      >
        {invertY ? "↓" : "↑"} {resolvedYLabel}
      </span>
      {quadrants.map(([text, corner]) => (
        <span
          key={text}
          className={s.quadrant}
          style={{
            [corner.includes("top") ? "top" : "bottom"]: corner.includes("top")
              ? `${m.t + 2}%`
              : `${m.b + 3}%`,
            [corner.includes("left") ? "left" : "right"]: corner.includes(
              "left",
            )
              ? `${m.l + 2}%`
              : `${m.r + 2}%`,
          }}
        >
          {text}
        </span>
      ))}
      {clubs.map((club) => (
        <span
          key={club.id}
          className={s.plotDot}
          // Every club shows its crest (user, 20 Nov 2026); a large referential draws them smaller.
          data-dense={clubs.length > 30 || undefined}
          data-self={club.id === dossier.id}
          style={{
            left: `${px(club.values[x])}%`,
            top: `${py(club.values[y])}%`,
          }}
          onMouseEnter={() => setHover(club)}
          tabIndex={0}
          onFocus={() => setHover(club)}
          onBlur={() => setHover(null)}
          aria-label={`${club.name} : ${formatClubMetric(METRICS[x], club.values[x], locale)}, ${formatClubMetric(METRICS[y], club.values[y], locale)}`}
        >
          <Crest club={club} />
        </span>
      ))}
      {clubs.includes(hover) && (
        <div
          className={s.plotTip}
          style={{
            left: `${px(hover.values[x])}%`,
            top: `${py(hover.values[y])}%`,
          }}
        >
          <strong>
            {hover.position}. {hover.name}
          </strong>
          <span>
            {localizeClubMetricLabel(x, td, METRICS[x].label)}{" "}
            <b>{formatClubMetric(METRICS[x], hover.values[x], locale)}</b>
          </span>
          <span>
            {localizeClubMetricLabel(y, td, METRICS[y].label)}{" "}
            <b>{formatClubMetric(METRICS[y], hover.values[y], locale)}</b>
          </span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------- style spectrum */

// A style axis drawn on a real scale (mock-up A, user, 22 Nov 2026): round graduations, the median, every club's crest
// at its value. Crests take lanes around the centre line in this order, each LANE px apart, a crest needing GAP px.
const SWARM = [0, 1, -1, 2, -2],
  LANE = 19,
  GAP = 19,
  EDGE = 16,
  MEDIAN_ROOM = 16;
const STEPS = [0.5, 1, 2, 2.5, 5, 10, 20];

/** Round graduations covering the values: the smallest step of STEPS giving at most six intervals, three marks at least. */
export function spectrumScale(values) {
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const step =
    STEPS.find((s) => (hi - lo) / s <= 6) ?? Math.ceil((hi - lo) / 60) * 10;
  const ticks = [];
  for (
    let k = Math.floor(lo / step + 1e-9);
    ticks.length < 3 || ticks.at(-1) < hi - 1e-9;
    k++
  )
    ticks.push(Math.round(k * step * 1e6) / 1e6);
  return ticks;
}

export function StyleSpectrum({
  dossier,
  club = dossier.self,
  axes = STYLE_AXES,
}) {
  // The club under the pointer, lit with its value on every axis.
  const [active, setActive] = useState(null);
  return (
    <div className={s.spectrum} data-active={active ? "" : undefined}>
      {axes.map((axis) => (
        <SpectrumRow
          key={axis.key}
          axis={axis}
          dossier={dossier}
          club={club}
          active={active}
          setActive={setActive}
        />
      ))}
    </div>
  );
}

function SpectrumRow({ axis, dossier, club, active, setActive }) {
  const { td, locale } = useI18n();
  const [ref, width] = useBoxWidth(640);
  const localizedAxis = localizeStyleAxis(axis, td);
  const metric = METRICS[axis.key];
  const metricLabel = localizeClubMetricLabel(axis.key, td, metric.label);
  const metricInfo = localizeClubMetricInfo(axis.key, td, metric.info);
  const value = club.values[axis.key];
  const others = dossier.clubs.filter(
    (c) => c.id !== club.id && c.values[axis.key] != null,
  );
  if (value == null || !others.length) return null;
  const all = [value, ...others.map((c) => c.values[axis.key])];
  const ticks = spectrumScale(all);
  const [lo, hi] = [ticks[0], ticks.at(-1)];
  const x = (v) => {
    const t = (v - lo) / (hi - lo);
    return EDGE + (axis.invert ? 1 - t : t) * (width - 2 * EDGE);
  };
  const mid = dossier.stats?.[axis.key]?.median ?? median(all);
  // Each crest on the first lane, in SWARM order, where it clears the last crest; past that, the freest lane.
  const last = new Map(),
    marks = [];
  for (const c of others
    .map((c) => ({ c, x: x(c.values[axis.key]) }))
    .sort((a, b) => a.x - b.x)) {
    let lane = SWARM.find((l) => !last.has(l) || c.x - last.get(l) >= GAP);
    if (lane == null)
      lane = SWARM.reduce((best, l) =>
        last.get(l) < last.get(best) ? l : best,
      );
    last.set(lane, c.x);
    marks.push({ ...c, lane });
  }
  const spread = Math.max(0, ...marks.map((m) => Math.abs(m.lane)));
  const swarm = Math.max(40, (2 * spread + 1) * LANE + 14);
  const centre = MEDIAN_ROOM + swarm / 2;
  const mark = (c, x, top, self) => {
    const on = active === c.id;
    const text = formatClubMetric(metric, c.values[axis.key], locale);
    return (
      <span
        key={c.id}
        className={self ? s.spectrumSelf : s.spectrumMark}
        data-club=""
        data-self={self ? "true" : undefined}
        data-name={c.name}
        data-value={text}
        data-raw={c.values[axis.key]}
        data-on={on ? "true" : undefined}
        role="img"
        aria-label={`${c.name} : ${text}`}
        style={{ left: x, top }}
        onPointerEnter={(e) => e.pointerType === "mouse" && setActive(c.id)}
        onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
        onPointerDown={(e) =>
          e.pointerType !== "mouse" && setActive(on ? null : c.id)
        }
      >
        <Crest club={c} label />
        {on && (
          <span className={s.spectrumTag} data-tag="">
            {c.name} · {text}
          </span>
        )}
      </span>
    );
  };
  return (
    <div className={s.spectrumRow} data-axis={axis.key} ref={ref}>
      <div className={s.spectrumTitle}>
        <strong>
          {metricLabel}
          <Info text={metricInfo} label={metric.label} name={metricLabel} />
        </strong>
        <span data-self-value="">
          {formatClubMetric(metric, value, locale)}
        </span>
      </div>
      <div
        className={s.spectrumTrack}
        data-track=""
        style={{ height: MEDIAN_ROOM + swarm }}
      >
        {(axis.invert ? [...ticks].reverse() : ticks).map((t) => (
          <span
            key={t}
            className={s.spectrumGrid}
            data-grid={t}
            style={{ left: x(t), top: MEDIAN_ROOM }}
          />
        ))}
        <span
          className={s.spectrumMedian}
          data-median={mid}
          style={{ left: x(mid), top: MEDIAN_ROOM }}
        />
        <span
          className={s.spectrumMedianLabel}
          data-median-label=""
          style={{ left: x(mid) }}
        >
          {td("club.medianPrefix", {
            value: formatClubMetric(metric, mid, locale),
          })}
        </span>
        {marks.map(({ c, x: at, lane }) => mark(c, at, centre + lane * LANE))}
        {mark(club, x(value), centre, true)}
      </div>
      <div className={s.spectrumAxis}>
        {/* Left to right as drawn; the two end labels held inside the row. */}
        {(axis.invert ? [...ticks].reverse() : ticks).map((t, i, list) => (
          <span
            key={t}
            data-tick={t}
            style={
              i === list.length - 1
                ? { right: 0 }
                : i === 0
                  ? { left: 0 }
                  : { left: x(t) }
            }
            data-edge={
              i === 0 ? "start" : i === list.length - 1 ? "end" : undefined
            }
          >
            {formatClubMetric(metric, t, locale).replace(/[,.]0(?=\D|$)/, "")}
          </span>
        ))}
      </div>
      <div className={s.spectrumEnds}>
        <span>← {axis.invert ? localizedAxis.high : localizedAxis.low}</span>
        <span>{axis.invert ? localizedAxis.low : localizedAxis.high} →</span>
      </div>
    </div>
  );
}

/** Plain-language tags derived from the style centiles. */
export function styleTags(club, td) {
  const c = club.centiles || {},
    tags = [];
  const tag = (value, high, low, threshold = 75) => {
    if (!Number.isFinite(value)) return;
    if (value >= threshold) tags.push(td(high));
    else if (low && value <= 100 - threshold) tags.push(td(low));
  };
  tag(c.possession, "club.tag.dominantPossession", "club.tag.withoutBall");
  tag(c.fieldTilt, "club.tag.oppHalf");
  tag(c.directness, "club.tag.directPlay", "club.tag.shortBuildup");
  tag(c.crosses, "club.tag.manyCrosses");
  tag(c.setShare, "club.tag.setPieceThreat");
  tag(c.xgPerShot, "club.tag.highShotQuality");
  tag(c.xga, "club.tag.tightDefence");
  tag(c.duels, "club.tag.duelWinner");
  tag(
    c.finishing,
    "club.tag.overperformingXg",
    "club.tag.underperformingXg",
    80,
  );
  return tags.slice(0, 6);
}

/* ---------------------------------------------------------- line chart */

const DAY_MS = 86_400_000;
const dayOf = (iso) => Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
const nextMonth = (time) => {
  const d = new Date(time);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};
/** A tick label: whole numbers bare, halves with their decimal. */
const tickText = (v, locale = "fr-FR") =>
  fmtNum(v, Number.isInteger(v) ? 0 : 1, false, locale);

const bothXg = (row) => row.own?.xg != null && row.opp?.xg != null;
const shortSeason = (season) =>
  String(season).replace(/^20(\d\d)\/20(\d\d)$/, "$1/$2");

/**
 * The mean of each match's last `size` matches, xG for and against, with how many matches it holds
 * (`n`) and how many come from the previous season (`fromPrev`). `lead` holds the previous season's
 * rows that complete the first windows; without it (null) a mean waits for `size` matches.
 */
function rollingMeans(rows, lead, size) {
  const series = [...(lead || []), ...rows],
    off = series.length - rows.length;
  return rows.map((row, i) => {
    const window = series.slice(Math.max(0, off + i - size + 1), off + i + 1);
    if (!lead && window.length < size) return null;
    return {
      for: window.reduce((sum, r) => sum + r.own.xg, 0) / window.length,
      against: window.reduce((sum, r) => sum + r.opp.xg, 0) / window.length,
      n: window.length,
      fromPrev: window.filter((r) => r.match.season !== row.match.season)
        .length,
    };
  });
}

/** What the card says a mean is made of. */
function meanLabel(mean, size, prevSeason, td) {
  const prev = mean.fromPrev
    ? td("club.xg.fromPrevSuffix", { count: mean.fromPrev, season: prevSeason })
    : "";
  return mean.n < size
    ? td(pluralKey("club.xg.meanOf", mean.n), { count: mean.n, prev })
    : td("club.xg.meanWindow", { size, prev });
}

/**
 * The club's xG for and against: each match a dot at its real date, the means over the last
 * `window` matches as two lines, the space between them coloured by the side ahead. Drawn at its
 * measured width; the match nearest the pointer gets its card.
 * `previous` (the previous season's rows; undefined while read) completes the first windows with
 * its last matches; without any, the first means are partial. Both are drawn dashed and fainter
 * until the first mean of `window` matches of the season alone.
 */
export function XgTrend({ rows, previous, window = 5 }) {
  const { td, locale } = useI18n();
  const [ref, width] = useBoxWidth(720);
  const [active, setActive] = useState(null);
  const usable = rows.filter(bothXg);
  if (!usable.length)
    return <p className={s.muted}>{td("club.xg.notSpecified")}</p>;
  const FOR = "var(--club)",
    AGAINST = "var(--chart-other)";
  const phone = width < 560;
  const height = phone ? 220 : 260;
  const m = { t: 12, r: phone ? 8 : 104, b: 26, l: 30 };
  const iw = width - m.l - m.r,
    ih = height - m.t - m.b;
  const days = usable.map((row) => dayOf(row.match.date));
  const pad = usable.length > 1 ? 4 * DAY_MS : 15 * DAY_MS;
  const t0 = days[0] - pad,
    t1 = days[days.length - 1] + pad;
  const x = (t) => m.l + ((t - t0) / (t1 - t0)) * iw;
  const xg = usable.map((row) => row.own.xg),
    xga = usable.map((row) => row.opp.xg);
  const first = usable[0]?.match.date;
  const lead =
    previous === undefined
      ? null
      : previous
          .filter((row) => bothXg(row) && row.match.date < first)
          .slice(-(window - 1));
  const means = rollingMeans(usable, lead, window);
  const meanFor = means.map((v) => v?.for ?? null),
    meanAgainst = means.map((v) => v?.against ?? null);
  const prevSeason = lead?.[0]?.match.season;
  // The first mean of `window` matches of this season alone: before it, the start is dashed.
  const pure = means.findIndex((v) => v && v.n === window && !v.fromPrev);
  const split = pure < 0 ? usable.length - 1 : pure;
  const leadKind =
    !means[0] || pure === 0 ? null : prevSeason ? "previous" : "partial";
  const peak = Math.max(0.5, ...xg, ...xga, ...meanFor, ...meanAgainst);
  let step = peak > 2.5 ? 1 : 0.5;
  if (peak / step > 6) step *= 2;
  const top = Math.max(Math.ceil(peak / step) * step, peak * 1.04);
  const ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
  const y = (v) => m.t + (1 - v / top) * ih;
  const months = [];
  for (let t = nextMonth(t0); t < t1; t = nextMonth(t)) months.push(t);
  const monthLabel = (t) =>
    formatLocalizedDate(new Date(t), locale, {
      month: "short",
      timeZone: "UTC",
    });
  const known = usable.map((_, i) => i).filter((i) => meanFor[i] != null);
  const line = (values, from = 0, to = usable.length - 1) =>
    known
      .filter((i) => i >= from && i <= to)
      .map((i, k) => `${k ? "L" : "M"}${x(days[i])},${y(values[i])}`)
      .join("");
  // The space between the two means, cut where they cross: blue where the club creates more.
  const gaps = [];
  for (let k = 0; k < known.length - 1; k++) {
    const i = known[k],
      j = known[k + 1];
    const lerp = (a, b, t) => a + (b - a) * t;
    const piece = (ta, tb) => {
      const [xa, xb] = [lerp(days[i], days[j], ta), lerp(days[i], days[j], tb)];
      const [fa, fb] = [
        lerp(meanFor[i], meanFor[j], ta),
        lerp(meanFor[i], meanFor[j], tb),
      ];
      const [ga, gb] = [
        lerp(meanAgainst[i], meanAgainst[j], ta),
        lerp(meanAgainst[i], meanAgainst[j], tb),
      ];
      gaps.push({
        d: `M${x(xa)},${y(fa)}L${x(xb)},${y(fb)}L${x(xb)},${y(gb)}L${x(xa)},${y(ga)}Z`,
        ahead: fa + fb >= ga + gb,
        faint: i < split,
      });
    };
    const d0 = meanFor[i] - meanAgainst[i],
      d1 = meanFor[j] - meanAgainst[j];
    if (d0 * d1 < 0) {
      const t = d0 / (d0 - d1);
      piece(0, t);
      piece(t, 1);
    } else piece(0, 1);
  }
  const last = usable.length - 1;
  const ends =
    meanFor[last] == null
      ? []
      : [
          ["for", meanFor[last], FOR, td("club.xg.for")],
          ["against", meanAgainst[last], AGAINST, td("club.xg.against")],
        ];
  // Labels at the right end, kept apart when the two means meet.
  let labelY = ends.map(([, v]) => y(v));
  if (ends.length && Math.abs(labelY[0] - labelY[1]) < 30) {
    const mid = (labelY[0] + labelY[1]) / 2;
    labelY =
      labelY[0] <= labelY[1] ? [mid - 15, mid + 15] : [mid + 15, mid - 15];
  }
  const pick = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    setActive(nearestIndex(days, x, event.clientX - box.left));
  };
  const row = active == null ? null : usable[active];
  return (
    <div ref={ref} className={s.xgTrend}>
      <div className={s.trendLegend} data-legend>
        <span>
          <i style={{ background: FOR }} />
          {td("club.xg.forMean", { window })}
        </span>
        <span>
          <i style={{ background: AGAINST }} />
          {td("club.xg.againstMean", { window })}
        </span>
        <span>
          <i className={s.legendDot} />
          {td("club.xg.oneMatch")}
        </span>
        {leadKind && (
          <span data-legend-lead={leadKind}>
            <i className={s.legendDash} />
            {leadKind === "previous"
              ? td("club.xg.withPrevSeason", {
                  season: shortSeason(prevSeason),
                })
              : td("club.xg.fewerMatches", { window })}
          </span>
        )}
      </div>
      <div className={s.xgPlot}>
        <svg
          data-chart="xg-trend"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={td("club.xg.chartAria", { window })}
          className={s.xgSvg}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={m.l}
                x2={width - m.r}
                y1={y(v)}
                y2={y(v)}
                stroke={v ? "var(--grid)" : "var(--border-strong)"}
                strokeDasharray={v ? "2 3" : undefined}
              />
              <text
                data-tick="y"
                x={m.l - 8}
                y={y(v) + 4}
                textAnchor="end"
                className={s.axisText}
              >
                {tickText(v, locale)}
              </text>
            </g>
          ))}
          {months.map((t) => (
            <g key={t}>
              <line
                x1={x(t)}
                x2={x(t)}
                y1={m.t}
                y2={height - m.b}
                stroke="var(--grid)"
                strokeDasharray="2 3"
              />
              <text x={x(t) + 4} y={height - 8} className={s.axisText}>
                {monthLabel(t)}
              </text>
            </g>
          ))}
          {(!months.length || x(months[0]) - m.l > 40) && (
            <text x={m.l + 2} y={height - 8} className={s.axisText}>
              {monthLabel(t0)}
            </text>
          )}
          {gaps.map((gap, i) => (
            <path
              key={i}
              d={gap.d}
              fill={gap.ahead ? FOR : AGAINST}
              opacity={gap.faint ? 0.08 : 0.2}
            />
          ))}
          {row && (
            <line
              x1={x(days[active])}
              x2={x(days[active])}
              y1={m.t}
              y2={height - m.b}
              stroke="var(--border-strong)"
            />
          )}
          {usable.map((r, i) => (
            <g
              key={r.match.id ?? i}
              opacity={active == null || active === i ? 1 : 0.6}
            >
              {[
                ["against", r.opp.xg, AGAINST],
                ["for", r.own.xg, FOR],
              ].map(([side, value, color]) => (
                <circle
                  key={side}
                  data-dot={side}
                  data-match={r.match.id}
                  cx={x(days[i])}
                  cy={y(value)}
                  r={active === i ? 4.5 : 3}
                  fill={color}
                  fillOpacity={active === i ? 1 : 0.55}
                />
              ))}
            </g>
          ))}
          {known.length > 1 &&
            [
              ["against", meanAgainst, AGAINST],
              ["for", meanFor, FOR],
            ].map(([key, values, color]) => (
              <g key={key}>
                {leadKind && (
                  <path
                    data-mean={key}
                    data-part="lead"
                    d={line(values, 0, split)}
                    fill="none"
                    stroke={color}
                    strokeWidth="2"
                    strokeDasharray="4 4"
                    strokeOpacity="0.6"
                    strokeLinejoin="round"
                  />
                )}
                {split < usable.length - 1 && (
                  <path
                    data-mean={key}
                    data-part="full"
                    d={line(values, leadKind ? split : 0)}
                    fill="none"
                    stroke={color}
                    strokeWidth="2.25"
                    strokeLinejoin="round"
                  />
                )}
              </g>
            ))}
          {ends.map(([key, v, color, label], k) => (
            <g key={key}>
              <circle
                cx={x(days[last])}
                cy={y(v)}
                r="4.5"
                fill={color}
                stroke="var(--bg)"
                strokeWidth="2"
              />
              {!phone && (
                <>
                  <text
                    data-end={key}
                    x={x(days[last]) + 12}
                    y={labelY[k] - 1}
                    className={s.endValue}
                  >
                    {fmtNum(v, 2, false, locale)}
                  </text>
                  <text
                    x={x(days[last]) + 12}
                    y={labelY[k] + 13}
                    className={s.axisText}
                  >
                    {label}
                  </text>
                </>
              )}
            </g>
          ))}
        </svg>
        {row && (
          <div
            className={`${s.plotTip} ${s.sideTip}`}
            data-tip
            data-flip={x(days[active]) > width / 2 || undefined}
            style={{ left: x(days[active]), top: height / 2 }}
          >
            <strong>
              {dateShort(row.match.date, locale)} ·{" "}
              {td(row.side === "home" ? "club.vsShort" : "club.atShort")}{" "}
              {row.opponent.name} {row.gf}–{row.ga}
            </strong>
            {row.match.league && (
              <small className={s.tipNote}>{row.match.league}</small>
            )}
            <span>
              {td("club.xg.for")} <b>{fmtNum(row.own.xg, 2, false, locale)}</b>
            </span>
            <span>
              {td("club.xg.against")}{" "}
              <b>{fmtNum(row.opp.xg, 2, false, locale)}</b>
            </span>
            {meanFor[active] != null && (
              <>
                <small className={s.plotTipRule}>
                  {meanLabel(means[active], window, prevSeason, td)}
                </small>
                <span>
                  {td("club.xg.forShort")}{" "}
                  <b>{fmtNum(meanFor[active], 2, false, locale)}</b>
                </span>
                <span>
                  {td("club.xg.againstShort")}{" "}
                  <b>{fmtNum(meanAgainst[active], 2, false, locale)}</b>
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------- goal periods */

export function GoalPeriods({ times }) {
  const { td } = useI18n();
  const labels = ["0–15′", "16–30′", "31–45′", "46–60′", "61–75′", "76–90′+"];
  const max = Math.max(1, ...times.for, ...times.against);
  return (
    <>
      <div className={s.trendLegend}>
        <span>
          <i style={{ background: "var(--club)" }} /> {td("club.goals.scored")}
        </span>
        <span>
          <i style={{ background: "var(--chart-other)" }} />{" "}
          {td("club.goals.conceded")}
        </span>
      </div>
      <div
        className={s.periods}
        role="table"
        aria-label={td("club.goals.periodsAria")}
      >
        {labels.map((label, i) => (
          <div className={s.period} key={label} role="row">
            <div className={s.periodBars} aria-hidden="true">
              <i style={{ height: `${(100 * times.for[i]) / max}%` }} />
              <i style={{ height: `${(100 * times.against[i]) / max}%` }} />
            </div>
            <span className={s.periodValues} role="cell">
              {times.for[i]} – {times.against[i]}
            </span>
            <span role="rowheader">{label}</span>
          </div>
        ))}
      </div>
    </>
  );
}

/* ----------------------------------------------------------- game state */

export function GameState({ states }) {
  const { td, lang, locale } = useI18n();
  // No match of known chronology: the time in each state is unknown, not 0 %.
  const { minutes, halves, halfMatches } = states;
  const total = minutes ? minutes.lead + minutes.level + minutes.behind : null;
  const pct = (v) => (total ? (100 * v) / total : 0);
  const pctSep = lang === "fr" ? " %" : "%";
  const share = (v) =>
    total ? `${fmtNum(pct(v), 0, false, locale)}${pctSep}` : "—";
  const wL = localizeResultLetter("V", lang);
  const dL = localizeResultLetter("N", lang);
  const lL = localizeResultLetter("D", lang);
  const line = (bucket) =>
    bucket.matches
      ? `${bucket.w}${wL} ${bucket.d}${dL} ${bucket.l}${lL} · ${fmtNum(bucket.points / bucket.matches, 2, false, locale)} ${td("club.state.ptsPerMatchShort")}`
      : "—";
  return (
    <div className={s.stack}>
      <div>
        <div className={s.stateBar} aria-hidden="true">
          <i style={{ width: `${pct(minutes?.lead)}%` }} />
          <i style={{ width: `${pct(minutes?.level)}%` }} />
          <i style={{ width: `${pct(minutes?.behind)}%` }} />
        </div>
        <div className={s.stateLegend}>
          <span>
            {td("club.state.leading")} <b>{share(minutes?.lead)}</b>
          </span>
          <span>
            {td("club.state.level")} <b>{share(minutes?.level)}</b>
          </span>
          <span>
            {td("club.state.behind")} <b>{share(minutes?.behind)}</b>
          </span>
          <span>{td("club.state.ofPlayingTime")}</span>
        </div>
      </div>
      <dl className={s.facts}>
        {[
          [td("club.state.scoredFirst"), states.scoredFirst],
          [td("club.state.concededFirst"), states.concededFirst],
        ].map(([label, bucket]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {bucket.matches}{" "}
              <small>
                {td(pluralKey("club.subs.matchWord", bucket.matches))}
              </small>
            </dd>
            <small>{line(bucket)}</small>
          </div>
        ))}
        <div>
          <dt>{td("club.state.pointsFromBehind")}</dt>
          <dd>{states.pointsFromBehind}</dd>
          <small>
            {td("club.state.comebacksNote", { count: states.comebacks.length })}
          </small>
        </div>
        <div>
          <dt>{td("club.state.pointsDropped")}</dt>
          <dd>{states.pointsDropped}</dd>
          <small>
            {td("club.state.collapsesNote", { count: states.collapses.length })}
          </small>
        </div>
        {halfMatches > 0 &&
          [
            [td("club.state.firstHalf"), halves.first],
            [td("club.state.secondHalf"), halves.second],
          ].map(([label, half]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {half.gf - half.ga > 0 ? "+" : ""}
                {half.gf - half.ga}{" "}
                <small>{td("club.state.goalDiffUnit")}</small>
              </dd>
              <small>
                {td("club.state.scoredConceded", {
                  gf: half.gf,
                  ga: half.ga,
                })}
              </small>
            </div>
          ))}
      </dl>
      <p className={s.note}>
        {td("club.state.chronoNote", { count: states.matches })}
        {halfMatches > 0 &&
          (halfMatches < states.matches
            ? td("club.state.halftimeClausePart", {
                part: halfMatches,
                htPts: halves.halfTimePoints,
                pts: halves.points,
              })
            : td("club.state.halftimeClauseAll", {
                htPts: halves.halfTimePoints,
                pts: halves.points,
              }))}
      </p>
    </div>
  );
}

/* ------------------------------------------------------- shots, maps */

const OUTCOME_KEY = {
  goal: "club.shots.outcome.goal",
  saved: "club.shots.outcome.saved",
  off: "club.shots.outcome.off",
  blocked: "club.shots.outcome.blocked",
};

/** A shot's mark radius in pixels, by its xG: the same on every screen, so the key holds. */
const shotRadius = (xg) => 2 + Math.sqrt(Math.max(0, xg)) * 17;
const located = (shot) => Number.isFinite(shot.x) && Number.isFinite(shot.y);
const withinPitch = (shot) => shot.x <= 40;

/** Half pitch for a whole season of team shots, drawn at its measured width: goals filled in the
 * side's colour, saved shots filled grey, the others hollow; size by xG; a dashed arc at the
 * shots' mean distance; the shot nearest the pointer gets its card. */
function TeamShotMap({ side, title, shots, goalColor, depth }) {
  const { td, locale } = useI18n();
  const [ref, measured] = useBoxWidth(560);
  const [selected, setActive] = useState(null);
  const clip = useId();
  const w = Math.min(measured, 600);
  const points = shots.filter(located);
  const near = points.filter(withinPitch);
  const active = near.includes(selected) ? selected : null;
  const dist = (shot) => Math.hypot(shot.x, shot.y - 34);
  const total = sumKnown(shots.map((shot) => shot.xg));
  const goals = shots.filter((shot) => shot.outcome === "goal").length;
  const meanDist = points.length
    ? points.reduce((sum, shot) => sum + dist(shot), 0) / points.length
    : null;
  const k = w / 68;
  const top = 2.6 * k;
  const h = top + depth * k;
  const X = (across) => across * k,
    // In acting_ltr, y = 0 is the attacker's right touchline and y = 68 the left;
    // facing the goal at the top of the SVG, invert y so left stays on the left.
    shotX = (shot) => X(68 - Math.min(68, Math.max(0, shot.y))),
    Y = (out) => top + out * k;
  const radius = (shot) => (Number.isFinite(shot.xg) ? shotRadius(shot.xg) : 2);
  const kind = ({ outcome }) =>
    outcome === "off" || outcome === "blocked"
      ? "miss"
      : (outcome ?? "unknown");
  const order = { unknown: 0, miss: 1, saved: 2, goal: 3 };
  const drawn = [...near].sort(
    (a, b) =>
      order[kind(a)] - order[kind(b)] ||
      (Number.isFinite(b.xg) ? b.xg : -1) - (Number.isFinite(a.xg) ? a.xg : -1),
  );
  const pick = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - box.left,
      py = event.clientY - box.top;
    let best = null,
      bestD = Infinity;
    for (const shot of near) {
      const d = Math.hypot(shotX(shot) - px, Y(shot.x) - py) - radius(shot);
      if (d < bestD) [best, bestD] = [shot, d];
    }
    setActive(bestD <= 10 ? best : null);
  };
  const line = {
    fill: "none",
    stroke: "var(--pitch-line)",
    strokeWidth: 1.25,
  };
  const figures = [
    ["shots", td("club.shots.fig.shots"), String(shots.length)],
    ["xg", "xG", fmtNum(total, 1, false, locale)],
    ["goals", td("club.shots.fig.goals"), String(goals)],
    [
      "diff",
      td("club.shots.fig.diff"),
      total == null
        ? "—"
        : fmtNum(goals - total, 1, true, locale).replace("-", "−"),
    ],
    [
      "perShot",
      td("club.shots.fig.perShot"),
      total == null || !shots.length
        ? "—"
        : fmtNum(total / shots.length, 2, false, locale),
    ],
    [
      "distance",
      td("club.shots.fig.avgDist"),
      meanDist == null ? "—" : `${fmtNum(meanDist, 1, false, locale)} m`,
    ],
  ];
  const arcLabel = meanDist != null && meanDist < depth - 1;
  return (
    <div data-shotmap={side} className={s.shotMap}>
      <strong className={s.shotTitle}>
        {title}
        {near.length < shots.length && (
          <small>
            {" "}
            · {near.length} / {shots.length} (≤ 40 m)
          </small>
        )}
      </strong>
      <dl className={s.shotFigures}>
        {figures.map(([key, label, value]) => (
          <div key={key} data-figure={key}>
            <dt>{label}</dt>
            <dd>
              <b>{value}</b>
            </dd>
          </div>
        ))}
      </dl>
      <div ref={ref} className={s.shotPlot}>
        <svg
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-label={td("club.shots.aria", {
            title,
            shots: shots.length,
            xg: fmtNum(total, 1, false, locale),
            goals,
          })}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
        >
          <defs>
            <clipPath id={clip}>
              <rect x="0" y={top} width={w} height={depth * k} />
            </clipPath>
          </defs>
          <rect
            x="0"
            y={top}
            width={w}
            height={depth * k}
            fill="var(--pitch)"
          />
          <line x1="0" x2={w} y1={top} y2={top} {...line} />
          <rect
            x={X(13.85)}
            y={top}
            width={40.3 * k}
            height={16.5 * k}
            {...line}
          />
          <rect
            x={X(24.85)}
            y={top}
            width={18.3 * k}
            height={5.5 * k}
            {...line}
          />
          <path
            d={`M${X(34 - 7.3)} ${Y(16.5)}A${9.15 * k} ${9.15 * k} 0 0 0 ${X(34 + 7.3)} ${Y(16.5)}`}
            {...line}
          />
          <circle cx={X(34)} cy={Y(11)} r="1.6" fill="var(--pitch-line)" />
          <rect
            x={X(30.34)}
            y={top - 2.2 * k}
            width={7.32 * k}
            height={2.2 * k}
            fill="none"
            stroke="var(--muted)"
            strokeWidth="1.5"
          />
          {meanDist != null && (
            <g clipPath={`url(#${clip})`}>
              <circle
                data-arc
                cx={X(34)}
                cy={top}
                r={meanDist * k}
                fill="none"
                stroke="var(--muted)"
                strokeDasharray="3 4"
                opacity="0.7"
              />
            </g>
          )}
          {arcLabel && (
            <text
              x={X(34) + meanDist * k * Math.cos(Math.PI * 0.08) + 6}
              y={top + meanDist * k * Math.sin(Math.PI * 0.08) + 4}
              className={s.axisText}
            >
              {fmtNum(meanDist, 1, false, locale)} m
            </text>
          )}
          {drawn.map((shot) => {
            const mark = kind(shot);
            const cx = shotX(shot),
              cy = Y(shot.x),
              r = radius(shot);
            const key = shot.markId ?? shot.id;
            const dash = Number.isFinite(shot.xg) ? undefined : "2 2";
            if (mark === "unknown")
              return (
                <rect
                  key={key}
                  data-mark={mark}
                  x={cx - r}
                  y={cy - r}
                  width={2 * r}
                  height={2 * r}
                  fill="none"
                  stroke="var(--muted)"
                  strokeDasharray={dash}
                />
              );
            return (
              <circle
                key={key}
                data-mark={mark}
                cx={cx}
                cy={cy}
                r={r}
                fill={
                  mark === "goal"
                    ? goalColor
                    : mark === "saved"
                      ? "var(--muted-light)"
                      : "none"
                }
                fillOpacity={mark === "saved" ? 0.45 : undefined}
                stroke={mark === "miss" ? "var(--muted)" : "var(--pitch)"}
                strokeOpacity={mark === "miss" ? 0.6 : undefined}
                strokeWidth={mark === "goal" ? 1.5 : 1}
                strokeDasharray={dash}
              />
            );
          })}
          {active && (
            <circle
              cx={shotX(active)}
              cy={Y(active.x)}
              r={radius(active) + 3}
              fill="none"
              stroke="var(--ink-strong)"
              strokeWidth="1.5"
            />
          )}
        </svg>
        {active && (
          <div
            className={`${s.plotTip} ${s.sideTip}`}
            data-tip
            data-flip={shotX(active) > w / 2 || undefined}
            style={{ left: shotX(active), top: Y(active.x) }}
          >
            <strong>
              {active.player || "—"}
              {active.minute != null ? ` · ${active.minute}′` : ""}
            </strong>
            <small className={s.tipNote}>
              {[dateShort(active.date, locale), active.opponent]
                .filter(Boolean)
                .join(" · ")}
            </small>
            <span>
              {td("chart.outcomeLabel")}{" "}
              <b>
                {OUTCOME_KEY[active.outcome]
                  ? td(OUTCOME_KEY[active.outcome])
                  : "—"}
              </b>
            </span>
            <span>
              xG{" "}
              <b>
                {Number.isFinite(active.xg)
                  ? fmtNum(active.xg, 2, false, locale)
                  : td("club.shots.unavailable")}
              </b>
            </span>
            <span>
              {td("chart.situationLabel")}{" "}
              <b>{localizeShotSituation(active.situation, td)}</b>
            </span>
            <span>
              {td("club.shots.distanceLabel")}{" "}
              <b>{fmtNum(dist(active), 1, false, locale)} m</b>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function DetailPending({ state, lines = 4 }) {
  const { td } = useI18n();
  return state?.status === "error" ? (
    <ClubLoading state={state} compact />
  ) : (
    <Skeleton label={td("club.loading.club")} lines={lines} />
  );
}

export function ShotMapCard({ dossier, detailState }) {
  const { td } = useI18n();
  return (
    <Card
      title={td("club.matches.shotMapsTitle")}
      term="Cartes des tirs"
      text={td("club.matches.allComps")}
    >
      {dossier.detailed === false ? (
        <DetailPending state={detailState} />
      ) : (
        <ShotPair profile={dossier.shotsAll} />
      )}
    </Card>
  );
}

export function ShotPair({ profile, own, against }) {
  const { td, locale } = useI18n();
  if (profile.matches === 0)
    return <p className={s.muted}>{td("match.shotsUnavailable")}</p>;
  const ownTitle = own || td("club.shots.clubOwn");
  const againstTitle = against || td("club.shots.conceded");
  // One depth for both halves, fitted to the farthest shot drawn: the two maps compare.
  const drawn = [...profile.mapFor, ...profile.mapAgainst]
    .filter(located)
    .filter(withinPitch);
  const far = drawn.map((shot) => shot.x);
  const depth = Math.min(40, Math.max(28, Math.ceil(Math.max(0, ...far) + 2)));
  return (
    <div className={s.shotPair}>
      {localizePartOf(profile.matches, profile.totalMatches, td)}
      <div className={s.pitchPair}>
        <TeamShotMap
          side="for"
          title={ownTitle}
          shots={profile.mapFor}
          goalColor="var(--club)"
          depth={depth}
        />
        <TeamShotMap
          side="against"
          title={againstTitle}
          shots={profile.mapAgainst}
          goalColor="var(--chart-other)"
          depth={depth}
        />
      </div>
      <div className={s.trendLegend}>
        <span>
          <i className={s.legendDot} style={{ background: "var(--club)" }} />{" "}
          {td("club.shots.legendGoalFor")}
        </span>
        <span>
          <i
            className={s.legendDot}
            style={{ background: "var(--chart-other)" }}
          />{" "}
          {td("club.shots.legendGoalAgainst")}
        </span>
        <span>
          <i
            className={s.legendDot}
            style={{
              background:
                "color-mix(in srgb, var(--muted-light) 55%, transparent)",
            }}
          />{" "}
          {td("club.shots.legendSaved")}
        </span>
        <span>
          <i className={s.legendRing} /> {td("club.shots.legendOffBlocked")}
        </span>
        {drawn.some((shot) => !shot.outcome) && (
          <span>□ {td("chart.outcomeLabel")} —</span>
        )}
        <span>
          <i className={s.legendDash} /> {td("club.shots.legendAvgDist")}
        </span>
        <span className={s.sizeKey}>
          {td("club.shots.legendSizeXg")}
          {[0.05, 0.2, 0.5].map((v) => (
            <span key={v}>
              <i
                style={{ width: 2 * shotRadius(v), height: 2 * shotRadius(v) }}
              />
              {fmtNum(v, 2, false, locale)}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

export function SituationTable({ profile }) {
  const { td, locale } = useI18n();
  if (profile.matches === 0)
    return <p className={s.muted}>{td("match.shotsUnavailable")}</p>;
  // The source almost never tells a counter-attack or a direct free kick apart: none counted is unknown, not zero.
  const keys = Object.keys(SITUATION_LABELS).filter(
    (key) =>
      !["fastBreak", "freeKick"].includes(key) ||
      profile.for[key]?.shots ||
      profile.against[key]?.shots,
  );
  if (profile.unclassified.for.shots || profile.unclassified.against.shots)
    keys.push("unclassified");
  return (
    <div className={s.tableScroll}>
      {localizePartOf(profile.matches, profile.totalMatches, td)}
      <table className={s.table}>
        <caption className="sr-only">{td("club.sitTable.caption")}</caption>
        <thead>
          <tr>
            <th scope="col">
              <Term label="Situation">{td("chart.situationLabel")}</Term>
            </th>
            <th scope="col">
              <Term label="Tirs pour">{td("club.sitTable.shotsFor")}</Term>
            </th>
            <th scope="col">
              <Term label="xG pour">{td("club.sitTable.xgFor")}</Term>
            </th>
            <th scope="col">
              <Term label="Buts">{td("club.shots.fig.goals")}</Term>
            </th>
            <th scope="col">
              <Term label="Tirs contre">
                {td("club.sitTable.shotsAgainst")}
              </Term>
            </th>
            <th scope="col">
              <Term label="xG contre">{td("club.sitTable.xgAgainst")}</Term>
            </th>
            <th scope="col">
              <Term label="Encaissés">{td("club.sitTable.conceded")}</Term>
            </th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr key={key}>
              <th scope="row">
                {SITUATION_LABELS[key]
                  ? localizeSituationKey(key, td, SITUATION_LABELS[key])
                  : "—"}
              </th>
              {["for", "against"].map((side) => {
                const bucket = profile[side][key] ?? profile.unclassified[side];
                return (
                  <React.Fragment key={side}>
                    <td>{bucket.shots}</td>
                    <td>{fmtNum(bucket.xg, 1, false, locale)}</td>
                    <td>{bucket.goals}</td>
                  </React.Fragment>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* --------------------------------------------------------------- matches */

/**
 * A club match row: a link to the match's page (as MatchLink), or a plain row when the
 * match has no page.
 */
export function MatchRowLink({ match, className, children }) {
  const f = useFootballData();
  const upcoming = match.status === "not_started" && !withoutResult(match);
  if (!match.id || String(match.id).startsWith("uefa:"))
    return <div className={className}>{children}</div>;
  return (
    <Link
      prefetch={false}
      className={`${className} ${s.matchLink}`}
      href={f.href("/matchs/", {
        tab: upcoming ? "upcoming" : "results",
        ...(upcoming ? { from: "upcoming" } : {}),
        id: match.id,
        competition: match.league?.id || match.leagueId || "",
        sourceSeason: match.season || "",
      })}
    >
      {children}
    </Link>
  );
}

export function MatchRows({ rows, limit, competitionName = true }) {
  const { td, lang, locale } = useI18n();
  const max = Math.max(
    1,
    ...rows.flatMap((row) => (row.own ? [row.own.xg, row.opp.xg] : [])),
  );
  return (
    <div className={s.matchList}>
      {[...rows]
        .reverse()
        .slice(0, limit)
        .map((row) => (
          <MatchRowLink
            className={s.matchRow}
            key={row.match.id}
            match={row.match}
          >
            <span className={s.matchDate}>
              {dateShort(row.match.date, locale)}
            </span>
            <span className={s.form}>
              <span data-result={row.result}>
                {localizeResultLetter(row.result, lang)}
              </span>
            </span>
            <span className={s.matchOpp}>
              <Crest club={row.opponent} />
              <span>
                {row.opponent.name}{" "}
                <small>
                  {td(row.side === "home" ? "club.homeAbbr" : "club.awayAbbr")}
                </small>
              </span>
            </span>
            <span className={s.matchScore}>
              {row.gf}–{row.ga}
            </span>
            <span
              title={
                row.own
                  ? `xG ${fmtNum(row.own.xg, 2, false, locale)} – ${fmtNum(row.opp.xg, 2, false, locale)}`
                  : td("club.xgUnpublished")
              }
            >
              {row.own ? (
                <>
                  <span className={s.xgBar}>
                    <span>
                      <i style={{ width: `${(100 * row.own.xg) / max}%` }} />
                    </span>
                    <span>
                      <i style={{ width: `${(100 * row.opp.xg) / max}%` }} />
                    </span>
                  </span>
                  <small className={s.muted} style={{ fontSize: 11 }}>
                    xG {fmtNum(row.own.xg, 2, false, locale)} –{" "}
                    {fmtNum(row.opp.xg, 2, false, locale)}
                  </small>
                </>
              ) : (
                <small className={s.muted}>{td("club.xgUnpublished")}</small>
              )}
            </span>
            <span className={s.matchComp}>
              {competitionName ? row.match.league : ""}
            </span>
          </MatchRowLink>
        ))}
    </div>
  );
}

/* ----------------------------------------------------------------- squad */

/** `mark(playerId)`: what stands beside a player's name (the squad tab: his absence's mark), or nothing. */
export function SquadTable({ dossier, mark = null }) {
  const f = useFootballData();
  const { t, td, lang, locale } = useI18n();
  const { possibleMinutes, profiles } = dossier.squad;
  const rows = profiles.filter((p) => p.minutes > 0);
  const pctSep = lang === "fr" ? " %" : "%";
  return (
    <div className={s.tableScroll}>
      <table className={s.table}>
        <caption className="sr-only">{td("club.squadTable.caption")}</caption>
        <thead>
          <tr>
            <th scope="col">
              <Term label="Joueur">{td("club.squadTable.player")}</Term>
            </th>
            <th scope="col">
              <Term label="MJ">{td("club.squadTable.mp")}</Term>
            </th>
            <th scope="col">
              <Term label="Tit.">{td("club.squadTable.starts")}</Term>
            </th>
            <th scope="col">
              <Term label="Minutes">{td("club.squadTable.minutes")}</Term>
            </th>
            <th scope="col">
              <Term label="Participation">
                {td("club.squadTable.timeShare")}
              </Term>
            </th>
            <th scope="col">
              <Term label="Buts">{td("club.shots.fig.goals")}</Term>
            </th>
            <th scope="col">
              <Term label="PD">{td("club.squadTable.assists")}</Term>
            </th>
            <th scope="col">
              <Term>xG + xA</Term>
            </th>
            <th scope="col">
              <Term label="Score Agonetic">{t("players.colVegaScore")}</Term>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((player) => {
            const share =
              player.minutes <= possibleMinutes
                ? (100 * player.minutes) / possibleMinutes
                : null;
            const sum = (key) =>
              player.stats[key]?.count === player.matches
                ? player.stats[key].sum
                : null;
            return (
              <tr key={player.id}>
                <th scope="row">
                  <Link
                    prefetch={false}
                    className={s.player}
                    href={f.href("/joueurs/", { id: player.id, q: "" })}
                  >
                    <Picture
                      name={player.name}
                      url={player.imageUrl}
                      className={s.avatar}
                      round
                    />
                    <span>
                      <strong>
                        {player.name}
                        {mark?.(player.id)}
                      </strong>
                      <small>
                        {player.role?.label
                          ? localizePositionBucket(player.role.label, t)
                          : td("club.roleUnknown")}
                      </small>
                    </span>
                  </Link>
                </th>
                <td>{player.matches}</td>
                <td>{player.knownStarts ? player.starts : "—"}</td>
                <td>{fmtNum(player.minutes, 0, false, locale)}</td>
                <td>
                  {share == null ? (
                    "—"
                  ) : (
                    <span className={s.share}>
                      <span>
                        <i style={{ width: `${share}%` }} />
                      </span>
                      {fmtNum(share, 0, false, locale)}
                      {pctSep}
                    </span>
                  )}
                </td>
                <td>{fmtNum(sum("goals"), 0, false, locale)}</td>
                <td>{fmtNum(sum("assists"), 0, false, locale)}</td>
                <td>
                  {fmtNum(sumKnown([sum("xg"), sum("xa")]), 1, false, locale)}
                </td>
                <td>
                  {player.score == null ? (
                    "—"
                  ) : (
                    <Grade
                      value={player.score}
                      title={t("players.scoreTitle")}
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* --------------------------------------------------------- league table */

/** A table's club: a link to its page, except the club the page is about. */
function ClubCell({ club, self, position, withLeague = false }) {
  const f = useFootballData();
  const children = (
    <>
      <span className={s.muted} style={{ width: 18, textAlign: "right" }}>
        {position}
      </span>
      <Crest club={club} />
      <span title={club.name}>
        {clubLabel(club.name)}
        {withLeague && (
          <small className={s.muted}> · {club.league?.name}</small>
        )}
      </span>
    </>
  );
  if (self || !club.id) return <span className={s.clubCell}>{children}</span>;
  return (
    <Link
      prefetch={false}
      className={`${s.clubCell} ${s.clubLink}`}
      href={f.href("/clubs/", {
        id: club.id,
        clubView: "",
        clubScope: "",
        vs: "",
      })}
    >
      {children}
    </Link>
  );
}

export function LeagueTable({ dossier, sort = "points", compact = false }) {
  const { td, locale } = useI18n();
  const rows = [...dossier.clubs].sort((a, b) =>
    sort === "xpts" ? a.xptsPosition - b.xptsPosition : a.position - b.position,
  );
  // Points beside xPts, and xG for beside xG against, on the same matches (club-supported.js).
  const tone = (value) =>
    Number.isFinite(value) && value !== 0
      ? value > 0
        ? s.up
        : s.down
      : undefined;
  return (
    <div className={s.tableScroll}>
      <table className={s.table}>
        <caption className="sr-only">{td("club.leagueTable.caption")}</caption>
        <thead>
          <tr>
            <th scope="col">
              {sort === "xpts" ? (
                <Term label="Rang aux xPts">
                  {td("club.leagueTable.xptsRankClub")}
                </Term>
              ) : (
                td("club.leagueTable.club")
              )}
            </th>
            <th scope="col">
              {sort === "xpts" ? (
                <Term label="Réel">{td("club.leagueTable.actual")}</Term>
              ) : (
                <Term hint={td("club.leagueTable.xptsRankHint")}>xPts</Term>
              )}
            </th>
            <th scope="col">
              <Term label="MJ">{td("club.squadTable.mp")}</Term>
            </th>
            <th scope="col">
              <Term label="Pts">{td("club.leagueTable.pts")}</Term>
            </th>
            <th scope="col">
              <Term>xPts</Term>
            </th>
            <th scope="col">
              <Term label="Écart">{td("club.leagueTable.gap")}</Term>
            </th>
            {!compact && (
              <th scope="col">
                <Term label="Diff.">{td("club.leagueTable.diff")}</Term>
              </th>
            )}
            {!compact && (
              <th scope="col">
                <Term label="Diff. xG / match">
                  {td("club.kpi.diffXgMatch")}
                </Term>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((club, i) => {
            const paired = pairedPoints(club),
              xg = pairedXg(club);
            const part = localizePartOf(
              paired.matches,
              club.record.matches,
              td,
            );
            const partTitle = part
              ? td("club.leagueTable.partMissingXg", { part })
              : undefined;
            const xgPart = localizePartOf(xg.matches, club.record.matches, td);
            return (
              <tr key={club.id} data-self={club.id === dossier.id}>
                <th scope="row">
                  <ClubCell
                    club={club}
                    self={club.id === dossier.id}
                    position={i + 1}
                  />
                </th>
                <td className={s.muted}>
                  {sort === "xpts" ? club.position : club.xptsPosition}
                  {sort === "xpts" && club.position !== club.xptsPosition && (
                    <small
                      className={
                        club.position < club.xptsPosition ? s.up : s.down
                      }
                      title={
                        club.position < club.xptsPosition
                          ? td("club.leagueTable.betterThanXpts")
                          : td("club.leagueTable.worseThanXpts")
                      }
                    >
                      {" "}
                      {club.position < club.xptsPosition ? "▲" : "▼"}
                    </small>
                  )}
                </td>
                <td>{club.record.matches}</td>
                <td
                  title={
                    club.record.deducted
                      ? td(
                          pluralKey(
                            "comp.hist.pointsDeducted",
                            club.record.deducted,
                          ),
                          { count: club.record.deducted },
                        )
                      : undefined
                  }
                >
                  {club.record.points}
                  {club.record.deducted ? "*" : ""}
                </td>
                <td title={partTitle}>
                  {fmtNum(paired.expected, 1, false, locale)}
                </td>
                <td className={tone(paired.delta)} title={partTitle}>
                  {fmtNum(paired.delta, 1, true, locale)}
                </td>
                {!compact && (
                  <td>
                    {fmtNum(club.record.gf - club.record.ga, 0, true, locale)}
                  </td>
                )}
                {!compact && (
                  <td
                    title={
                      xgPart
                        ? td("club.leagueTable.partOn", { part: xgPart })
                        : undefined
                    }
                  >
                    {fmtNum(xg.perMatch, 1, true, locale)}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Several leagues in one pool: totals and table positions do not compare. */
export const mixedReferential = (dossier) => {
  const ref = dossier.referential;
  return Boolean(ref && (ref.europe || ref.multi || ref.inserted));
};

/**
 * Expected table of a mixed referential. Leagues differ in calendar and
 * size, so no cross-league position: each club's gap to its expected points
 * per match (comparable everywhere), with its positions in its own league.
 */
export function ExpectedGapTable({ dossier }) {
  const { td, lang, locale } = useI18n();
  // Per match on the matches whose xPts is known; unknown without one (club-supported.js).
  const per = (club, key) => {
    const paired = pairedPoints(club);
    return paired.matches && Number.isFinite(paired[key])
      ? paired[key] / paired.matches
      : null;
  };
  const gap = (club) => per(club, "delta");
  const rows = [...dossier.clubs].sort(
    (a, b) => (gap(b) ?? -Infinity) - (gap(a) ?? -Infinity),
  );
  return (
    <div className={s.tableScroll}>
      <table className={s.table}>
        <caption className="sr-only">{td("club.gapTable.caption")}</caption>
        <thead>
          <tr>
            <th scope="col">
              <Term label="Club">{td("club.leagueTable.club")}</Term>
            </th>
            <th scope="col">
              <Term label="Champ. réel · xPts">
                {td("club.gapTable.leagueRealXpts")}
              </Term>
            </th>
            <th scope="col">
              <Term label="MJ">{td("club.squadTable.mp")}</Term>
            </th>
            <th scope="col">
              <Term label="Pts / m">{td("club.gapTable.ptsPerM")}</Term>
            </th>
            <th scope="col">
              <Term label="xPts / m">{td("club.gapTable.xptsPerM")}</Term>
            </th>
            <th scope="col">
              <Term label="Écart / m">{td("club.gapTable.gapPerM")}</Term>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((club, i) => {
            const g = gap(club);
            return (
              <tr key={club.id} data-self={club.id === dossier.id}>
                <th scope="row">
                  <ClubCell
                    club={club}
                    self={club.id === dossier.id}
                    position={i + 1}
                    withLeague
                  />
                </th>
                <td className={s.muted}>
                  {club.leaguePosition
                    ? `${ordinal(club.leaguePosition, lang)} · ${ordinal(club.leagueXptsPosition, lang)}`
                    : "—"}
                </td>
                <td>{club.record.matches}</td>
                <td>{fmtNum(per(club, "actual"), 2, false, locale)}</td>
                <td>{fmtNum(per(club, "expected"), 2, false, locale)}</td>
                <td className={g > 0 ? s.up : g < 0 ? s.down : undefined}>
                  {fmtNum(g, 2, true, locale)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
