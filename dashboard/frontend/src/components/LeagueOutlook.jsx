"use client";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatDayMonthIso } from "../i18n/details-client.js";
import { number } from "../services/format.js";
import { outlookRows, scheduleDifficulty } from "../services/league-outlook.js";
import { clubLabel } from "./HomeCommon.jsx";
import { usePublishedStandings } from "./CompetitionStandings.jsx";
import { Crest, Heading } from "./LeagueStandings.jsx";
import {
  compactGeneration,
  readCompactPages,
  supportsCompactRead,
} from "../services/compact-reads.js";
import { useResource } from "../services/resources.js";
import { addAxes } from "../services/league-axes.js";
import SelectPill from "./SelectPill.jsx";
import { Segments, Empty, Skeleton } from "./UI.jsx";
import { Hint } from "./Hint.jsx";

const noRows = [];
function Club({ team, linkClub }) {
  return (
    <Link
      className="ls-club"
      prefetch={false}
      href={linkClub(team)}
      title={team.name}
    >
      <Crest club={team} />
      <span>{clubLabel(team.name)}</span>
    </Link>
  );
}

function Schedule({ teams, competition, season, projection, linkClub }) {
  const { t, td, locale } = useI18n();
  const f = useFootballData();
  const [mode, setMode] = useState("overall");
  const levels = scheduleDifficulty(teams, projection?.teams || [], mode);
  const count = Math.min(
    6,
    Math.max(0, ...teams.map((row) => row.upcoming.length)),
  );
  if (!count) return <Empty>{td("club.upcoming.empty")}</Empty>;
  const slots = Array.from({ length: count }, (_, i) => i);
  return (
    <section className="lo ls-view ls-main">
      <Heading
        title={
          <>
            {td("league.difficulty")}
            <Hint text={td("league.levelsHelp")} />
          </>
        }
      >
        <span className="lo-levels">{td("league.levels")}</span>
        <div className="lo-modes">
          <Segments
            label={td("league.difficulty")}
            value={mode}
            onChange={setMode}
            items={[
              ["overall", td("league.overall")],
              ["attack", td("club.family.attack")],
              ["defence", td("club.family.defence")],
            ]}
          />
        </div>
      </Heading>
      <div
        className="lo-scroll"
        tabIndex={0}
        role="region"
        aria-label={td("club.upcoming.title")}
      >
        <table className="lo-schedule" data-mode={mode}>
          <thead>
            <tr>
              <th scope="col">{t("home.club")}</th>
              {slots.map((i) => (
                <th scope="col" key={i}>
                  +{i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {teams.map((team) => (
              <tr key={team.id}>
                <th scope="row">
                  <Club team={team} linkClub={linkClub} />
                </th>
                {slots.map((i) => {
                  const game = team.upcoming[i];
                  if (!game) return <td key={i}>–</td>;
                  const { opponent, home, date } = game;
                  const level = levels.get(opponent.id);
                  const venue = td(
                    home ? "match.homeShort" : "match.awayShort",
                  );
                  const label = [
                    team.name,
                    opponent.name,
                    venue,
                    formatDayMonthIso(date, locale),
                    level
                      ? td("club.upcoming.diffAria", { level })
                      : td("club.upcoming.insufficientData"),
                  ].join(" · ");
                  return (
                    <td key={i}>
                      <Link
                        data-level={level}
                        prefetch={false}
                        href={f.href("/matchs/", {
                          id: game.id,
                          competition: competition.id,
                          sourceSeason: season,
                          view: "context",
                        })}
                        aria-label={label}
                        title={label}
                      >
                        <Crest club={opponent} />
                        <span className="lo-opponent">
                          {clubLabel(opponent.name)}
                        </span>
                        <small>{venue}</small>
                        <b>{level ?? "–"}</b>
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function LeagueOutlook({
  view,
  matches,
  competition,
  season,
  projection,
}) {
  const { external, linkClub } = usePublishedStandings(
    competition,
    season,
    true,
  );
  const tables = external.value?.tables;
  const official = tables?.length === 1 ? tables[0].rows : noRows;
  const teams = useMemo(
    () => outlookRows(matches, official),
    [matches, official],
  );
  const { t } = useI18n();
  if (!teams.length) return <Empty>{t("competitions.noData")}</Empty>;
  if (view === "explore")
    return <Explorer {...{ teams, competition, season, linkClub }} />;
  return <Schedule {...{ teams, competition, season, projection, linkClub }} />;
}

// An axis must compare the same games as the standings. Load the detailed
// league read only here. Score, points and xG axes also work without it.
function Explorer({ teams, competition, season, linkClub }) {
  const { manifest } = useFootballData();
  const { t, td } = useI18n();
  const generation = compactGeneration(manifest);
  const supported = supportsCompactRead(manifest, "league");
  const resource = useResource(
    "league-axes:" + competition.id + ":" + season + ":" + generation,
    async ({ signal }) => {
      const result = await readCompactPages(
        "league",
        {
          league: competition.id,
          season,
          detail: "summary",
          limit: 100,
          ...(manifest.capabilities.playedLeague ? { played: 1 } : {}),
          ...(manifest.capabilities.versionedReads?.league
            ? {}
            : { generation }),
        },
        { signal, parallelPages: true },
      );
      return result.pages.flatMap((p) => p.matches || []);
    },
    supported,
  );
  const data = useMemo(
    () =>
      addAxes(teams, resource.value).map((r) => ({
        ...r,
        xppg: r.xpts != null && r.played ? r.xpts / r.played : null,
        winsPct: r.winRate == null ? null : 100 * r.winRate,
      })),
    [teams, resource.value],
  );
  if (supported && resource.loading && !resource.value)
    return <Skeleton label={t("ui.loading")} lines={8} />;
  const labels = {
    xg: "xG",
    xga: "xGA",
    ppg: td("club.metric.ppm"),
    xppg: td("club.metric.xpts"),
    gf: td("club.metric.goalsFor"),
    ga: td("club.metric.goalsAgainst"),
    winsPct: td("league.rate"),
  };
  for (const [key, label] of Object.entries({
    shotsIn: td("club.metric.boxShots"),
    totalShots: td("club.metric.shots"),
    sot: td("club.adv.mirror.sot"),
    xgot: "xGOT",
    possession: td("club.metric.possession") + " (%)",
    bigChances: td("club.adv.mirror.bigChances"),
    passes: td("match.passes"),
    touchesBox: td("club.adv.mirror.touchesBox"),
    corners: td("club.adv.mirror.corners"),
    open: td("club.adv.mirror.xgOpen"),
    set: td("club.adv.mirror.xgSet"),
  })) {
    labels[key] = label;
    labels[key + "Against"] = label + " · " + td("league.opponent");
  }
  const axes = Object.keys(labels).filter(
    (key) => data.filter((r) => Number.isFinite(r[key])).length > 1,
  );
  if (axes.length < 2) return <Empty>{td("chart.scatterUnavailable")}</Empty>;
  return (
    <>
      {resource.error && (
        <button className="lo-link" onClick={resource.retry}>
          {t("errors.retry")}
        </button>
      )}
      <Scatter {...{ axes, labels, data, linkClub }} />
    </>
  );
}

function scale(points, key, center, zoom) {
  const values = points.map((t) => t[key]);
  const low = Math.min(...values),
    high = Math.max(...values);
  const range = ((high - low || 1) * 1.12) / zoom;
  const start =
    zoom === 1
      ? (high + low - range) / 2
      : Math.max(
          low - range * 0.06,
          Math.min(center - range / 2, high - range * 0.94),
        );
  const position = (n) => (100 * (n - start)) / range;
  const ticks = Array.from({ length: 5 }, (_, i) =>
    number(start + (i * range) / 4, range > 8 ? 1 : 2),
  );
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { position, ticks, mean };
}

function Scatter({ axes, labels, data, linkClub }) {
  const { t, td } = useI18n();
  const [pickedX, setX] = useState("xg");
  const [pickedY, setY] = useState("shotsIn");
  const [choice, select] = useState("");
  const [zoom, setZoom] = useState(1);
  const x = axes.includes(pickedX) ? pickedX : axes[0];
  const y =
    axes.includes(pickedY) && pickedY !== x
      ? pickedY
      : axes.find((k) => k !== x);
  const points = data.filter(
    (r) => Number.isFinite(r[x]) && Number.isFinite(r[y]),
  );
  const chosen = points.find((r) => r.id === choice) || points[0];
  const X = chosen && scale(points, x, chosen[x], zoom);
  const Y = chosen && scale(points, y, chosen[y], zoom);
  function selector(key, other, label, setKey) {
    return (
      <SelectPill
        className={"lo-axis-" + label}
        label={td(label === "x" ? "league.axisX" : "league.axisY")}
        display={label.toUpperCase() + " · " + labels[key]}
        value={key}
        options={axes.map((k) => ({
          value: k,
          label: labels[k],
          disabled: k === other,
        }))}
        onChange={(v) => {
          setKey(v);
          setZoom(1);
        }}
      />
    );
  }
  return (
    <section className="lo ls-view ls-main">
      <Heading title={td("player.mode.perMatch")}>
        <div className="lo-axes">
          {selector(x, y, "x", setX)}
          {selector(y, x, "y", setY)}
        </div>
      </Heading>
      {!chosen ? (
        <Empty>{td("chart.scatterUnavailable")}</Empty>
      ) : (
        <>
          <div className="lo-legend">
            <SelectPill
              label={t("home.club")}
              value={chosen.id}
              onChange={select}
              options={points.map((r) => ({
                value: r.id,
                label: clubLabel(r.name),
              }))}
            />
            <span>{td("league.average")}</span>
            <button
              type="button"
              disabled={zoom === 1}
              onClick={() => setZoom(zoom - 1)}
              aria-label="Zoom −"
            >
              −
            </button>
            <button
              type="button"
              disabled={zoom === 3}
              onClick={() => setZoom(zoom + 1)}
              aria-label="Zoom +"
            >
              +
            </button>
          </div>
          <div
            className="lo-plot"
            data-x={x}
            data-y={y}
            role="group"
            aria-label={labels[x] + " × " + labels[y]}
          >
            <b className="lo-y">{labels[y]} ↑</b>
            <b className="lo-x">{labels[x]} →</b>
            {X.ticks.map((v, i) => (
              <span
                className="lo-tick-x"
                key={i}
                style={{ left: i * 25 + "%" }}
              >
                {v}
              </span>
            ))}
            {Y.ticks.map((v, i) => (
              <span
                className="lo-tick-y"
                key={i}
                style={{ bottom: i * 25 + "%" }}
              >
                {v}
              </span>
            ))}
            <div className="lo-field">
              <div
                className="lo-avg-x"
                style={{ left: X.position(X.mean) + "%" }}
              />
              <div
                className="lo-avg-y"
                style={{ bottom: Y.position(Y.mean) + "%" }}
              />
              {points.map((row) => {
                const left = X.position(row[x]),
                  bottom = Y.position(row[y]);
                if (left < 0 || bottom < 0 || left > 100 || bottom > 100)
                  return null;
                const label =
                  clubLabel(row.name) +
                  " · " +
                  number(row[x], 2) +
                  " / " +
                  number(row[y], 2);
                return (
                  <button
                    key={row.id}
                    type="button"
                    data-club={row.id}
                    aria-label={label}
                    title={label}
                    style={{ left: left + "%", bottom: bottom + "%" }}
                    aria-pressed={row === chosen}
                    onClick={() => select(row.id)}
                  >
                    <Crest club={row} />
                  </button>
                );
              })}
            </div>
          </div>
          <div className="lo-pick" data-id={chosen.id} aria-live="polite">
            <span />
            <span data-axis="x">X · {labels[x]}</span>
            <span data-axis="y">Y · {labels[y]}</span>
            <Club team={chosen} linkClub={linkClub} />
            <b>{number(chosen[x], 2)}</b>
            <b>{number(chosen[y], 2)}</b>
            <span>{td("league.average")}</span>
            <span>{number(X.mean, 2)}</span>
            <span>{number(Y.mean, 2)}</span>
          </div>
        </>
      )}
    </section>
  );
}
