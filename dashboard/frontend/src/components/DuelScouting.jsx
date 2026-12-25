import React, { useMemo, useState } from "react";
import { useFootball } from "../hooks/FootballContext.jsx";
import useCompactRead from "../hooks/useCompactRead.js";
import {
  compactGeneration,
  supportsCompactRead,
} from "../services/compact-reads.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatLocalizedNumber as fmt,
  localizeRoleProfile,
} from "../i18n/details-client.js";
import { localizeMetricLabel, localizePositionBucket } from "../i18n/domain.js";
import { SCOUT_METRICS } from "../services/scouting.js";
import { alignedGames, duelProfile } from "../services/duel-profile.js";
import { duelZones, duelLane } from "../services/duel-zones.js";
import { duelTrend } from "../services/duel-trend.js";
import { usePlayerActions, actionRows } from "../services/player-actions.js";
import PlanGate, { LockMark } from "./PlanGate.jsx";
import { Missing } from "./UI.jsx";

function useZones(sample, rows) {
  const f = useFootball();
  const matches = rows
    .map((r) => r.matchId)
    .sort()
    .join(",");
  const enabled =
    rows.length > 0 &&
    rows.length <= 200 &&
    supportsCompactRead(f.manifest, "presence");
  const read = useCompactRead(
    "presence",
    {
      player: sample.id,
      season: sample.season,
      matches,
      generation: compactGeneration(f.manifest),
    },
    { enabled, refreshManifest: f.refreshManifest },
  );
  return {
    map: useMemo(
      () =>
        enabled && read.value?.data?.requested === rows.length
          ? duelZones(read.value.data)
          : null,
      [enabled, read.value, rows.length],
    ),
    loading: enabled && read.loading,
    error: read.error,
    retry: read.retry,
  };
}

function Pitch({ map, peak, lane, setLane, count }) {
  const { td, locale } = useI18n();
  const sides = [
    td("player.cmp.right"),
    td("player.cmp.centre"),
    td("player.cmp.left"),
  ];
  const pct = (value) => fmt(value, 0, locale, { unit: "%" });
  const amount = td("player.cmp.measured", {
    count: fmt(map.actions, 0, locale),
    covered: map.covered,
    total: map.requested,
  });
  return (
    <figure className="pc-map" data-duel-pitch={map.actions}>
      <div className="pc-field">
        <svg
          viewBox="0 0 210 136"
          role="img"
          aria-label={td("player.chart.heatmapAria")}
        >
          {map.cells.map(({ x, y, share }) => (
            <rect
              key={x * 12 + y}
              x={(x * 210) / 16 + 0.35}
              y={((11 - y) * 136) / 12 + 0.35}
              width={210 / 16 - 0.7}
              height={136 / 12 - 0.7}
              rx="1"
              fill="var(--side)"
              opacity={
                Math.pow(share / peak, 0.58) *
                (lane === null || Math.floor(y / 4) === lane ? 1 : 0.18)
              }
            />
          ))}
          <g fill="none" stroke="currentColor" strokeWidth=".8" opacity=".58">
            <rect x=".5" y=".5" width="209" height="135" />
            <path d="M105 0V136" />
            <circle cx="105" cy="68" r="18.3" />
            <circle cx="105" cy="68" r="1" fill="currentColor" />
            {[false, true].map((flip) => (
              <g
                key={String(flip)}
                transform={flip ? "translate(210 0) scale(-1 1)" : undefined}
              >
                <path d="M0 27.68H33V108.32H0 M0 49.68H11V86.32H0 M33 53.37A18.3 18.3 0 0 1 33 82.63" />
                <circle cx="22" cy="68" r=".8" fill="currentColor" />
              </g>
            ))}
          </g>
        </svg>
        {[2, 1, 0].map((i) => (
          <button
            key={i}
            type="button"
            data-lane={i}
            aria-label={sides[i] + " " + pct(map.sides[i])}
            aria-pressed={i === lane}
            onClick={() => setLane(lane === i ? null : i)}
          >
            <span>
              {sides[i]} <b>{pct(map.sides[i])}</b>
            </span>
          </button>
        ))}
      </div>
      <figcaption>
        {lane == null
          ? amount
          : sides[lane] +
            " · " +
            fmt(count, 0, locale) +
            " / " +
            fmt(map.actions, 0, locale)}
        <span aria-hidden="true">→</span>
      </figcaption>
    </figure>
  );
}

