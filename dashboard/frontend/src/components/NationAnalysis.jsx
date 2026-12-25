"use client";
// Which lines of a national team are strong, whom it would beat, and which results moved it.
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { rates } from "../../../shared/inplay.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useForecastModel from "../hooks/useForecastModel.js";
import useNationRivals from "../hooks/useNationRivals.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal } from "../i18n/engine.js";
import {
  formatDayMonthIso,
  localizeNationCompetition,
} from "../i18n/details-client.js";
import { outcomeOf, RHO } from "../services/analysis-models.js";
import {
  ELO_START,
  eloGains,
  fullLines,
  lineRanks,
  LINES,
  nationLines,
} from "../services/level-analysis.js";
import { competitionLabel, sideOf } from "../services/nations.js";
import SelectPill from "./SelectPill.jsx";
import { Missing, Segments, Skeleton } from "./UI.jsx";
import {
  Analysis,
  Block,
  Chart,
  Face,
  Findings,
  fmt,
  Legend,
  percent,
  scale,
  Scores,
  signed,
  Three,
  ticks,
} from "./analysis-kit.jsx";

const lastName = (name) =>
  String(name || "")
    .split(" ")
    .at(-1);
const day = (value) => Date.parse(value);
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

/** Every nation with its lines, the page's one and its rank in each. */
function readLines(nations, id) {
  const read = nations.map((n) => {
    const lines = nationLines(n.players),
      has = fullLines(lines);
    return { ...n, lines, has, full: has.every(Boolean) };
  });
  return {
    read,
    own: read.find((n) => n.id === id),
    ranks: lineRanks(nations, id),
  };
}

function Lines({ own, rival, read, ranks, nameOf }) {
  const f = useFootballData();
  const { td, lang } = useI18n();
  const all = read.flatMap((n) =>
    n.lines.filter((_, i) => n.has[i]).map((l) => l.score),
  );
  const low = Math.floor(Math.min(...all)) - 1,
    high = Math.ceil(Math.max(...all)) + 1,
    x = scale(low, high, 0, 100);
  const faces = (line) =>
    line.players.map((p) => (
      <Link
        key={p.id}
        prefetch={false}
        href={f.href("/joueurs/", { id: p.id, q: "" })}
        data-tip={`${p.name}\n${fmt(p.score)}`}
        aria-label={`${p.name}, ${fmt(p.score)}`}
      >
        <Face name={p.name} url={p.imageUrl} />
        <b>{fmt(p.score, 0)}</b>
      </Link>
    ));
  return (
    <div className="an-lines">
      {[3, 2, 1, 0].map((i) => {
        const mine = own.lines[i],
          other = rival?.lines[i];
        return (
          <div key={LINES[i][0]} data-line={LINES[i][0]}>
            <header>
              <strong>{td(`analysis.line.${LINES[i][0]}`)}</strong>
              <span>
                {td("analysis.nation.rank", {
                  rank: formatOrdinal(ranks[i].rank, lang),
                  count: ranks[i].count,
                })}
              </span>
            </header>
            <div className="an-axis">
              {read
                .filter(
                  (n) => n.has[i] && n.id !== own.id && n.id !== rival?.id,
                )
                .map((n) => (
                  <b
                    key={n.id}
                    data-mark="soft"
                    style={{ left: `${x(n.lines[i].score)}%` }}
                    data-tip={`${nameOf(n.name)}\n${fmt(n.lines[i].score)}`}
                  />
                ))}
              {other && (
                <b
                  data-mark="b"
                  style={{ left: `${x(other.score)}%` }}
                  data-tip={`${nameOf(rival.name)}\n${fmt(other.score)}`}
                />
              )}
              <b
                data-mark="a"
                style={{ left: `${x(mine.score)}%` }}
                data-tip={`${nameOf(own.name)}\n${fmt(mine.score)}`}
              />
            </div>
            <div className="an-faces">
              <span>
                <output className="an-a">{fmt(mine.score)}</output>
                {faces(mine)}
              </span>
              {other && (
                <span>
                  {faces(other)}
                  <output className="an-b">{fmt(other.score)}</output>
                </span>
              )}
            </div>
          </div>
        );
      })}
      <Legend
        items={[
          ["a", nameOf(own.name)],
          ...(rival ? [["b", nameOf(rival.name)]] : []),
          ["soft", td("analysis.nation.others")],
        ]}
      />
    </div>
  );
}

