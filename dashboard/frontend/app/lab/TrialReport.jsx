"use client";
import { useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { percentages, reportState } from "../../src/services/forecast-trial.js";

const time = (x, options = { hour: "2-digit", minute: "2-digit" }) =>
  new Date(x).toLocaleString("en-GB", { timeZone: "Europe/Paris", ...options });
const day = (x) =>
  time(x, { weekday: "short", day: "numeric", month: "short" });
const decimal = (x) => (Number.isFinite(x) ? x.toFixed(3) : "—");
const labels = {
  current: "Current",
  matchnet: "MatchNet",
  lem: "LEM · xG",
  tacticrl: "TacticRL",
};
const stages = { pre: "Pre-match", 25: "25′", ht: "Half-time", 70: "70′" };
function score(m, s) {
  if (s === "live") return m.live.score.join(" – ");
  if (s === "finished") return m.score.join(" – ");
  if (s === "excluded") return "Excluded";
  if (s === "waiting") return "Pending";
  return time(m.kickoff);
}

function Lines({ pair, live = false }) {
  const models = live
    ? ["current", "matchnet", "tacticrl", "lem"]
    : ["current", "matchnet", "lem"];
  return (
    <div className="lines">
      <div className="labels">
        <span>Model</span>
        <span>Home</span>
        <span>Draw</span>
        <span>Away</span>
      </div>
      {models.map((k) => {
        const p = percentages(pair[k]);
        return (
          <div className="line" key={k}>
            <div className="labels">
              <strong>
                {k === "current" && pair.extended ? "Current*" : labels[k]}
              </strong>
              {[0, 1, 2].map((i) => (
                <b key={i}>{p ? p[i].toFixed(1) + "%" : "—"}</b>
              ))}
            </div>
            {p && (
              <div className="bar" aria-hidden="true">
                {p.map((v, i) => (
                  <i key={i} style={{ width: v + "%" }} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
function Detail({ m, now }) {
  const s = reportState(m, now);
  const live = s === "live";
  const finished = s === "finished";
  const when = live
    ? m.live.phase === "half_time"
      ? "Half-time"
      : m.live.minute + (m.live.added ? "+" + m.live.added : "") + "′"
    : finished
      ? "Full time"
      : "Kickoff · Paris";
  return (
    <article className="panel detail" data-detail="">
      <header className="fixtureTitle">
        <span>{m.league}</span>
        <a
          href={"/matchs?id=" + encodeURIComponent(m.id)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Match centre <ArrowUpRight size={14} />
        </a>
      </header>
      <div className="score">
        <strong>{m.home}</strong>
        <div>
          <small>{day(m.kickoff)}</small>
          <b className={live ? "green" : ""}>{score(m, s)}</b>
          <small>
            {s === "waiting"
              ? "Awaiting update"
              : s === "excluded"
                ? "Outside sample"
                : when}
          </small>
        </div>
        <strong>{m.away}</strong>
      </div>
      {live && (
        <section>
          <div className="section">
            <h2>
              <i className="dot" /> In play
            </h2>
            <small>{time(m.live.fresh)} CET</small>
          </div>
          <Lines pair={m.live} live />
          {m.live.extended && (
            <p className="note">
              * After 90+7, the trial extends the match clock while play
              continues. These updates do not count toward the results.
            </p>
          )}
        </section>
      )}
      {s === "waiting" && (
        <p role="status" className="note">
          Waiting for a fresh score or a confirmed result.
        </p>
      )}
      {m.pre ? (
        <section>
          <div className="section">
            <h2>Pre-match</h2>
            <small>
              {day(m.pre.at)} · {time(m.pre.at)} CET
            </small>
          </div>
          <Lines pair={m.pre} />
          {m.pre.lem_rates && (
            <div className="rates">
              <span>LEM projected xG</span>
              <b>
                {m.pre.lem_rates[0].toFixed(2)} <em>–</em>{" "}
                {m.pre.lem_rates[1].toFixed(2)}
              </b>
            </div>
          )}
          <p className="note">
            {live
              ? "Live MatchNet and LEM use the score, clock and red cards to update their pre-match goal estimates. TacticRL starts from the full MatchNet score distribution."
              : "TacticRL starts from MatchNet at kickoff. LEM probabilities use a Poisson projection of recent shot xG."}
          </p>
        </section>
      ) : (
        <p className="note">No eligible pre-match pair.</p>
      )}
    </article>
  );
}

function Matches({ report, now }) {
  const [id, setId] = useState(null);
  const [league, setLeague] = useState("");
  const all = report.matches;
  const games = all.filter((m) => !league || m.league === league);
  const selected =
    games.find((m) => m.id === id) ||
    games.find((m) => reportState(m, now) === "live") ||
    games.find((m) => reportState(m, now) === "prematch") ||
    games[0];
  return (
    <div className="body">
      <aside className="panel">
        <div className="filter">
          <strong>{games.length} matches</strong>
          <select
            aria-label="Competition"
            value={league}
            onChange={(e) => {
              setLeague(e.target.value);
              setId(null);
            }}
          >
            <option value="">All competitions</option>
            {[...new Set(all.map((m) => m.league))].map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </div>
        <div className="scroll">
          {games.map((m, i) => {
            const s = reportState(m, now);
            return (
              <div key={m.id}>
                {(!i || day(m.kickoff) !== day(games[i - 1].kickoff)) && (
                  <div className="day">{day(m.kickoff)}</div>
                )}
                <button
                  type="button"
                  className="game"
                  data-fixture={m.id}
                  aria-pressed={selected.id === m.id}
                  onClick={() => {
                    setId(m.id);
                    if (window.matchMedia("(max-width:740px)").matches) {
                      requestAnimationFrame(() =>
                        document
                          .querySelector("[data-detail]")
                          ?.scrollIntoView({ block: "start" }),
                      );
                    }
                  }}
                >
                  <span className={s === "live" ? "green" : ""}>
                    {score(m, s)}
                  </span>
                  <span>
                    {m.home}
                    <br />
                    {m.away}
                  </span>
                  <ChevronRight size={15} />
                </button>
              </div>
            );
          })}
        </div>
      </aside>
      {selected ? (
        <Detail key={selected.id} m={selected} now={now} />
      ) : (
        <p>No covered matches in this selection.</p>
      )}
    </div>
  );
}

function Results({ report }) {
  const [stage, setStage] = useState("pre");
  const results = report.results.filter((r) => r.stage === stage);
  return (
    <article className="panel results">
      <div className="section">
        <h2>Paired results</h2>
        <small>16–22 Dec 2026</small>
      </div>
      <div className="stages">
        {["pre", "25", "ht", "70"].map((k) => (
          <button
            type="button"
            key={k}
            aria-pressed={stage === k}
            onClick={() => setStage(k)}
          >
            {stages[k]}
          </button>
        ))}
      </div>
      <div className="metricHead">
        <span>Model</span>
        <span>Log loss</span>
        <span>Brier</span>
        <span>Accuracy</span>
      </div>
      {results.map((r) => (
        <section key={r.model} className="pair">
          <div className="section">
            <h3>{labels[r.model]} vs current</h3>
            <small>
              {r.n} scored · {r.captured} captured
            </small>
          </div>
          {["current", "candidate", "delta"].map((k) => (
            <div key={k} className="metric">
              <strong>
                {k === "current"
                  ? "Current"
                  : k === "candidate"
                    ? labels[r.model]
                    : "Difference"}
              </strong>
              {["log", "brier", "accuracy"].map((metric) => {
                const v = r[k]?.[metric];
                const diff = k === "delta" && Number.isFinite(v);
                return (
                  <span
                    key={metric}
                    className={
                      diff && (metric === "accuracy" ? v > 0 : v < 0)
                        ? "green"
                        : ""
                    }
                  >
                    {diff && v > 0 ? "+" : ""}
                    {metric === "accuracy"
                      ? Number.isFinite(v)
                        ? (100 * v).toFixed(1) + (diff ? " pp" : "%")
                        : "—"
                      : decimal(v)}
                  </span>
                );
              })}
            </div>
          ))}
          {r.interval && (
            <p className="note">
              95% paired intervals · Log loss{" "}
              {r.interval.log.map(decimal).join(" to ")} · Brier{" "}
              {r.interval.brier.map(decimal).join(" to ")}
            </p>
          )}
        </section>
      ))}
      <p className="note">
        {results.every((r) => !r.n)
          ? "Scores appear after confirmed results. "
          : ""}
        Lower log loss and Brier scores are better. Each pair uses the same
        matches at the same stage.{" "}
        {stage === "pre"
          ? "TacticRL shares the pre-match forecast."
          : "Live samples use the first aligned reading at each checkpoint."}
      </p>
    </article>
  );
}

export default function TrialReport({ report, now, error, load }) {
  const [tab, setTab] = useState("Matches");
  return (
    <>
      <header className="top">
        <div>
          <a href="/" className="brand">
            <img
              src="/branding/agonetic/symbol-dark.svg"
              alt=""
              width="32"
              height="32"
            />
            Agonetic <span>Sport</span>
          </a>
          <div className="private">
            <ShieldCheck size={15} /> Private trial
            <button
              type="button"
              aria-label="Lock trial"
              onClick={() => load("DELETE")}
            >
              <LockKeyhole size={15} />
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="intro">
          <div>
            <h1>Prediction lab</h1>
            <p>16–22 December 2026 · Paris time</p>
          </div>
          <div className="sync">
            <span>
              {report.closed ? "Closed" : "Updated"} {day(report.observed)} ·{" "}
              {time(report.observed)}
            </span>
            <button aria-label="Refresh" onClick={() => load()}>
              <RefreshCw size={15} />
            </button>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <nav>
          {["Matches", "Results"].map((x) => (
            <button
              type="button"
              key={x}
              aria-pressed={tab === x}
              onClick={() => setTab(x)}
            >
              {x}
            </button>
          ))}
          <small>
            {report.matches.filter((r) => r.score && !r.excluded).length} /{" "}
            {report.matches.length} finished
          </small>
        </nav>
        {tab === "Matches" ? (
          <Matches report={report} now={now} />
        ) : (
          <Results report={report} />
        )}
      </main>

      <style jsx global>{`
        :root {
          --ink: #131c2c;
          --muted: #58667b;
          --rule: #e1e6ee;
          --blue: #245ad1;
          --teal: #017f72;
        }
        body {
          margin: 0;
          background: #f4f6fa;
          color: var(--ink);
          font:
            500 14px/1.45 "STATARENA Inter",
            Arial,
            sans-serif;
          font-variant-numeric: tabular-nums;
        }
        a,
        button,
        select {
          cursor: pointer;
          color: inherit;
        }
        a {
          text-decoration: none;
        }
        button,
        select,
        input {
          font: inherit;
          background: none;
          border: 0;
          padding: 0;
        }
        button:disabled {
          opacity: 0.55;
          cursor: progress;
        }
        :focus-visible {
          outline: 2px solid #5486ff;
          outline-offset: -2px;
        }
        h1,
        h2,
        h3,
        p {
          margin: 0;
        }
        h1 {
          font-size: 30px;
          letter-spacing: -0.045em;
          font-weight: 690;
        }
        h2 {
          font-size: 18px;
          letter-spacing: -0.025em;
        }
        h3 {
          font-size: 15px;
        }
        small,
        .sync,
        .intro p,
        .note {
          font-size: 13px;
          color: var(--muted);
        }
        .top {
          background: #0b111c;
          color: white;
        }
        main,
        .top > div {
          width: min(1112px, 94%);
          margin: auto;
        }
        .top > div,
        .intro,
        nav,
        .filter,
        .section,
        .rates,
        .fixtureTitle,
        .private,
        .brand,
        .sync,
        .fixtureTitle a,
        .stages {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .top > div {
          height: 61px;
        }
        .brand {
          font-size: 19px;
          letter-spacing: -0.05em;
          gap: 4px;
          font-weight: 730;
        }
        .brand img {
          margin-right: 6px;
        }
        .brand span {
          font-weight: 490;
        }
        .private {
          font-size: 13px;
          gap: 7px;
          color: #dfe7f3;
        }
        .private button,
        .sync button {
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          border: 1px solid #ffffff47;
          border-radius: 9px;
          margin-left: 10px;
        }
        .private button:hover {
          background: #ffffff1a;
        }
        .intro {
          margin: 30px 0 15px;
        }
        .sync {
          gap: 0;
        }
        .sync button {
          background: white;
          border-color: var(--rule);
        }
        nav {
          justify-content: flex-start;
          gap: 26px;
          margin: 0 0 20px;
          border-bottom: 1px solid #d6deea;
        }
        nav small {
          margin-left: auto;
        }
        nav button {
          padding: 13px 0;
          color: var(--muted);
          font-weight: 650;
          border-bottom: 3px solid transparent;
        }
        nav [aria-pressed="true"] {
          color: var(--blue);
          border-color: currentColor;
        }
        .body {
          display: grid;
          grid-template-columns: minmax(295px, 31%) minmax(0, 1fr);
          gap: 20px;
          align-items: start;
        }
        .panel {
          background: white;
          border: 1px solid var(--rule);
          border-radius: 16px;
          box-shadow: 0 2px 6px #101f3506;
          overflow: hidden;
        }
        main {
          padding-bottom: 36px;
        }
        .filter {
          padding: 15px 16px;
        }
        .filter select {
          max-width: 60%;
          font-size: 13px;
          background: #f5f7fb;
          padding: 8px;
          border-radius: 8px;
        }
        .scroll {
          overflow: auto;
          max-height: clamp(430px, 60vh, 650px);
          scrollbar-width: thin;
        }
        .day,
        .metricHead,
        .lines > .labels {
          font-size: 12px;
          font-weight: 600;
          color: var(--muted);
        }
        .day {
          padding: 7px 17px;
          background: #f4f6fa;
          position: sticky;
          top: 0;
        }
        .game {
          display: grid;
          grid-template-columns: 65px 1fr 16px;
          text-align: left;
          align-items: center;
          width: 100%;
          padding: 13px 17px;
          border-bottom: 1px solid #eef0f4;
          line-height: 1.55;
          font-weight: 610;
        }
        .game span:first-child,
        .game svg {
          color: var(--muted);
          font-size: 12px;
        }
        .game:hover,
        .sync button:hover,
        .stages button:hover {
          background: #f2f6ff;
        }
        .game[aria-pressed="true"] {
          background: #eaf1ff;
          box-shadow: inset 3px 0 var(--blue);
          color: #1444a5;
        }
        .detail {
          scroll-margin: 12px;
        }
        .fixtureTitle {
          padding: 19px 25px 0;
          color: var(--muted);
          font-size: 13px;
        }
        .fixtureTitle a {
          gap: 3px;
          color: var(--blue);
        }
        .fixtureTitle a:hover {
          text-decoration: underline;
        }
        .score {
          display: grid;
          grid-template-columns: 1fr 116px 1fr;
          align-items: center;
          text-align: center;
          padding: 24px 20px 29px;
          background: linear-gradient(white, #f7f9fd);
          overflow-wrap: anywhere;
        }
        .score strong {
          font-size: 22px;
          letter-spacing: -0.035em;
          font-weight: 660;
        }
        .score b,
        .score small {
          display: block;
        }
        .score b {
          font-size: 25px;
          letter-spacing: -0.04em;
        }
        .green {
          color: var(--teal) !important;
        }
        .dot {
          display: inline-block;
          width: 8px;
          height: 8px;
          vertical-align: middle;
          border-radius: 50%;
          background: var(--teal);
        }
        .detail section,
        .results {
          padding: 23px 26px;
        }
        .detail section {
          border-top: 1px solid var(--rule);
        }
        .lines,
        .pair {
          margin-top: 19px;
        }
        .labels,
        .metricHead,
        .metric {
          display: grid;
          grid-template-columns: 1.25fr repeat(3, 1fr);
          text-align: right;
          align-items: baseline;
        }
        .labels > :first-child,
        .metricHead > :first-child,
        .metric strong {
          text-align: left;
        }
        .lines > .labels > span:not(:first-child):before {
          content: "";
          display: inline-block;
          width: 8px;
          height: 8px;
          border-radius: 50%;
          margin-right: 5px;
        }
        .bar i:first-child,
        .lines > .labels > span:nth-child(2):before {
          background: var(--blue);
        }
        .bar i:nth-child(2),
        .lines > .labels > span:nth-child(3):before {
          background: #a5afc0;
        }
        .bar i:last-child,
        .lines > .labels > span:nth-child(4):before {
          background: var(--teal);
        }
        .line {
          margin: 15px 0 21px;
        }
        .line b,
        .line strong {
          font-weight: 650;
          font-size: 15px;
        }
        .bar {
          margin-top: 7px;
          height: 11px;
          display: flex;
          overflow: hidden;
          border-radius: 5px;
          gap: 2px;
        }
        .rates {
          background: #f4f7fb;
          padding: 12px 14px;
          border-radius: 8px;
          font-size: 13px;
        }
        .rates em {
          color: var(--muted);
          margin: 0 9px;
          font-style: normal;
        }
        .note {
          margin-top: 16px;
          line-height: 1.6;
        }
        .detail > .note {
          margin: 16px 26px;
        }
        .stages {
          justify-content: flex-start;
          gap: 4px;
          margin: 18px 0 24px;
        }
        .stages button {
          padding: 9px 16px;
          border-radius: 9px;
        }
        .stages [aria-pressed="true"] {
          background: var(--ink);
          color: white;
        }
        .pair {
          border-top: 1px solid var(--rule);
          padding: 17px 0 7px;
          margin-top: 12px;
        }
        .metric {
          padding: 8px 0;
        }
        .pair .section {
          margin-bottom: 9px;
        }
        .metric:last-of-type {
          background: #f4f7fb;
        }
        @media (max-width: 850px) {
          .body {
            gap: 12px;
          }
          .score strong {
            font-size: 18px;
          }
          .detail section,
          .results {
            padding: 17px;
          }
        }
        @media (max-width: 740px) {
          .body {
            grid-template-columns: minmax(0, 1fr);
          }
          .detail {
            grid-row: 1;
          }
          .top > div {
            height: 54px;
          }
          .intro {
            margin: 20px 0 8px;
            align-items: start;
            gap: 4px;
            position: relative;
            flex-direction: column;
          }
          .sync button {
            position: absolute;
            right: 0;
            top: 6px;
          }
          .intro p,
          small,
          .note,
          .sync,
          .private,
          .fixtureTitle,
          .rates {
            font-size: 12px;
          }
          .brand {
            font-size: 17px;
          }
          .private button {
            margin-left: 1px;
          }
          nav {
            gap: 15px;
            margin-bottom: 12px;
          }
          h1 {
            font-size: 25px;
          }
          h2 {
            font-size: 16px;
          }
          .fixtureTitle {
            padding: 15px 14px 0;
          }
          .score {
            padding: 19px 10px;
            grid-template-columns: 1fr 92px 1fr;
          }
          .score b {
            font-size: 20px;
          }
          .score strong {
            font-size: 16px;
          }
          .score small {
            font-size: 11px;
          }
          .line b,
          .line strong,
          .metric,
          .stages,
          h3 {
            font-size: 13px;
          }
          .line {
            margin: 11px 0 15px;
          }
          .detail section,
          .results {
            padding: 15px;
          }
          .stages button {
            padding: 9px;
          }
          .stages {
            justify-content: space-between;
          }
          .section {
            gap: 4px;
          }
          .section small {
            text-align: right;
          }
          .metricHead,
          .lines > .labels {
            font-size: 11px;
          }
          .game {
            grid-template-columns: 74px 1fr 16px;
          }
        }
        @media (max-width: 359px) {
          .detail section,
          .results {
            padding: 12px;
          }
          .stages button {
            padding: 8px 5px;
          }
          .score strong {
            font-size: 14px;
          }
          .metric,
          .line b,
          .line strong,
          .private,
          .stages,
          .pair small {
            font-size: 11px;
          }
          .brand {
            font-size: 15px;
          }
        }
      `}</style>
    </>
  );
}