function Signal({ metric, positive, withMedian }) {
  const { td, t, locale } = useI18n();
  if (!metric) return null;
  const { key, unit, peers } = metric;
  const label =
    key === "shotRate"
      ? td("player.cmp.shotRate")
      : key === "npxg"
        ? td("player.cmp.npxg")
        : key === "xa"
          ? "xA"
          : localizeMetricLabel(key, t, SCOUT_METRICS[key].label);
  const format = (v) => fmt(v, unit ? 1 : 2, locale, { unit });
  return (
    <div className="pc-signal" data-signal={positive ? "strong" : "watch"}>
      <div>
        <small>
          {positive ? td("player.cmp.strong") : td("player.cmp.watch")}
        </small>
        <span>
          {label}
          {!unit && " / 90"}
        </span>
      </div>
      <div>
        <b>{format(metric.value)}</b>
        {withMedian && (
          <small>
            {td("player.cmp.median")} {format(metric.median)}
          </small>
        )}
      </div>
      <span
        className="pc-percent"
        title={
          td("player.stats.colPeers") +
          " · " +
          peers +
          (key === "shotRate" ? " · " + td("player.cmp.underReview") : "")
        }
      >
        P{metric.percentile}
      </span>
    </div>
  );
}

const styleKeys = {
  finishing: "player.cmp.styleFinishing",
  dribbling: "player.cmp.styleDribbling",
  creation: "player.cmp.styleCreation",
  recovery: "player.cmp.styleRecovery",
  defending: "player.cmp.styleDefending",
  build: "player.cmp.styleBuild",
  shotstopper: "player.cmp.styleKeeper",
};

function ZoneProfile({
  sample,
  cohort,
  withMedian,
  resource,
  peak,
  lane,
  setLane,
  logsLoading,
  logsError,
  refresh,
}) {
  const { td, t, locale } = useI18n();
  const { map, loading, error, retry } = resource;
  const selected = map && duelLane(map, lane);
  const { style, strong, watch, measured } = useMemo(
    () => duelProfile(sample.profile, cohort),
    [sample.profile, cohort],
  );
  return (
    <div className="pc-zone">
      {map ? (
        <Pitch
          map={map}
          peak={peak}
          lane={lane}
          setLane={setLane}
          count={selected.count}
        />
      ) : (
        <div className="pc-no-map">
          {logsError || error ? (
            <button type="button" onClick={logsError ? refresh : retry}>
              {t("errors.retry")}
            </button>
          ) : logsLoading || loading ? (
            td("player.presence.loading")
          ) : (
            td("player.presence.noneScope")
          )}
        </div>
      )}
      <div className="pc-read">
        <h4>
          <b>{sample.name}</b>
          {style && <span>{localizeRoleProfile(style.id, td)}</span>}
        </h4>
        {style && (
          <p>
            {td(styleKeys[style.id], {
              a: fmt(style.values[0], 1, locale),
              b: fmt(style.values[1], 1, locale),
            })}
          </p>
        )}
        {map && (
          <div className="pc-territory">
            <span>{td("player.cmp.finalThird")}</span>
            <i>
              <em style={{ width: (selected.finalThird ?? 0) + "%" }} />
            </i>
            <b>{fmt(selected.finalThird, 0, locale, { unit: "%" })}</b>
          </div>
        )}
        <Signal metric={strong} positive withMedian={withMedian} />
        <Signal metric={watch} withMedian={withMedian} />
        {!strong && !watch && !style && (
          <p>
            {measured ? td("player.cmp.noGap") : td("player.cmp.lowSample")}
          </p>
        )}
      </div>
    </div>
  );
}