const SPOTS = [
  [[50, 90]],
  [
    [13, 69],
    [38, 74],
    [62, 74],
    [87, 69],
  ],
  [
    [22, 46],
    [50, 51],
    [78, 46],
  ],
  [
    [18, 20],
    [50, 13],
    [82, 20],
  ],
];
/** Full backs on the sides, a centre forward in the middle. */
function placed(lines) {
  return lines.flatMap((line, i) => {
    let list = [...line.players];
    if (i === 1) {
      const wide = list.filter((p) => p.positionKey === "full_back"),
        inside = list.filter((p) => p.positionKey !== "full_back");
      const left = wide.shift() ?? inside.pop(),
        right = wide.shift() ?? inside.pop();
      list = [left, ...inside, ...wide, right].filter(Boolean);
    }
    if (i === 3 && list.length === 3) {
      const at = list.findIndex((p) => p.positionKey === "centre_forward");
      if (at >= 0) [list[1], list[at]] = [list[at], list[1]];
    }
    return list.map((p, k) => ({ ...p, spot: SPOTS[i][k] }));
  });
}

function Eleven({ side, nation }) {
  const f = useFootballData();
  return (
    <div className="an-eleven" data-side={side}>
      <i />
      <i />
      <i />
      {placed(nation.lines).map((p) => (
        <Link
          key={p.id}
          prefetch={false}
          href={f.href("/joueurs/", { id: p.id, q: "" })}
          style={{ left: `${p.spot[0]}%`, top: `${p.spot[1]}%` }}
          aria-label={`${p.name}, ${fmt(p.score)}`}
        >
          <Face name={p.name} url={p.imageUrl} />
          <b>{lastName(p.name)}</b>
          <small>{fmt(p.score)}</small>
        </Link>
      ))}
    </div>
  );
}

function Race({ nations, own, rival, nameOf }) {
  const { td } = useI18n();
  const drawn = nations.filter((n) => n.history.length > 1);
  const end = Math.max(...drawn.map((n) => day(n.history.at(-1).date))),
    start = day(ELO_START);
  const low = Math.min(...own.history.map((p) => p.elo), 1750) - 15,
    high = Math.max(...drawn.flatMap((n) => n.history.map((p) => p.elo))) + 15;
  const H = 480;
  return (
    <Chart height={H} label={td("analysis.nation.race")}>
      {(w) => {
        const wide = w > 600,
          right = w - (wide ? 92 : 6),
          x = scale(start, end, 38, right),
          y = scale(low, high, H - 24, 8);
        const line = (n) => {
          const list = n.history.filter((p) => p.elo >= low);
          return (
            list
              .map((p, i) =>
                i
                  ? `H${x(day(p.date)).toFixed(1)}V${y(p.elo).toFixed(1)}`
                  : `M${x(day(p.date)).toFixed(1)} ${y(p.elo).toFixed(1)}`,
              )
              .join("") + `H${right}`
          );
        };
        const marked = (n) => n.id === own.id || n.id === rival?.id;
        const labels = drawn
          .map((n) => ({ n, y: y(n.history.at(-1).elo) }))
          .sort((a, b) => a.y - b.y);
        labels.forEach((l, i) => {
          if (i) l.y = Math.max(l.y, labels[i - 1].y + 14);
        });
        const years = [];
        for (let year = 2022; Date.UTC(year, 0, 1) < end; year++)
          years.push(year);
        return (
          <>
            {ticks(low, high, 6).map((v) => (
              <g key={v}>
                <line className="gl" x1="38" x2={right} y1={y(v)} y2={y(v)} />
                <text x="0" y={y(v) + 4}>
                  {fmt(v, 0)}
                </text>
              </g>
            ))}
            {years.map((year) => (
              <text
                key={year}
                x={x(Date.UTC(year, 0, 1))}
                y={H - 5}
                textAnchor="middle"
              >
                {year}
              </text>
            ))}
            {[...drawn]
              .sort(
                (a, b) =>
                  marked(a) - marked(b) ||
                  (a.id === own.id) - (b.id === own.id),
              )
              .map((n) => (
                <path
                  key={n.id}
                  data-nation={n.id}
                  d={line(n)}
                  fill="none"
                  stroke={
                    n.id === own.id
                      ? "var(--an-a)"
                      : n.id === rival?.id
                        ? "var(--an-b)"
                        : "var(--an-soft)"
                  }
                  strokeWidth={
                    n.id === own.id ? 3 : n.id === rival?.id ? 2.25 : 1.25
                  }
                />
              ))}
            {wide &&
              labels
                .filter((l) => l.y < H - 8)
                .map(({ n, y: at }) => (
                  <text
                    key={n.id}
                    data-strong={marked(n) ? "" : undefined}
                    x={right + 8}
                    y={at + 4}
                  >
                    {nameOf(n.name)}
                  </text>
                ))}
          </>
        );
      }}
    </Chart>
  );
}

