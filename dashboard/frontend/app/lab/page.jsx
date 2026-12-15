"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronRight,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { percentages, reportState } from "../../src/services/forecast-trial.js";

const endpoint = "/api/forecast-trial";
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
    ? ["current", "tacticrl", "lem"]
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
              <strong>{labels[k]}</strong>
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
      : m.live.minute + "′"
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
              ? "TacticRL updates the MatchNet forecast with the match state."
              : "TacticRL starts from MatchNet at kickoff."}{" "}
            LEM probabilities use a Poisson projection of recent shot xG.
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

export default function Lab() {
  const [report, setReport] = useState(null);
  const [status, setStatus] = useState("checking");
  const [tab, setTab] = useState("Matches");
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState("");
  const current = useRef(null);
  async function load(method = "GET", key) {
    if (method === "GET" && current.current) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    if (method === "POST") setStatus("opening");
    if (method === "DELETE") {
      setReport(null);
      setStatus("checking");
    }
    try {
      const res = await fetch(endpoint, {
        method,
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(42000),
        ]),
        cache: "no-store",
        ...(method === "POST"
          ? {
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ key }),
            }
          : {}),
      });
      if (current.current !== controller) return;
      if (
        res.status === 401 ||
        res.status === 403 ||
        (method === "DELETE" && res.ok)
      ) {
        setReport(null);
        setStatus("locked");
        setError(method === "POST" ? "Access key rejected." : "");
        return;
      }
      if (!res.ok) throw Error();
      const data = await res.json();
      if (current.current !== controller) return;
      setNow(Date.now());
      setReport(data);
      setStatus("ready");
      setError("");
    } catch {
      if (current.current !== controller) return;
      setStatus("locked");
      setError(
        method === "DELETE"
          ? "Could not confirm sign-out. Close this browser session."
          : "Could not refresh the trial. Retry shortly.",
      );
    } finally {
      if (current.current === controller) current.current = null;
    }
  }
  useEffect(() => {
    load();
    return () => {
      current.current?.abort();
      current.current = null;
    };
  }, []);
  const active = !!report && !report.closed;
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      setNow(Date.now());
      if (!document.hidden) load();
    };
    const poll = setInterval(refresh, 60000);
    const clock = setInterval(() => setNow(Date.now()), 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active]);
  return (
    <>
      <header className="top">
        <div>
          <a href="/" className="brand">
            <img
              src="/branding/vega/symbol-dark.svg"
              alt=""
              width="24"
              height="27"
            />
            Vega <span>Sport</span>
          </a>
          <div className="private">
            <ShieldCheck size={15} /> Private trial
            {report && (
              <button
                type="button"
                aria-label="Lock trial"
                onClick={() => load("DELETE")}
              >
                <LockKeyhole size={15} />
              </button>
            )}
          </div>
        </div>
      </header>
      {!report ? (
        <main className="access">
          <form
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.querySelector("#access");
              const key = input.value.trim();
              input.value = "";
              load("POST", key);
            }}
          >
            <div className="lock">
              <LockKeyhole size={21} />
            </div>
            <h1>Prediction lab</h1>
            <label htmlFor="access">Access key</label>
            <input
              id="access"
              maxLength={60}
              type="password"
              autoComplete="off"
              required
            />
            <button disabled={status === "opening" || status === "checking"}>
              Open trial
            </button>
            {error && <p role="alert">{error}</p>}
          </form>
        </main>
      ) : (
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
      )}
    </>
  );
}
