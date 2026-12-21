"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { isNumber } from "../services/format.js";
import {
  matchedShotGames,
  shotOutcome,
  shotPosition,
  shotSituation,
  strikeQuality,
} from "../services/season-shots.js";
import { Segments } from "./UI.jsx";
import Icon from "./Icon.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatLocalizedNumber,
  formatDayMonthIso,
  formatShortIsoDate,
  localizeShotOutcome,
} from "../i18n/details-client.js";
import styles from "./SeasonShots.module.css";

const PITCH_LENGTH = 105;
const PITCH_WIDTH = 68;
const HALF_PITCH = PITCH_LENGTH / 2;
const FILTERS = [
  { value: "all", key: "player.shots.filterAll", color: styles.all },
  { value: "But", key: "player.shots.filterGoal", color: styles.goal },
  {
    value: "Cadré sans but",
    key: "player.shots.filterTarget",
    color: styles.target,
  },
  { value: "Non cadré", key: "player.shots.filterMiss", color: styles.miss },
  { value: "Bloqué", key: "player.shots.filterBlocked", color: styles.blocked },
  { value: "Poteau", key: "player.shots.filterPost", color: styles.post },
  {
    value: "Contre son camp",
    key: "player.shots.filterOwn",
    color: styles.own,
    optional: true,
  },
  {
    value: "Résultat inconnu",
    key: "player.shots.filterUnknown",
    color: styles.unknown,
    optional: true,
  },
];
const COLORS = new Map(FILTERS.map(({ value, color }) => [value, color]));
const distanceLabel = (pos, locale) =>
  pos?.distance != null
    ? `${formatLocalizedNumber(pos.distance, 1, locale)} m`
    : "—";
const minuteLabel = (minute, locale) =>
  isNumber(minute) ? `${formatLocalizedNumber(minute, 0, locale)}′` : "";

function PitchEnd() {
  return (
    <>
      <path
        className={styles.stripes}
        d="M0 3.75h68M0 18.75h68M0 33.75h68M0 48.75h68"
      />
      <path
        className={styles.lines}
        d="M13.84 0v16.5h40.32V0M24.84 0v5.5h18.32V0M26.69 16.5a9.15 9.15 0 0 0 14.62 0M30.34 0v-2h7.32v2"
      />
      <circle className={styles.pitchSpot} cx="34" cy="11" r=".23" />
    </>
  );
}

