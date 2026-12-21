"use client";
import "../players-pills.css";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Layout from "../components/Layout.jsx";
import { Empty, Media, Skeleton, Segments } from "../components/UI.jsx";
import {
  Banner,
  Facts,
  Nearby,
  BoardStyle,
  Panel,
  PageButtons,
  fmt,
  Delta,
  useBoard,
  useBoardLabels,
} from "../components/RatingBoard.jsx";
import { clubLabel } from "../components/HomeCommon.jsx";
import Icon from "../components/Icon.jsx";
import SelectPill from "../components/SelectPill.jsx";
import SeasonSelect from "../components/SeasonSelect.jsx";
import SettingsPicker from "../components/SettingsPicker.jsx";
import RankingSkeleton from "../components/RankingSkeleton.jsx";
import { NationsRankingView } from "../components/PowerRankingUI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import { number, normalizeText } from "../services/format.js";
import {
  PLAYERS_PER_PAGE,
  PROVISIONAL_SHORT,
  RANKING_ROLES,
  ROLE_LABEL,
  useClubRanking,
  useWholeRanking,
} from "../services/power-ranking.js";
import { useNations } from "../services/nations.js";
import { Term } from "../components/Hint.jsx";
import { powerRankingTarget } from "../services/preference-effects.js";
import { useI18n } from "../i18n/I18nProvider.jsx";

const ROLE_BY_LABEL = Object.fromEntries(
  Object.entries(ROLE_LABEL).map(([id, label]) => [label, id]),
);
function roleLabelFor(id, fallback, t) {
  if (!id) return t("ranking.allPositions");
  const key = `ranking.role.${id}`;
  const translated = t(key);
  return translated === key ? fallback : translated;
}
function positionLabelFor(entry, t) {
  const id = entry?.role || ROLE_BY_LABEL[entry?.position];
  if (!id) return entry?.position || "";
  const key = `ranking.position.${id}`;
  const translated = t(key);
  return translated === key ? entry?.position || "" : translated;
}
function provisionalLabelFor(reason, t) {
  const key = `ranking.provisional.${reason}`;
  const translated = t(key);
  return translated === key ? PROVISIONAL_SHORT[reason] : translated;
}

/**
 * URL-backed state safe under static ISR hydration (no React #418):
 * starts at deterministic fallback on SSR/hydration, syncs from search params on mount
 * and on every client-side navigation (e.g. clicking navbar hover tiles).
 */
function useUrlState(key, fallback, allowed, fallbackFromParams) {
  const params = useStaticQuery(useSearchParams());
  const raw = params.get(key);
  const derived = allowed.includes(raw)
    ? raw
    : fallbackFromParams
      ? fallbackFromParams(params)
      : fallback;
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    setValue(derived);
  }, [derived]);
  const set = (next) => {
    setValue(next);
    const url = new URL(window.location.href);
    const effectiveFallback = fallbackFromParams
      ? fallbackFromParams(url.searchParams)
      : fallback;
    if (next === fallback && effectiveFallback === fallback)
      url.searchParams.delete(key);
    else url.searchParams.set(key, next);
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  return [value, set];
}