function Duel({ nation, own, all, nameOf }) {
  const { t, td } = useI18n();
  const { model, loading } = useForecastModel();
  const options = useMemo(
    () => all.filter((n) => n.id !== nation.id),
    [all, nation.id],
  );
  const [chosen, setChosen] = useState(null);
  const [ground, setGround] = useState("neutral");
  const other = options.find((n) => n.id === chosen) || options[0];
  if (!other || (!loading && !model)) return null;
  let body = <Skeleton label={t("ui.loading")} lines={8} />;
  if (model) {
    const goals =
      ground === "away"
        ? rates(model, other.elo, own.elo).reverse()
        : rates(model, own.elo, other.elo, ground === "neutral");
    const odds = outcomeOf(goals, RHO);
    body = (
      <>
        <div className="an-trio">
          {[
            [nameOf(nation.name), odds.home],
            [t("filters.result.draw"), odds.draw],
            [nameOf(other.name), odds.away],
          ].map(([label, share]) => (
            <div key={label}>
              <b>{percent(share)}</b>
              <span className="an-cut">{label}</span>
            </div>
          ))}
        </div>
        <Three chances={odds} bare />
        <Scores goals={goals} rho={RHO} />
        {[
          ["Elo", own.elo, other.elo, 0],
          [td("analysis.day.goals"), goals[0], goals[1], 2],
        ].map(([label, a, b, digits]) => (
          <div
            className="an-row"
            key={label}
            style={{ "--cols": "minmax(0,1fr) 60px 60px" }}
          >
            <span>{label}</span>
            <b>{fmt(a, digits)}</b>
            <b>{fmt(b, digits)}</b>
          </div>
        ))}
        <p className="an-note">{td("analysis.nation.modelNote")}</p>
      </>
    );
  }
  return (
    <Block
      id="nation-duel"
      title={td("analysis.nation.duel", { nation: nameOf(nation.name) })}
      tools={
        <SelectPill
          label={td("analysis.nation.opponent")}
          value={other.id}
          options={options.map((n) => ({ value: n.id, label: nameOf(n.name) }))}
          onChange={setChosen}
        />
      }
    >
      <Segments
        label={td("analysis.venue")}
        value={ground}
        onChange={setGround}
        items={[
          ["home", t("filters.venue.home")],
          ["neutral", td("analysis.nation.neutral")],
          ["away", t("filters.venue.away")],
        ]}
      />
      {body}
    </Block>
  );
}

