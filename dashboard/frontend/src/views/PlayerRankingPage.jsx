"use client";
import "../players-pills.css";
import "../award.css";
import React, { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import {
  Banner,
  Delta,
  Panel,
  fmt,
  useBoard,
  useBoardLabels,
  usePageSize,
} from "../components/RatingBoard.jsx";
import AwardPerformance from "../components/AwardPerformance.jsx";
import Icon from "../components/Icon.jsx";
import Link from "next/link";
import Layout from "../components/Layout.jsx";
import { AsyncState, Empty, Media, Segments } from "../components/UI.jsx";
import { Term } from "../components/Hint.jsx";
import { useHoverBubble } from "../components/HoverCard.jsx";
import SeasonSelect from "../components/SeasonSelect.jsx";
import RankingSkeleton from "../components/RankingSkeleton.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import {
  useRivalDirectory,
  useRivalScore,
} from "../hooks/useAwardComparison.js";
import useFavourites from "../hooks/useFavourites.js";
import { number, normalizeText } from "../services/format.js";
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
  const { t, td } = useI18n();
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
            {entry.rank ? "#" + entry.rank : td("player.stats.unranked")}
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

const raceLabels = {
  fr: [
    "Duel",
    "Pts repris",
    "Points gagnés ou perdus sur le leader actuel entre les deux publications.",
  ],
  en: [
    "Head to head",
    "Gain",
    "Points gained or lost on the current leader between updates.",
  ],
  de: [
    "Duell",
    "Aufgeholt",
    "Punktgewinn oder -verlust gegenüber dem aktuellen Spitzenreiter seit der letzten Ausgabe.",
  ],
  it: [
    "Confronto",
    "Recupero",
    "Punti guadagnati o persi sul primo in classifica tra i due aggiornamenti.",
  ],
  es: [
    "Duelo",
    "Recorte",
    "Puntos ganados o perdidos frente al líder actual entre las dos publicaciones.",
  ],
  nl: [
    "Duel",
    "Winst",
    "Punten gewonnen of verloren op de huidige leider tussen de twee updates.",
  ],
  pt: [
    "Duelo",
    "Ganho",
    "Pontos ganhos ou perdidos para o líder atual entre as duas atualizações.",
  ],
  ru: [
    "Дуэль",
    "К лидеру",
    "Сколько очков отыграно или потеряно относительно нынешнего лидера между публикациями.",
  ],
};