function ShotMap({
  placed,
  selected,
  count,
  directionKnown,
  halfPitch,
  select,
}) {
  const { td, locale } = useI18n();
  const depth = halfPitch ? HALF_PITCH : PITCH_LENGTH;
  const keyboardShot = selected?.point ? selected : placed[0];
  const selectedPoint = selected?.point;
  return (
    <figure className={styles.figure}>
      <div className={styles.pitchHeader}>
        <span>
          {halfPitch
            ? td("player.shots.halfPitch")
            : td("player.shots.fullPitch")}
        </span>
        {directionKnown ? (
          <span className={styles.direction}>
            {td("player.shots.attackedGoal")} <Icon name="arrow" />
          </span>
        ) : (
          placed.length > 0 && <span>{td("player.shots.dirUnknown")}</span>
        )}
      </div>
      <div className={styles.plot}>
        <svg
          className={styles.pitch}
          viewBox={`-3 -4 ${PITCH_WIDTH + 6} ${depth + 8}`}
          role="group"
          aria-label={td("player.stats.shotMapTitle")}
        >
          <desc>{td("player.shots.kbDesc")}</desc>
          <g aria-hidden="true">
            <rect className={styles.field} width={PITCH_WIDTH} height={depth} />
            <PitchEnd />
            {halfPitch ? (
              <path
                className={styles.lines}
                d="M24.85 52.5a9.15 9.15 0 0 1 18.3 0"
              />
            ) : (
              <>
                <g transform="translate(0 105) scale(1 -1)">
                  <PitchEnd />
                </g>
                <path className={styles.lines} d="M0 52.5h68" />
                <circle className={styles.lines} cx="34" cy="52.5" r="9.15" />
              </>
            )}
            <circle className={styles.pitchSpot} cx="34" cy="52.5" r=".23" />
            <rect className={styles.lines} width={PITCH_WIDTH} height={depth} />
          </g>
          {placed.map((entry, index) => {
            const { key, shot, outcome, pos, point } = entry;
            const label = [
              shot.date && formatShortIsoDate(shot.date, locale),
              minuteLabel(shot.minute, locale),
              localizeShotOutcome(outcome, td),
              pos.distance != null &&
                td("player.shots.distFromGoal", {
                  dist: distanceLabel(pos, locale),
                }),
              isNumber(shot.xg) &&
                `xG ${formatLocalizedNumber(shot.xg, 2, locale)}`,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <g
                key={key}
                className={`${styles.marker} ${COLORS.get(outcome)}`}
                role="button"
                tabIndex={keyboardShot === entry ? 0 : -1}
                aria-label={label}
                aria-pressed={selected === entry}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "touch") select(entry);
                }}
                onFocus={() => select(entry)}
                onClick={() => select(entry)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    select(entry);
                  }
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    const step = event.key === "ArrowLeft" ? -1 : 1;
                    const markers =
                      event.currentTarget.ownerSVGElement.querySelectorAll(
                        '[role="button"]',
                      );
                    markers[index + step]?.focus();
                  }
                }}
              >
                <circle
                  className={styles.hit}
                  cx={point.cx}
                  cy={point.cy}
                  r="2.7"
                />
                <circle className={styles.dot} {...point} />
              </g>
            );
          })}
          {selectedPoint && (
            <g
              className={COLORS.get(selected.outcome)}
              pointerEvents="none"
              aria-hidden="true"
            >
              <circle
                className={styles.halo}
                cx={selectedPoint.cx}
                cy={selectedPoint.cy}
                r={selectedPoint.r + 0.82}
              />
              <circle className={styles.dot} {...selectedPoint} />
            </g>
          )}
        </svg>
        {!placed.length && (
          <p className={styles.plotEmpty}>
            {count
              ? td("player.shots.noPositions")
              : td("player.shots.noForOutcome")}
          </p>
        )}
      </div>
      <figcaption>
        {placed.length < count && (
          <span>
            {td("player.shots.placedCount", {
              placed: formatLocalizedNumber(placed.length, 0, locale),
              count: formatLocalizedNumber(count, 0, locale),
            })}
          </span>
        )}
        {placed.length > 0 && <span>{td("player.shots.sizeByXg")}</span>}
      </figcaption>
    </figure>
  );
}

function ShotDetail({ selected }) {
  const f = useFootballData();
  const { td, locale } = useI18n();
  const shot = selected?.shot;
  const match =
    shot?.matchId && f.data.matches.find(({ id }) => id === shot.matchId);
  const matchLabel =
    match?.home?.name && match.away?.name
      ? `${match.home.name} – ${match.away.name}`
      : null;
  return (
    <aside
      className={styles.inspector}
      aria-label={td("player.shots.detailAria")}
    >
      {shot ? (
        <>
          <div className={styles.event}>
            <div className={styles.outcome}>
              <span
                className={`${styles.swatch} ${COLORS.get(selected.outcome)}`}
                aria-hidden="true"
              />
              <strong>{localizeShotOutcome(selected.outcome, td)}</strong>
            </div>
            {minuteLabel(shot.minute, locale) && (
              <span className={styles.minute}>
                {minuteLabel(shot.minute, locale)}
              </span>
            )}
          </div>
          <div className={styles.match}>
            {matchLabel && <strong>{matchLabel}</strong>}
            <span>{formatShortIsoDate(shot.date, locale)}</span>
          </div>
          <dl className={styles.metrics}>
            <div>
              <dt>{td("player.shots.distToGoal")}</dt>
              <dd>{distanceLabel(selected.pos, locale)}</dd>
            </div>
            <div>
              <dt>{td("player.shots.shotXg")}</dt>
              <dd>{formatLocalizedNumber(shot.xg, 2, locale)}</dd>
            </div>
          </dl>
          {shot.matchId && (
            <Link
              className={styles.matchLink}
              href={f.href("/matchs/", {
                id: shot.matchId,
                competition: shot.leagueId,
                sourceSeason: shot.season,
              })}
              prefetch={false}
            >
              {td("player.shots.seeMatch")} <Icon name="arrow" />
            </Link>
          )}
        </>
      ) : (
        <p className={styles.positionNote}>{td("player.shots.hoverHint")}</p>
      )}
    </aside>
  );
}