function Moves({ nation, gains, nameOf }) {
  const { td, locale } = useI18n();
  const labels = [...new Set(gains.map((g) => competitionLabel(g.match)))];
  const [competition, setCompetition] = useState("all");
  const list = gains.filter(
    (g) => competition === "all" || competitionLabel(g.match) === competition,
  );
  const top = Math.max(...gains.map((g) => Math.abs(g.gain)));
  const H = 270;
  return (
    <Block
      id="nation-moves"
      title={td("analysis.nation.moves")}
      tools={
        labels.length > 1 && (
          <SelectPill
            label={td("analysis.nation.competition")}
            value={competition}
            options={[
              { value: "all", label: td("club.stats.all") },
              ...labels.map((label) => ({
                value: label,
                label: localizeNationCompetition(label, td),
              })),
            ]}
            onChange={setCompetition}
          />
        )
      }
    >
      <Chart height={H} label={td("analysis.nation.moves")}>
        {(w) => {
          const step = (w - 34) / list.length,
            bar = Math.min(18, step * 0.72),
            x = (i) => 34 + (i + 0.5) * step,
            y = scale(-top, top, H - 40, 24);
          const biggest = new Set(
            [...list]
              .sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain))
              .slice(0, w < 700 ? 5 : 12),
          );
          const written = [];
          const names = new Map();
          list.forEach((g, i) => {
            if (!biggest.has(g)) return;
            const text = nameOf(sideOf(g.match, nation.id).opponent.name),
              half = text.length * 3.6 + 5,
              up = g.gain >= 0,
              at = clamp(x(i), 34 + half, w - half);
            if (
              written.some(
                (o) => o.up === up && Math.abs(o.at - at) < o.half + half,
              )
            )
              return;
            written.push({ up, at, half });
            // Written past the longest bar it spans, not its own only.
            const far = Math.max(
              ...list
                .filter(
                  (o, j) =>
                    o.gain >= 0 === up && Math.abs(x(j) - at) < half + bar / 2,
                )
                .map((o) => Math.abs(o.gain)),
              Math.abs(g.gain),
            );
            names.set(g, { text, at, y: up ? y(far) - 7 : y(-far) + 15 });
          });
          let year = "",
            last = -99;
          return (
            <>
              {ticks(-top, top, 5)
                .filter(Boolean)
                .map((v) => (
                  <g key={v}>
                    <line className="gl" x1="34" x2={w} y1={y(v)} y2={y(v)} />
                    <text x="0" y={y(v) + 4}>
                      {signed(v, 0)}
                    </text>
                  </g>
                ))}
              <line className="zr" x1="34" x2={w} y1={y(0)} y2={y(0)} />
              {list.map((g, i) => {
                const side = sideOf(g.match, nation.id),
                  now = g.match.date.slice(0, 4),
                  turn = now !== year,
                  write = turn && x(i) - last > 36;
                year = now;
                if (write) last = x(i);
                const name = names.get(g);
                return (
                  <g key={g.match.date + side.opponent.id}>
                    {turn && (
                      <line
                        className="gl"
                        x1={x(i) - step / 2}
                        x2={x(i) - step / 2}
                        y1="16"
                        y2={H - 16}
                      />
                    )}
                    {write && (
                      <text x={x(i) - step / 2 + 2} y={H - 4}>
                        {now}
                      </text>
                    )}
                    <rect
                      x={x(i) - bar / 2}
                      width={bar}
                      y={g.gain >= 0 ? y(g.gain) : y(0)}
                      height={Math.max(1.5, Math.abs(y(g.gain) - y(0)))}
                      rx="2.5"
                      fill={g.gain >= 0 ? "var(--an-plus)" : "var(--an-minus)"}
                    />
                    <rect
                      x={x(i) - step / 2}
                      y="16"
                      width={step}
                      height={H - 34}
                      fill="transparent"
                      data-tip={[
                        `${nameOf(g.match.home.name)} ${g.match.homeScore}–${g.match.awayScore} ${nameOf(g.match.away.name)}`,
                        `${localizeNationCompetition(competitionLabel(g.match), td)} · ${formatDayMonthIso(g.match.date, locale)} ${now}`,
                        `${signed(g.gain)} Elo → ${fmt(g.elo, 0)}`,
                      ].join("\n")}
                    />
                    {name && (
                      <text
                        data-strong=""
                        x={name.at}
                        y={name.y}
                        textAnchor="middle"
                      >
                        {name.text}
                      </text>
                    )}
                  </g>
                );
              })}
            </>
          );
        }}
      </Chart>
    </Block>
  );
}

