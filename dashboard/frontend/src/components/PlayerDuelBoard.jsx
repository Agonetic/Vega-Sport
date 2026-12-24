import React from "react";
import { useFootball } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeMetricLabel, localizeMetricPreset } from "../i18n/domain.js";
import {
  formatLocalizedNumber as fmt,
  localizePlayerMetricShort,
  localizePeerGroup,
} from "../i18n/details-client.js";
import {
  METRIC_PRESETS,
  SCOUT_METRICS,
  profileValue,
  advancedMetric,
} from "../services/scouting.js";
import { technicalRates } from "../services/duel-technical.js";
import { seasonMetric } from "../services/season-player.js";
import { pairedFinishing } from "../services/directory-report.js";
import DuelImpact from "./DuelImpact.jsx";
import DuelScouting from "./DuelScouting.jsx";
import { Media } from "./UI.jsx";

// The overview covers more dimensions than the short totals table.
// Custom axes and other presets are always shown in full on both sides.
export const OVERVIEW_RANKS = [
  "xg",
  "xa",
  "goals",
  "shots",
  "touchesBox",
  "chancesCreated",
  "passesAccurate",
  "duelsWon",
  "recoveries",
  "dribbles",
  "defensiveActions",
  "npxg",
];
export const OVERVIEW_STATS = [
  "xg",
  "chancesCreated",
  "passesAccurate",
  "recoveries",
  "duelsWon",
  "goals",
  "assists",
];