const shotStyle = `
.ps-shot {container-type:inline-size}
.ps-shot .ps-shot-grid{grid-template-columns:minmax(0,1.15fr) minmax(252px,1fr);gap:14px}
.ps-shot-breakdown{min-width:0;font-size:12px;font-variant-numeric:tabular-nums}
.ps-shot-breakdown .segmented-control{margin-block:4px 10px}
.ps-shot-breakdown .segmented-control button{font-size:12px;min-height:34px;padding-inline:8px}
.ps-shot-line{display:grid;grid-template-columns:minmax(0,1fr) 12% 12% 18% 19%;align-items:center;width:100%;text-align:right;padding:8px 4px;color:var(--muted)}
.ps-shot-line>:first-child{text-align:left;overflow-wrap:anywhere}
button.ps-shot-line{border:0;border-top:1px solid var(--border);background:none;min-height:38px;color:inherit;font:inherit;cursor:pointer}
button.ps-shot-line:is([aria-pressed=true],:hover){background:var(--ps-tint);color:var(--ps-blue)}
.ps-shot-compare{color:var(--muted);font-size:12px;padding:8px 0;border-top:1px solid var(--border);font-variant-numeric:tabular-nums}
.ps-shot-compare strong{color:var(--ps-gold)}
.ps-shot-plot{display:flex;align-items:stretch;height:98px;border-bottom:1px solid var(--border);margin-block:12px}
.ps-shot-plot button{position:relative;display:flex;justify-content:center;align-items:end;gap:4%;padding:0;min-width:0;flex:1;background:none;border:0;cursor:pointer}
.ps-shot-plot button:is(:hover,[aria-pressed=true]){background:var(--ps-tint)}
.ps-shot-plot i{width:34%;max-width:15px;background:var(--ps-blue)}
.ps-shot-plot i+i{background:var(--ps-gold)}
.ps-shot .ps-shot-grid aside{margin-top:12px;border-top:1px solid var(--border)}
@container (max-width:525px){.ps-shot .ps-shot-grid{grid-template-columns:minmax(0,1fr)}}
`;

function SituationTable({ attempts, situation, onChange }) {
  const { t, td, locale, lang } = useI18n();
  const groups = new Map([["all", attempts]]);
  for (const entry of attempts) {
    if (!groups.has(entry.situation)) groups.set(entry.situation, []);
    groups.get(entry.situation).push(entry);
  }
  const label = (key) =>
    key === "all"
      ? td("player.adv.all")
      : key === "other"
        ? td("match.review.other")
        : key === "regularPlay" && lang === "fr"
          ? "Jeu courant"
          : td(`chart.sit.${key}`);
  return (
    <>
      <div className="ps-shot-line">
        <span>{td("chart.situationLabel")}</span>
        <span>{t("metrics.shots")}</span>
        <span>{t("home.goals")}</span>
        <span>xG</span>
        <span>{td("match.live.xgPerShot")}</span>
      </div>
      {[...groups]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([key, events]) => {
          const eligible = events.filter((e) => !e.shot.isOwnGoal);
          const xg =
            eligible.length && eligible.every((e) => isNumber(e.shot.xg))
              ? eligible.reduce((a, e) => a + e.shot.xg, 0)
              : null;
          return (
            <button
              key={key}
              type="button"
              className="ps-shot-line"
              data-situation={key}
              aria-pressed={situation === key}
              onClick={() => onChange(situation === key ? "all" : key)}
            >
              <span>{label(key)}</span>
              <span>{events.length}</span>
              <span>{events.filter((e) => e.outcome === "But").length}</span>
              <span>{formatLocalizedNumber(xg, 2, locale)}</span>
              <span>
                {formatLocalizedNumber(
                  xg == null ? null : xg / eligible.length,
                  3,
                  locale,
                )}
              </span>
            </button>
          );
        })}
    </>
  );
}

