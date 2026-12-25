"use client";
// « S'il signe là »: a player at each club of the five big leagues, on a map, then the poster of one transfer.
// Figures: backend/vega/signing.py and backend/api/src/routes/signing.mjs; failure modes:
// docs/FAILURE_MODES_SIGNING.md. Without the plan, the player the API chooses is open to all.
import React, { useEffect, useMemo, useState } from "react";
import { useAccess } from "../../hooks/useAccess.js";
import useBoxWidth from "../../hooks/useBoxWidth.js";
import useCrestColours from "../../hooks/useCrestColours.js";
import useToolState from "../../hooks/useToolState.js";
import "../../i18n/details-client.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { useTools } from "../../i18n/tools.js";
import { again } from "../../services/again.js";
import { clubLabel } from "../../services/club-names.js";
import { json, useResource } from "../../services/resources.js";
import { readState } from "../../services/tool-state.js";
import { chanceAt, spread, stack } from "../../services/transfer.js";
import { PlayerPicker } from "../ClubPicker.jsx";
import { PlansLink, LockMark } from "../PlanGate.jsx";
import SelectPill from "../SelectPill.jsx";
import ToolView, { ToolFailed } from "../ToolView.jsx";
import { Empty, Media, Segments, Skeleton } from "../UI.jsx";
import { Crest, fmt, scale, ticks } from "../analysis-kit.jsx";

const TOP = 80;
const SHAPE = { joueur: "", club: "", prix: [-1, -1, TOP], vue: "" };
const digits = (v) => (v < 1 ? 2 : v < 10 ? 1 : 0);
// A name inside a sentence: German keeps the capital of its nouns.
const inside = (text, lang) => (lang === "de" ? text : text.toLowerCase());
const Portrait = ({ player }) => (
  <Media
    kind="player"
    className="face"
    name={player.name}
    url={player.imageUrl}
  />
);

/** The clubs of an answer, named as the site names them. */
function named(body) {
  const { player, clubs = [], near = [], past = [] } = body;
  for (const team of [
    ...(player ? [player.team] : []),
    ...clubs,
    ...[...near, ...past].flatMap((p) => [p.from, p.to]),
  ])
    team.name = clubLabel(team.name);
  return body;
}

/** One read of the API: the player's own with the plan, else the open example. */
function useSigning(open, player, club) {
  const address =
    open && player
      ? `signing?player=${player}${club && `&club=${club}`}`
      : `signing-example${club && `?club=${club}`}`;
  return useResource(
    `transfer:${address}`,
    () => again(() => json(`/api/forecasts/${address}`)).then(named),
    open !== null && club !== null,
  );
}

/** The hundred seasons, one point each, by share of the minutes played; under them, the nearest past transfers. */
function Seasons({ shares, chance, near }) {
  const { tl } = useTools();
  const [box, width] = useBoxWidth(near ? 900 : 300);
  const small = width < 560,
    bins = near && !small ? 40 : 24,
    step = width / bins,
    r = Math.min(near ? 12 : 5, step / 2 - 1),
    head = near ? 54 : 0,
    rows = Math.max(near ? 5 : 7, ...stack(shares, bins).map(([, y]) => y + 1)),
    base = head + rows * (2 * r + 2) + 8,
    below = near && !small ? near : [],
    height = base + (below.length ? 96 : 26),
    middle = width / 2;
  const x = (share) => (share / 100) * width;
  return (
    <div className="tr-seasons" ref={box}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`${chance} % ${tl("transfer.chance")}`}
      >
        {near && (
          <>
            <text data-n="" x={middle - 16} y="24" textAnchor="end">
              {100 - chance}
            </text>
            <text x={middle - 16} y="42" textAnchor="end">
              {tl("transfer.bench")}
            </text>
            <text data-n="on" x={middle + 16} y="24">
              {chance}
            </text>
            <text x={middle + 16} y="42">
              {tl("transfer.starter")}
            </text>
          </>
        )}
        <path d={`M${middle} 4V${base}`} strokeDasharray="2 5" />
        <path d={`M0 ${base}H${width}`} />
        {[0, 25, 50, 75, 100].map((v) => (
          <text
            key={v}
            x={x(v)}
            y={base + 17}
            textAnchor={v ? (v < 100 ? "middle" : "end") : "start"}
          >
            {v} %
          </text>
        ))}
        {below.map((n, i) => {
          const to = ((i + 0.5) * width) / below.length;
          return (
            <g key={n.player.id}>
              <path
                d={`M${x(n.share)} ${base + 34}C${x(n.share)} ${base + 70} ${to} ${base + 52} ${to} ${height}`}
              />
              <circle
                cx={x(n.share)}
                cy={base + 34}
                r="5"
                data-on={n.share > 50}
              />
            </g>
          );
        })}
        {stack(shares, bins).map(([bin, up], i) => (
          <circle
            key={i}
            r={r}
            data-on={shares[i] > 50}
            style={{
              transform: `translate(${(bin + 0.5) * step}px,${base - r - 3 - up * (2 * r + 2)}px)`,
            }}
          />
        ))}
      </svg>
    </div>
  );
}