function PowerTable({ season, role, players = false, roleFilter }) {
  const f = useFootballData(),
    { t, td } = useI18n(),
    l = useBoardLabels();
  const [query, search] = useState(""),
    [country, filter] = useState("all"),
    [batch, setBatch] = useState(0);
  // Read two published pages at a time. Search the displayed 100, keeping the full ranking accessible.
  const clubs = useClubRanking(players ? "" : season);
  const first = useWholeRanking(players ? season : "", {
    role,
    page: batch * 2 + 1,
  });
  const more = first.value?.total > (batch * 2 + 1) * PLAYERS_PER_PAGE;
  const second = useWholeRanking(players && more ? season : "", {
    role,
    page: batch * 2 + 2,
  });
  const batchSize = PLAYERS_PER_PAGE * 2;
  const source = players
    ? [...(first.value?.rows || []), ...(second.value?.rows || [])]
    : clubs.value || [];
  const countries = [
    ...new Set(source.map((r) => r.country).filter(Boolean)),
  ].sort();
  const needle = normalizeText(query.trim());
  const rows = source.filter(
    (r) =>
      (country === "all" || country === r.country) &&
      normalizeText([r.name, r.team, r.country].join(" ")).includes(needle),
  );
  const preferred =
    !players &&
    f.preferencesReady &&
    powerRankingTarget(rows, f.preferences?.homeCountry);
  const board = useBoard(
    rows,
    [season, role, query, country, batch].join("|"),
    rows.find((r) => r.teamId === preferred),
  );
  const r = board.selected;
  const entity = players ? t("home.colPlayer") : t("ranking.club");
  const score = players ? t("ranking.colScore") : t("ranking.colClubForce");
  const route = (item) =>
    players
      ? f.href("/joueurs/", { id: item.playerId })
      : f.href("/clubs/", { id: item.teamId });
  const resource = players ? first : clubs;
  const amount = first.value?.total || 0;
  const name = (item) => (
    <>
      {players ? (
        <span className="rb-portrait">
          <Media name={item.name} url={item.imageUrl} kind="player" />
          {item.teamImageUrl && (
            <Media name={item.team} url={item.teamImageUrl} kind="club" />
          )}
        </span>
      ) : (
        <Media name={item.name} url={item.imageUrl} kind="club" />
      )}
      <span className="rb-name" title={item.name}>
        {players ? item.name : clubLabel(item.name)}
      </span>
    </>
  );
  const record = (team) =>
    [team.wins, team.draws, team.losses].map((n) => n ?? "–").join("–");
  const range =
    fmt(1 + batch * batchSize, 0) +
    "–" +
    fmt(Math.min(amount, (batch + 1) * batchSize), 0);
  const label = players
    ? t("players.filterAria") + (amount ? " · " + range : "")
    : t("clubs.searchAria");
  const subtitle =
    r &&
    (players ? (
      <>
        <Media name={r.team} url={r.teamImageUrl} kind="club" />
        {positionLabelFor(r, t)}
      </>
    ) : (
      [r.country, fmt(r.matches, 0) + " " + t("ranking.matches").toLowerCase()]
        .filter(Boolean)
        .join(" · ")
    ));
  const banner = (value) => (
    <Banner
      entry={r}
      player={players}
      href={route(r)}
      title={players ? r.name : clubLabel(r.name)}
      subtitle={subtitle}
      actions={<strong>{value}</strong>}
    />
  );
  return (
    <div className="rb">
      <div className="rb-tools">
        <label className="home-settings-search rb-filter">
          <Icon name="search" />
          <input
            type="search"
            aria-label={label}
            placeholder={players ? t("directory.search") : t("ranking.club")}
            title={label}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {players ? (
          roleFilter
        ) : (
          <SelectPill
            label={t("clubs.countryAria")}
            value={country}
            options={[
              { value: "all", label: t("clubs.allCountries") },
              ...countries.map((value) => ({ value, label: value })),
            ]}
            onChange={filter}
          />
        )}
      </div>
      {r && <div className="rb-phone">{banner(fmt(r.score))}</div>}
      <div className="rb-columns">
        <Panel
          title={players ? t("ranking.playersTitle") : t("ranking.clubsTitle")}
          tools={
            <div className="rb-inline">
              {players && amount > batchSize && (
                <SelectPill
                  className="rb-ranges"
                  label={t("ranking.pagesAria")}
                  value={batch}
                  options={Array.from(
                    { length: Math.ceil(amount / batchSize) },
                    (_, i) => ({
                      value: i,
                      label:
                        fmt(1 + i * batchSize, 0) +
                        " – " +
                        fmt(Math.min(amount, (i + 1) * batchSize), 0),
                    }),
                  )}
                  onChange={(value) => setBatch(Number(value))}
                />
              )}
              <span>
                {players && amount > batchSize ? "/ " : ""}
                {players ? fmt(amount, 0) : fmt(rows.length, 0)}
              </span>
            </div>
          }
        >
          <table className="rb-table power-ranking-table">
            <thead>
              <tr>
                <th>{entity}</th>
                {players ? (
                  <>
                    <th className="rb-left rb-wide">{t("ranking.club")}</th>
                    <th className="rb-wide">{t("home.colPosition")}</th>
                    {!role && <th className="rb-position">{l.role}</th>}
                    <th className={role ? "rb-minutes" : "rb-wide"}>Min.</th>
                  </>
                ) : (
                  <>
                    <th className="rb-country rb-wide">
                      {t("ranking.country")}
                    </th>
                    <th className="rb-wide">
                      {td("club.standings.colPlayed")}
                    </th>
                    <th className="rb-extra">{td("club.style.colWdl")}</th>
                    <th>Elo</th>
                    <th className="rb-wide">Δ Elo</th>
                  </>
                )}
                <th>
                  <Term
                    hint={t(
                      players
                        ? "ranking.playerScoreHint"
                        : "ranking.clubScoreHint",
                    )}
                  >
                    {score}
                  </Term>
                </th>
              </tr>
            </thead>
            <tbody>
              {board.visible.map((item) => (
                <tr
                  key={item.playerId || item.teamId}
                  data-team-id={item.teamId}
                  {...board.rowProps(item)}
                >
                  <td className="power-rank">
                    <button {...board.pickProps(item)}>
                      <span className="rb-number">
                        {role ? item.roleRank : item.rank}
                      </span>
                      {name(item)}
                      {item.provisionalReason && (
                        <span
                          title={provisionalLabelFor(item.provisionalReason, t)}
                        >
                          *
                        </span>
                      )}
                    </button>
                  </td>
                  {players ? (
                    <>
                      <td className="rb-wide rb-left">
                        {item.teamId ? (
                          <Link
                            prefetch={false}
                            className="rb-inline"
                            href={f.href("/clubs/", { id: item.teamId })}
                          >
                            <Media
                              name={item.team}
                              url={item.teamImageUrl}
                              kind="club"
                            />
                            <span className="rb-name">
                              {clubLabel(item.team)}
                            </span>
                          </Link>
                        ) : (
                          item.team || "–"
                        )}
                      </td>
                      <td className="rb-wide">{positionLabelFor(item, t)}</td>
                      {!role && (
                        <td className="rb-position">
                          {item.roleRank == null ? "–" : "#" + item.roleRank}
                        </td>
                      )}
                      <td className={role ? "rb-minutes" : "rb-wide"}>
                        {fmt(item.minutes, 0)}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="rb-country rb-wide">{item.country}</td>
                      <td className="rb-wide">{item.matches}</td>
                      <td className="rb-extra">{record(item)}</td>
                      <td>{fmt(item.elo, 0)}</td>
                      <td className="rb-wide">
                        <Delta value={item.eloChange} />
                      </td>
                    </>
                  )}
                  <td className="rb-score">{fmt(item.score)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(resource.loading || (second.loading && more)) && !rows.length ? (
            <Skeleton kind="table" lines={8} />
          ) : null}
          {resource.error || (more && second.error) ? (
            <button onClick={resource.error ? resource.retry : second.retry}>
              {t("errors.retry")}
            </button>
          ) : !resource.loading && !rows.length && !second.loading ? (
            <Empty>{t("ranking.noSelectionRanking")}</Empty>
          ) : null}
          <PageButtons
            {...board}
            offset={players && !needle ? batch * batchSize : 0}
            count={players && !needle ? amount : rows.length}
          />
        </Panel>
        {r && (
          <div className="rb-detail">
            <Panel
              accent
              title={l.profile}
              detail={board.detail}
              tools={board.back}
            >
              {banner("#" + r.rank)}
              <Facts
                items={
                  players
                    ? [
                        [score, fmt(r.score)],
                        [l.role, r.roleRank == null ? "–" : "#" + r.roleRank],
                        [td("club.squadTable.minutes"), fmt(r.minutes, 0)],
                      ]
                    : [
                        [score, fmt(r.score)],
                        ["Elo", fmt(r.elo, 0)],
                        ["Δ Elo", <Delta value={r.eloChange} />],
                      ]
                }
              />
              {r.provisionalReason && (
                <small>{provisionalLabelFor(r.provisionalReason, t)}</small>
              )}
              {players ? (
                <table className="rb-table rb-small">
                  <tbody>
                    <tr>
                      <td>{t("ranking.club")}</td>
                      <td>
                        {r.teamId ? (
                          <Link
                            prefetch={false}
                            href={f.href("/clubs/", { id: r.teamId })}
                          >
                            {r.team}
                          </Link>
                        ) : (
                          r.team || "–"
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td>{l.individual} · Elo</td>
                      <td>{fmt(r.own)}</td>
                    </tr>
                    <tr>
                      <td>{t("ranking.club")} · Elo</td>
                      <td>{fmt(r.club)}</td>
                    </tr>
                  </tbody>
                </table>
              ) : (
                <>
                  <div className="rb-balance">
                    {[
                      [
                        r.wins,
                        t("filters.result.win"),
                        t("filters.result.loss"),
                        r.losses,
                        0,
                      ],
                      [r.results, l.result, l.expected, r.expectedResults, 1],
                    ].map(([left, firstLabel, secondLabel, right, digits]) => (
                      <div key={firstLabel}>
                        <b>{fmt(left, digits)}</b>
                        <meter
                          min={0}
                          max={r.matches || 1}
                          value={left || 0}
                          aria-label={firstLabel}
                        />
                        <span>
                          {firstLabel} / {secondLabel.toLowerCase()}
                        </span>
                        <meter
                          min={0}
                          max={r.matches || 1}
                          value={right || 0}
                          aria-label={secondLabel}
                        />
                        <b>{fmt(right, digits)}</b>
                      </div>
                    ))}
                  </div>
                  <table className="rb-table rb-small">
                    <thead>
                      <tr>
                        {[l.start, l.low, l.peak, l.current].map((label) => (
                          <th key={label}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        {[r.eloStart, r.eloLow, r.eloPeak, r.elo].map(
                          (v, i) => (
                            <td key={i}>{fmt(v)}</td>
                          ),
                        )}
                      </tr>
                    </tbody>
                  </table>
                </>
              )}
            </Panel>
            <Nearby
              rows={players ? source.filter((v) => v.role === r.role) : source}
              selected={r}
              title={l.near}
              scoreLabel={score}
              context={
                players
                  ? [td("player.scompare.samePosition"), range].join(" · ")
                  : td("club.backAllClubs")
              }
              subject={entity}
              render={(item) => (
                <Link className="rb-inline" prefetch={false} href={route(item)}>
                  {name(item)}
                </Link>
              )}
            />
            <nav className="rb-nav">
              <Link
                href={f.href(players ? "/joueurs/" : "/clubs/")}
                prefetch={false}
              >
                {players ? t("directory.title") : td("club.backAllClubs")} →
              </Link>
              <Link href={f.href("/classement-joueurs/")} prefetch={false}>
                {t("nav.playerRanking")} →
              </Link>
            </nav>
          </div>
        )}
      </div>
    </div>
  );
}

function NationsTab({ season }) {
  const { t, locale } = useI18n();
  const nations = useNations(season);
  const data = nations.value;
  const rankedRows = useMemo(
    () => (data?.nations || []).filter((n) => Boolean(n.ranking)),
    [data],
  );
  const countLabel = rankedRows.length
    ? t("ranking.nationsCount", { count: number(rankedRows.length, 0, locale) })
    : null;
  return (
    <NationsRankingView
      key={season}
      rows={rankedRows}
      paged
      ranked
      showTop3
      loading={nations.loading && !data}
      error={nations.error}
      onRetry={nations.retry}
      emptyMessage={t("ranking.noSeasonRanking")}
      title={t("ranking.nationsTitle")}
      countLabel={countLabel}
    />
  );
}

const DEFAULT_TAB_FROM_PARAMS = (params) =>
  params.get("role") ? "players" : "clubs";

export default function PowerRankingPage() {
  const f = useFootballData(),
    { t } = useI18n(),
    seasons = f.manifest?.seasons || [];
  const [tab, setTab] = useUrlState(
    "tab",
    "clubs",
    ["clubs", "players", "nations"],
    DEFAULT_TAB_FROM_PARAMS,
  );
  const [role, setRole] = useUrlState(
    "role",
    "",
    RANKING_ROLES.map(([id]) => id),
  );
  const roleEntry = RANKING_ROLES.find(([id]) => id === role);
  const roleLabel = roleLabelFor(role, roleEntry?.[1], t);
  const tabs = [
    ["clubs", t("nav.clubs")],
    ["players", t("nav.players")],
    ["nations", t("nav.nations")],
  ];
  // Keep the position filter with the player search.
  const roleFilter = (
    <SettingsPicker
      pane="role"
      icon="players"
      label={t("home.colPosition")}
      text={roleLabel}
      value={role}
    >
      {(close) => (
        <div
          className="home-settings-seasons"
          role="group"
          aria-label={t("home.colPosition")}
        >
          {RANKING_ROLES.map(([id, label]) => (
            <button
              key={id || "all"}
              type="button"
              className="home-settings-season"
              aria-pressed={id === role}
              onClick={() => {
                setRole(id);
                close();
              }}
            >
              {roleLabelFor(id, label, t)}
            </button>
          ))}
        </div>
      )}
    </SettingsPicker>
  );
  const bar = seasons.length > 1 && (
    <div className="home-settings power-bar">
      <SeasonSelect
        bare
        label={t("home.seasonLabel")}
        value={f.season}
        seasons={seasons.map((s) => s.id)}
        onChange={f.changeSeason}
      />
    </div>
  );
  return (
    <Layout
      path="/power-ranking/"
      title={t("nav.powerRanking")}
      className="power-ranking-page"
      actions={bar}
      subnav={
        <>
          <BoardStyle />
          <div className="power-tabs" data-secondary-nav="wrap">
            <Segments
              label={t("home.rankingLabel")}
              value={tab}
              items={tabs}
              onChange={setTab}
            />
          </div>
        </>
      }
      loader={<RankingSkeleton kind="power" />}
    >
      {tab === "players" ? (
        <PowerTable
          players
          key={tab + f.season + role}
          roleFilter={roleFilter}
          season={f.season}
          role={role}
        />
      ) : tab === "nations" ? (
        <NationsTab season={f.season} />
      ) : (
        <PowerTable key={tab + f.season} season={f.season} />
      )}
    </Layout>
  );
}