function XgComparison({ games, matchId, onMatch }) {
  const { td, lang, locale } = useI18n();
  const fr = lang === "fr";
  const high = Math.max(0.01, ...games.flatMap((g) => [g.mapXg, g.xg]));
  const date = (g) => formatShortIsoDate(g.date, locale);
  const desc = (g) =>
    [
      date(g),
      g.shots + " " + (fr ? "tirs" : "shots"),
      formatLocalizedNumber(g.xg, 3, locale),
      formatLocalizedNumber(g.mapXg, 3, locale),
    ].join(" · ");
  const selected = games.find((g) => g.matchId === matchId);
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <span style={{ color: "var(--ps-blue)" }}>
          {fr ? "Bilan du joueur" : "Player totals"}
        </span>
        <span style={{ color: "var(--ps-gold)" }}>
          {fr ? "Carte des tirs" : "Shot map"}
        </span>
      </div>
      <div className="ps-shot-plot">
        {games.map((g) => (
          <button
            type="button"
            key={g.matchId}
            aria-label={desc(g)}
            title={desc(g)}
            aria-pressed={g === selected}
            onClick={() => onMatch(g === selected ? null : g.matchId)}
          >
            <i style={{ height: (100 * g.xg) / high + "%" }} />
            <i style={{ height: (100 * g.mapXg) / high + "%" }} />
          </button>
        ))}
      </div>
      {selected ? (
        <button
          type="button"
          className={styles.filter}
          onClick={() => onMatch(null)}
        >
          {desc(selected)} ×
        </button>
      ) : (
        <span>
          {date(games[0])} – {date(games.at(-1))} ·{" "}
          {td("player.shots.filterAll")}
        </span>
      )}
    </>
  );
}

function ShotTrend({ batches, period, onChange }) {
  const { t, td, locale, lang } = useI18n();
  const date = (g) => formatDayMonthIso(g.date, locale);
  const columns = { gridTemplateColumns: "minmax(0,1fr) 21% 20% 20%" };
  return (
    <>
      <b>
        {lang === "fr"
          ? "Hors penalty · matchs avec tirs"
          : "Non-penalty · games with shots"}
      </b>
      <div className="ps-shot-line" style={columns}>
        <span>{lang === "fr" ? "Période" : "Period"}</span>
        <span>{t("metrics.shots")}/90</span>
        <span>{td("match.live.xgPerShot")}</span>
        <span>xG/90</span>
      </div>
      {batches.map((batch, i) => {
        const attempts = batch
          .flatMap((g) => g.attempts)
          .filter((s) => shotSituation(s.situation) !== "penalty");
        const xg = attempts.reduce((sum, s) => sum + s.xg, 0);
        const minutes = batch.reduce((sum, g) => sum + g.minutes, 0);
        return (
          <button
            key={i}
            style={columns}
            type="button"
            className="ps-shot-line"
            aria-pressed={period === i}
            onClick={() => onChange(period === i ? null : i)}
          >
            <span>
              {date(batch[0])} – {date(batch.at(-1))}
              <br />
              {batch.length} {lang === "fr" ? "matchs" : "games"} · {minutes}{" "}
              min
            </span>
            <span>
              {formatLocalizedNumber(
                (90 * attempts.length) / minutes,
                2,
                locale,
              )}
            </span>
            <span>
              {formatLocalizedNumber(
                attempts.length ? xg / attempts.length : null,
                3,
                locale,
              )}
            </span>
            <span>{formatLocalizedNumber((90 * xg) / minutes, 2, locale)}</span>
          </button>
        );
      })}
    </>
  );
}