function FormGraph({ sample, points, keys, max, loading }) {
  const { td, t, locale } = useI18n();
  const [cursor, setCursor] = useState(null);
  if (!points.some((p) => Number.isFinite(p.value)))
    return (
      <div className="pc-no-map">
        {sample.name} ·{" "}
        {loading ? td("player.form.loading") : td("player.cmp.lowSample")}
      </div>
    );
  const index = cursor ?? points.length - 1,
    point = points[index];
  const x = (i) =>
      36 + (points.length === 1 ? 252 : (i / (points.length - 1)) * 500),
    y = (v) => 128 - (v / max) * 109;
  const path = points
    .map(({ value }, i) =>
      value == null
        ? ""
        : (points[i - 1]?.value == null ? "M" : "L") + x(i) + " " + y(value),
    )
    .join(" ");
  const label = (k) =>
    ({ npxg: "npxG", xa: "xA" })[k] ||
    localizeMetricLabel(k, t, SCOUT_METRICS[k].label);
  const date = (v) =>
    v && Number.isFinite(Date.parse(v))
      ? new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        }).format(new Date(v))
      : "—";
  const title = keys.map(label).join(" + ");
  return (
    <div className="pc-form" data-duel-trend="">
      <h4>
        <b>{sample.name}</b>
        <span>{title} / 90</span>
      </h4>
      <div className="pc-evolution">
        <svg
          viewBox="0 0 550 146"
          role="img"
          aria-label={title + " · " + td("player.cmp.rolling")}
        >
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <path d={"M36 " + y(v) + "H536"} stroke="var(--border)" />
              <text
                x="29"
                y={y(v) + 4}
                textAnchor="end"
                fill="var(--muted)"
                fontSize="13"
              >
                {fmt(v, v % 1 ? 1 : 0, locale)}
              </text>
            </g>
          ))}
          <path
            d={path}
            fill="none"
            stroke="var(--side)"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d={"M" + x(index) + " 9V130"}
            stroke="var(--muted)"
            strokeDasharray="3 4"
          />
          {points.map(
            (p, i) =>
              p.value != null && (
                <circle
                  key={i}
                  cx={x(i)}
                  cy={y(p.value)}
                  r={index === i ? 5.5 : 3}
                  fill="var(--side)"
                  stroke="var(--surface)"
                />
              ),
          )}
        </svg>
        <input
          type="range"
          min="0"
          max={points.length - 1}
          value={index}
          aria-label={sample.name + " · " + td("player.cmp.rolling")}
          aria-valuetext={
            date(point.date) + " · " + fmt(point.value, 2, locale)
          }
          onPointerMove={(e) => {
            if (e.pointerType !== "mouse") return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(
              0,
              Math.min(1, (e.clientX - rect.left) / rect.width),
            );
            setCursor(Math.round((points.length - 1) * ratio));
          }}
          onChange={(e) => setCursor(Number(e.target.value))}
        />
      </div>
      <div className="pc-dates" aria-hidden="true">
        <span>{date(points[0].date)}</span>
        {points.length > 4 && (
          <span>{date(points[Math.floor(points.length / 2)].date)}</span>
        )}
        {points.length > 1 && <span>{date(points.at(-1).date)}</span>}
      </div>
      <output>
        <span>
          {date(point.date)} · {fmt(point.minutes, 0, locale)} min
        </span>
        <strong>{fmt(point.value, 2, locale)}</strong>
        {keys.length > 1 && (
          <span>
            {keys
              .map((k) => label(k) + " " + fmt(point.parts[k], 2, locale))
              .join(" · ")}
          </span>
        )}
      </output>
    </div>
  );
}

