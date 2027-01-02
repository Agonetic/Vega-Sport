"use client";
// « Précision »: can the site's percentages be believed? Figures: services/forecast-record.js;
// failure modes: docs/FAILURE_MODES_TOOLS.md § 3.
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { FIVE as LEAGUES } from "../../../../shared/competition-scope.js";
import { useFootballData } from "../../hooks/FootballContext.jsx";
import { formatDayMonthIso } from "../../i18n/details-client.js";
import useToolState from "../../hooks/useToolState.js";
import { useTools } from "../../i18n/tools.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import {
  calibration,
  defiant,
  doubt,
  loss,
  readRecord,
  scores,
  share,
  surprises,
} from "../../services/forecast-record.js";
import { siteFile } from "../../services/again.js";
import { useResource } from "../../services/resources.js";
import { clubLabel } from "../HomeCommon.jsx";
import SelectPill from "../SelectPill.jsx";
import ToolView, { ToolFailed } from "../ToolView.jsx";
import { Empty, Segments, Skeleton } from "../UI.jsx";
import {
  Block,
  Chart,
  Findings,
  GapBar,
  fmt,
  percent,
  scale,
  signed,
  toneOf,
} from "../analysis-kit.jsx";

const SPLIT = "2026-07-01";
const ROUNDS = 5;
const SHAPE = {
  saison: ["all", "last", "now"],
  ligue: ["all", ...LEAGUES.map((l) => l.id)],
};
const useRecord = () =>
  useResource("tool-record", () =>
    siteFile("/data/forecast-record.json").then((file) => ({
      builtAt: file.builtAt,
      list: readRecord(file),
    })),
  );

function Curve({ bands, picked, onPick }) {
  const { tl } = useTools();
  const shown = bands.filter((b) => b.count),
    largest = Math.max(...shown.map((b) => b.count)),
    scales = (w, h) => ({
      x: scale(0, 1, 44, 44 + Math.max(Math.min(w - 44, 340), w - 60)),
      y: scale(0, 1, h - 34, 14),
    });
  return (
    <Chart
      height={260}
      fill
      label={tl("record.curve")}
      className="an-points"
      over={(w, h) => {
        const { x, y } = scales(w, h);
        return shown.map((b) => {
          const label = tl("record.band", {
            said: percent(b.said),
            happened: percent(b.happened),
            count: b.count,
          });
          return (
            <button
              type="button"
              key={b.from}
              className="tool-band"
              data-tone={b.from === picked ? "me" : undefined}
              aria-pressed={b.from === picked}
              aria-label={label}
              data-tip={label}
              style={{ left: x(b.said), top: y(b.happened) }}
              onClick={() => onPick(b.from)}
            />
          );
        });
      }}
    >
      {(w, h) => {
        const { x, y } = scales(w, h);
        return (
          <>
            {[0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => (
              <g key={v}>
                <line className="gl" x1="44" x2={x(1)} y1={y(v)} y2={y(v)} />
                <text x="38" y={y(v) + 4} textAnchor="end">
                  {fmt(100 * v, 0)} %
                </text>
                <text
                  x={x(v)}
                  y={h - 14}
                  textAnchor={v === 1 ? "end" : "middle"}
                >
                  {fmt(100 * v, 0)} %
                </text>
              </g>
            ))}
            <line
              x1={x(0)}
              y1={y(0)}
              x2={x(1)}
              y2={y(1)}
              stroke="var(--muted)"
              strokeDasharray="4 4"
            />
            {shown.map((b) => {
              const off = b.said < b.low || b.said > b.high;
              return (
                <g key={b.from}>
                  <line
                    x1={x(b.said)}
                    x2={x(b.said)}
                    y1={y(b.low)}
                    y2={y(b.high)}
                    stroke={off ? "var(--danger)" : "var(--an-a)"}
                    strokeWidth="3"
                    strokeLinecap="round"
                    opacity=".5"
                  />
                  <circle
                    cx={x(b.said)}
                    cy={y(b.happened)}
                    r={4 + 9 * Math.sqrt(b.count / largest)}
                    fill={off ? "var(--danger)" : "var(--an-a)"}
                    stroke="var(--bg)"
                    strokeWidth="2"
                  />
                </g>
              );
            })}
          </>
        );
      }}
    </Chart>
  );
}