/** `nation`: up to the season shown; `matches`: all its matches, whatever the season. */
export default function NationAnalysis({ nation, matches, nameOf }) {
  const { t, td, lang } = useI18n();
  const rivals = useNationRivals(nation);
  const [versus, setVersus] = useState(null);
  const [shown, setShown] = useState("own");
  const read = useMemo(
    () => (rivals.nations ? readLines(rivals.nations, nation.id) : null),
    [rivals.nations, nation.id],
  );
  const gains = useMemo(
    () => eloGains(nation.id, nation.elo, matches),
    [nation.id, nation.elo, matches],
  );
  if (!read && rivals.loading)
    return <Skeleton label={t("ui.loading")} lines={10} />;
  const own = read?.own;
  if (!own) return <Missing read={{ value: null, ...rivals }} />;
  const choices = read.read.filter((n) => n.full && n.id !== nation.id);
  const rival = choices.find((n) => n.id === versus) || choices[0] || null;
  const order = own.full
    ? read.ranks.map((r, i) => ({ ...r, i })).sort((a, b) => a.rank - b.rank)
    : [];
  const best = gains.reduce((a, g) => (!a || g.gain > a.gain ? g : a), null),
    worst = gains.reduce((a, g) => (!a || g.gain < a.gain ? g : a), null);
  const line = ({ rank, count, i }, tone) => ({
    value: `${formatOrdinal(rank, lang)} / ${count}`,
    text: td("analysis.nation.findLine", {
      line: td(`analysis.line.${LINES[i][0]}`),
      score: fmt(own.lines[i].score),
    }),
    tone,
    to: "nation-lines",
  });
  const move = (g, key) => ({
    value: signed(g.gain, 0),
    text: td(key, {
      match: `${nameOf(g.match.home.name)} ${g.match.homeScore}–${g.match.awayScore} ${nameOf(g.match.away.name)}`,
      year: g.match.date.slice(0, 4),
    }),
    to: "nation-moves",
  });
  const showing = shown === "rival" && rival ? rival : own;
  return (
    <Analysis data-nation-analysis="">
      <Missing read={rivals} />
      <Findings
        items={[
          order.length && line(order[0], "an-up"),
          order.length && line(order.at(-1), "an-down"),
          best && best.gain > 0 && move(best, "analysis.nation.findBest"),
          worst && worst.gain < 0 && move(worst, "analysis.nation.findWorst"),
        ]}
      />
      {own.full && (
        <div className="an-grid">
          <Block
            id="nation-lines"
            title={td("analysis.nation.lines")}
            tools={
              rival && (
                <SelectPill
                  label={td("analysis.nation.compare")}
                  value={rival.id}
                  options={choices.map((n) => ({
                    value: n.id,
                    label: nameOf(n.name),
                  }))}
                  onChange={setVersus}
                />
              )
            }
          >
            <Lines
              own={own}
              rival={rival}
              read={read.read}
              ranks={read.ranks}
              nameOf={nameOf}
            />
          </Block>
          <Block
            id="nation-eleven"
            title={td("analysis.nation.eleven")}
            tools={
              rival && (
                <Segments
                  label={td("analysis.nation.eleven")}
                  value={shown}
                  onChange={setShown}
                  items={[
                    ["own", nameOf(own.name)],
                    ["rival", nameOf(rival.name)],
                  ]}
                />
              )
            }
          >
            <Eleven nation={showing} side={showing === own ? "a" : "b"} />
          </Block>
        </div>
      )}
      <div className="an-grid">
        {own.history.length > 1 && (
          <Block id="nation-race" title={td("analysis.nation.race")}>
            <Race
              nations={rivals.nations}
              own={own}
              rival={rival}
              nameOf={nameOf}
            />
          </Block>
        )}
        <Duel nation={nation} own={own} all={rivals.all} nameOf={nameOf} />
      </div>
      {gains.length > 2 && (
        <Moves nation={nation} gains={gains} nameOf={nameOf} />
      )}
    </Analysis>
  );
}
