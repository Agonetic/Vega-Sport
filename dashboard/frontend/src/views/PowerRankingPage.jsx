"use client";
import "../players-pills.css";
// Registers the detail texts td() reads here: without it the page shows their raw keys.
import "../i18n/details-client.js";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import Layout from "../components/Layout.jsx";
import { Empty, Media, Skeleton, Segments } from "../components/UI.jsx";
import {
  Banner,
  Facts,
  Nearby,
  Panel,
  PageButtons,
  PlayerDetail,
  usePageSize,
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
import { PowerPlayerAnalysis } from "../components/PowerPlayerAnalysis.jsx";
import { usePlayerPower } from "../services/ballon-dor.js";
import { NationsRankingView } from "../components/PowerRankingUI.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import useCrestColours from "../hooks/useCrestColours.js";
import useDebouncedValue from "../hooks/useDebouncedValue.js";
import { useEntryState } from "../hooks/useEntryState.js";
import { number, normalizeText } from "../services/format.js";
import {
  PLAYERS_PER_PAGE,
  PROVISIONAL_SHORT,
  RANKING_ROLES,
  positionLabelFor,
  useClubRanking,
  useWholeRanking,
} from "../services/power-ranking.js";
import { useRankingSearch } from "../services/ranking-search.js";
import { useNations } from "../services/nations.js";
import { Term } from "../components/Hint.jsx";
import { defaultRankingTab, rankingTabs } from "../services/route-data.js";
import { powerRankingTarget } from "../services/preference-effects.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";

function roleLabelFor(id, fallback, t) {
  if (!id) return t("ranking.allPositions");
  const key = `ranking.role.${id}`;
  const translated = t(key);
  return translated === key ? fallback : translated;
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
    if (next === fallback && effectiveFallback === fallback) {
      // A role-only link selected the players tab implicitly.
      if (key === "role" && !rankingTabs.includes(url.searchParams.get("tab")))
        url.searchParams.set("tab", "players");
      url.searchParams.delete(key);
    } else url.searchParams.set(key, next);
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  return [value, set];
}

function resultGap(team) {
  return Number.isFinite(team.results) && Number.isFinite(team.expectedResults)
    ? team.results - team.expectedResults
    : null;
}

/** A club's season: what it won beside what was expected of it, then where its Elo stands between its two ends. */
function ClubSeason({ club }) {
  const { t } = useI18n(),
    l = useBoardLabels();
  const width = (points) => ({
    width: `${(100 * (points || 0)) / (club.matches || 1)}%`,
  });
  // The season's bounds are read after its matches: its start counts too.
  const low = least(club.eloStart, club.eloLow),
    high = most(club.eloStart, club.eloPeak);
  const left = (elo) => ({
    left: `${high > low ? (100 * (elo - low)) / (high - low) : 50}%`,
  });
  return (
    <div className="rb-season">
      <dl>
        <div>
          <dt>{t("nations.recordShort")}</dt>
          <dd>
            <i style={width(club.wins)} />
            <i data-tone="rest" style={width(club.draws)} />
            <i data-tone="other" style={width(club.losses)} />
          </dd>
          <dd>{[club.wins, club.draws, club.losses].join("–")}</dd>
        </div>
        {[
          [l.result, club.results],
          [l.expected, club.expectedResults, "other"],
        ].map(([label, points, tone]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <i data-tone={tone} style={width(points)} />
            </dd>
            <dd>{fmt(points, 1)}</dd>
          </div>
        ))}
      </dl>
      {Number.isFinite(low) && Number.isFinite(club.elo) && (
        <div className="rb-span">
          <div aria-hidden="true">
            {Number.isFinite(club.eloStart) && (
              <i data-at="start" style={left(club.eloStart)} />
            )}
            <i style={left(club.elo)} />
          </div>
          <dl>
            {[
              [l.low, low],
              [l.start, club.eloStart, "start"],
              [l.current, club.elo, "now"],
              [l.peak, high],
            ].map(([label, elo, at]) => (
              <div key={label}>
                <dt data-at={at}>{label}</dt>
                <dd>{fmt(elo, 0)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

function PowerTable({ season, role, players = false, roleFilter }) {
  const f = useFootballData(),
    { t, td } = useI18n(),
    l = useBoardLabels();
  // The list's place, one per season and post: found again on « back ».
  const keep = ["power", season, players ? role || "all" : "clubs"].join(":");
  const [query, search] = useEntryState(`${keep}:query`, ""),
    [country, filter] = useEntryState(`${keep}:country`, "all"),
    [anchor, seek] = useEntryState(`${keep}:row`, 0);
  const clubs = useClubRanking(players ? "" : season);
  // Keep the leader available for the score gap on every page. The visible
  // ranks can straddle two API pages, even after resizing the viewport.
  const leader = useWholeRanking(players ? season : "", { role });
  const amount = leader.value?.total || 0;
  const { head, size: capacity } = usePageSize(
    players ? !!amount : !!clubs.value?.length,
  );
  const size = players ? Math.min(capacity, PLAYERS_PER_PAGE) : capacity;
  const index = Math.min(anchor, Math.max(0, amount - 1));
  const start = Math.floor(index / size) * size;
  const offset = Math.floor(start / PLAYERS_PER_PAGE) * PLAYERS_PER_PAGE;
  const apiPage = offset / PLAYERS_PER_PAGE + 1;
  const later = useWholeRanking(players && offset ? season : "", {
    role,
    page: apiPage,
  });
  const first = offset ? later : leader;
  const more = amount > offset + PLAYERS_PER_PAGE;
  const second = useWholeRanking(players && more ? season : "", {
    role,
    page: apiPage + 1,
  });
  const source = players
    ? first.value
      ? [...first.value.rows, ...(second.value?.rows || [])]
      : []
    : clubs.value || [];
  const topScore = leader.value?.rows[0]?.score;
  const countries = [
    ...new Set(source.map((r) => r.country).filter(Boolean)),
  ].sort();
  const needle = normalizeText(query.trim());
  const loaded = source.filter(
    (r) =>
      (country === "all" || country === r.country) &&
      normalizeText([r.name, r.team, r.country].join(" ")).includes(needle),
  );
  // The rows loaded are a page of the ranking: a name is looked for in all of it.
  const settled = useDebouncedValue(needle, 200);
  const named = useRankingSearch(players ? season : "", settled);
  const beyond = (
    needle && settled === needle && named.value ? named.value : []
  )
    .filter((r) => !role || r.role === role)
    .filter((r) => !source.some((known) => known.playerId === r.playerId));
  const rows = beyond.length
    ? [...loaded, ...beyond].sort((a, b) => a.rank - b.rank)
    : loaded;
  const searching =
    players && needle.length > 1 && (settled !== needle || named.loading);
  const preferred =
    !players &&
    f.preferencesReady &&
    powerRankingTarget(rows, f.preferences?.homeCountry);
  const board = useBoard(rows, [query, country].join("|"), {
    size,
    players,
    preferred: rows.find((r) => r.teamId === preferred),
    remote: players && !needle ? { index, offset, total: amount, seek } : null,
    keep,
  });
  const r = board.selected;
  const colour = useCrestColours(players ? null : r);
  const Detail = players ? PlayerDetail : "div";
  // A shared Elo scale lets the two columns be compared directly. Keep it
  // stable when searching or paging within a batch.
  const extent = players
    ? Math.max(
        1,
        ...[...source, ...beyond].flatMap((row) =>
          [row.own, row.club].filter(Number.isFinite).map(Math.abs),
        ),
      )
    : 1;
  const contribution = (value) => (
    <span className="rb-elo-value">
      {Number.isFinite(value) && (
        <span className="rb-elo-track" aria-hidden="true">
          <i
            data-negative={value < 0}
            style={{ width: (Math.abs(value) / extent) * 100 + "%" }}
          />
        </span>
      )}
      <Delta value={value} />
    </span>
  );
  const power = usePlayerPower(season, players ? r?.playerId : null);
  const ownLabel = l.individual + " · Elo";
  const contextLabel = t("ranking.context") + " · Elo";
  const entity = players ? t("home.colPlayer") : t("ranking.club");
  const score = players ? t("ranking.colScore") : t("ranking.colClubForce");
  const route = (item) =>
    players
      ? f.href("/joueurs/", { id: item.playerId })
      : f.href("/clubs/", { id: item.teamId });
  const resource = players ? first : clubs;
  const failed = [resource, more && second, needle && named].find(
    (read) => read?.error,
  );
  const name = (item, showRole = false) => (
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
      <span className="rb-identity">
        <span className="rb-name" title={item.name}>
          {players ? item.name : clubLabel(item.name)}
        </span>
        {showRole && <small>{positionLabelFor(item, t)}</small>}
      </span>
    </>
  );
  const record = (team) =>
    [team.wins, team.draws, team.losses].map((n) => n ?? "–").join("–");
  const range = fmt(offset + 1, 0) + "–" + fmt(offset + source.length, 0);
  // « Close scores » of a player found elsewhere are those around him, not of the page loaded.
  const away = beyond.includes(r);
  const around = useWholeRanking(away ? season : "", {
    page: away ? Math.ceil(r.rank / PLAYERS_PER_PAGE) : 1,
  });
  const peers = (away ? around.value?.rows || [] : source).filter(
    (v) => !players || (v.role === r?.role && v.playerId !== r?.playerId),
  );
  const ranks = away
    ? [peers[0]?.rank, peers.at(-1)?.rank].map((n) => fmt(n, 0)).join("–")
    : range;
  const label = players
    ? t("players.filterAria") + (source.length ? " · " + range : "")
    : t("clubs.searchAria");
  const subtitle =
    r &&
    (players ? (
      <>
        <Media name={r.team} url={r.teamImageUrl} kind="club" />
        {[clubLabel(r.team), positionLabelFor(r, t)]
          .filter(Boolean)
          .join(" · ")}
      </>
    ) : (
      [
        r.country,
        t(pluralKey("common.match", r.matches), { count: fmt(r.matches, 0) }),
      ]
        .filter(Boolean)
        .join(" · ")
    ));
  const banner = (compact = false) => (
    <Banner
      entry={r}
      player={players}
      href={route(r)}
      title={players ? r.name : clubLabel(r.name)}
      subtitle={subtitle}
      actions={
        compact || players ? (
          <span className="rb-rating">
            <small>{score}</small>
            <strong>{fmt(r.score)}</strong>
          </span>
        ) : (
          <strong>#{r.rank}</strong>
        )
      }
    />
  );
  return (
    <div
      className="rb"
      data-kind={players ? "players" : "clubs"}
      data-expanded={!!r}
    >
      <div className="rb-columns">
        <Panel
          title={players ? t("ranking.playersTitle") : t("ranking.clubsTitle")}
          tools={
            <>
              <div className="rb-tools">
                <label className="home-settings-search rb-filter">
                  <Icon name="search" />
                  <input
                    type="search"
                    aria-label={label}
                    placeholder={
                      players ? t("directory.search") : t("ranking.club")
                    }
                    title={label}
                    value={query}
                    onChange={(e) => {
                      board.reset();
                      search(e.target.value);
                    }}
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
                    onChange={(value) => filter(value)}
                  />
                )}
              </div>
              {players &&
                needle &&
                !beyond.length &&
                source.length > 0 &&
                amount > source.length && (
                  <span className="rb-count">{range}</span>
                )}
            </>
          }
        >
          {!players && r && <div className="rb-phone">{banner(true)}</div>}
          <table
            className="rb-table power-ranking-table"
            data-full={board.visible.length === board.size}
          >
            <thead ref={head}>
              <tr>
                <th>{entity}</th>
                {players ? (
                  <>
                    <th className="rb-left rb-wide">{t("ranking.club")}</th>
                    {!role && (
                      <th className="rb-wide rb-role">
                        {t("home.colPosition")}
                      </th>
                    )}
                    {!role && <th className="rb-position">{l.role}</th>}
                    <th className={role ? "rb-minutes" : "rb-wide rb-minutes"}>
                      Min.
                    </th>
                    <th className="rb-wide rb-own">{ownLabel}</th>
                    <th className="rb-wide rb-context">
                      <Term hint={t("ranking.partsHint")}>{contextLabel}</Term>
                    </th>
                    {!r && (
                      <th className="rb-wide rb-total">
                        {t("players.basisTotal")} · Elo
                      </th>
                    )}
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
                    <th className="rb-wide">
                      <Term hint={t("nations.colResultsMinusExpectedHint")}>
                        {t("nations.resultsMinusExpectedShort")}
                      </Term>
                    </th>
                    <th className="rb-club-elo">Elo</th>
                    <th className="rb-wide">Δ Elo</th>
                  </>
                )}
                <th className="rb-score-head">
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
                {players && !r && (
                  <th className="rb-wide rb-gap">
                    {t("ballonDor.gapToFirst")}
                  </th>
                )}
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
                      {name(item, players && !role)}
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
                      {!role && (
                        <td className="rb-wide rb-role">
                          {positionLabelFor(item, t)}
                        </td>
                      )}
                      {!role && (
                        <td className="rb-position">
                          {item.roleRank == null ? "–" : "#" + item.roleRank}
                        </td>
                      )}
                      <td
                        className={role ? "rb-minutes" : "rb-wide rb-minutes"}
                      >
                        {fmt(item.minutes, 0)}
                      </td>
                      <td className="rb-wide rb-own">
                        {contribution(item.own)}
                      </td>
                      <td className="rb-wide rb-context">
                        {contribution(item.club)}
                      </td>
                      {!r && (
                        <td className="rb-wide rb-total">
                          <Delta value={item.level} />
                        </td>
                      )}
                    </>
                  ) : (
                    <>
                      <td className="rb-country rb-wide">{item.country}</td>
                      <td className="rb-wide">{item.matches}</td>
                      <td className="rb-extra">{record(item)}</td>
                      <td className="rb-wide">
                        <Delta value={resultGap(item)} digits={2} />
                      </td>
                      <td className="rb-club-elo">{fmt(item.elo, 0)}</td>
                      <td className="rb-wide">
                        <Delta value={item.eloChange} />
                      </td>
                    </>
                  )}
                  <td className="rb-score">
                    <span className="rb-score-value">
                      {!players && Number.isFinite(item.score) && (
                        <span className="rb-score-track" aria-hidden="true">
                          <i style={{ width: item.score + "%" }} />
                        </span>
                      )}
                      {fmt(item.score)}
                    </span>
                  </td>
                  {players && !r && (
                    <td className="rb-wide rb-gap">
                      {Number.isFinite(item.score) && Number.isFinite(topScore)
                        ? fmt(item.score - topScore)
                        : "–"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {(resource.loading || (second.loading && more) || searching) &&
          !board.visible.length ? (
            <Skeleton kind="table" lines={size} />
          ) : null}
          {failed ? (
            <button onClick={failed.retry}>{t("errors.retry")}</button>
          ) : !resource.loading &&
            !searching &&
            !rows.length &&
            !(more && second.loading) ? (
            <Empty>
              {needle || country !== "all"
                ? t(players ? "players.emptyFiltered" : "clubs.emptyFiltered")
                : t("ranking.noSelectionRanking")}
            </Empty>
          ) : null}
          <PageButtons {...board} />
        </Panel>
        {r && (
          <Detail
            {...(players
              ? { label: r.name, close: board.close }
              : { className: "rb-detail", style: colour })}
          >
            <Panel
              accent
              title={
                players && role && r.rank
                  ? l.profile +
                    " · " +
                    t("ranking.rank") +
                    " #" +
                    fmt(r.rank, 0)
                  : l.profile
              }
              detail={players ? undefined : board.detail}
              tools={
                <div className="rb-inline">
                  {players && r.roleRank != null && (
                    <span>
                      {l.role} <strong>#{fmt(r.roleRank, 0)}</strong>
                      {power?.roleCount ? " / " + fmt(power.roleCount, 0) : ""}
                    </span>
                  )}
                  {players ? (
                    <button
                      className="rb-close"
                      type="button"
                      aria-label={t("ui.close")}
                      onClick={board.close}
                    >
                      <Icon name="close" />
                    </button>
                  ) : (
                    board.back
                  )}
                </div>
              }
            >
              {banner()}
              {r.provisionalReason && (
                <small className="rb-provisional">
                  * {provisionalLabelFor(r.provisionalReason, t)}
                </small>
              )}
              {players ? (
                <>
                  <div className="rb-phone">
                    <Facts
                      items={[
                        [ownLabel, <Delta value={r.own} />],
                        [
                          contextLabel,
                          <span className="rb-inline">
                            <Delta value={r.club} />
                            {r.teamId && (
                              <Link
                                className="rb-context-club"
                                href={f.href("/clubs/", { id: r.teamId })}
                                prefetch={false}
                                aria-label={r.team || t("ranking.club")}
                              >
                                <Media
                                  name={r.team}
                                  url={r.teamImageUrl}
                                  kind="club"
                                />
                              </Link>
                            )}
                          </span>,
                        ],
                        [td("club.squadTable.minutes"), fmt(r.minutes, 0)],
                      ]}
                    />
                  </div>
                  <PowerPlayerAnalysis
                    entry={r}
                    season={season}
                    power={power}
                  />
                </>
              ) : (
                <>
                  <Facts
                    items={[
                      [score, fmt(r.score)],
                      ["Elo", fmt(r.elo, 0)],
                      ["Δ Elo", <Delta value={r.eloChange} />],
                    ]}
                  />
                  <ClubSeason club={r} />
                </>
              )}
            </Panel>
            <Nearby
              rows={peers}
              selected={r}
              limit={Math.max(5, board.size - (players ? 9 : 8))}
              ladder={!players}
              title={l.near}
              scoreLabel={score}
              context={
                players
                  ? [td("player.scompare.samePosition"), ranks].join(" · ")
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
          </Detail>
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
      loading={nations.loading && !data}
      error={nations.error}
      onRetry={nations.retry}
      title={t("ranking.nationsTitle")}
      countLabel={countLabel}
    />
  );
}

const known = (list) => list.filter(Number.isFinite),
  least = (...list) => (known(list).length ? Math.min(...known(list)) : null),
  most = (...list) => (known(list).length ? Math.max(...known(list)) : null);

export default function PowerRankingPage() {
  const f = useFootballData(),
    { t } = useI18n(),
    seasons = f.manifest?.seasons || [];
  const [tab, setTab] = useUrlState(
    "tab",
    "clubs",
    rankingTabs,
    defaultRankingTab,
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
      subnav={
        <div className="power-tabs" data-secondary-nav="wrap">
          <Segments
            label={t("home.rankingLabel")}
            value={tab}
            items={tabs}
            onChange={setTab}
          />
          {bar}
        </div>
      }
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