/** Five past matches, their result hidden: the reader's percentages against the model's. */
function Quiz({ list }) {
  const { tl } = useTools();
  const [deal, setDeal] = useState(0),
    [round, setRound] = useState(0),
    [said, setSaid] = useState([45, 28, 27]),
    [done, setDone] = useState([]);
  const hands = useMemo(() => {
    // Another hand at each deal, the same for everyone: no luck in the draw.
    const step = 97 + 2 * deal;
    return Array.from(
      { length: ROUNDS },
      (_, i) => list[(31 + deal * 53 + i * step) % list.length],
    );
  }, [list, deal]);
  const over = round >= ROUNDS,
    match = hands[Math.min(round, ROUNDS - 1)],
    shown = done.length > round,
    total = (key) => done.reduce((t, d) => t + d[key], 0);
  const answer = () => {
    const mine = said.map((p) => p / 100);
    setDone([
      ...done,
      {
        me: loss(mine, match.result),
        model: loss(match.chances, match.result),
      },
    ]);
  };
  const next = () => {
    setRound(round + 1);
    setSaid([45, 28, 27]);
  };
  const names = [clubLabel(match.homeName), null, clubLabel(match.awayName)];
  if (over)
    return (
      <div className="tool-quiz">
        <div className="an-big">
          <b className={total("me") < total("model") ? "an-up" : undefined}>
            {fmt(total("me"), 2)}
          </b>
          <span>
            {tl(
              total("me") < total("model")
                ? "record.quizWon"
                : "record.quizLost",
              {
                model: fmt(total("model"), 2),
              },
            )}
          </span>
        </div>
        <button
          type="button"
          className="tool-go"
          onClick={() => {
            setDeal(deal + 1);
            setRound(0);
            setDone([]);
          }}
        >
          {tl("record.quizAgain")}
        </button>
      </div>
    );
  return (
    <div className="tool-quiz">
      <p className="tool-read">
        <span>
          {round + 1}/{ROUNDS}
        </span>
        <b>
          {names[0]} – {names[2]}
        </b>
        {shown && <b className="an-a">{match.goals.join("–")}</b>}
      </p>
      {said.map((p, i) => (
        <label className="tool-range" key={i}>
          <span>
            {names[i] ?? tl("board.draw")} <b>{p} %</b>
            {shown && (
              <em data-hit={match.result === i || undefined}>
                {tl("record.quizModel", { share: percent(match.chances[i]) })}
              </em>
            )}
          </span>
          <input
            type="range"
            min="0"
            max="100"
            value={p}
            disabled={shown}
            style={{ "--v": `${p}%` }}
            onChange={(e) => setSaid(share(said, i, +e.target.value))}
          />
        </label>
      ))}
      <button type="button" className="tool-go" onClick={shown ? next : answer}>
        {tl(shown ? "record.quizNext" : "record.quizAnswer")}
      </button>
      {done.length > 0 && (
        <p className="an-note">
          {tl("record.quizScore", {
            me: fmt(total("me"), 2),
            model: fmt(total("model"), 2),
          })}
        </p>
      )}
    </div>
  );
}

