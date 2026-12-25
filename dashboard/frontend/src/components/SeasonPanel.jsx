"use client";
import React, { useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import { normalizeText } from "../services/format.js";
import {
  outcomes,
  rankIn,
  seasonPath,
  swings,
} from "../services/season-board.js";
import { LEAGUE_STATS, PROFILE_STATS } from "../hooks/useLeagueStats.js";
import { Skeleton } from "./UI.jsx";
import Icon from "./Icon.jsx";
import { clubLabel } from "./HomeCommon.jsx";
import { zoneLabel } from "./CompetitionStandings.jsx";
import { PlayerDetail } from "./RatingBoard.jsx";
import TipArea from "./SeasonTip.jsx";
import {
  Crest,
  FixtureChip,
  fmt,
  percent,
  signed,
  tone,
  useMatchText,
} from "./season-board-format.jsx";

const finite = Number.isFinite;

function Part({ title, legend, children }) {
  return (
    <section className="sb-part">
      <h3>
        {title}
        {legend && <span className="sb-key">{legend}</span>}
      </h3>
      {children}
    </section>
  );
}
const Key = ({ mark, children }) => (
  <span>
    <i data-mark={mark} />
    {children}
  </span>
);

function Figures({ items, small }) {
  return (
    <dl className="sb-kpi" data-small={small || undefined}>
      {items.map(([label, value, note]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {value}
            {note && <small>{note}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function SeasonPanel({
  club,
  versus,
  all,
  zones,
  stats,
  linkClub,
  close,
  compare,
  competition,
  season,
  replays,
}) {
  const { t, td, lang } = useI18n();
  const shared = { all, zones, stats, competition, season, replays };
  return (
    <PlayerDetail
      id="season-club"
      className="sb-panel"
      dismissible
      label={clubLabel(club.name)}
      close={close}
    >
      <TipArea className="sb-card">
        <header className="sb-top">
          <div className="sb-who">
            <Crest club={club} />
            <div>
              <h2>
                <Link prefetch={false} href={linkClub(club)}>
                  {clubLabel(club.name)}
                </Link>
              </h2>
              <p>
                {[
                  formatOrdinal(club.rank, lang),
                  td("club.kpi.matchesCount", { count: club.played }),
                  `${club.wins}–${club.draws}–${club.losses}`,
                  signed(club.difference, 0),
                ].join(" · ")}
              </p>
            </div>
            <button
              type="button"
              className="sb-close"
              // A modal dialog otherwise starts on the club's link.
              ref={(node) => node?.setAttribute("autofocus", "")}
              aria-label={t("ui.close")}
              onClick={close}
            >
              <Icon name="close" />
            </button>
          </div>
          <Compare {...{ all, club, versus, compare }} />
        </header>
        {versus ? (
          <Versus {...shared} a={club} b={versus} />
        ) : (
          <Solo {...shared} club={club} linkClub={linkClub} />
        )}
      </TipArea>
    </PlayerDetail>
  );
}

function Compare({ all, club, versus, compare }) {
  const { t, td, lang } = useI18n();
  const id = useId();
  // null: show the compared club rather than a search.
  const [query, setQuery] = useState(null);
  const input = useRef(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const needle = normalizeText(query || "");
  const options = all.filter(
    (r) =>
      r.id !== club.id &&
      normalizeText(r.name + " " + clubLabel(r.name)).includes(needle),
  );
  const at = Math.max(0, Math.min(active, options.length - 1));
  const label = td("club.compare.label");
  const settle = () => {
    setQuery(null);
    setOpen(false);
    setActive(0);
  };
  const choose = (next) => {
    compare(next);
    settle();
  };
  return (
    <div
      className="sb-find"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) settle();
      }}
    >
      <label>
        {versus ? <Crest club={versus} /> : <Icon name="search" />}
        <input
          ref={input}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck="false"
          aria-label={label}
          aria-expanded={open}
          aria-controls={id}
          aria-activedescendant={
            open && options.length ? id + "-" + at : undefined
          }
          placeholder={label + "…"}
          value={query ?? (versus ? clubLabel(versus.name) : "")}
          onFocus={(e) => {
            e.target.select();
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              setActive(at + (e.key === "ArrowDown" ? 1 : -1));
            } else if (e.key === "Enter") {
              // Without this, the keystroke also activates whatever takes the focus next.
              e.preventDefault();
              if (open && options[at]) choose(options[at].id);
            } else if (e.key === "Escape" && open) {
              // Close the list first: the panel stays open.
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {versus && (
          <button
            type="button"
            className="sb-clear"
            aria-label={td("league.removeCompare")}
            onClick={(e) => {
              e.preventDefault();
              choose(null);
              input.current?.focus({ preventScroll: true });
              setOpen(false);
            }}
          >
            <Icon name="close" />
          </button>
        )}
      </label>
      {open && (
        <ul className="sb-options" id={id} role="listbox" aria-label={label}>
          {options.map((r, i) => (
            <li
              key={r.id}
              id={id + "-" + i}
              role="option"
              data-id={r.id}
              aria-selected={i === at}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => choose(r.id)}
              ref={
                i === at
                  ? (node) => node?.scrollIntoView?.({ block: "nearest" })
                  : undefined
              }
            >
              <Crest club={r} />
              {clubLabel(r.name)}
              <small>{formatOrdinal(r.rank, lang)}</small>
            </li>
          ))}
          {!options.length && <li aria-disabled="true">{t("ui.noItems")}</li>}
        </ul>
      )}
    </div>
  );
}

const outcomeLabel = (key, t, td) =>
  key === "title"
    ? td("comp.proj.titleCol")
    : key === "top4"
      ? td("match.preview.top4")
      : key === "europe"
        ? td("league.europe")
        : zoneLabel(key, t);

function Solo({
  club,
  all,
  zones,
  stats,
  competition,
  season,
  replays,
  linkClub,
}) {
  const { t, td, lang } = useI18n();
  const text = useMatchText();
  const place = (key) => {
    const rank = rankIn(
      all.map((r) => r[key]),
      club[key],
    );
    return rank && formatOrdinal(rank, lang);
  };
  const odds = outcomes(club.places, zones);
  const moved = club.xpts == null ? [] : swings(club);
  const next = club.upcoming.slice(0, 6);
  return (
    <>
      <section className="sb-part">
        <Figures
          items={[
            [
              td("chart.points.points"),
              club.points,
              formatOrdinal(club.rank, lang),
            ],
            ...(club.xpts != null
              ? [[td("league.expected"), fmt(club.xpts), place("xpts")]]
              : []),
            ...(club.projectedPoints != null
              ? [
                  [
                    td("league.projected"),
                    fmt(club.projectedPoints),
                    place("projectedPoints"),
                  ],
                ]
              : []),
          ]}
        />
        {odds.length > 0 && (
          <Figures
            small
            items={odds.map(({ key, share }) => [
              outcomeLabel(key, t, td),
              percent(share),
            ])}
          />
        )}
        {club.deducted > 0 && (
          <p className="sb-note">
            {td(pluralKey("comp.hist.pointsDeducted", club.deducted), {
              count: club.deducted,
            })}
          </p>
        )}
        {club.modelPoints != null && (
          <p className="sb-note">
            {td("league.modelPoints", {
              model: club.modelPoints,
              official: club.points,
              played: club.modelPlayed,
            })}
          </p>
        )}
      </section>
      <Trajectory a={club} />
      <Finish a={club} replays={replays} />
      {moved.length > 0 && (
        <Part
          title={td("league.swings")}
          legend={
            <span>{td("league.swingTotal", { gap: signed(club.gap) })}</span>
          }
        >
          <ul className="sb-list" data-kind="swings">
            {moved.map((m) => (
              <li key={m.id}>
                <Link prefetch={false} href={text.link(m, competition, season)}>
                  <small>{text.day(m)}</small>
                  <span className="sb-foe">
                    <Crest club={m.opponent} />
                    <span>
                      {clubLabel(m.opponent.name)}{" "}
                      <small>{text.venue(m).toLowerCase()}</small>
                    </span>
                  </span>
                  <b>
                    {m.gf}–{m.ga}
                  </b>
                  <small>
                    xG {fmt(m.xg)}–{fmt(m.xga)}
                  </small>
                  <b className={tone(m.swing)}>{signed(m.swing)}</b>
                </Link>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {next.length > 0 && (
        <Part
          title={td("club.upcoming.title")}
          legend={
            next.some((m) => m.win != null) && (
              <span>{td("league.winShare")}</span>
            )
          }
        >
          <ul className="sb-list" data-kind="ahead">
            {next.map((m) => (
              <li key={m.id}>
                <Link
                  prefetch={false}
                  href={text.link(m, competition, season)}
                  data-tip={text.odds(m) || undefined}
                >
                  <small>{text.day(m)}</small>
                  <span className="sb-foe">
                    <Crest club={m.opponent} />
                    <span>{clubLabel(m.opponent.name)}</span>
                  </span>
                  <small>{text.venue(m).toLowerCase()}</small>
                  <span className="sb-wdlbar" aria-hidden="true">
                    {m.win != null &&
                      [m.win, m.draw, m.loss].map((p, i) => (
                        <i key={i} style={{ flex: p }} />
                      ))}
                  </span>
                  <span>{m.win == null ? "–" : Math.round(100 * m.win)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Part>
      )}
      <Profile stats={stats} a={club} />
      <section className="sb-part">
        <Link className="sb-more" prefetch={false} href={linkClub(club)}>
          {td("club.similar.openProfile")} <Icon name="external" />
        </Link>
      </section>
    </>
  );
}

function Versus({ a, b, zones, stats, competition, season, replays }) {
  const { t, td } = useI18n();
  const text = useMatchText();
  const oddsA = outcomes(a.places, zones),
    oddsB = outcomes(b.places, zones);
  const lines = [
    [td("chart.points.points"), a.points, b.points, (n) => fmt(n, 0), 1],
    [td("league.expected"), a.xpts, b.xpts, fmt, 1],
    [td("chart.points.gap"), a.gap, b.gap, signed, 0],
    [td("league.projected"), a.projectedPoints, b.projectedPoints, fmt, 1],
    ...oddsA.map(({ key, share }, i) => [
      outcomeLabel(key, t, td),
      share,
      oddsB[i]?.share,
      percent,
      key === "relegation" ? -1 : key === "promotion-po" ? 0 : 1,
    ]),
  ].filter(([, x, y]) => finite(x) || finite(y));
  // Values that print alike are level: do not mark a winner.
  const best = (x, y, format, sign) =>
    finite(x) && finite(y) && format(x) !== format(y) && sign * (x - y) > 0;
  const movedA = swings(a),
    movedB = swings(b);
  const swing = (m) =>
    m && (
      <>
        <Crest club={m.opponent} />
        <span title={clubLabel(m.opponent.name)}>
          {m.gf}–{m.ga}
        </span>
        <b className={tone(m.swing)}>{signed(m.swing)}</b>
      </>
    );
  const chip = (m) =>
    m && (
      <>
        <FixtureChip match={m} competition={competition} season={season} />
        <small>{text.venue(m).toLowerCase()}</small>
      </>
    );
  return (
    <>
      <section className="sb-part">
        <table className="sb-versus">
          <thead>
            <tr>
              <td>
                <i />
                {clubLabel(a.name)}
              </td>
              <th />
              <td>
                {clubLabel(b.name)}
                <i />
              </td>
            </tr>
          </thead>
          <tbody>
            {lines.map(([label, x, y, format, sign]) => (
              <tr key={label}>
                <td data-best={best(x, y, format, sign)}>{format(x)}</td>
                <th scope="row">{label}</th>
                <td data-best={best(y, x, format, sign)}>{format(y)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <Trajectory a={a} b={b} />
      <Finish a={a} b={b} replays={replays} />
      {(a.ahead.length > 0 || b.ahead.length > 0) && (
        <Part
          title={td("club.upcoming.title")}
          legend={<span>{td("league.winShare")}</span>}
        >
          <div className="sb-duo">
            {Array.from(
              { length: Math.max(a.ahead.length, b.ahead.length) },
              (_, i) => (
                <React.Fragment key={i}>
                  <div>{chip(a.ahead[i])}</div>
                  <div>+{i + 1}</div>
                  <div>{chip(b.ahead[i])}</div>
                </React.Fragment>
              ),
            )}
            <div>
              <b>{fmt(a.nextXpts)}</b>
            </div>
            <div>xPts</div>
            <div>
              <b>{fmt(b.nextXpts)}</b>
            </div>
          </div>
        </Part>
      )}
      {(movedA.length > 0 || movedB.length > 0) && (
        <Part title={td("league.swings")}>
          <div className="sb-duo">
            {Array.from(
              { length: Math.max(movedA.length, movedB.length) },
              (_, i) => (
                <React.Fragment key={i}>
                  <div>{swing(movedA[i])}</div>
                  <div />
                  <div>{swing(movedB[i])}</div>
                </React.Fragment>
              ),
            )}
          </div>
        </Part>
      )}
      <Profile stats={stats} a={a} b={b} />
    </>
  );
}

const W = 376,
  H = 190,
  LEFT = 22,
  RIGHT = 28,
  TOP = 8,
  FOOT = 20;

function Trajectory({ a, b }) {
  const { td } = useI18n();
  const text = useMatchText();
  const [index, setIndex] = useState(null);
  const svg = useRef(null);
  const paths = useMemo(() => [a, b].filter(Boolean).map(seasonPath), [a, b]);
  if (paths.some((path) => !path.length)) return null;
  const last = Math.max(...paths.map((p) => p.length - 1));
  const peak = Math.max(
    ...paths.flat().flatMap((p) => [p.points, b ? 0 : (p.expected ?? 0)]),
  );
  const step = peak > 45 ? 20 : peak > 20 ? 10 : 5;
  const max = Math.max(step, Math.ceil(peak / step) * step);
  const x = (i) => LEFT + (i / Math.max(1, last)) * (W - LEFT - RIGHT);
  const y = (n) => H - FOOT - (n / max) * (H - TOP - FOOT);
  const line = (path, from, to, key) =>
    path
      .slice(from, to + 1)
      .map(
        (p, i) =>
          `${i ? "L" : "M"}${x(from + i).toFixed(1)} ${y(p[key]).toFixed(1)}`,
      )
      .join("");
  const clubs = [a, b].filter(Boolean);
  const today = paths.map((p) => p.findLastIndex((q) => !q.future));
  const ends = paths.map((p, i) => ({
    i,
    n: p.at(-1).points,
    end: p.length - 1,
  }));
  // Two projections can finish within a point of each other: spread their labels.
  const close =
    ends.length > 1 &&
    ends[0].end === ends[1].end &&
    Math.abs(y(ends[0].n) - y(ends[1].n)) < 11;
  const ticks = [];
  for (let n = 0; n <= max; n += step) ticks.push(n);
  const follow = (e) => {
    const box = svg.current.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    const next = Math.max(
      1,
      Math.min(last, Math.round(((at - LEFT) / (W - LEFT - RIGHT)) * last)),
    );
    setIndex(next);
    // The shared tooltip reads this attribute as the same event reaches it.
    svg.current.dataset.tip = clubs
      .flatMap((club, i) => {
        const p = paths[i][next];
        if (!p) return [];
        const total = `${fmt(p.points, p.future ? 1 : 0)} ${td("chart.points.points").toLowerCase()}`;
        return [
          (b ? clubLabel(club.name) + " · " : "") +
            total +
            (!b && p.expected != null ? ` · ${fmt(p.expected)} xPts` : ""),
          `${text.day(p.match)} · ${clubLabel(p.match.opponent.name)} ${text.venue(p.match).toLowerCase()} · ` +
            (p.future
              ? `${td("club.upcoming.win")} ${percent(p.match.win, 0)}`
              : `${p.match.gf}–${p.match.ga}`),
        ];
      })
      .join("\n");
  };
  const future = paths.some((p) => p.at(-1).future);
  return (
    <Part
      title={td("league.path")}
      legend={
        b ? (
          <>
            <Key mark="line">{clubLabel(a.name)}</Key>
            <Key mark="versus">{clubLabel(b.name)}</Key>
          </>
        ) : (
          <>
            <Key mark="line">{td("chart.points.points")}</Key>
            {paths[0].at(1)?.expected != null && (
              <Key mark="faint">{td("league.expected")}</Key>
            )}
            {future && <Key mark="dash">{td("league.projected")}</Key>}
          </>
        )
      }
    >
      <svg
        className="sb-path"
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={clubs
          .map((club) =>
            [
              clubLabel(club.name),
              `${td("chart.points.points")} ${club.points}`,
              club.projectedPoints != null &&
                `${td("league.projected")} ${fmt(club.projectedPoints)}`,
            ]
              .filter(Boolean)
              .join(", "),
          )
          .join(". ")}
        onPointerMove={follow}
        onPointerDown={follow}
        onPointerLeave={() => setIndex(null)}
      >
        {ticks.map((n) => (
          <g key={n}>
            <path d={`M${LEFT} ${y(n)}H${W - RIGHT}`} stroke="var(--sb-line)" />
            <text x={LEFT - 5} y={y(n) + 3.5} textAnchor="end">
              {n}
            </text>
          </g>
        ))}
        <path
          d={`M${x(today[0])} ${TOP}V${H - FOOT}`}
          stroke="var(--sb-line)"
        />
        {[...new Set([1, today[0], last])].map((n) => (
          <text key={n} x={x(n)} y={H - 5} textAnchor="middle">
            {n}
          </text>
        ))}
        {!b && paths[0][0].expected != null && (
          <path
            d={line(paths[0], 0, today[0], "expected")}
            fill="none"
            stroke="var(--muted)"
            strokeWidth="1.75"
            opacity=".8"
            strokeLinejoin="round"
          />
        )}
        {paths
          .map((path, i) => {
            const color = i ? "var(--sb-b)" : "var(--sb-a)";
            return (
              <g
                key={i}
                fill="none"
                stroke={color}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d={line(path, 0, today[i], "points")} />
                {path.at(-1).future && (
                  <path
                    d={line(path, today[i], path.length - 1, "points")}
                    strokeDasharray="4 4"
                  />
                )}
                <circle
                  cx={x(today[i])}
                  cy={y(path[today[i]].points)}
                  r="4.5"
                  fill={color}
                  stroke="var(--sb-sheet)"
                />
              </g>
            );
          })
          .reverse()}
        {ends.map(({ i, n, end }) => (
          <text
            key={i}
            className="sb-end"
            x={x(end) + 6}
            y={
              y(n) +
              3.5 +
              (close
                ? n > ends[1 - i].n || (n === ends[1 - i].n && !i)
                  ? -5
                  : 6
                : 0)
            }
          >
            {fmt(n, 0)}
          </text>
        ))}
        {index != null && (
          <path
            d={`M${x(index)} ${TOP}V${H - FOOT}`}
            stroke="var(--ink-strong)"
            opacity=".5"
            pointerEvents="none"
          />
        )}
      </svg>
    </Part>
  );
}

function Finish({ a, b, replays }) {
  const { td, lang, locale } = useI18n();
  if (!a.places) return null;
  const other = b?.places;
  const max = Math.max(...a.places, ...(other || []));
  const peak = a.places.indexOf(Math.max(...a.places));
  const bar = (p) => <i style={{ height: (100 * p) / max + "%" }} />;
  return (
    <Part
      title={td("league.finalPlace")}
      legend={
        replays > 0 && (
          <span>
            {td("league.simulations", {
              count: replays.toLocaleString(locale),
            })}
          </span>
        )
      }
    >
      <div className="sb-hist" data-two={Boolean(other)}>
        {a.places.map((p, i) => {
          const place = formatOrdinal(i + 1, lang);
          const lines = other
            ? [
                place,
                `${clubLabel(a.name)} ${percent(p)}`,
                `${clubLabel(b.name)} ${percent(other[i])}`,
              ]
            : [`${place} · ${percent(p)}`];
          return (
            <div
              key={i}
              data-tip={lines.join("\n")}
              data-now={
                a.rank === i + 1
                  ? "a"
                  : other && b.rank === i + 1
                    ? "b"
                    : undefined
              }
            >
              <span className="sr-only">{lines.join(", ")}</span>
              {bar(p)}
              {other && bar(other[i])}
              {!other && i === peak && (
                <b aria-hidden="true">{percent(p, 0)}</b>
              )}
              <span aria-hidden="true">{i + 1}</span>
            </div>
          );
        })}
      </div>
    </Part>
  );
}

function Profile({ stats, a, b }) {
  const { t, td, lang } = useI18n();
  const keys = PROFILE_STATS.filter((key) =>
    stats.teams.some((r) => finite(r[key])),
  );
  const row = (club) => stats.teams.find((r) => r.id === club.id) || {};
  if (!keys.length && !stats.loading) return null;
  return (
    <Part
      title={td("league.profile")}
      legend={
        !b && <span>{td("league.rankOf", { count: stats.teams.length })}</span>
      }
    >
      <div className="sb-profile" data-two={Boolean(b)}>
        {keys.map((key) => {
          const { label, digits, lower, unit = "" } = LEAGUE_STATS[key];
          const name = td(label).replace(/ \/ [^/]+$/, "");
          const values = stats.teams.map((r) => r[key]).filter(finite);
          const low = Math.min(...values),
            span = Math.max(...values) - low || 1;
          const at = (n) => {
            const share = (100 * (n - low)) / span;
            return (lower ? 100 - share : share) + "%";
          };
          const print = (n) => fmt(n, digits) + (finite(n) ? unit : "");
          const rank = (n) => {
            const place = rankIn(values, n, lower);
            return place ? formatOrdinal(place, lang) : "–";
          };
          const x = row(a)[key],
            y = b && row(b)[key];
          return (
            <React.Fragment key={key}>
              <span>{name}</span>
              <div
                aria-hidden="true"
                data-tip={[
                  name,
                  ...[a, b]
                    .filter(Boolean)
                    .map(
                      (c) =>
                        `${clubLabel(c.name)} ${print(row(c)[key])} · ${rank(row(c)[key])}`,
                    ),
                ].join("\n")}
              >
                {values.map((n, i) => (
                  <i key={i} style={{ left: at(n) }} />
                ))}
                {b && finite(y) && <b data-b="" style={{ left: at(y) }} />}
                {finite(x) && <b style={{ left: at(x) }} />}
              </div>
              <b>{print(x)}</b>
              {b ? <b>{print(y)}</b> : <small>{rank(x)}</small>}
            </React.Fragment>
          );
        })}
      </div>
      {stats.loading && <Skeleton label={t("ui.loading")} lines={4} />}
      {stats.error && (
        <button type="button" className="sb-order" onClick={stats.retry}>
          {t("errors.retry")}
        </button>
      )}
    </Part>
  );
}
