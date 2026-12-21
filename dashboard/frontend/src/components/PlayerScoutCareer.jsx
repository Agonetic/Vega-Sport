"use client";
import { currentPlayerSeason } from "../services/actor-reads.js";
import React, { useMemo, useState } from "react";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useResource } from "../services/resources.js";
import { hasBoundedSearch } from "../services/global-search-client.js";
import {
  loadPlayerHistory,
  playerHistoryKey,
} from "../services/scouting-history.js";
import { playerTeamSeasons } from "../services/player-team-seasons.js";
import { playerContractFact } from "../services/player-bio.js";
import { nationalTeamName } from "../services/national-flags.js";
import { aggregateSeason, seasonMetric } from "../services/season-player.js";
import { positionOf } from "../services/player-profile.js";
import { localizeMetricLabel, localizePositionBucket } from "../i18n/domain.js";
import SelectPill from "./SelectPill.jsx";
import {
  loadPlayerMarketValues,
  MARKET_VALUES_UNSERVED,
  playerMarketValuesKey,
  servesMarketValues,
} from "../services/player-market-values.js";
import {
  loadPlayerTransfers,
  playerTransfersKey,
} from "../services/player-transfers.js";
import { AsyncState, Media, Segments } from "./UI.jsx";
import NationalFlag from "./NationalFlag.jsx";
import PlayerMarketValueCard from "./PlayerMarketValueCard.jsx";
import { PlayerInjuries, VegaIndexHistory } from "./PlayerCareerCards.jsx";
import { matchGrade10 } from "../services/grades.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeCountry } from "../i18n/countries.js";
import {
  formatLocalizedNumber,
  localizeContractSummary,
  localizeMarketValuation,
} from "../i18n/details-client.js";
import s from "./PlayerScout.module.css";
import { Term } from "./Hint.jsx";

const total = (profile, key) => {
  const metric = seasonMetric(profile, key, "total");
  return metric.count === profile.matches && metric.minutes === profile.minutes
    ? metric.value
    : null;
};

function sumRows(rows) {
  const goals = rows.map((row) => total(row.profile, "goals"));
  const assists = rows.map((row) => total(row.profile, "assists"));
  return {
    matches: rows.reduce((sum, row) => sum + row.profile.matches, 0),
    minutes: rows.reduce((sum, row) => sum + row.profile.minutes, 0),
    goals:
      goals.length && goals.every((v) => v != null)
        ? goals.reduce((sum, v) => sum + v, 0)
        : null,
    assists:
      assists.length && assists.every((v) => v != null)
        ? assists.reduce((sum, v) => sum + v, 0)
        : null,
  };
}

// At one position, take two successive blocks of complete games. Never
// split goals across time windows by prorating a match that crosses 900 min.
function roleWindows(profile) {
  if (profile.minutes < 1800 || profile.rows.some((r) => !positionOf(r)))
    return null;
  const games = profile.rows.filter(
    (r) => profile.role && positionOf(r)?.label === profile.role.label,
  );
  if (games.some((r) => !r.date)) return null;
  const windows = [];
  let chunk = [],
    minutes = 0;
  for (const row of games.reverse()) {
    chunk.push(row);
    minutes += row.minutes;
    if (minutes < 900) continue;
    windows.push(aggregateSeason(chunk, profile.id));
    if (windows.length === 2) return windows;
    chunk = [];
    minutes = 0;
  }
  return null;
}

