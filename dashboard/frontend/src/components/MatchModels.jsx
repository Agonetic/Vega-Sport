"use client";
import React, { useEffect, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { scoreGrid } from "../../../shared/inplay.js";
import { isUpcomingForOdds, useMatchOdds } from "../services/forecasts.js";
import { clubLabel } from "./HomeCommon.jsx";
import { lensStyles } from "./match-lens-styles.js";
const keys = ["home", "draw", "away", "over", "both"];
const prob = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const percent = (n) => (prob(n) ? number(100 * n, 1) + " %" : "—");
const delta = (a, b) =>
  prob(a) && prob(b)
    ? (a > b ? "+" : "") + number((a - b) * 100, 1) + " pts"
    : "—";
const time = (iso, locale) =>
  iso && Number.isFinite(Date.parse(iso))
    ? new Date(iso).toLocaleString(locale, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

function reliability(band) {
  const n = band.n,
    p = band.wins / n,
    z = 1.96;
  const scale = 1 + (z * z) / n,
    center = p + (z * z) / (2 * n),
    margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  return (
    percent(p) +
    " (n=" +
    n +
    ", 95 % · " +
    percent(Math.max(0, (center - margin) / scale)) +
    " – " +
    percent(Math.min(1, (center + margin) / scale)) +
    ")"
  );
}
function gridMetrics(grid) {
  if (!grid?.length) return {};
  let over = 0,
    both = 0;
  grid.forEach((row, i) =>
    row.forEach((v, j) => {
      if (i + j > 2) over += v;
      if (i && j) both += v;
    }),
  );
  return { over, both };
}
function deMargin(prices) {
  if (!prices?.every((n) => Number.isFinite(n) && n > 1)) return [];
  const total = prices.reduce((s, n) => s + 1 / n, 0);
  return prices.map((n) => 1 / n / total);
}
function consensus(books, opening) {
  const vectors = (books ?? [])
    .map((b) =>
      deMargin(keys.slice(0, 3).map((k) => (opening ? b.opening : b)?.[k])),
    )
    .filter((p) => p.length);
  return vectors.length
    ? Object.fromEntries(
        keys
          .slice(0, 3)
          .map((k, i) => [
            k,
            vectors.reduce((s, v) => s + v[i], 0) / vectors.length,
          ]),
      )
    : null;
}
export function useLocalMarket(id) {
  const [values, set] = useState(null);
  useEffect(() => {
    if (
      process.env.NEXT_PUBLIC_MATCH_EVENT_PREVIEW !== "1" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    )
      return;
    const c = new AbortController();
    fetch("/api/local-review?match=" + encodeURIComponent(id), {
      signal: c.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!c.signal.aborted) set({ id, data });
      })
      .catch(() => {});
    return () => c.abort();
  }, [id]);
  return values?.id === id ? values.data : null;
}
export function ModelPanel({ match, past, answer, canReplay }) {
  const { td, t, locale } = useI18n();
  const local = useLocalMarket(match.id);
  const odds = useMatchOdds(match.id, isUpcomingForOdds(match));
  useEffect(() => {
    if (!past && answer && location.hash === "#vega-market")
      document
        .getElementById("vega-market")
        ?.scrollIntoView({ block: "center" });
  }, [past, answer]);
  const [inputs, setInputs] = useState({});
  const [which, pick] = useState("latest");
  const [withXI, toggle] = useState(true);
  const [manual, edit] = useState(false);
  const base = answer?.forecast ?? past?.points?.[0];
  const xi = answer?.lineups?.forecast;
  const forecast = (withXI && xi) || base;
  const grid =
    forecast?.grid ??
    (past?.rates?.home > 0 && past.rates.away > 0
      ? scoreGrid(past.rates.home, past.rates.away, past.rho ?? 0)
      : null);
  const vega = { ...forecast, ...gridMetrics(grid) };
  const open = consensus(odds?.bookmakers, true) ?? local?.opening;
  const close = local?.closing;
  const latest =
    odds?.market ?? consensus(odds?.bookmakers, false) ?? local?.latest;
  const stage =
    which === "latest" && !latest
      ? close
        ? "close"
        : open
          ? "opening"
          : "latest"
      : which;
  const observed =
    stage === "opening" ? open : stage === "close" ? close : latest;
  const labels = [
    clubLabel(match.home.name),
    t("filters.result.draw"),
    clubLabel(match.away.name),
    td("match.vx.over"),
    td("match.vx.both"),
  ];
  const custom = {};
  for (const set of [
    ["home", "draw", "away"],
    ["over", "under"],
    ["both", "notBoth"],
  ]) {
    const values = deMargin(
      set.map((k) => Number((inputs[k] ?? "").replace(",", "."))),
    );
    values.forEach((n, i) => (custom[set[i]] = n));
  }
  const market = manual ? custom : observed;
  const sample = local?.models;
  const band =
    local?.bands?.[Math.min(9, Math.floor(sample?.current?.[0] * 10))];
  function rewind() {
    const url = new URL(location.href);
    url.searchParams.set("rewind", "1");
    url.hash = "";
    window.history.pushState(null, "", url);
    window.scrollTo(0, 0);
  }
  const stamp = odds?.bookmakers
    ?.map((b) => b.readAt)
    .filter(Boolean)
    .sort()
    .at(-1);
  if (!forecast && !odds && !sample && !canReplay) return null;
  return (
    <section className="vx-models" id="vega-market">
      <style href="vega-match-lens" precedence="match-summary">
        {lensStyles}
      </style>
      <div className="vx-tools">
        <h2>{td("match.vx.market")}</h2>
        <div className="vx-modes">
          {[
            [open, "opening"],
            [latest, "latest"],
            [close, "close"],
          ].map(
            ([value, k]) =>
              value && (
                <button
                  type="button"
                  key={k}
                  aria-pressed={!manual && k === stage}
                  onClick={() => {
                    pick(k);
                    edit(false);
                  }}
                >
                  {td(`match.vx.${k}`)}
                </button>
              ),
          )}
          <button
            type="button"
            data-prices=""
            aria-pressed={manual}
            onClick={() => edit(!manual)}
          >
            {td("match.vx.manual")}
          </button>
        </div>
        {canReplay && (
          <button
            type="button"
            className="vx-rewind"
            data-rewind=""
            onClick={rewind}
          >
            ▷　{td("match.vx.rewind")}
          </button>
        )}
      </div>
      {manual && (
        <div className="vx-inputs">
          {["home", "draw", "away", "over", "under", "both", "notBoth"].map(
            (k) => (
              <label key={k}>
                {labels[keys.indexOf(k)] ?? td(`match.vx.${k}`)}
                <input
                  inputMode="decimal"
                  value={inputs[k] ?? ""}
                  onChange={(e) =>
                    setInputs({ ...inputs, [k]: e.target.value })
                  }
                  placeholder="—"
                />
              </label>
            ),
          )}
        </div>
      )}
      <div className="vx-columns">
        <section>
          <table className="vx-table">
            <thead>
              <tr>
                <th>{td("match.vx.outcome")}</th>
                <th>Agonetic</th>
                <th>{td("match.vx.fair")}</th>
                <th>{td(manual ? "match.vx.manual" : "match.vx.net")}</th>
                <th>Δ</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k, i) => (
                <tr key={k}>
                  <td>{labels[i]}</td>
                  <td>{percent(vega[k])}</td>
                  <td>{vega[k] > 0 ? number(1 / vega[k], 2) : "—"}</td>
                  <td>{percent(market?.[k])}</td>
                  <td>{delta(vega[k], market?.[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {xi && (
            <div className="vx-modes">
              {[true, false].map((flag) => (
                <button
                  type="button"
                  key={String(flag)}
                  aria-pressed={withXI === flag}
                  onClick={() => toggle(flag)}
                >
                  {td(
                    flag
                      ? "match.preview.withLineups"
                      : "match.preview.withoutLineups",
                  )}
                </button>
              ))}
            </div>
          )}
          <div className="vx-key">
            {manual
              ? td("match.vx.deMargin")
              : observed
                ? td("match.vx.net") +
                  " · " +
                  time(
                    observed?.at ?? (stage === "opening" ? null : stamp),
                    locale,
                  )
                : td("match.vx.noOdds")}
          </div>
          {canReplay && (
            <div className="vx-key">
              {td("match.vx.recalc")} · {past?.model?.version} ·{" "}
              {time(past?.model?.fittedAt, locale)}
            </div>
          )}
        </section>
        {(past || sample || open || latest || close || xi) && (
          <section>
            <table className="vx-table">
              <thead>
                <tr>
                  <th>{td("match.vx.trend")}</th>
                  <th>1</th>
                  <th>{td("match.oddsDrawShort")}</th>
                  <th>2</th>
                </tr>
              </thead>
              <tbody>
                {[
                  [open, "opening"],
                  [latest, "latest"],
                  [close, "close"],
                ]
                  .filter(([obj]) => obj)
                  .map(([obj, k]) => (
                    <tr key={k}>
                      <td>{td(`match.vx.${k}`)}</td>
                      {keys.slice(0, 3).map((name) => (
                        <td key={name}>{percent(obj?.[name])}</td>
                      ))}
                    </tr>
                  ))}
                {past &&
                  !sample &&
                  past.points
                    ?.filter((p) => p.minute % 15 === 0 && p.minute <= 90)
                    .map((p) => (
                      <tr key={p.minute}>
                        <td>
                          {p.minute}′　{p.score?.join("–")}
                        </td>
                        {keys.slice(0, 3).map((name) => (
                          <td key={name}>{percent(p[name])}</td>
                        ))}
                      </tr>
                    ))}
                {xi && (
                  <tr>
                    <td>Δ XI</td>
                    {keys.slice(0, 3).map((k) => (
                      <td key={k}>{delta(xi[k], base?.[k])}</td>
                    ))}
                  </tr>
                )}
                {sample &&
                  Object.entries(sample).map(([k, p]) => (
                    <tr key={k} data-models={k}>
                      <td>
                        {
                          {
                            current: "Agonetic",
                            lem: "Agonetic LEM",
                            matchnet: "MatchNet",
                          }[k]
                        }
                      </td>
                      {p.map((v, i) => (
                        <td key={i}>{percent(v)}</td>
                      ))}
                    </tr>
                  ))}
                {sample && Object.keys(sample).length > 1 && (
                  <tr>
                    <td>{td("match.vx.spread")}</td>
                    {[0, 1, 2].map((i) => {
                      const ps = Object.values(sample).map((p) => p[i]);
                      return (
                        <td key={i}>
                          {number(100 * (Math.max(...ps) - Math.min(...ps)), 1)}{" "}
                          pts
                        </td>
                      );
                    })}
                  </tr>
                )}
              </tbody>
            </table>
            {sample && (
              <div className="vx-key">
                {td("match.vx.snapshot")} · {time(local.at, locale)}
              </div>
            )}
            {band?.n >= 30 && (
              <div className="vx-key">
                {td("match.vx.reliability")} · {reliability(band)}
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  );
}