// Both ends of the slope compare the same pair, even after a change of leader.
function Gap({ pair, old, from, date }) {
  const values = [old, pair].map((rows) => rows.map((row) => row.score));
  const high = Math.max(...values.flat());
  const span = Math.max(1, high - Math.min(...values.flat()));
  const y = (value) => 12 + (76 * (high - value)) / span;
  return (
    <div className="award-gap">
      <svg
        role="img"
        aria-label={pair
          .map(
            (row, j) =>
              row.name + " " + fmt(old[j].score) + " → " + fmt(row.score),
          )
          .join(", ")}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <polygon
            points={[
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
            ]
              .map(([i, j]) => [i * 100, y(values[i][j])].join(","))
              .join(" ")}
            fill="var(--tint)"
          />
        </svg>
        {[from, date].map((day, i) => (
          <text
            key={i}
            x={i ? "100%" : 0}
            y="-10"
            textAnchor="middle"
            fill="var(--muted)"
            fontSize="11"
          >
            {day}
          </text>
        ))}
        {pair.map((row, j) => {
          const color = j ? "var(--blue)" : "var(--gold)";
          return (
            <g key={row.playerId} fill={color}>
              <line
                x2="100%"
                y1={y(old[j].score) + "%"}
                y2={y(row.score) + "%"}
                stroke={color}
                strokeWidth="2"
              />
              {values.map((scores, i) => {
                const x = i ? "100%" : 0,
                  cy = y(scores[j]) + "%";
                // Separate the endpoint labels if the two rivals cross or tie.
                const close = Math.abs(y(scores[0]) - y(scores[1])) < 16;
                const upper =
                  j === 0 ? scores[0] >= scores[1] : scores[1] > scores[0];
                return (
                  <g key={i}>
                    <circle cx={x} cy={cy} r="3.5" />
                    <text
                      x={x}
                      y={cy}
                      dx={i ? 9 : -9}
                      dy={close ? (upper ? -4 : 12) : 4}
                      textAnchor={i ? "start" : "end"}
                    >
                      {fmt(scores[j])}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// A single publication can show the field by rank but has no time series.
function ScoreField({ ranking, pair }) {
  const { t } = useI18n();
  const ceiling = Math.max(1, ranking[0].score);
  return (
    <figure className="award-field">
      <figcaption className="rb-nav">
        <span>{t("ranking.rank")}</span>
        <span>{t("ballonDor.colSeasonScore")}</span>
      </figcaption>
      <div>
        {ranking.map((row, i) => (
          <div
            key={row.playerId}
            title={row.name + " · " + fmt(row.score)}
            style={{
              height: (row.score / ceiling) * 100 + "%",
              background:
                row === pair[0]
                  ? "var(--gold)"
                  : row === pair[1]
                    ? "var(--blue)"
                    : "var(--line)",
            }}
          >
            {(i === 0 || row.rank % 5 === 0) && <small>{row.rank}</small>}
          </div>
        ))}
      </div>
    </figure>
  );
}

// Keep the published suggestions first, followed by distinct directory hits.
function RivalSearch({ ranking, player, rival, onPick, toggle }) {
  const { t } = useI18n();
  const { season } = useFootballData();
  const id = React.useId();
  const list = React.useRef(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const open = query !== null;
  const q = (query ?? "").trim().replace(/\s+/g, " ");
  const directory = useRivalDirectory(season, q);
  const terms = normalizeText(q).split(" ");
  const matches = ranking.filter((row) => {
    if (row.playerId === player.playerId) return false;
    const text = normalizeText([row.name, row.team].join(" "));
    return terms.every((term) => text.includes(term));
  });
  const seen = new Set([
    player.playerId,
    ...matches.map((row) => row.playerId),
  ]);
  for (const row of directory.found) {
    if (seen.has(row.playerId)) continue;
    seen.add(row.playerId);
    matches.push(ranking.find((r) => r.playerId === row.playerId) ?? row);
  }
  const active = matches[index];
  const edit = (value) => {
    directory.reset();
    setIndex(0);
    if (list.current) list.current.scrollTop = 0;
    setQuery(value);
  };
  const dismiss = () => {
    edit(null);
    // Keep focus on the comparison controls for subsequent keyboard actions.
    toggle.current?.focus({ preventScroll: true });
  };
  const pick = ({
    playerId,
    name,
    imageUrl,
    position,
    team,
    teamImageUrl,
    crests,
  }) => {
    // A refresh may move the selected player out of the top 30. Always
    // resolve their points from the active publication, never from this pick.
    onPick({ playerId, name, imageUrl, position, team, teamImageUrl, crests });
    dismiss();
  };
  const keyDown = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      dismiss();
    } else if (e.key === "Enter" && open && active) {
      pick(active);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!open) edit("");
      else if (matches.length) {
        const next =
          (index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
          matches.length;
        setIndex(next);
        if (next === matches.length - 1) directory.next();
        list.current.children[next].scrollIntoView({ block: "nearest" });
      }
    } else return;
    e.preventDefault();
  };
  return (
    <div className="award-search">
      <Icon name="search" />
      <input
        autoFocus
        type="search"
        role="combobox"
        className="award-rival"
        autoComplete="off"
        maxLength={100}
        spellCheck={false}
        aria-label={t("directory.compare") + " · " + t("directory.search")}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active ? id + index : undefined}
        placeholder={t("directory.search")}
        value={query ?? rival?.name ?? ""}
        onChange={(e) => edit(e.target.value)}
        onFocus={() => edit("")}
        onBlur={() => edit(null)}
        onKeyDown={keyDown}
      />
      {open && (
        <div className="award-options" onMouseDown={(e) => e.preventDefault()}>
          <div
            role="listbox"
            ref={list}
            id={id}
            aria-label={t("directory.player")}
            aria-busy={directory.busy}
            onScroll={({ currentTarget: el }) => {
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 90)
                directory.next();
            }}
          >
            {matches.map((row, i) => (
              <div
                role="option"
                key={row.playerId}
                data-player-id={row.playerId}
                id={id + i}
                aria-selected={i === index}
                onClick={() => pick(row)}
              >
                <span>
                  {row.rank ? (
                    "#" + row.rank
                  ) : (
                    <Media
                      name={row.team}
                      url={row.teamImageUrl}
                      kind="club"
                      className="crest"
                    />
                  )}
                </span>
                <Media
                  name={row.name}
                  url={row.imageUrl}
                  kind="player"
                  className="player-avatar"
                />
                <span>
                  <strong>{row.name}</strong>
                  <small>{row.team}</small>
                </span>
                <b>{Number.isFinite(row.score) && fmt(row.score)}</b>
              </div>
            ))}
          </div>
          {directory.failed ? (
            <div role="alert">
              {t("errors.dataTempUnavailable")}{" "}
              <button type="button" onClick={directory.retry}>
                {t("errors.retry")}
              </button>
            </div>
          ) : (
            !matches.length && (
              <div role="status">
                {t(directory.busy ? "ui.loading" : "players.emptyFiltered")}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

function PlayerFocus({
  board,
  ranking,
  previous,
  from,
  date,
  hover,
  title,
  archived,
  opponent,
  setOpponent,
}) {
  const { t, td } = useI18n(),
    l = useLabels(),
    f = useFootballData();
  const player = board.selected;
  const selected = opponent?.playerId !== player.playerId ? opponent : null;
  const nominee = ranking.find((r) => r.playerId === selected?.playerId);
  const external = !nominee && selected;
  // Only 30 scores were saved. Never fill gaps in the archive with today's points.
  const score = useRivalScore(
    f.season,
    ranking[0].awardMethod,
    !archived && external,
  );
  const rival =
    nominee ||
    (external && {
      ...external,
      ...score.value,
      teamImageUrl:
        external.crests?.get(score.value?.teamId) ?? external.teamImageUrl,
    });
  const pair = rival ? [player, rival] : [player];
  const old = pair.map((row) => previous?.get(row.playerId));
  const hasScores = pair.every((row) => Number.isFinite(row.score));
  const hasTrend = hasScores && old.every((row) => Number.isFinite(row?.score));
  const toggle = React.useRef(null);
  const choosing = opponent !== null;
  const criteria = pair.map(awardCriteria);
  return (
    <div className="award-duel" data-single={!rival}>
      <Panel
        detail={board.detail}
        title={choosing ? title : t("directory.report")}
        accent
        tools={
          <div className="rb-pills">
            {choosing && (
              <RivalSearch
                {...{ ranking, player, rival, toggle }}
                onPick={setOpponent}
              />
            )}
            <button
              type="button"
              ref={toggle}
              className="award-compare"
              aria-expanded={choosing}
              aria-label={choosing ? t("ui.close") : t("research.compare")}
              onClick={() => setOpponent(choosing ? null : "")}
            >
              {choosing ? (
                <Icon name="close" />
              ) : (
                <>
                  <Icon name="compare" /> {t("research.compare")}
                </>
              )}
            </button>
            {board.back}
          </div>
        }
      >
        <div className={rival ? "award-pair" : "award-single"}>
          {pair.map((row, i) => (
            <Banner
              player
              key={row.playerId}
              entry={row}
              medal={rival ? i + 1 : row.rank}
              href={f.href("/joueurs/", { id: row.playerId })}
              subtitle={
                <>
                  <Media
                    name={row.team}
                    url={row.teamImageUrl}
                    kind="club"
                    className="crest"
                  />
                  {rival ? (
                    row.rank ? (
                      "#" + row.rank
                    ) : archived ? (
                      "–"
                    ) : score.loading ? (
                      "…"
                    ) : score.error ? (
                      "–"
                    ) : (
                      td("player.stats.unranked")
                    )
                  ) : (
                    <span>
                      {row.team}
                      <span className="rb-sub">{positionLabelFor(row, t)}</span>
                    </span>
                  )}
                </>
              }
              actions={
                rival ? (
                  Number.isFinite(row.score) && <Score {...{ row, hover }} />
                ) : (
                  <div className="award-score">
                    <span>#{row.rank}</span>
                    <Score {...{ row, hover }} />
                    {hasTrend && <Delta value={difference(row, old[0])} />}
                  </div>
                )
              }
            />
          ))}
        </div>
        {external && score.error && (
          <div className="rb-pills" role="alert">
            {t("errors.dataTempUnavailable")}
            <button type="button" onClick={score.retry}>
              {t("errors.retry")}
            </button>
          </div>
        )}
        {rival && hasTrend && <Gap {...{ pair, old, from, date }} />}
        {archived && !external && <ScoreField {...{ ranking, pair }} />}
        {hasScores && criteria.every(Boolean) && (
          <Panel
            title={l.points}
            tools={
              rival ? (
                <span className="rb-inline" aria-live="polite">
                  {l.gap} {hasTrend && <>{fmt(difference(...old))} → </>}
                  <strong>
                    {fmt(difference(...pair))}{" "}
                    {t("home.points").toLocaleLowerCase()}
                  </strong>
                </span>
              ) : (
                <span className="rb-sub">
                  {hasTrend && from + " → "}
                  {date}
                </span>
              )
            }
          >
            {metrics(t, l).map(([key, label, weight]) => (
              <div key={key} className="award-weight">
                <span>
                  {label} <small>{weight} %</small>
                </span>
                {pair.map((row, i) => {
                  const delta = difference(row, old[i], key);
                  return (
                    <div key={row.playerId}>
                      <span>
                        {fmt((row[key] * weight) / 100, 2)}
                        {hasTrend && delta != null && (
                          <small>
                            <Delta value={(delta * weight) / 100} digits={2} />
                          </small>
                        )}
                      </span>
                      <span className="award-track" aria-hidden="true">
                        <i style={{ width: row[key] + "%" }} />
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
            {criteria.some((c) => !c.fairPlayCovered) && (
              <small>{t("ballonDor.fairPlayNeutral")}</small>
            )}
          </Panel>
        )}
        {(!archived || external) && (
          <AwardPerformance
            before={archived || undefined}
            players={pair}
            keeper={pair.every(
              (row) =>
                (row.role || ROLE_BY_LABEL[row.position]) === "goalkeeper",
            )}
          />
        )}
      </Panel>
    </div>
  );
}

// Every row uses the same range. The open marker is the previous publication.
function Movement({ row, before, min, max }) {
  const x = (value) => ((value - min) * 100) / (max - min) + "%";
  const delta = difference(row, before);
  const color =
    delta > 0 ? "var(--mint)" : delta < 0 ? "var(--rose)" : "var(--muted)";
  return (
    <svg className="award-axis" width="100%" height="24">
      <title>
        {before ? fmt(before.score) + " → " + fmt(row.score) : fmt(row.score)}
      </title>
      <line x2="100%" y1="12" y2="12" stroke="var(--line)" />
      <line
        x1="50%"
        x2="50%"
        y2="100%"
        strokeDasharray="2 2"
        stroke="var(--line)"
      />
      {Boolean(delta) && (
        <>
          <line
            x1={x(before.score)}
            x2={x(row.score)}
            y1="12"
            y2="12"
            stroke={color}
            strokeWidth="3"
          />
          <circle
            cx={x(before.score)}
            cy="12"
            r="3"
            stroke={color}
            fill="var(--bg)"
          />
        </>
      )}
      <circle cx={x(row.score)} cy="12" r="3.5" fill={color} />
    </svg>
  );
}

function Race({
  ranking,
  archived,
  settled,
  published,
  previous,
  from,
  date,
  hover,
}) {
  const { t, lang } = useI18n(),
    l = useLabels(),
    f = useFootballData();
  const [duel, gain, hint] = raceLabels[lang] || raceLabels.en;
  const compare = Boolean(
    awardCriteria(ranking[0]) && awardCriteria(ranking[1]),
  );
  const { head, size } = usePageSize(ranking.length > 0, 10);
  const [opponent, setOpponent] = useState(null);
  const board = useBoard(ranking, f.season, { size });
  // Keep the selected row reachable when a resize reduces the visible top group.
  const leaders = ranking.slice(
    0,
    Math.max(size, ranking.indexOf(board.selected) + 1),
  );
  const followed = useFavourites().players;
  const title = !published
    ? t("ranking.playersTitle")
    : settled
      ? t("ballonDor.seasonWinner", { season: f.season })
      : t("ballonDor.leadingRace");
  const first = leaders[0];
  const change = difference(first, previous?.get(first.playerId));
  const scores = leaders
    .flatMap((row) => [row.score, previous?.get(row.playerId)?.score])
    .filter(Number.isFinite);
  const min = Math.floor(Math.min(...scores) / 5) * 5,
    max = Math.max(min + 5, Math.ceil(Math.max(...scores) / 5) * 5);

  const details = compare && !previous ? metrics(t, l) : [];
  return (
    <div className={compare ? "award-race" : ""}>
      <Panel
        title={title}
        tools={
          <span className="rb-inline">
            {previous && <span>○ {from}</span>}
            <span>
              {previous && "● "}
              {date}
            </span>
          </span>
        }
      >
        <table
          className="rb-table award-leaders"
          onClickCapture={(e) => {
            if (
              e.target.closest("tr[data-selected]") &&
              !e.target.closest("a,.award-score-trigger")
            ) {
              setOpponent(null);
              hover.close();
            }
          }}
        >
          <thead ref={head}>
            <tr>
              <th>{t("home.colPlayer")}</th>
              {previous && <th title={t("ranking.rank")}>Δ #</th>}
              <th className="rb-left award-club">{t("ranking.club")}</th>
              {details.map(([key, label]) => (
                <th className="rb-wide" key={key}>
                  {label}
                </th>
              ))}
              {previous && (
                <th className="award-movement">
                  <span className="rb-nav">
                    <span>{min}</span>
                    {fmt((min + max) / 2, (min + max) % 2)}
                    <span>{max}</span>
                  </span>
                </th>
              )}
              <th>{published ? t("home.points") : t("ranking.colScore")}</th>
              {previous && <th>Δ {t("home.points")}</th>}
              <th className="award-distance" title={t("ballonDor.gapToFirst")}>
                {l.gap}
              </th>
              {previous && (
                <th>
                  <Term hint={hint}>{gain}</Term>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {leaders.map((row) => {
              const before = previous?.get(row.playerId);
              const delta = difference(row, before);
              return (
                <tr
                  key={row.playerId}
                  {...(compare && board.rowProps(row))}
                  data-followed={followed.has(row.playerId)}
                >
                  <td>
                    <Identity row={row} board={compare && board} />
                  </td>
                  {previous && (
                    <td>
                      {!before ? (
                        "–"
                      ) : row.rank === before.rank ? (
                        <span className="rb-sub">·</span>
                      ) : (
                        <Delta value={before.rank - row.rank} digits={0} />
                      )}
                    </td>
                  )}
                  <td className="rb-left award-club">
                    <Club row={row} />
                  </td>
                  {details.map(([key]) => (
                    <td className="rb-wide" key={key}>
                      {fmt(row[key])}
                    </td>
                  ))}
                  {previous && (
                    <td className="award-movement">
                      <Movement {...{ row, before, min, max }} />
                    </td>
                  )}
                  <td className="rb-score">
                    <Score row={row} hover={hover} />
                  </td>
                  {previous && (
                    <td>
                      <Delta value={delta} />
                    </td>
                  )}
                  <td className="award-distance">
                    {row === first ? "–" : fmt(difference(row, first))}
                  </td>
                  {previous && (
                    <td className="award-gain">
                      <Delta
                        value={
                          row !== first && delta != null && change != null
                            ? delta - change
                            : null
                        }
                      />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
      {compare && (
        <PlayerFocus
          {...{
            board,
            ranking,
            previous,
            from,
            date,
            hover,
            archived,
            opponent,
            setOpponent,
          }}
          title={duel}
        />
      )}
    </div>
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
export default function PlayerRankingPage({ archive }) {
  const reference = React.useMemo(
    () => new Map(archive.rows.map((row) => [row.playerId, row])),
    [archive],
  );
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
                  archived={isPast && archive.method.computedAt.slice(0, 10)}
                  key={season + isPast}
                  {...{ ranking, previous, published, settled, hover, from }}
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