function SeasonComparison({ seasons, current }) {
  const { t, td, lang, locale } = useI18n();
  const fr = lang === "fr";
  const [kind, pickKind] = useState("club");
  const [left, setLeft] = useState(null);
  const [right, setRight] = useState(null);
  const [byRole, setByRole] = useState(false);
  const clubs = seasons.filter((r) => r.kind === "club"),
    national = seasons.filter((r) => r.kind === "selection");
  const rows =
    (kind === "selection" && national.length >= 2) || clubs.length < 2
      ? national
      : clubs;
  if (rows.length < 2) return null;
  const b =
    rows.find((r) => r.key === right) ||
    rows.find((r) => r.season === current) ||
    rows[0];
  const others = rows.filter((r) => r.key !== b.key);
  const a =
    others.find((r) => r.key === left) ||
    others.find((r) => r.season < b.season && r.teamId === b.teamId) ||
    others.find((r) => r.season < b.season) ||
    others[0];
  const windows = roleWindows(b.profile);
  const split = windows && byRole;
  const profiles = split ? windows : [a.profile, b.profile];
  const fmt = (v, n = 0) =>
    Number.isFinite(v) ? formatLocalizedNumber(v, n, locale) : "—";
  const teamLabel = (r) =>
    r.kind === "selection"
      ? localizeCountry(nationalTeamName(r.team, r.season), lang)
      : r.team;
  const unassigned = (p) =>
    p.minutes - [...p.positions.values()].reduce((v, x) => v + x.minutes, 0);
  const options = (items) =>
    items.map((r) => ({
      value: r.key,
      label: r.season + " · " + teamLabel(r),
    }));
  const position = (label) => localizePositionBucket(label, t);
  const metrics =
    {
      G: ["saves", "goalsPrevented", "passAccuracy"],
      D: ["duelsWon", "interceptions", "passesFinalThird"],
      M: ["passesFinalThird", "chancesCreated", "recoveries"],
      O: ["shots", "dribbles", "chancesCreated"],
    }[b.profile.role?.group] || [];
  const volume = ([label, values]) => (
    <tr key={label}>
      <th scope="row">{label}</th>
      {values.map((v, i) => (
        <td key={i}>{v}</td>
      ))}
    </tr>
  );
  const line = (label, fn) => volume([label, profiles.map(fn)]);
  const dates = (p) =>
    [p.rows.at(-1), p.rows[0]]
      .map((r) => r.date.slice(5, 10).split("-").reverse().join("/"))
      .join(" – ");
  const head = () => (
    <thead>
      <tr>
        <th>
          {split ? position(b.profile.role.label) : td("player.tab.evolution")}
        </th>
        {profiles.map((p, i) => (
          <th key={i}>{split ? dates(p) : [a, b][i].season}</th>
        ))}
      </tr>
    </thead>
  );
  const positions = new Set(profiles.flatMap((p) => [...p.positions.keys()]));
  return (
    <section className={s.block + " ps-career-compare"}>
      <style>{`
    .ps-career-compare .ps-heading{flex-wrap:wrap;margin-bottom:6px}
    .ps-career-compare .ps-table{font-size:13px;table-layout:fixed;overflow-wrap:anywhere}
    .ps-career-compare .ps-table th:first-child{width:42%}
    .ps-career-compare .ps-table td:last-child{color:var(--ps-blue)}
    .ps-career-compare .ps-pair{display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap}
    .ps-career-compare .ps-pair>*{min-width:0;max-width:100%}
    .ps-career-compare .ps-pair>div{max-width:min(310px,100%)}
    `}</style>
      <div className="ps-heading">
        <h3>{fr ? "Temps de jeu et rendement" : "Playing time and output"}</h3>
        {national.length >= 2 && clubs.length >= 2 && (
          <Segments
            label={t("report.teamCol")}
            value={kind}
            onChange={(v) => {
              pickKind(v);
              setByRole(false);
            }}
            items={[
              ["club", "Club"],
              ["selection", td("player.bio.selection")],
            ]}
          />
        )}
      </div>
      <div className="ps-pair">
        {!split && (
          <SelectPill
            label={fr ? "Référence" : "Baseline"}
            value={a.key}
            options={options(others)}
            onChange={setLeft}
          />
        )}
        <SelectPill
          label={t("home.seasonLabel")}
          value={b.key}
          options={options(rows)}
          onChange={(key) => {
            setRight(key);
            setByRole(false);
          }}
        />
        {windows && (
          <Segments
            label={td("player.filter.period")}
            value={byRole}
            items={[
              [false, fr ? "Saisons" : "Seasons"],
              [true, "2 × 900+ min"],
            ]}
            onChange={setByRole}
          />
        )}
      </div>
      <div className="ps-cols">
        <section>
          <table className="ps-table">
            {head()}
            <tbody>
              {line(td("player.tab.games"), (p) => fmt(p.matches))}
              {line(fr ? "Titularisations" : "Starts", (p) =>
                p.knownStarts === p.matches
                  ? fmt((100 * p.starts) / p.matches) + " %"
                  : "—",
              )}
              {line(t("report.minutes"), (p) => fmt(p.minutes))}
              {[...positions].map((label) =>
                line(position(label) + " · min", (p) =>
                  fmt(p.positions.get(label)?.minutes ?? 0),
                ),
              )}
              {profiles.some((p) => unassigned(p) > 0) &&
                line(
                  fr ? "Poste non renseigné · min" : "Unknown position · min",
                  (p) => fmt(unassigned(p)),
                )}
            </tbody>
          </table>
        </section>
        <section>
          <table className="ps-table">
            <thead>
              <tr>
                <th>{td("player.mode.per90Col")}</th>
                {profiles.map((p, i) => (
                  <th key={i}>{split ? dates(p) : [a, b][i].season}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ...(b.profile.role?.group === "G" ? [] : ["goals", "assists"]),
                ...metrics,
              ].map((k) =>
                line(localizeMetricLabel(k, t), (p) => {
                  const m = seasonMetric(p, k, "per90");
                  return m.minutes === p.minutes &&
                    m.count === p.matches &&
                    m.value != null
                    ? fmt(m.value, 2) + (k === "passAccuracy" ? " %" : "")
                    : "—";
                }),
              )}
            </tbody>
          </table>
        </section>
      </div>
      <p className={s.note}>
        {split
          ? fr
            ? "Deux premières séries au même poste, sans couper les matchs."
            : "First two blocks in the same position, using whole appearances."
          : [a, b]
              .map(
                (r) =>
                  teamLabel(r) +
                  " · " +
                  [
                    ...new Set(
                      r.profile.rows.map((m) => m.league).filter(Boolean),
                    ),
                  ].join(", "),
              )
              .join(" / ")}
      </p>
    </section>
  );
}

/** Career figures by season, club and national team. */
export default function PlayerScoutCareer({
  id,
  record,
  team,
  season,
  children,
}) {
  const f = useFootballData();
  const { t, td, lang, locale } = useI18n();
  const show = (value, decimals = 0) =>
    value == null ? "—" : formatLocalizedNumber(value, decimals, locale);
  const marketServed = servesMarketValues(f.manifest);
  const marketRead = useResource(
    playerMarketValuesKey(id),
    ({ signal }) => loadPlayerMarketValues(id, { signal }),
    Boolean(id) && marketServed,
  );
  const market = marketServed ? marketRead : MARKET_VALUES_UNSERVED;
  const values = market.value?.history || [];
  // The clubs he joined, drawn on the value curve: asked for with the values.
  const transfers = useResource(
    playerTransfersKey(id),
    ({ signal }) => loadPlayerTransfers(id, { signal }),
    Boolean(id) && marketServed,
  );
  const valuation = localizeMarketValuation(values, record, locale, td);
  // The complete career reuses the seasons already read for the international record.
  const history = useResource(playerHistoryKey(f.manifest, id), ({ signal }) =>
    loadPlayerHistory(f.manifest, id, {
      signal,
      cachedSeason: (value) => currentPlayerSeason(f, id, value),
    }),
  );
  const seasons = useMemo(
    () =>
      playerTeamSeasons(history.value ?? []).sort(
        (a, b) =>
          b.season.localeCompare(a.season) ||
          (a.kind === "selection") - (b.kind === "selection"),
      ),
    [history.value],
  );
  const clubs = seasons.filter((row) => row.kind === "club");
  const selections = seasons.filter((row) => row.kind === "selection");
  const clubTotals = sumRows(clubs);
  const selectionTotals = sumRows(selections);
  const contract = playerContractFact(record);
  const contractSummary = localizeContractSummary(contract, td, locale);
  const kpis = [
    ["club", "Club actuel", td("player.career.currentClub"), team?.name || "—"],
    [
      "contract",
      "Fin de contrat",
      td("player.bio.contract"),
      contractSummary || "—",
    ],
    [
      "market",
      "Valeur marchande",
      td("player.tile.marketValue"),
      valuation?.amount || "—",
      true,
    ],
    [
      "matches",
      "Matchs en club",
      td("player.career.clubMatches"),
      show(clubTotals.matches),
    ],
    [
      "minutes",
      "Minutes en club",
      td("player.career.clubMinutes"),
      show(clubTotals.minutes),
    ],
    [
      "ga",
      "Buts · PD",
      td("player.rail.goalsAssists"),
      td("player.career.goalsAstSummary", {
        goals: show(clubTotals.goals),
        assists: show(clubTotals.assists),
      }),
    ],
    [
      "sel",
      "Sélection",
      td("player.bio.selection"),
      selections.length
        ? td("player.career.selectionSummary", {
            caps: show(selectionTotals.matches),
            goals: show(selectionTotals.goals),
          })
        : "—",
    ],
  ];
  return (
    <div className={s.overview}>
      <div className={`${s.block} ${s.stack}`}>
        <div className={s.kpiStrip}>
          {kpis.map(([key, termLabel, label, value, accent]) => (
            <div key={key}>
              <span>
                <Term label={termLabel}>{label}</Term>
              </span>
              <strong className={accent ? s.kpiAccent : undefined}>
                {(
                  key === "market"
                    ? market.loading && !valuation
                    : history.loading && key !== "club" && key !== "contract"
                )
                  ? "…"
                  : value}
              </strong>
            </div>
          ))}
        </div>
      </div>
      <div className={`${s.block} ${s.careerCharts}`}>
        <VegaIndexHistory id={id} />
        <PlayerMarketValueCard
          key={id}
          values={values}
          transfers={transfers.value}
          transfersPending={transfers.loading}
          loading={market.loading}
          error={market.error}
          teams={[team, ...clubs.map((row) => row.teamInfo)].filter(Boolean)}
          lookupSeason={
            !history.loading && hasBoundedSearch(f.manifest) ? season : null
          }
        />
      </div>
      <SeasonComparison key={id + season} seasons={seasons} current={season} />
      <section className={s.block}>
        <div className={s.sectionHead}>
          <div>
            <h2>{td("player.career.seasonBySeason")}</h2>
            <p>{td("player.career.seasonBySeasonSub")}</p>
          </div>
        </div>
        <AsyncState resource={history}>
          {() =>
            seasons.length ? (
              <div className={s.tableCard}>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>
                          <Term label="Saison">{t("home.seasonLabel")}</Term>
                        </th>
                        <th>
                          <Term label="Équipe">{t("report.teamCol")}</Term>
                        </th>
                        <th>
                          <Term label="Compétitions">
                            {t("nav.competitions")}
                          </Term>
                        </th>
                        <th className={s.num}>
                          <Term label="MJ">{td("player.games.colMp")}</Term>
                        </th>
                        <th className={s.num}>
                          <Term label="Tit.">
                            {td("player.career.colStartsShort")}
                          </Term>
                        </th>
                        <th className={s.num}>
                          <Term label="Min">{td("player.games.colMin")}</Term>
                        </th>
                        <th className={s.num}>
                          <Term label="Buts">{t("home.goals")}</Term>
                        </th>
                        <th className={s.num}>
                          <Term label="PD">{td("player.games.colAst")}</Term>
                        </th>
                        <th className={s.num}>
                          <Term label="Note /10">{t("common.matchGrade")}</Term>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {seasons.map((row) => {
                        const leagues = [
                          ...new Set(
                            row.profile.rows
                              .map((item) => item.league)
                              .filter(Boolean),
                          ),
                        ];
                        return (
                          <tr key={row.key}>
                            <th scope="row">{row.season}</th>
                            <td>
                              <span className={s.cell}>
                                {row.kind === "selection" ? (
                                  <NationalFlag
                                    name={row.team}
                                    season={row.season}
                                  />
                                ) : (
                                  <Media
                                    name={row.team}
                                    url={row.teamInfo?.imageUrl}
                                  />
                                )}
                                {row.kind === "selection"
                                  ? localizeCountry(
                                      nationalTeamName(row.team, row.season),
                                      lang,
                                    )
                                  : row.team}
                              </span>
                            </td>
                            <td>
                              <div className={s.compChips}>
                                {leagues.map((name) => (
                                  <span key={name}>{name}</span>
                                ))}
                              </div>
                            </td>
                            <td className={s.num}>
                              {formatLocalizedNumber(
                                row.profile.matches,
                                0,
                                locale,
                              )}
                            </td>
                            <td className={s.num}>
                              {row.profile.knownStarts === row.profile.matches
                                ? formatLocalizedNumber(
                                    row.profile.starts,
                                    0,
                                    locale,
                                  )
                                : "—"}
                            </td>
                            <td className={s.num}>
                              {formatLocalizedNumber(
                                row.profile.minutes,
                                0,
                                locale,
                              )}
                            </td>
                            <td className={s.num}>
                              {show(total(row.profile, "goals"))}
                            </td>
                            <td className={s.num}>
                              {show(total(row.profile, "assists"))}
                            </td>
                            <td className={s.num}>
                              {row.profile.grade == null
                                ? "—"
                                : formatLocalizedNumber(
                                    matchGrade10(row.profile.grade),
                                    1,
                                    locale,
                                  )}
                            </td>
                          </tr>
                        );
                      })}
                      <tr className={s.totalRow}>
                        <th scope="row">
                          <Term label="Total club">
                            {td("player.career.totalClub")}
                          </Term>
                        </th>
                        <td>
                          {clubs.length
                            ? [...new Set(clubs.map((row) => row.team))].join(
                                " · ",
                              )
                            : "—"}
                        </td>
                        <td />
                        <td className={s.num}>{show(clubTotals.matches)}</td>
                        <td />
                        <td className={s.num}>{show(clubTotals.minutes)}</td>
                        <td className={s.num}>{show(clubTotals.goals)}</td>
                        <td className={s.num}>{show(clubTotals.assists)}</td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className={s.note}>{td("player.career.noTeamApps")}</p>
            )
          }
        </AsyncState>
      </section>
      <PlayerInjuries id={id} />
      {children}
    </div>
  );
}