export default function SeasonShots({
  shots: sourceShots,
  rows = [],
  title,
  legacyPitchApi = false,
}) {
  const { t, td, lang, locale } = useI18n();
  const fr = lang === "fr";
  const heading = title || td("player.shots.defaultTitle");
  const shots = useMemo(
    () =>
      sourceShots.map((source, index) => {
        const shot =
          legacyPitchApi && !source.coordinateFrame && !source.coordinate_frame
            ? { ...source, coordinateFrame: "acting_ltr" }
            : source;
        const pos = shotPosition(shot);
        return {
          key: `${shot.matchId}:${shot.id || index}`,
          shot,
          pos,
          outcome: shotOutcome(shot),
          situation: shotSituation(shot.situation),
          point: pos && {
            // In acting_ltr, y runs from right (0) to left (1); facing the goal at top, invert x.
            cx: (1 - pos.y) * PITCH_WIDTH,
            cy: (1 - pos.x) * PITCH_LENGTH,
            r: isNumber(shot.xg)
              ? 0.68 + 0.92 * Math.sqrt(Math.max(0, Math.min(1, shot.xg)))
              : 0.76,
          },
        };
      }),
    [sourceShots, legacyPitchApi],
  );
  const [filter, setFilter] = useState("all");
  const [selectedKey, setSelectedKey] = useState(null);
  const [picked, setPicked] = useState("all");
  const [mode, setMode] = useState("situations");
  const [matchId, setMatchId] = useState(null);
  const [period, setPeriod] = useState(null);
  const games = useMemo(
    () => matchedShotGames(rows, sourceShots),
    [rows, sourceShots],
  );
  if (!shots.length)
    return (
      <section className={styles.shots} aria-label={heading}>
        <h3>{heading}</h3>
        <p className={styles.positionNote}>{td("player.shots.noneInScope")}</p>
      </section>
    );

  const observed = new Set(shots.map(({ outcome }) => outcome));
  const availableFilters = FILTERS.filter(
    ({ value, optional }) => !optional || observed.has(value),
  );
  const active = availableFilters.some(({ value }) => value === filter)
    ? filter
    : "all";
  const outcomes =
    active === "all"
      ? shots
      : shots.filter(({ outcome }) => outcome === active);
  const compare = mode === "gap" && games.length > 0;
  const timed = games.filter(
    (g) =>
      g.date &&
      g.minutes > 0 &&
      g.attempts.length &&
      g.attempts.every((s) => shotSituation(s.situation) !== "other"),
  );
  const mid = Math.ceil(timed.length / 2);
  const batches = [timed.slice(0, mid), timed.slice(mid)];
  const trend = mode === "trend" && timed.length >= 4;
  const situation =
    !compare && outcomes.some((e) => e.situation === picked) ? picked : "all";
  const fixture = compare && games.find((g) => g.matchId === matchId);
  const visibleGames = trend
    ? (batches[period] ?? timed)
    : fixture
      ? [fixture]
      : games;
  const ids = new Set(visibleGames.map((g) => g.matchId));
  const filtered =
    compare || trend
      ? shots.filter(
          (e) =>
            ids.has(e.shot.matchId) &&
            !e.shot.isOwnGoal &&
            (!trend || e.situation !== "penalty"),
        )
      : situation === "all"
        ? outcomes
        : outcomes.filter((e) => e.situation === situation);
  const select = ({ key }) => setSelectedKey(key);
  const placed = filtered.filter(({ point }) => point);
  const selected = placed.find(({ key }) => key === selectedKey);
  const directionKnown =
    placed.length > 0 && placed.every(({ pos }) => pos.verified);
  const halfPitch = directionKnown && placed.every(({ pos }) => pos.x >= 0.5);
  const goals = filtered.filter(({ outcome }) => outcome === "But").length;
  const mapXg = games.reduce((sum, g) => sum + g.mapXg, 0);
  const rowXg = games.reduce((sum, g) => sum + g.xg, 0);
  const xgEligible = filtered.filter(({ shot }) => !shot.isOwnGoal);
  const knownXg = xgEligible.filter(({ shot }) => isNumber(shot.xg));
  const totalXg = knownXg.length
    ? knownXg.reduce((total, { shot }) => total + shot.xg, 0)
    : null;
  const strike = strikeQuality(filtered.map(({ shot }) => shot));
  const hasDistance = placed.some(({ pos }) => pos.distance != null);
  const usesReferencePitch = placed.some(
    ({ pos }) => pos.distance != null && pos.approximate,
  );

  return (
    <section className={styles.shots + " ps-shot"} aria-label={heading}>
      <style>{shotStyle}</style>
      <div className={styles.heading}>
        <h3>{heading}</h3>
        <dl
          className={styles.totals}
          aria-label={td("player.shots.totalsAria")}
        >
          <div>
            <dt>{t("metrics.shots")}</dt>
            <dd>{formatLocalizedNumber(filtered.length, 0, locale)}</dd>
          </div>
          <div>
            <dt>{t("home.goals")}</dt>
            <dd>{formatLocalizedNumber(goals, 0, locale)}</dd>
          </div>
          <div>
            <dt>{fr ? "xG carte" : "Map xG"}</dt>
            <dd>{formatLocalizedNumber(totalXg, 2, locale)}</dd>
            {knownXg.length < xgEligible.length && (
              <small>
                {td("player.shots.recordedCount", {
                  known: knownXg.length,
                  total: xgEligible.length,
                })}
              </small>
            )}
          </div>
          {xgEligible.length > 0 && (
            <div>
              <dt>{td("club.adv.conversion")}</dt>
              <dd>
                {formatLocalizedNumber(
                  (100 * goals) / xgEligible.length,
                  1,
                  locale,
                  { unit: "%" },
                )}
              </dd>
            </div>
          )}
          {strike && (
            <div title={td("player.shots.strikeTitle")}>
              <dt>{td("player.shots.postShot")}</dt>
              <dd>
                {formatLocalizedNumber(strike.value, 2, locale, {
                  signed: true,
                })}
              </dd>
              <small>
                {td("player.shots.xgotSub", {
                  count: formatLocalizedNumber(strike.onTarget, 0, locale),
                })}
              </small>
            </div>
          )}
        </dl>
      </div>
      <div
        className={styles.filters}
        role="group"
        aria-label={td("player.shots.filterAria")}
      >
        {availableFilters.map(({ value, key, color }) => (
          <button
            className={styles.filter}
            key={value}
            type="button"
            aria-pressed={active === value}
            onClick={() => {
              setFilter(value);
              setMode("situations");
              setMatchId(null);
              setSelectedKey(null);
            }}
          >
            <span className={`${styles.swatch} ${color}`} aria-hidden="true" />
            <span className={styles.filterLabel}>{td(key)}</span>
          </button>
        ))}
      </div>
      <div className={styles.layout + " ps-shot-grid"}>
        <ShotMap
          placed={placed}
          selected={selected}
          count={filtered.length}
          directionKnown={directionKnown}
          halfPitch={halfPitch}
          select={select}
        />
        <div className="ps-shot-breakdown">
          {!!games.length && (
            <Segments
              label={heading}
              value={compare ? "gap" : trend ? "trend" : "situations"}
              items={[
                ["situations", "Situations"],
                ["gap", fr ? "Écart xG" : "xG gap"],
                ...(timed.length >= 4
                  ? [["trend", fr ? "Évolution" : "Trend"]]
                  : []),
              ]}
              onChange={(v) => {
                setMode(v);
                setPeriod(null);
                setMatchId(null);
                setSelectedKey(null);
                setFilter("all");
                setPicked("all");
              }}
            />
          )}
          {trend ? (
            <ShotTrend
              batches={batches}
              period={period}
              onChange={(v) => {
                setPeriod(v);
                setSelectedKey(null);
              }}
            />
          ) : compare ? (
            <XgComparison
              games={games}
              matchId={matchId}
              onMatch={(v) => {
                setMatchId(v);
                setSelectedKey(null);
              }}
            />
          ) : (
            <SituationTable
              situation={situation}
              attempts={outcomes}
              onChange={(value) => {
                setPicked(value);
                setSelectedKey(null);
              }}
            />
          )}
          {!trend && !!rows.length && (
            <div className="ps-shot-compare">
              {fr ? "À nombre de tirs égal" : "Equal shot counts"} ·{" "}
              {games.length}/{rows.length} {fr ? "matchs" : "games"}
              {games.length > 0 && (
                <>
                  <br />
                  {fr ? "Bilan joueur" : "Player totals"}{" "}
                  {formatLocalizedNumber(rowXg, 2, locale)} xG ·{" "}
                  {fr ? "Carte" : "Map"}{" "}
                  {formatLocalizedNumber(mapXg, 2, locale)} xG
                  {Math.abs(mapXg - rowXg) >= 0.005 && (
                    <strong>
                      {" "}
                      (
                      {formatLocalizedNumber(mapXg - rowXg, 2, locale, {
                        signed: true,
                      })}
                      )
                    </strong>
                  )}
                </>
              )}
            </div>
          )}
          {!!placed.length && <ShotDetail selected={selected} />}
        </div>
      </div>
      {hasDistance && (
        <p className={styles.note}>
          {td("player.shots.distNote")}
          {usesReferencePitch && td("player.shots.refPitch")}
        </p>
      )}
    </section>
  );
}