/** What he does today and would do there, stat by stat, with where it falls eight times out of ten. */
function Stats({ data, club, keys = data.stats }) {
  const { tl } = useTools();
  return (
    <div className="tr-stats">
      {keys.map((key, i) => {
        const now = data.now[i],
          [there, low, high] = club.to[i],
          d = digits(Math.max(now, there)),
          at = scale(0, Math.max(high, now) * 1.06 || 1, 0, 100);
        const label = tl(`transfer.stat.${key}`);
        return (
          <div key={key}>
            <span>{label}</span>
            <div
              data-tip={`${label}\n${tl("transfer.today", { value: fmt(now, d) })}\n${tl("transfer.there", { value: fmt(there, d), low: fmt(low, d), high: fmt(high, d) })}`}
            >
              <s style={{ left: `${at(low)}%`, width: `${at(high - low)}%` }} />
              <i style={{ left: `${at(now)}%` }} />
              <b style={{ left: `${at(there)}%` }} />
            </div>
            <output>
              {fmt(now, d)} → <b>{fmt(there, d)}</b>
            </output>
          </div>
        );
      })}
    </div>
  );
}

function Map({ data, clubs, club, league, axis, onPick }) {
  const { tl } = useTools();
  const [box, W, H] = useBoxWidth(900);
  const phone = W < 560,
    P = { l: phone ? 36 : 46, r: 14, t: 16, b: 44 },
    height = H || 640;
  const { marks, x, y, tx, ty, d } = useMemo(() => {
    const goals = clubs.map((c) => c.to[0][0]),
      low = Math.min(...goals),
      high = Math.max(...goals),
      pad = (high - low || 1) * 0.07,
      // The axis holds still while the price moves.
      far = Math.max(...clubs.map((c) => chanceAt(data.fee, c.z, TOP))),
      x = scale(0, Math.min(100, 10 * Math.ceil(far / 10 + 0.2)), P.l, W - P.r),
      y = scale(low - pad, high + pad, height - P.b, P.t);
    const seen = clubs.filter(
      (c) => !league || c.league === league || c.id === club.id,
    );
    const ty = ticks(low - pad, high + pad, 6);
    return {
      x,
      y,
      tx: ticks(0, 100, phone ? 5 : 10).filter((v) => x(v) <= W - P.r + 1),
      ty,
      d: Math.min(2, Math.max(0, Math.ceil(-Math.log10(ty[1] - ty[0]) - 1e-9))),
      marks: spread(
        seen.map((c) => {
          const held = c.id === club.id;
          return {
            c,
            held,
            x: x(c.chance),
            y: y(c.to[0][0]),
            r: held ? (phone ? 26 : 33) : phone ? 11 : 15,
          };
        }),
        [P.l, 0, W, height - P.b],
      ),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, clubs, club, league, W, height]);
  return (
    <div className="tr-plot" ref={box}>
      <svg aria-hidden="true">
        {ty.map((v) => (
          <g key={v}>
            <path d={`M${P.l} ${y(v)}H${W}`} />
            <text x={P.l - 9} y={y(v) + 4} textAnchor="end">
              {fmt(v, d)}
            </text>
          </g>
        ))}
        <path d={`M${x(50)} ${P.t}V${height - P.b}`} strokeDasharray="2 5" />
        {tx.map((v) => (
          <text key={v} x={x(v)} y={height - P.b + 20} textAnchor="middle">
            {v} %
          </text>
        ))}
        <text data-axis="" x={W} y={height - 3} textAnchor="end">
          {tl("transfer.axis")} →
        </text>
        <text data-axis="" x={P.l + 8} y="12">
          ↑ {tl("transfer.per90", { stat: axis })}
        </text>
      </svg>
      {marks.map(({ c, x, y }) => (
        <button
          type="button"
          key={c.id}
          aria-label={`${c.name}, ${c.chance} %`}
          aria-pressed={c.id === club.id}
          data-tip={`${c.name}\n${c.chance} % ${tl("transfer.chance")}\n${axis} : ${fmt(c.to[0][0], digits(c.to[0][0]))}`}
          style={{ transform: `translate(${x}px,${y}px)` }}
          onClick={() => onPick(c.id)}
        >
          <Crest team={c} />
        </button>
      ))}
    </div>
  );
}

function Card({ title, aside, className = "", children }) {
  return (
    <section className={`tr-card ${className}`}>
      <header>
        <h3>{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

const Side = ({ team, share, of, rate, unit }) => (
  <div className="tr-side">
    <Crest team={team} />
    <strong>{team.name}</strong>
    <dl>
      <div>
        <dt>{of}</dt>
        <dd>{share} %</dd>
      </div>
      <div>
        <dt>{unit}</dt>
        <dd>{fmt(rate, digits(rate))}</dd>
      </div>
    </dl>
  </div>
);

function Poster({
  data,
  clubs,
  club,
  near,
  shares,
  axis,
  league,
  onLeague,
  onPick,
}) {
  const { tl } = useTools();
  const { t, lang } = useI18n();
  const { player, record } = data,
    span = data.winter ? "winter" : "summer",
    unit = `${inside(axis, lang)} / 90 min`,
    bar = 100 / Math.max(...record.bars.flatMap(([, ...both]) => both));
  const window = (day) =>
    tl(`transfer.window.${day.slice(5, 7) === "01" ? "winter" : "summer"}`, {
      year: day.slice(0, 4),
    });
  const elsewhere = clubs
    .filter((c) => c.league === league)
    .sort((a, b) => b.chance - a.chance);
  return (
    <>
      <section className="tr-card tr-poster">
        <Crest team={player.team} />
        <Crest team={club} />
        <Side
          team={player.team}
          share={player.share}
          of={tl("transfer.share")}
          rate={data.now[0]}
          unit={unit}
        />
        <div className="tr-mid">
          <Portrait player={player} />
          <p>
            <b>{player.name}</b>{" "}
            {inside(t(`ranking.position.${player.role}`), lang)}
            {player.age && `, ${tl("signing.years", { age: player.age })}`}
          </p>
          <output>
            {club.chance}
            <small>%</small>
          </output>
          <p>{tl(`transfer.until.${span}`)}</p>
        </div>
        <Side
          team={club}
          share={shares ? shares[50] : "–"}
          of={tl("transfer.expected")}
          rate={club.to[0][0]}
          unit={unit}
        />
      </section>
      <Card
        title={tl(`transfer.time.${span}`)}
        aside={
          <span className="tr-key">
            <i data-mark="b" />
            {tl("transfer.point")}
          </span>
        }
      >
        {shares ? (
          <>
            <Seasons shares={shares} chance={club.chance} near={near} />
            <h4>{tl("transfer.nearest")}</h4>
            <div className="tr-near">
              {near.map((n) => (
                <div key={n.player.id} data-on={n.share > 50}>
                  <b>{n.player.name}</b>
                  <small>
                    {n.from.name} → {n.to.name}
                  </small>
                  <small>{window(n.openedOn)}</small>
                  <output>{n.share} %</output>
                </div>
              ))}
            </div>
          </>
        ) : (
          <Skeleton label={t("ui.loading")} lines={6} />
        )}
      </Card>
      <div className="tr-two">
        <div>
          <Card
            title={tl("transfer.does")}
            aside={
              <span className="tr-key">
                <i data-mark="o" />
                {player.team.name}
                <i data-mark="b" />
                {club.name}
                <i data-mark="w" />
                {tl("transfer.range")}
              </span>
            }
          >
            <Stats data={data} club={club} />
          </Card>
          <Card
            title={tl("transfer.record")}
            className="tr-record"
            aside={
              <span className="tr-key">
                <i />
                {tl("transfer.said")}
                <i data-mark="x" />
                {tl("transfer.real")}
              </span>
            }
          >
            <div>
              {record.bars.map(([count, said, real]) => (
                <div
                  key={said}
                  data-tip={tl("transfer.recordTip", { count, said, real })}
                >
                  <i style={{ height: `${said * bar}%` }}>{said}</i>
                  <i style={{ height: `${real * bar}%` }}>{real}</i>
                </div>
              ))}
            </div>
            <small>
              {tl("transfer.recordOf", {
                count: fmt(record.arrivals, 0),
                year: record.since.slice(0, 4),
              })}
            </small>
          </Card>
        </div>
        <Card
          title={tl("transfer.elsewhere")}
          aside={
            <Segments
              label={tl("transfer.league")}
              value={league}
              items={data.leagues.map((l) => [l.id, l.name])}
              onChange={onLeague}
            />
          }
        >
          <div className="tr-else">
            {elsewhere.map((c) => (
              <button
                type="button"
                key={c.id}
                aria-pressed={c.id === club.id}
                onClick={() => onPick(c.id)}
              >
                <Crest team={c} />
                <b>{c.name}</b>
                <span>
                  <i style={{ width: `${c.chance}%` }} />
                </span>
                <output>{c.chance} %</output>
              </button>
            ))}
          </div>
        </Card>
      </div>
      {data.past.length > 0 && (
        <Card title={tl("transfer.past")}>
          <div className="tr-past">
            {data.past.map((p) => (
              <article key={p.player.id}>
                <Crest team={p.to} />
                <div>
                  <b>{p.player.name}</b>
                  <small>
                    {p.from.name} → {p.to.name}
                  </small>
                  <small>{window(p.openedOn)}</small>
                </div>
                <dl>
                  <div>
                    <dt>{tl("transfer.before")}</dt>
                    <dd>{p.said} %</dd>
                  </div>
                  <div>
                    <dt>
                      {tl(
                        p.share > 50
                          ? "transfer.playedOn"
                          : "transfer.playedOff",
                      )}
                    </dt>
                    <dd>{p.share} %</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

function Tool() {
  const { t } = useI18n();
  const { tl } = useTools();
  const access = useAccess("transfer"),
    open = access === "pending" ? null : access === "open";
  const [state, patch] = useToolState(SHAPE),
    [scope, setScope] = useState("");
  const read = useSigning(open, state.joueur, ""),
    data = read.value;
  const price = state.prix < 0 ? (data?.player?.price ?? 0) : state.prix;
  const clubs = useMemo(
    () =>
      (data?.player ? data.clubs : []).map((c) => ({
        ...c,
        chance: chanceAt(data.fee, c.z, price),
      })),
    [data, price],
  );
  const club =
      clubs.find((c) => c.id === state.club) ||
      clubs.find((c) => c.id === data?.best),
    one = useSigning(open, state.joueur, club ? club.id : null),
    shares = one.value?.dots[club?.chance],
    tint = useCrestColours(data?.player?.team, club, { charts: false }),
    poster = state.vue === "affiche";
  // The poster is a step of its own: the browser's back button returns to the map.
  useEffect(() => {
    const back = () =>
      patch(readState(SHAPE, new URLSearchParams(window.location.search)));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [patch]);
  const show = (vue) => {
    window.history.pushState(null, "", window.location.href);
    patch({ vue, club: club.id });
    window.scrollTo({ top: 0 });
  };
  const pick = (id) => patch({ club: id });
  if (read.error) return <ToolFailed onRetry={read.retry} />;
  if (!data) return <Skeleton label={t("ui.loading")} lines={12} />;
  const { player } = data,
    axis = player && tl(`transfer.stat.${data.stats[0]}`);
  return (
    <>
      <div className="tr-bar">
        {open ? (
          <PlayerPicker
            value={player && { ...player, meta: player.team.name }}
            suggestions={data.ideas.map((p) => ({ ...p, meta: p.team }))}
            onSelect={(p) => patch({ joueur: p.id, club: "", prix: -1 })}
          />
        ) : (
          <PlansLink plan="pro" data-plan-lock="transfer">
            <Portrait player={player} />
            {player.name}
            <LockMark feature="transfer" />
          </PlansLink>
        )}
        {club && (
          <>
            <span aria-hidden="true">→</span>
            <SelectPill
              bare
              label={tl("transfer.club")}
              value={club.id}
              groups={data.leagues.map(({ id, name }) => ({
                key: id,
                label: name,
                options: clubs
                  .filter((c) => c.league === id)
                  .map((c) => ({ value: c.id, label: c.name })),
              }))}
              onChange={pick}
            />
            <label className="tool-range">
              <span>
                {tl("transfer.price")}
                <b>{price ? `${price} M€` : tl("transfer.free")}</b>
              </span>
              <input
                type="range"
                min="0"
                max={TOP}
                step="5"
                value={price}
                style={{ "--v": `${(100 * price) / TOP}%` }}
                onChange={(e) => patch({ prix: Number(e.target.value) })}
              />
            </label>
          </>
        )}
      </div>
      {!club ? (
        <Empty>{tl("transfer.none")}</Empty>
      ) : (
        <div className="tr" style={tint}>
          {poster ? (
            <>
              <button
                type="button"
                className="tr-back"
                onClick={() => show("")}
              >
                ← {tl("transfer.back")}
              </button>
              <Poster
                data={data}
                clubs={clubs}
                club={club}
                near={one.value?.near || []}
                shares={shares}
                axis={axis}
                league={scope || club.league}
                onLeague={setScope}
                onPick={pick}
              />
            </>
          ) : (
            <div className="tr-map">
              <section className="tr-card">
                <div className="tr-duo">
                  <Portrait player={player} />
                  <Crest team={club} />
                </div>
                <strong>
                  {player.name} → {club.name}
                </strong>
                <output>
                  {club.chance}
                  <small>%</small>
                </output>
                <p>{tl("transfer.chance")}</p>
                {shares && <Seasons shares={shares} chance={club.chance} />}
                <Stats data={data} club={club} keys={data.stats.slice(0, 5)} />
                <button type="button" onClick={() => show("affiche")}>
                  {tl("transfer.open")}
                </button>
              </section>
              <Card
                title={tl(`transfer.map.${data.stats[0]}`)}
                aside={
                  <Segments
                    label={tl("transfer.league")}
                    value={scope}
                    items={[
                      ["", tl("transfer.all")],
                      ...data.leagues.map((l) => [l.id, l.name]),
                    ]}
                    onChange={setScope}
                  />
                }
              >
                <Map
                  data={data}
                  clubs={clubs}
                  club={club}
                  league={scope}
                  axis={axis}
                  onPick={pick}
                />
              </Card>
            </div>
          )}
        </div>
      )}
      {one.error && <ToolFailed onRetry={one.retry} />}
    </>
  );
}

export default function Transfer() {
  return (
    <>
      <link
        rel="stylesheet"
        href="/styles/transfer.css"
        precedence="match-summary"
      />
      <ToolView name="transfer">
        <Tool />
      </ToolView>
    </>
  );
}
