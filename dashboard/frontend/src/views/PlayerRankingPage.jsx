"use client";
import "../players-pills.css";
import "../award.css";
import React, { useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import {
  Banner,
  BoardStyle,
  Delta,
  Panel,
  fmt,
  useBoard,
  useBoardLabels,
  usePageSize,
} from "../components/RatingBoard.jsx";
import archive from "../services/award-2026-12-14.json";
import Link from "next/link";
import Layout from "../components/Layout.jsx";
import { AsyncState, Empty, Media, Segments } from "../components/UI.jsx";
import { Term } from "../components/Hint.jsx";
import { useHoverBubble } from "../components/HoverCard.jsx";
import SeasonSelect from "../components/SeasonSelect.jsx";
import RankingSkeleton from "../components/RankingSkeleton.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useFavourites from "../hooks/useFavourites.js";
import { number } from "../services/format.js";
import {
  awardCriteria,
  isAwardSeasonSettled,
  isPublishedAwardRanking,
  useAwardResource,
  useBreakoutResource,
} from "../services/ballon-dor.js";
import { ROLE_LABEL } from "../services/power-ranking.js";
import { useI18n } from "../i18n/I18nProvider.jsx";

const ROLE_BY_LABEL = Object.fromEntries(
  Object.entries(ROLE_LABEL).map(([id, label]) => [label, id]),
);
function positionLabelFor(entry, t) {
  const id = entry?.role || ROLE_BY_LABEL[entry?.position];
  if (!id) return entry?.position || "";
  const key = `ranking.position.${id}`;
  const translated = t(key);
  return translated === key ? entry?.position || "" : translated;
}

// The ranking's players and clubs open their own pages, on the ranking's season.
function useEntryLinks(entry) {
  const f = useFootballData();
  return {
    player: entry?.playerId && f.href("/joueurs/", { id: entry.playerId }),
    club: entry?.teamId && f.href("/clubs/", { id: entry.teamId }),
  };
}
function Cell({ href, className, children, ...props }) {
  return href ? (
    <Link className={className} href={href} prefetch={false} {...props}>
      {children}
    </Link>
  ) : (
    <span className={className} {...props}>
      {children}
    </span>
  );
}

function AwardCriteriaCard({ entry, criteria }) {
  const { t } = useI18n();
  const rows = [
    {
      key: "individual",
      label: t("ballonDor.criterionIndividual"),
      weight: "60 %",
      value: criteria.individual,
      tone: "individual",
    },
    {
      key: "collective",
      label: t("ballonDor.criterionCollective"),
      weight: "30 %",
      value: criteria.collective,
      tone: "collective",
    },
    {
      key: "fairPlay",
      label: t("ballonDor.criterionFairPlay"),
      weight: "10 %",
      value: criteria.fairPlay,
      tone: "fairplay",
      note: criteria.fairPlayCovered ? null : t("ballonDor.fairPlayNeutral"),
    },
  ];
  return (
    <div className="award-criteria-bubble">
      <div className="award-criteria-head">
        <div>
          <span className="award-criteria-meta">
            #{entry.rank}
            {entry.team ? ` · ${entry.team}` : ""}
          </span>
          <strong>{entry.name}</strong>
        </div>
        <div className="award-criteria-total">
          <span>{t("ballonDor.colSeasonScore")}</span>
          <b>{number(entry.score, 1)}</b>
        </div>
      </div>
      <div className="award-criteria-list">
        {rows.map((row) => (
          <div className="award-criteria-item" key={row.key}>
            <div className="award-criteria-row">
              <span className="award-criteria-label">
                {row.label}
                <em className="award-criteria-weight">{row.weight}</em>
              </span>
              <b className="award-criteria-val">
                {number(row.value, 1)}
                <small>/100</small>
              </b>
            </div>
            <div className="award-criteria-track" aria-hidden="true">
              <i
                className={`award-criteria-fill is-${row.tone}`}
                style={{ width: `${Math.max(0, Math.min(100, row.value))}%` }}
              />
            </div>
            {row.note && (
              <span className="award-criteria-note">{row.note}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const labels = {
  fr: ["Course", "Évolution du score", "Titulaires", "Points par critère"],
  en: ["Race", "Score change", "Regulars", "Points by criterion"],
  de: ["Rennen", "Punktetrend", "Stammspieler", "Punkte je Kriterium"],
  it: ["Corsa", "Variazione del punteggio", "Titolari", "Punti per criterio"],
  es: [
    "Carrera",
    "Evolución de la puntuación",
    "Titulares",
    "Puntos por criterio",
  ],
  nl: ["Race", "Scoreverloop", "Basisspelers", "Punten per criterium"],
  pt: ["Corrida", "Variação da pontuação", "Titulares", "Pontos por critério"],
  ru: ["Гонка", "Изменение баллов", "Основные игроки", "Баллы по критериям"],
};
function useLabels() {
  const { lang } = useI18n();
  const [race, trend, regulars, points] = labels[lang] || labels.en;
  return { ...useBoardLabels(), race, trend, regulars, points };
}

function metrics(t, l) {
  return [
    ["individualScore", l.individual, 60],
    ["collectiveScore", l.team, 30],
    ["fairPlayScore", t("ballonDor.criterionFairPlay"), 10],
  ];
}

function Score({ row, hover }) {
  const { t } = useI18n();
  const criteria = awardCriteria(row);
  if (!criteria) return fmt(row.score);
  const card = <AwardCriteriaCard entry={row} criteria={criteria} />;
  const show = (e) => hover.show(e.currentTarget, card);
  return (
    <button
      type="button"
      className="award-score-trigger"
      onMouseEnter={show}
      onMouseLeave={hover.hide}
      onFocus={show}
      onBlur={hover.hide}
      onClick={(e) => hover.pin(e.currentTarget, card)}
      aria-label={
        t("ballonDor.criteriaAria", { name: row.name }) + " · " + fmt(row.score)
      }
    >
      {fmt(row.score)}
    </button>
  );
}

function Identity({ row, board }) {
  const { player } = useEntryLinks(row);
  const content = (
    <>
      <span className="rb-number">{row.rank}</span>
      <Media
        name={row.name}
        url={row.imageUrl}
        kind="player"
        className="player-avatar"
      />
      <span className="rb-name" title={row.name}>
        {row.name}
      </span>
    </>
  );
  return board ? (
    <button {...board.pickProps(row)}>{content}</button>
  ) : (
    <Cell href={player} className="rb-inline">
      {content}
    </Cell>
  );
}

function Club({ row }) {
  const { club } = useEntryLinks(row);
  return (
    <Cell
      className="rb-inline"
      href={club}
      title={row.team}
      aria-label={row.team}
    >
      <Media
        name={row.team}
        url={row.teamImageUrl}
        kind="club"
        className="crest"
      />
      <span className="rb-name">{row.team}</span>
    </Cell>
  );
}

// Compare the published points, never a reconstructed total of rounded components.
function difference(row, baseline, key = "score") {
  return Number.isFinite(row[key]) && Number.isFinite(baseline?.[key])
    ? Number((row[key] - baseline[key]).toFixed(2))
    : null;
}

function Duel({ board, leaders, below }) {
  const { t } = useI18n(),
    l = useLabels();
  const a = board.selected,
    b = a === leaders[0] ? leaders[1] : leaders[0];
  const criteriaA = awardCriteria(a),
    criteriaB = awardCriteria(b);
  const aLinks = useEntryLinks(a),
    bLinks = useEntryLinks(b);
  if (!criteriaA || !criteriaB) return null;
  return (
    <div className="award-duel" ref={below}>
      <Panel
        title={l.points}
        detail={board.detail}
        tools={
          <span className="rb-inline" aria-live="polite">
            <Cell href={aLinks.player}>{a.name}</Cell>
            <span>vs</span>
            <Cell href={bLinks.player}>{b.name}</Cell>
            <Delta value={difference(a, b)} />
            {board.back}
          </span>
        }
      >
        <div className="award-weights">
          {metrics(t, l).map(([key, label, weight]) => (
            <section key={key}>
              <h3>
                {label} · {weight} %{" "}
                <Delta
                  value={(difference(a, b, key) * weight) / 100}
                  digits={2}
                />
              </h3>
              {[a, b].map((row) => (
                <div key={row.playerId}>
                  <span>
                    #{row.rank} · {row.name}
                  </span>
                  <span className="award-track" aria-hidden="true">
                    <i style={{ width: row[key] + "%" }} />
                  </span>
                  <b>
                    {fmt((row[key] * weight) / 100, 2)}{" "}
                    <small>/ {weight}</small>
                  </b>
                </div>
              ))}
            </section>
          ))}
        </div>
        {(!criteriaA.fairPlayCovered || !criteriaB.fairPlayCovered) && (
          <small>{t("ballonDor.fairPlayNeutral")}</small>
        )}
      </Panel>
    </div>
  );
}

function Changes({ leaders, board, previous, period }) {
  const { t } = useI18n(),
    l = useLabels();
  const changes = leaders.map((row) =>
    difference(row, previous.get(row.playerId)),
  );
  const max = Math.max(0.1, ...changes.map(Math.abs));
  return (
    <Panel accent title={l.trend} tools={<span>{period}</span>}>
      <table className="rb-table award-changes">
        <thead>
          <tr>
            <th>{t("home.colPlayer")}</th>
            <th>Δ {t("ranking.rank")}</th>
            <th className="award-axis">− / +</th>
            <th>Δ {t("home.points")}</th>
          </tr>
        </thead>
        <tbody>
          {leaders.map((row, i) => {
            const d = changes[i],
              before = previous.get(row.playerId);
            return (
              <tr key={row.playerId} {...board.rowProps(row)}>
                <td>
                  <button {...board.pickProps(row)} ref={undefined}>
                    <span className="rb-name">{row.name}</span>
                  </button>
                </td>
                <td>
                  <Delta
                    value={before ? before.rank - row.rank : null}
                    digits={0}
                  />
                </td>
                <td>
                  {d !== null && (
                    <span className="award-axis" aria-hidden="true">
                      <i
                        data-negative={d < 0}
                        style={{ width: (Math.abs(d) * 48) / max + "%" }}
                      />
                    </span>
                  )}
                </td>
                <td>
                  <Delta value={d} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

function Race({ ranking, settled, published, previous, period, date, hover }) {
  const { t } = useI18n(),
    l = useLabels(),
    f = useFootballData();
  const compare = Boolean(
    awardCriteria(ranking[0]) && awardCriteria(ranking[1]),
  );
  const below = useRef(null);
  const { head, size } = usePageSize(compare, 6, below);
  const leaders = ranking.slice(0, size);
  const board = useBoard(leaders, f.season, { size });
  const details = compare && !previous ? metrics(t, l) : [];
  const followed = useFavourites().players;
  const title = !published
    ? t("ranking.playersTitle")
    : settled
      ? t("ballonDor.seasonWinner", { season: f.season })
      : t("ballonDor.leadingRace");

  return (
    <>
      <div className="rb-pair award-podium">
        {leaders.slice(0, 2).map((row) => (
          <Banner
            player
            key={row.playerId}
            medal={row.rank}
            entry={row}
            href={f.href("/joueurs/", { id: row.playerId })}
            subtitle={
              <>
                <Media
                  name={row.team}
                  url={row.teamImageUrl}
                  kind="club"
                  className="crest"
                />
                {row.team}
              </>
            }
            actions={
              <span className="award-total">
                <strong>
                  <Score row={row} hover={hover} />
                </strong>
                <small>#{row.rank}</small>
              </span>
            }
          />
        ))}
      </div>
      <div className={previous ? "rb-pair award-panels" : ""}>
        <Panel title={title} tools={<span>{date}</span>}>
          <table className="rb-table award-leaders">
            <thead ref={head}>
              <tr>
                <th>{t("home.colPlayer")}</th>
                <th className="rb-left">{t("ranking.club")}</th>
                {previous && (
                  <th className="rb-phone" title={period}>
                    Δ {t("home.points")}
                  </th>
                )}
                {details.map(([key, label]) => (
                  <th className="rb-wide" key={key}>
                    {label}
                  </th>
                ))}
                <th className="rb-wide">{t("ballonDor.gapToFirst")}</th>
                <th>
                  {published
                    ? t("ballonDor.colSeasonScore")
                    : t("ranking.colScore")}
                </th>
              </tr>
            </thead>
            <tbody>
              {leaders.map((row) => (
                <tr
                  key={row.playerId}
                  {...(compare && board.rowProps(row))}
                  data-followed={followed.has(row.playerId)}
                >
                  <td>
                    <Identity row={row} board={compare && board} />
                  </td>
                  <td className="rb-left award-club">
                    <Club row={row} />
                  </td>
                  {previous && (
                    <td className="rb-phone">
                      <Delta
                        value={difference(row, previous.get(row.playerId))}
                      />
                    </td>
                  )}
                  {details.map(([key]) => (
                    <td className="rb-wide" key={key}>
                      {fmt(row[key])}
                    </td>
                  ))}
                  <td className="rb-wide">
                    {row === leaders[0]
                      ? "–"
                      : fmt(difference(row, leaders[0]))}
                  </td>
                  <td className="rb-score">
                    <Score row={row} hover={hover} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {previous && (
            <span className="rb-phone award-period">
              {l.trend} · {period}
            </span>
          )}
        </Panel>
        {previous && (
          <div className="rb-wide">
            <Changes {...{ leaders, board, previous, period }} />
          </div>
        )}
      </div>
      {compare && <Duel board={board} leaders={leaders} below={below} />}
    </>
  );
}

function Standings({ ranking, previous, published, hover }) {
  const { t } = useI18n(),
    l = useLabels();
  const followed = useFavourites().players;
  const [sort, setSort] = useState({ key: "score", direction: -1 });
  const columns = [
    ["score", t(published ? "ballonDor.colSeasonScore" : "ranking.colScore")],
    ...(previous ? [["change", "Δ " + t("home.points")]] : []),
    ...(awardCriteria(ranking[0]) ? metrics(t, l) : []),
  ];
  const by = columns.some(([key]) => key === sort.key)
    ? sort
    : { key: "score", direction: -1 };
  const value = (row, key) =>
    key === "change" ? difference(row, previous.get(row.playerId)) : row[key];
  const sorted = [...ranking].sort((a, b) => {
    const x = value(a, by.key),
      y = value(b, by.key);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return by.direction * (x - y) || a.rank - b.rank;
  });
  return (
    <div
      className="award-scroll"
      tabIndex={0}
      role="region"
      aria-label={t("ranking.playersTitle")}
    >
      <table className="rb-table award-ranking" data-change={!!previous}>
        <thead>
          <tr>
            <th>{t("home.colPlayer")}</th>
            <th className="rb-left">{t("ranking.club")}</th>
            <th className="rb-left rb-wide">{t("home.colPosition")}</th>
            {columns.map(([key, label, weight]) => (
              <th
                key={key}
                aria-sort={
                  by.key !== key
                    ? "none"
                    : by.direction === 1
                      ? "ascending"
                      : "descending"
                }
              >
                <button
                  type="button"
                  onClick={() =>
                    setSort({
                      key,
                      direction: by.key === key ? -by.direction : -1,
                    })
                  }
                >
                  {label}
                  {weight && " · " + weight + " %"}
                  {by.key === key && (by.direction === 1 ? " ↑" : " ↓")}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={row.playerId} data-followed={followed.has(row.playerId)}>
              <td>
                <Identity row={row} />
              </td>
              <td className="rb-left award-club">
                <Club row={row} />
              </td>
              <td className="rb-left rb-wide">{positionLabelFor(row, t)}</td>
              {columns.map(([key]) => (
                <td key={key} className={key === by.key ? "rb-score" : ""}>
                  {key === "score" ? (
                    <Score row={row} hover={hover} />
                  ) : key === "change" ? (
                    <Delta value={value(row, key)} />
                  ) : (
                    <>
                      {key === "fairPlayScore" &&
                        row.fairPlayCovered === false && (
                          <Term
                            label={t("ballonDor.criterionFairPlay")}
                            hint={t("ballonDor.fairPlayNeutral")}
                          >
                            *
                          </Term>
                        )}
                      {fmt(row[key])}
                      <span className="award-track" aria-hidden="true">
                        <i style={{ width: row[key] + "%" }} />
                      </span>
                    </>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// The same percentile can be based on very different amounts of playing time.
function BreakoutPlot({ entries, active, pick }) {
  const { t } = useI18n();
  const players = entries.filter(
    (row) => Number.isFinite(row.minutes) && Number.isFinite(row.percentile),
  );
  if (players.length < 2) return null;
  const minutes = players.map((row) => row.minutes);
  const from = Math.max(0, Math.floor((Math.min(...minutes) - 45) / 180) * 180);
  const step = Math.max(
    90,
    Math.ceil((Math.max(...minutes) - from + 45) / 360) * 90,
  );
  const low = Math.max(
    0,
    Math.floor((Math.min(...players.map((row) => row.percentile)) - 1) / 5) * 5,
  );
  const high = Math.min(
    100,
    Math.ceil((Math.max(...players.map((row) => row.percentile)) + 1) / 5) * 5,
  );
  const y = (value) => (100 * (high - value)) / (high - low) + "%";
  const x = (value) => (100 * (value - from)) / (4 * step) + "%";
  return (
    <section className="award-sample">
      <div className="rb-heading">
        <h2>
          {t("directory.percentiles")} · {t("home.minutesPlayed")}
        </h2>
        <span aria-live="polite">
          {active.name} · {fmt(active.minutes, 0)} min ·{" "}
          {fmt(active.percentile)} %
        </span>
      </div>
      <div className="award-plot">
        {Array.from(
          { length: Math.floor((high - low) / 5) + 1 },
          (_, i) => low + i * 5,
        ).map((value) => (
          <div key={value} style={{ top: y(value) }}>
            <span>{value} %</span>
          </div>
        ))}
        {[0, 1, 2, 3, 4].map((i) => (
          <small key={i} style={{ left: x(from + step * i) }}>
            {fmt(from + step * i, 0)} min
          </small>
        ))}
        {players.map((row) => (
          <button
            key={row.playerId}
            type="button"
            aria-label={row.name}
            aria-pressed={row === active}
            title={row.name}
            onFocus={() => pick(row)}
            onClick={() => pick(row)}
            style={{ left: x(row.minutes), top: y(row.percentile) }}
          >
            {row.rank}
          </button>
        ))}
      </div>
    </section>
  );
}

function Breakouts({ entries }) {
  const { t } = useI18n(),
    l = useLabels();
  const followed = useFavourites().players;
  const [picked, setPicked] = useState(null);
  const active = entries.find((row) => row.playerId === picked) || entries[0];
  const pick = (row) => setPicked(row.playerId);
  return (
    <section className="award-breakouts" aria-labelledby="breakouts-title">
      <div className="rb-heading">
        <h2 id="breakouts-title">
          <Term hint={t("ballonDor.breakoutsNote")}>
            {t("ballonDor.breakoutsTitle")}
          </Term>
        </h2>
        <span>{t("ballonDor.breakoutsColTitle")}</span>
      </div>
      <table className="rb-table">
        <thead>
          <tr>
            <th>{t("home.colPlayer")}</th>
            <th className="rb-left">{t("ranking.club")}</th>
            <th className="rb-wide rb-left">{t("home.colPosition")}</th>
            <th>{t("report.minutes")}</th>
            <th className="rb-wide">{l.regulars}</th>
            <th>{t("ballonDor.breakoutsCol")}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((row) => (
            <tr
              key={row.playerId}
              data-followed={followed.has(row.playerId)}
              data-selected={active === row}
              onClick={() => pick(row)}
            >
              <td>
                <Identity row={row} />
                <span className="rb-phone rb-sub">
                  {positionLabelFor(row, t)}
                </span>
              </td>
              <td className="rb-left award-club">
                <Club row={row} />
              </td>
              <td className="rb-wide rb-left">{positionLabelFor(row, t)}</td>
              <td>{fmt(row.minutes, 0)}</td>
              <td className="rb-wide">{fmt(row.regulars, 0)}</td>
              <td className="rb-score">
                {fmt(row.percentile)} %
                <span className="award-track" aria-hidden="true">
                  <i style={{ width: row.percentile + "%" }} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <BreakoutPlot {...{ entries, active, pick }} />
    </section>
  );
}

// This published top 30 was retained with the gallery on 14 Dec 2026.
// /api/rankings/award?season=2026%2F2027&limit=30 has no historical query.
// Compare by stable IDs only, within the same season and model version.
const reference = new Map(archive.rows.map((row) => [row.playerId, row]));
export default function PlayerRankingPage() {
  const f = useFootballData(),
    { t, locale } = useI18n(),
    l = useLabels();
  const seasons = f.manifest?.seasons || [];
  const settled = isAwardSeasonSettled(
    f.season,
    seasons,
    f.manifest?.defaultSeason,
  );
  const params = useStaticQuery(useSearchParams());
  const requested = params.get("awardView");
  const view = ["ranking", "breakouts"].includes(requested)
    ? requested
    : "race";
  const award = useAwardResource(f.season),
    breakouts = useBreakoutResource(f.season);

  const season = f.season,
    rows = award.value;
  const hover = useHoverBubble({ width: 310, interactive: true });
  const past =
    params.get("awardDate") === archive.method.computedAt.slice(0, 10);
  const published = isPublishedAwardRanking(rows);
  const method = rows?.[0]?.awardMethod;
  const comparable =
    view !== "breakouts" &&
    published &&
    !settled &&
    season === archive.season &&
    method?.version === archive.method.version &&
    Number.isFinite(Date.parse(method.computedAt)) &&
    method.computedAt?.slice(0, 10) > archive.method.computedAt.slice(0, 10);
  const isPast = comparable && past;
  const ranking = isPast ? archive.rows : rows;
  const previous = comparable && !past ? reference : null;
  const formatter = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const date =
    method?.computedAt && Number.isFinite(Date.parse(method.computedAt))
      ? formatter.format(new Date(method.computedAt))
      : "";
  const from = formatter.format(new Date(archive.method.computedAt));
  const period = from + " → " + date;
  const updateParam = (key, next) => {
    hover.close();
    const url = new URL(window.location.href);
    if (!next) url.searchParams.delete(key);
    else url.searchParams.set(key, next);
    window.history.replaceState(null, "", url);
  };
  return (
    <Layout
      path="/classement-joueurs/"
      title={t("nav.playerRanking")}
      className="ranking-page award-page"
      loader={<RankingSkeleton kind="ballon" />}
      subnav={
        <>
          <BoardStyle />
          <div className="award-tabs" data-secondary-nav="wrap">
            <Segments
              label={t("nav.playerRanking")}
              value={view}
              items={[
                ["race", l.race],
                ["ranking", l.standings],
                ["breakouts", t("ballonDor.breakoutsTitle")],
              ]}
              onChange={(next) =>
                updateParam("awardView", next === "race" ? null : next)
              }
            />
            {seasons.length > 1 && (
              <div className="home-settings">
                <SeasonSelect
                  bare
                  label={t("ballonDor.seasonAria")}
                  value={f.season}
                  seasons={seasons.map((s) => s.id)}
                  onChange={f.changeSeason}
                />
              </div>
            )}
            {comparable && (
              <div className="award-dates">
                <Segments
                  label={l.trend}
                  value={past ? "past" : "latest"}
                  items={[
                    ["past", from],
                    ["latest", date],
                  ]}
                  onChange={(v) => {
                    updateParam(
                      "awardDate",
                      v === "past"
                        ? archive.method.computedAt.slice(0, 10)
                        : null,
                    );
                  }}
                />
              </div>
            )}
          </div>
        </>
      }
    >
      <AsyncState
        resource={view === "breakouts" ? breakouts : award}
        loading={<RankingSkeleton kind="ballon" />}
      >
        {(rows) =>
          !rows?.length ? (
            <Empty />
          ) : view === "breakouts" ? (
            <div className="rb">
              <Breakouts entries={rows} />
            </div>
          ) : (
            <div className="rb">
              {!published && (
                <span className="rb-sub">
                  {t("ranking.playersFallbackNote")}
                </span>
              )}
              {view === "ranking" ? (
                <Standings
                  key={season + isPast}
                  {...{ ranking, previous, published, hover }}
                />
              ) : (
                <Race
                  key={season + isPast}
                  {...{ ranking, previous, published, settled, hover, period }}
                  date={isPast ? from : date}
                />
              )}
              {hover.bubble}
            </div>
          )
        }
      </AsyncState>
    </Layout>
  );
}
