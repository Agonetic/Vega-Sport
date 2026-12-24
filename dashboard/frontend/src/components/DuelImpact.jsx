import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useFootball } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import {
  formatLocalizedNumber as fmt,
  localizePeerGroup,
} from "../i18n/details-client.js";
import { alignedGames } from "../services/duel-profile.js";
import {
  impactComparison,
  impactGames,
  impactPeers,
  MIN_GAME_MINUTES,
} from "../services/duel-impact.js";
import DuelPeerPlot from "./DuelPeerPlot.jsx";

const colors = ["var(--home)", "var(--away)"];
const contexts = ["all", "paired", "common", "home", "away", "starts"];
const metrics = {
  threat: ["(npxG + xA) / 90", "npxG / 90", "xA / 90"],
  shots: ["xg90", "shots90", "match.live.xgPerShot"],
  creation: ["xa90", "passes90", "xper"],
  carrying: ["dribbles90", "takeOns90", "success"],
  duels: ["duelsWon90", "duels90", "success"],
  passing: ["passesWon90", "passes90", "success"],
};

function useLabels() {
  const { td, locale } = useI18n();
  const label = (key, values) => td(`player.duel.${key}`, values);
  return { td, locale, label };
}

function MatchStrip({
  sample,
  side,
  benchmark,
  scale,
  unit,
  idx,
  shared,
  onPick,
}) {
  const f = useFootball();
  const { locale, label } = useLabels();
  const [localPick, setLocalPick] = useState(null);
  const picked = onPick ? shared : localPick;
  const games = side.points;
  if (!games.length)
    return (
      <div className="pc-empty-impact">
        {sample.name} · {label("noData")}
      </div>
    );
  const pos = games.findIndex((p) => p.row.matchId === picked);
  const index = pos < 0 ? games.length - 1 : pos;
  const { row, value } = games[index];
  const number = (n) => fmt(n, 2, locale);
  const date =
    row.date && Number.isFinite(Date.parse(row.date))
      ? new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        }).format(new Date(row.date))
      : null;
  const opponent =
    [row.opponentName, date].filter(Boolean).join(" · ") || row.league;
  const target = String(row.matchId).startsWith("m_")
    ? f.href("/matchs/", {
        tab: "results",
        id: row.matchId,
        competition: row.leagueId,
        league: "",
        season: sample.season,
        sourceSeason: row.season || sample.season,
      })
    : null;
  const select = (i) => (onPick || setLocalPick)(games[i].row.matchId);
  return (
    <div className="pc-game-strip" style={{ "--side": colors[idx] }}>
      <div className="pc-strip-top">
        <b>{sample.name}</b>
        <span>
          {label("typical")} <strong>{number(side.typical)}</strong>
        </span>
        {side.higher != null ? (
          <span>
            {label("higher")}{" "}
            <strong>
              {side.higher}/{games.length}
            </strong>
          </span>
        ) : (
          side.over != null && (
            <span title={label("over")}>
              {label("median")} {number(benchmark)}{" "}
              <strong>
                ↑ {side.over}/{games.length}
              </strong>
            </span>
          )
        )}
      </div>
      <div
        className="pc-stems"
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          const rect = e.currentTarget.getBoundingClientRect();
          select(
            Math.max(
              0,
              Math.min(
                games.length - 1,
                Math.floor(
                  ((e.clientX - rect.left) * games.length) / rect.width,
                ),
              ),
            ),
          );
        }}
      >
        {side.higher == null && side.over != null && (
          <i style={{ bottom: (benchmark / scale) * 100 + "%" }} />
        )}
        {games.map((p, i) => (
          <span
            key={p.row.matchId}
            data-picked={i === index}
            style={{ height: (p.value / scale) * 100 + "%" }}
          />
        ))}
        <input
          type="range"
          min="0"
          max={games.length - 1}
          value={index}
          aria-label={sample.name + " · " + unit}
          aria-valuetext={[opponent, row.minutes + " min", number(value)].join(
            " · ",
          )}
          onChange={(e) => select(Number(e.target.value))}
        />
      </div>
      <output>
        <strong>{number(value)}</strong>
        <span>{row.minutes} min</span>
        {target ? (
          <Link href={target} prefetch={false}>
            {opponent} ↗
          </Link>
        ) : (
          <span>{opponent}</span>
        )}
      </output>
    </div>
  );
}