function Models({ sample }) {
  const { t, td, locale } = useI18n();
  const read = usePlayerActions(sample.season, sample.id);
  const data = actionRows(read.value);
  const parts = data?.rows.find((r) => r.key === "vaep")?.parts;
  const names = {
    vaep: td("player.cmp.actionImpact"),
    pv: td("player.cmp.onBallValue"),
    xt: td("player.cmp.territory"),
  };
  return (
    <div className="pc-models">
      <h4>
        <b>{sample.name}</b>
        {data && (
          <span>
            {[
              data.competition,
              localizePositionBucket(data.position, t),
              fmt(data.minutes, 0, locale) + " min",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </h4>
      {!data &&
        (read.loading ? (
          <p>{td("player.style.loading")}</p>
        ) : (
          <Missing read={read} />
        ))}
      {data?.rows.map((r) => (
        <div className="pc-model" key={r.key} data-action-model={r.key}>
          <div>
            <b>{r.key === "xt" ? "xT" : r.key.toUpperCase()}</b>{" "}
            <span>{names[r.key]}</span>
          </div>
          <strong>{fmt(r.value, 3, locale, { signed: true })}</strong>
          {r.rank != null && (
            <span>
              #{r.rank} / {data.peers}
            </span>
          )}
          {r.percentile != null && (
            <i>
              <em style={{ width: r.percentile + "%" }} />
            </i>
          )}
        </div>
      ))}
      {parts && (
        <small>
          VAEP
          {td("player.actions.offDef", {
            off: fmt(parts.offensive, 3, locale, { signed: true }),
            def: fmt(parts.defensive, 3, locale, { signed: true }),
          })}
        </small>
      )}
    </div>
  );
}

export default function DuelScouting({
  samples,
  gameLogs,
  cohorts,
  withMedian,
}) {
  const { td } = useI18n();
  const f = useFootball();
  const [mode, setMode] = useState("zones");
  const [lane, setLane] = useState(null);
  const rows = samples.map((sample, i) =>
    alignedGames(sample.profile, sample.gameRows || gameLogs.value?.[i]),
  );
  const left = useZones(samples[0], rows[0]),
    right = useZones(samples[1], rows[1]);
  const peak = Math.max(
    0,
    ...[left, right].flatMap((r) => r.map?.cells.map((c) => c.share) || []),
  );
  const pending =
    supportsCompactRead(f.manifest, "player") &&
    supportsCompactRead(f.manifest, "players") &&
    gameLogs.loading;
  const keys = samples.every((s) => s.profile.role?.group === "G")
    ? ["saves"]
    : samples.every((s) => s.profile.role?.group === "D")
      ? ["recoveries", "interceptions"]
      : ["npxg", "xa"];
  const series =
    mode === "trend" ? rows.map((games) => duelTrend(games, keys)) : [];
  const max = Math.max(
    1,
    Math.ceil(
      Math.max(
        0,
        ...series.flatMap((points) => points.map((p) => p.value ?? 0)),
      ),
    ),
  );
  const board = (
    <div className="pc-board">
      {samples.map((sample, i) => (
        <div key={i} style={{ "--side": i ? "var(--away)" : "var(--home)" }}>
          {mode === "zones" ? (
            <ZoneProfile
              sample={sample}
              resource={i ? right : left}
              peak={peak}
              lane={lane}
              setLane={setLane}
              cohort={cohorts[i]}
              withMedian={withMedian}
              logsLoading={pending}
              logsError={gameLogs.error}
              refresh={gameLogs.retry}
            />
          ) : mode === "trend" ? (
            <FormGraph
              sample={sample}
              points={series[i]}
              max={max}
              keys={keys}
              loading={pending}
              key={rows[i].map((r) => r.matchId).join(",")}
            />
          ) : (
            <Models sample={sample} />
          )}
        </div>
      ))}
    </div>
  );
  return (
    <section className="pc-scout" data-scout="">
      <header>
        <h3>{td("player.style.title")}</h3>
        <div
          className="pc-switcher"
          role="group"
          aria-label={td("player.style.title")}
        >
          {["zones", "trend", "models"].map((view) => (
            <button
              type="button"
              data-scout-view={view}
              key={view}
              aria-pressed={view === mode}
              onClick={() => setMode(view)}
            >
              {td(`player.cmp.${view}`)}
              {view === "models" && <LockMark feature="playerDepth" />}
            </button>
          ))}
        </div>
      </header>
      {mode !== "zones" && (
        <div className="pc-context">
          {mode === "trend"
            ? td("player.cmp.rolling")
            : td("player.cmp.wholeLeague") + " · " + td("player.mode.per90")}
        </div>
      )}
      {mode === "models" ? (
        <PlanGate
          feature="playerDepth"
          title={td("player.cmp.models")}
          says="models"
        >
          {board}
        </PlanGate>
      ) : (
        board
      )}
    </section>
  );
}