function RecordTool() {
  const f = useFootballData();
  const { t, lang } = useI18n();
  const { tl } = useTools();
  const read = useRecord();
  const [state, patch] = useToolState(SHAPE),
    { saison: season, ligue: league } = state,
    [picked, setPicked] = useState(null);
  const list = useMemo(
    () =>
      (read.value?.list || []).filter(
        (m) =>
          (season === "all" || m.date > SPLIT === (season === "now")) &&
          (league === "all" || m.league === league),
      ),
    [read.value, season, league],
  );
  const view = useMemo(
    () =>
      list.length
        ? {
            score: scores(list),
            doubt: doubt(list),
            clubs: defiant(list),
            wild: surprises(list, 7),
          }
        : null,
    [list],
  );
  const bands = useMemo(() => calibration(list), [list]);
  if (read.error) return <ToolFailed onRetry={read.retry} />;
  if (!read.value) return <Skeleton label={t("ui.loading")} lines={10} />;
  const controls = (
    <div className="tool-bar">
      <Segments
        label={t("home.seasonLabel")}
        value={season}
        onChange={(saison) => patch({ saison })}
        items={[
          ["all", tl("record.both")],
          ["last", "2025/26"],
          ["now", "2026/27"],
        ]}
      />
      <SelectPill
        label={t("nav.competitions")}
        value={league}
        options={[
          { value: "all", label: tl("record.five") },
          ...LEAGUES.map((l) => ({
            value: l.id,
            label: l.name,
          })),
        ]}
        onChange={(ligue) => patch({ ligue })}
      />
    </div>
  );
  if (!view)
    return (
      <>
        {controls}
        <Empty>{t("ui.noData")}</Empty>
      </>
    );
  const { score, clubs, wild } = view,
    band =
      bands.find((b) => b.from === picked && b.count) ||
      bands.find((b) => b.from >= 0.6 && b.count > 20) ||
      bands.find((b) => b.count),
    beyond = clubs.clubs.filter((c) => Math.abs(c.z) > 2),
    ends = [...clubs.clubs.slice(0, 5), ...clubs.clubs.slice(-5)],
    x = scale(
      -Math.max(...ends.map((c) => Math.abs(c.gap))),
      Math.max(...ends.map((c) => Math.abs(c.gap))),
      0,
      100,
    );
  return (
    <>
      {controls}
      <Findings
        items={[
          {
            value: `${percent(band.said)} → ${percent(band.happened)}`,
            text: tl("record.findBand", { count: band.count }),
            to: "record-curve",
          },
          {
            value: percent(view.doubt, view.doubt < 0.0995 ? 1 : 0),
            text: tl("record.findDoubt"),
            tone: view.doubt < 0.05 ? "an-down" : undefined,
            to: "record-curve",
          },
          {
            value: `${signed(-100 * score.gain, 1)} %`,
            text: tl("record.findGain"),
            tone: "an-up",
            to: "record-quiz",
          },
          {
            value: percent(score.right),
            text: tl("record.findRight", { count: list.length }),
            to: "record-wild",
          },
        ]}
      />
      <div className="an-grid">
        <Block
          id="record-curve"
          title={tl("record.curve")}
          tools={<span className="an-key">{tl("record.axes")}</span>}
        >
          <Curve bands={bands} picked={band.from} onPick={setPicked} />
          <p className="an-card">
            {tl("record.intervals")}{" "}
            {tl(view.doubt < 0.05 ? "record.off" : "record.true")}
          </p>
        </Block>
        <div className="an-side">
          <Block id="record-quiz" title={tl("record.quiz")}>
            <Quiz list={read.value.list} />
            <p className="an-note">{tl("record.quizNote")}</p>
          </Block>
        </div>
      </div>
      <p className="an-note">
        {tl("record.note", {
          date: formatDayMonthIso(read.value.builtAt, lang),
        })}
      </p>
      <div className="an-grid" data-even="true">
        <Block
          id="record-clubs"
          title={tl("record.clubs")}
          tools={
            <span className="an-key">
              {tl("record.beyond", {
                count: beyond.length,
                total: clubs.clubs.length,
                chance: fmt(clubs.expected, 0),
              })}
            </span>
          }
        >
          <div className="an-rows tool-defiant">
            {ends.map((c) => (
              <Link
                className="an-row"
                key={c.id}
                prefetch={false}
                data-faint={Math.abs(c.z) < 2 || undefined}
                href={f.href("/clubs/", { id: c.id, clubView: "analysis" })}
              >
                <strong className="an-cut">{clubLabel(c.name)}</strong>
                <GapBar gap={c.gap} position={x(c.gap)} />
                <output className={toneOf(c.gap)}>{signed(c.gap, 1)}</output>
              </Link>
            ))}
          </div>
          <p className="an-note">{tl("record.clubsNote")}</p>
        </Block>
        <Block id="record-wild" title={tl("record.wild")}>
          <div className="an-rows tool-wild">
            {wild.map((m) => (
              <Link
                className="an-row"
                key={m.id}
                prefetch={false}
                href={f.href("/matchs/", {
                  id: m.id,
                  competition: m.league,
                  sourceSeason: m.date > SPLIT ? "2026/2027" : "2025/2026",
                  view: "analyses",
                })}
              >
                <small>{formatDayMonthIso(m.date, lang)}</small>
                <strong className="an-cut">
                  {clubLabel(m.homeName)} {m.goals.join("–")}{" "}
                  {clubLabel(m.awayName)}
                </strong>
                <output>{percent(m.chances[m.result], 1)}</output>
              </Link>
            ))}
          </div>
        </Block>
      </div>
    </>
  );
}

export default function ForecastRecord() {
  return (
    <ToolView name="record">
      <RecordTool />
    </ToolView>
  );
}