function Attribution({ sides, effects, samples, fields, metric, format }) {
  const { label, locale } = useLabels();
  const net = sides.every((s) => s.rate != null)
    ? sides[0].rate - sides[1].rate
    : null;
  const max = Math.max(0.001, ...(effects || []).map(Math.abs), Math.abs(net));
  const parts =
    metric === "threat" ? ["impactA", "impactB"] : ["qty", "efficiency"];
  return (
    <>
      <div className="pc-impact-head">
        {sides.map((s, i) => (
          <div key={i} style={{ "--side": colors[i] }}>
            <b>{samples[i].name}</b>
            <span data-impact-count="">
              {s.minutes
                ? label("measured", {
                    count: s.points.length,
                    minutes: fmt(s.minutes, 0, locale),
                  })
                : label("noData")}
            </span>
          </div>
        ))}
      </div>
      {[0, 1, 2].map((j) => {
        const delta = j === 2 ? net : effects?.[j];
        const positive = delta > 0;
        const tied = delta != null && Math.abs(delta) < 1e-9;
        return (
          <div
            className="pc-effect"
            key={j}
            data-impact-effect={j < 2 ? parts[j] : undefined}
          >
            {sides.map((s, i) => (
              <b key={i} style={{ "--side": colors[i] }}>
                {j === 2 ? fmt(s.rate, 2, locale) : format(s.axes[j], j)}
              </b>
            ))}
            <div>
              <span>
                {j === 2 ? (
                  fields[0]
                ) : (
                  <>
                    {label(parts[j])} <small>{fields[j + 1]}</small>
                  </>
                )}
              </span>
              <strong
                style={{
                  color:
                    delta == null || tied
                      ? "var(--muted)"
                      : colors[positive ? 0 : 1],
                }}
              >
                {delta == null
                  ? "—"
                  : tied
                    ? label("level")
                    : (positive ? "← " : "") +
                      (Math.abs(delta) < 0.005
                        ? "<" + fmt(0.005, 3, locale)
                        : fmt(Math.abs(delta), 2, locale, { signed: true })) +
                      (positive ? "" : " →")}
              </strong>
              <div className="pc-effect-bar">
                {delta != null && !tied && (
                  <i
                    style={{
                      [positive ? "right" : "left"]: "50%",
                      width: (Math.abs(delta) / max) * 50 + "%",
                      background: colors[positive ? 0 : 1],
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

export default function DuelImpact({ samples, gameLogs, cohorts, withMedian }) {
  const { td, label, locale } = useLabels();
  const [metric, setMetric] = useState(() =>
    samples.every((s) => s.profile.role?.group === "G")
      ? "passing"
      : samples.every((s) => s.profile.role?.group === "D")
        ? "duels"
        : "threat",
  );
  const [scope, setContext] = useState("all");
  const [shared, pickShared] = useState(null);
  const [mode, setMode] = useState("games");
  const logs = useMemo(
    () =>
      samples.map((sample, i) =>
        alignedGames(sample.profile, sample.gameRows || gameLogs.value?.[i]),
      ),
    [samples, gameLogs.value],
  );
  const data = useMemo(() => impactGames(logs, metric), [logs, metric]);
  const { peers, medians } = useMemo(
    () =>
      impactPeers(
        samples.map((s) => s.profile),
        cohorts,
        metric,
        !!samples[0].cohortScope &&
          samples[0].cohortScope === samples[1].cohortScope,
      ),
    [samples, cohorts, metric],
  );
  if (!logs.some((r) => r.length)) return null;
  const references = withMedian ? medians : [];
  const comparisons = Object.fromEntries(
    contexts.map((c) => [c, impactComparison(data, metric, c, references)]),
  );
  const available = (c) => comparisons[c].sides.every((s) => s.minutes > 0);
  const { sides, effects } = comparisons[scope];
  const fields = metrics[metric].map((k) =>
    k.includes("/") ? k : k.includes(".") ? td(k) : label(k),
  );
  const percent = metrics[metric][2] === "success";
  const format = (n, j) =>
    j === 1 && percent ? fmt(n, 1, locale, { unit: "%" }) : fmt(n, 2, locale);
  const scale = Math.max(
    0.01,
    ...references,
    ...sides.flatMap((s) => s.points.map((p) => p.value)),
  );
  const background = peers.filter((p) => !samples.some((s) => s.id === p.id));
  const showPeers = background.length > 0 && !!effects;
  const plot = showPeers && mode === "peers";
  const legend = localizePeerGroup(samples[0].profile.role, td);
  const title = td("match.preview.styleProfilesTab");
  return (
    <div className="pc-impact pc-board" data-impact="">
      <section>
        <header>
          <h3>{label("breakdown")}</h3>
          <div className="pc-impact-controls">
            <label>
              <span aria-hidden="true">{label(metric)}</span>
              <select
                aria-label={label("impact")}
                data-impact-axis=""
                value={metric}
                onChange={(e) => setMetric(e.target.value)}
              >
                {Object.keys(metrics).map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span aria-hidden="true">
                {label(scope === "paired" ? "sameGames" : scope)}
              </span>
              <select
                aria-label={label("context")}
                data-impact-scope=""
                value={scope}
                onChange={(e) => setContext(e.target.value)}
              >
                {contexts.map((k) => (
                  <option
                    key={k}
                    value={k}
                    disabled={k !== "all" && scope !== k && !available(k)}
                  >
                    {label(k === "paired" ? "sameGames" : k)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </header>
        <Attribution
          samples={samples}
          sides={sides}
          metric={metric}
          fields={fields}
          effects={effects}
          format={format}
        />
        <details>
          <summary>
            {label("method")} · {label("floor", { minutes: MIN_GAME_MINUTES })}
          </summary>
          <p>
            {label("exposure")} {metric !== "threat" && label("split")}{" "}
            {scope === "common" && label("paired")}{" "}
            {withMedian && !plot && scope !== "paired" && label("peerBase")}
          </p>
        </details>
      </section>
      <section>
        <header>
          <h3>{fields[0]}</h3>
          {showPeers ? (
            <div className="pc-switcher" role="group" aria-label={fields[0]}>
              {["games", "peers"].map((k) => (
                <button
                  type="button"
                  key={k}
                  data-impact-mode={k}
                  aria-pressed={mode === k}
                  onClick={() => setMode(k)}
                >
                  {k === "games" ? label("reliability") : title}
                </button>
              ))}
            </div>
          ) : (
            <small>{label("reliability")}</small>
          )}
        </header>
        {plot ? (
          <>
            <div className="pc-context">
              {td("club.ranking.colSeason")} {samples[0].season} ·{" "}
              {background.length} {legend} · ≥ {cohorts[0].minMinutes} min
            </div>
            <DuelPeerPlot
              key={metric + scope}
              label={legend}
              peers={background}
              additive={metric === "threat"}
              unit={fields[0]}
              sides={sides.map((s, i) => ({
                name: samples[i].name,
                rate: s.rate,
                x: s.axes[0],
                y: s.axes[1],
              }))}
              axes={fields.slice(1)}
              format={format}
            />
          </>
        ) : (
          sides.map((s, i) => (
            <MatchStrip
              key={i + metric + scope}
              sample={samples[i]}
              side={s}
              idx={i}
              benchmark={references[i]}
              shared={shared}
              onPick={scope === "paired" ? pickShared : null}
              unit={fields[0]}
              scale={scale}
            />
          ))
        )}
      </section>
    </div>
  );
}