function PlayerBanner({ sample, index, differentSeason }) {
  const { t, td, locale } = useI18n();
  const f = useFootball();
  const { profile, name, imageUrl, season, id } = sample;
  const club = f.data.teams.find((team) => team.id === profile.teamIds?.[0]);
  const keeper = profile.role?.group === "G";
  return (
    <article
      data-comparison-player={id}
      className="pc-banner"
      style={{ "--side": index ? "var(--away)" : "var(--home)" }}
    >
      {club?.imageUrl && (
        <Media
          className="pc-watermark"
          kind="club"
          initials={false}
          name={club.name}
          url={club.imageUrl}
        />
      )}
      <Media
        className="pc-face"
        kind="player"
        name={name}
        url={imageUrl}
        priority
      />
      <div>
        <strong>{name}</strong>
        <small>
          {club?.imageUrl && (
            <Media kind="club" name={club.name} url={club.imageUrl} size={18} />
          )}
          {[
            profile.teams?.[0],
            differentSeason && season,
            fmt(profile.minutes, 0, locale) + " min",
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
        {sample.replaces && <small>{td("player.cmp.toReplace")}</small>}
      </div>
      <span className="pc-tally">
        <b>
          {fmt(
            profileValue(profile, keeper ? "saves" : "goals", "total"),
            0,
            locale,
          )}
        </b>
        {keeper
          ? localizeMetricLabel("saves", t, SCOUT_METRICS.saves.label)
          : t("home.goals")}
      </span>
    </article>
  );
}

function Finishing({ samples, basis }) {
  const { t, td, locale } = useI18n();
  const values = samples.map((item) =>
    pairedFinishing(item.profile, basis === "centiles" ? "total" : basis),
  );
  if (!values.some(Boolean)) return null;
  const digits = basis === "per90" || basis === "perMatch" ? 2 : 0;
  return (
    <section className="pc-finish">
      <header>
        <h3>{td("player.family.finishing")}</h3>
        <small>
          {values.some((v, i) => v && v.count !== samples[i].profile.matches)
            ? values
                .map(
                  (v, i) => (v?.count ?? 0) + "/" + samples[i].profile.matches,
                )
                .join(" · ") +
              " " +
              td("player.tab.games")
            : td(`player.cmp.basis.${basis === "centiles" ? "total" : basis}`)}
        </small>
      </header>
      {[
        ["goals", t("home.goals")],
        ["xg", "xG"],
        ["gap", td("match.live.finishing")],
      ].map(([key, label]) => {
        const numbers = values.map((v) => v?.[key] ?? null);
        const max = Math.max(...numbers.map((v) => Math.abs(v ?? 0))) || 1;
        const bar = (i) => (
          <span className="pc-rail">
            <i
              style={{
                width: (100 * Math.abs(numbers[i] ?? 0)) / max + "%",
                opacity: numbers[i] < 0 ? 0.5 : 1,
              }}
            />
          </span>
        );
        const value = (i) =>
          fmt(numbers[i], key === "goals" ? digits : 2, locale, {
            signed: key === "gap",
          });
        return (
          <div key={key} data-finishing={key} className="pc-mirror">
            <b>{value(0)}</b>
            {bar(0)}
            <span>{label}</span>
            {bar(1)}
            <b>{value(1)}</b>
          </div>
        );
      })}
    </section>
  );
}

function TechnicalBreakdown({ samples, legend }) {
  const { t, td, locale } = useI18n();
  const rates = samples.map(({ profile }) => technicalRates(profile));
  const groups = [
    [
      td("match.review.quality"),
      [
        ["xgPerShot", td("match.live.xgPerShot"), "", 2],
        [
          "shotAccuracy",
          localizeMetricLabel(
            "shotsOnTarget",
            t,
            SCOUT_METRICS.shotsOnTarget.label,
          ),
          "%",
        ],
        ["xgotPerTarget", td("player.cmp.xgotPerTarget"), "", 2],
        ["conversion", td("club.metric.conversion"), "%"],
      ],
    ],
    [
      td("player.cmp.onBall"),
      [
        [
          "passAccuracy",
          localizeMetricLabel(
            "passAccuracy",
            t,
            SCOUT_METRICS.passAccuracy.label,
          ),
          "%",
        ],
        ["xaPer100", td("player.cmp.xaPer100"), "", 2],
        ["dribblesPer100", td("player.cmp.dribblesPer100"), ""],
        ["duelRate", td("player.metricShort.duelRateFull"), "%"],
      ],
    ],
  ];
  return groups.map(([title, metrics]) => {
    const visible = metrics.filter(([key]) => rates.some((r) => r[key]));
    if (!visible.length) return null;
    return (
      <section className="pc-tech" key={title}>
        <header className="pc-pair">
          <h3>{title}</h3>
          {legend}
        </header>
        {visible.map(([key, label, unit, digits = 0]) => (
          <div className="pc-pair" key={key} data-technical={key}>
            <span>{label}</span>
            {rates.map((rate, i) => {
              const metric = rate[key];
              return (
                <b key={i} className={i ? "pc-away" : "pc-home"}>
                  {fmt(metric?.value, unit ? 1 : 2, locale, { unit })}
                  {metric && (
                    <small>
                      {fmt(metric.numerator, digits, locale)} /{" "}
                      {fmt(metric.denominator, 0, locale)}
                    </small>
                  )}
                </b>
              );
            })}
          </div>
        ))}
      </section>
    );
  });
}

function MetricDetail({ metric, samples, cohorts, legend, withMedian, label }) {
  const { t, td, locale } = useI18n();
  const panel = React.useRef(null);
  React.useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const { unit = "" } = SCOUT_METRICS[metric];
  const format = (v) => fmt(v, unit ? 1 : 2, locale, { unit });
  const data = samples.map(({ profile, competitionNames }, i) => ({
    competitions: competitionNames?.join(" · "),
    measured: seasonMetric(profile, metric, "per90"),
    ranked: advancedMetric(profile, metric, cohorts[i]),
    matches: profile.matches,
  }));
  const row = (title, render) => (
    <div className="pc-pair">
      <span>{title}</span>
      {data.map((d, i) => (
        <b key={i}>{render(d)}</b>
      ))}
    </div>
  );
  const ranked = data.some((d) => d.ranked);
  return (
    <div ref={panel} className="pc-detail" data-comparison-detail={metric}>
      <div className="pc-pair">
        <strong>{label}</strong>
        {legend}
      </div>
      {data[0].competitions !== data[1].competitions &&
        row(t("ui.competition"), (d) => d.competitions || "—")}
      {row(
        td("player.stats.colRecorded"),
        (d) => d.measured.count + " / " + d.matches,
      )}
      {row(td("player.cmp.roleRank"), ({ ranked: r }) =>
        r ? "#" + r.rank + " / " + fmt(r.peers, 0, locale) : "—",
      )}
      {row(unit ? td("player.chart.value") : td("player.mode.per90"), (d) =>
        format(d.measured.value),
      )}
      {ranked &&
        withMedian &&
        row(td("player.cmp.posMedianBtn"), (d) => format(d.ranked?.dist[2]))}
      {ranked &&
        withMedian &&
        row("P25 – P75", ({ ranked: r }) =>
          r ? format(r.dist[1]) + " – " + format(r.dist[3]) : "—",
        )}
    </div>
  );
}

export default function PlayerDuelBoard({
  children,
  gameLogs,
  samples,
  cohorts,
  rows,
  rankKeys,
  rank,
  active,
  onActive,
  withMedian,
  minMinutes,
  preset,
  setPreset,
  basis,
  setBasis,
  quickScope,
  scope,
  precision,
}) {
  const { t, td, locale } = useI18n();
  const names = samples.map(({ name }) => name);
  const shortNames = names.map((n) => n.split(" ").at(-1));
  const distinct = shortNames[0] !== shortNames[1];
  const roleLabels = samples.map(({ profile }, i) => {
    const role = profile.role;
    const count = cohorts[i].groups.get(role?.group)?.profiles.length;
    return [
      count && fmt(count, 0, locale),
      role?.group && localizePeerGroup(role, td),
    ]
      .filter(Boolean)
      .join(" ");
  });
  const metricLabel = (key) =>
    localizeMetricLabel(key, t, SCOUT_METRICS[key].label);
  const compact = (key) =>
    ({ xg: "xG", xa: "xA", npxg: "npxG", xgot: "xGOT" })[key] ||
    localizePlayerMetricShort(key, t, td, metricLabel(key));
  const [detailSide, setDetailSide] = React.useState(null);
  const expanded = (key, side) => key === active && detailSide === side;
  const press = (key, side) => ({
    "aria-expanded": expanded(key, side),
    "aria-pressed": key === active,
    onClick: () => {
      setDetailSide(side);
      onActive(expanded(key, side) ? null : key);
    },
  });
  const legend = names.map((name, i) => (
    <b
      key={i}
      title={name}
      aria-label={name}
      className={i ? "pc-away" : "pc-home"}
    >
      {distinct ? shortNames[i] : name}
    </b>
  ));
  const detail = (key, side) =>
    expanded(key, side) && (
      <MetricDetail
        samples={samples}
        metric={key}
        cohorts={cohorts}
        legend={legend}
        withMedian={withMedian}
        label={metricLabel(key)}
      />
    );
  return (
    <>
      <div className="pc-players">
        {samples.map((sample, i) => (
          <PlayerBanner
            key={i}
            sample={sample}
            index={i}
            differentSeason={samples[0].season !== samples[1].season}
          />
        ))}
      </div>
      <DuelScouting
        samples={samples}
        gameLogs={gameLogs}
        cohorts={cohorts}
        withMedian={withMedian}
      />
      <DuelImpact
        key={samples.map((s) => s.id + s.season).join("|")}
        samples={samples}
        gameLogs={gameLogs}
        cohorts={cohorts}
        withMedian={withMedian}
      />
      {children}
      <div className="pc-board">
        <section>
          <header>
            <h3>{t("directory.percentiles")}</h3>
            <div
              className="pc-switcher"
              role="group"
              aria-label={td("player.cmp.presetAria")}
            >
              {[...new Set(["overview", "attack", "creation", preset])]
                .filter(Boolean)
                .map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-preset={id}
                    aria-pressed={preset === id}
                    onClick={() => setPreset(id)}
                  >
                    {id === "overview"
                      ? t("ui.allMasculine")
                      : localizeMetricPreset(id, t, METRIC_PRESETS[id].label)}
                  </button>
                ))}
            </div>
          </header>
          <div className="pc-legend">
            {legend}
            <span>{[...new Set(roleLabels)].join(" / ")}</span>
          </div>
          {rankKeys.map((key) => {
            const ranks = samples.map((_, i) => rank(i, key));
            return (
              <React.Fragment key={key}>
                <button
                  type="button"

                  {...press(key, "rank")}
                  className="pc-rank"
                  data-comparison-rank={key}
                  title={metricLabel(key)}
                >
                  <span>
                    <i className="pc-disclose" aria-hidden="true" />
                    {compact(key)}
                  </span>
                  <b className="pc-home">{ranks[0] ?? "—"}</b>
                  <span className="pc-track" aria-hidden="true">
                    {withMedian && <i />}
                    {ranks.every(Number.isFinite) && (
                      <em
                        style={{
                          left: Math.min(...ranks) + "%",
                          width: Math.abs(ranks[0] - ranks[1]) + "%",
                        }}
                      />
                    )}
                    {ranks.map(
                      (v, i) =>
                        Number.isFinite(v) && (
                          <u
                            key={i}
                            className={i ? "pc-away" : "pc-home"}
                            style={{ left: v + "%" }}
                          />
                        ),
                    )}
                  </span>
                  <b className="pc-away">{ranks[1] ?? "—"}</b>
                </button>
                {detail(key, "rank")}
              </React.Fragment>
            );
          })}
          <div className="pc-note">
            <span>
              {t("directory.per90")} · {fmt(minMinutes, 0, locale)}+ min
            </span>
            <span>0 – 100</span>
          </div>
        </section>
        <div>
          <section>
            <header>
              <h3>{scope}</h3>
              <div
                className="pc-switcher"
                role="group"
                aria-label={td("player.cmp.valuesAria")}
              >
                {[...new Set(["total", "per90", basis])].map((id) => (
                  <button
                    key={id}
                    type="button"
                    data-basis={id}
                    aria-pressed={basis === id}
                    onClick={() => setBasis(id)}
                  >
                    {td(`player.cmp.basis.${id}`)}
                  </button>
                ))}
              </div>
            </header>
            <div className="pc-columns">
              <span>{td("player.stats.colIndicator")}</span>
              {legend}
              <span>{td("club.leagueTable.gap")}</span>
            </div>
            {rows.map(({ key, values, best, gap, counts }) => {
              const available = values.every(Number.isFinite);
              const value = (n) =>
                fmt(n, precision(key), locale, {
                  unit:
                    basis === "centiles" ? "" : SCOUT_METRICS[key].unit || "",
                });
              return (
                <React.Fragment key={key}>
                  <button
                    data-comparison-row={key}
                    data-comparison-lead={key}
                    type="button"
                    className="pc-stat"
                    {...press(key, "stat")}
                  >
                    <span>
                      <i className="pc-disclose" aria-hidden="true" />
                      {compact(key)}
                    </span>
                    {values.map((v, i) => (
                      <b key={i} className={i ? "pc-away" : "pc-home"}>
                        {value(v)}
                        {counts[i] < samples[i].profile.matches && (
                          <small title={td("player.cmp.matchesWithMeasure")}>
                            {counts[i]}/{samples[i].profile.matches}
                          </small>
                        )}
                      </b>
                    ))}
                    <b
                      className={
                        best === 0
                          ? "pc-home"
                          : best === 1
                            ? "pc-away"
                            : undefined
                      }
                    >
                      {available
                        ? SCOUT_METRICS[key].ratio && basis !== "centiles"
                          ? fmt(gap, precision(key), locale, {
                              unit: t("common.pts"),
                            })
                          : value(gap)
                        : "—"}
                    </b>
                  </button>
                  {detail(key, "stat")}
                </React.Fragment>
              );
            })}
          </section>
          {quickScope && (
            <div className="pc-quick">
              <div
                className="pc-switcher"
                role="group"
                aria-label={t("ui.competition")}
              >
                <button
                  type="button"
                  aria-pressed={!quickScope.domestic}
                  data-scope="base"
                  onClick={() => quickScope.switchTo(false)}
                >
                  {quickScope.label}
                </button>
                <button
                  type="button"
                  aria-pressed={quickScope.domestic}
                  data-scope="league"
                  onClick={() => quickScope.switchTo(true)}
                >
                  {t("home.leagueLabel")}
                </button>
              </div>
            </div>
          )}
          <Finishing samples={samples} basis={basis} />
        </div>
        <TechnicalBreakdown samples={samples} legend={legend} />
      </div>
    </>
  );
}
