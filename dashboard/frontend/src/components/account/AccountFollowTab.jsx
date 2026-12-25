"use client";
// « Suivi » (docs/COMPTES_SITE.md, section 12): the next matches of the followed clubs, their season as the model
// projects it and the last grades of the followed players. The names and the stars wait for no read (F4).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Check, Plus, Search, Star } from "lucide-react";
import { formatOrdinal, pluralKey } from "../../i18n/engine.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { useResearch } from "../../hooks/ResearchContext.jsx";
import {
  useClubSeason,
  useNear,
  usePlayerNotes,
  useSuggestions,
  useUpcoming,
} from "../../hooks/useFollowed.js";
import {
  follow,
  followed,
  highlights,
  restore,
  unfollow,
} from "../../services/followed.js";
import { fmt, percent } from "../../services/format.js";
import { clubLabel } from "../HomeCommon.jsx";
import { Media, Modal } from "../UI.jsx";

const PAGES = {
  clubs: "/clubs/",
  nations: "/nations/",
  players: "/joueurs/",
};
const MATCHES = 7;
const PER_KIND = 6;
const UNDO_MS = 6000;
/** From this grade a mark is at its fullest; from the other end it has no colour. */
const GRADE_LOW = 45;
const GRADE_FULL = 76;

const Crest = ({ team }) => (
  <Media className="crest" name={team?.name || ""} url={team?.imageUrl} />
);

function StarButton({ name, onDrop }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="follow-star"
      aria-label={t("research.removeFavoriteAria", { name })}
      onClick={onDrop}
    >
      <Star size={16} fill="currentColor" aria-hidden="true" />
    </button>
  );
}

/** Shown until asked for more (F9). */
function useCut(list, size) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rest = open ? 0 : Math.max(0, list.length - size);
  return [
    rest ? list.slice(0, size) : list,
    rest > 0 && (
      <button
        type="button"
        className="account-btn-outline follow-more"
        onClick={() => setOpen(true)}
      >
        {t(pluralKey("account.showMore", rest), { count: rest })}
      </button>
    ),
  ];
}

function Section({ id, title, action, children }) {
  return (
    <section id={id} className="follow-section" aria-labelledby={`${id}-title`}>
      <header>
        <h2 id={`${id}-title`}>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function AddButton({ onClick }) {
  const { t } = useI18n();
  return (
    <button type="button" className="account-btn-outline" onClick={onClick}>
      <Plus size={14} aria-hidden="true" />
      {t("follow.add")}
    </button>
  );
}

function MatchRow({ match, href }) {
  const { formatDate, lang } = useI18n();
  const { home, away, chances } = match;
  const at = new Date(match.time);
  const sides = [
    [home, chances?.home],
    [away, chances?.away],
  ];
  return (
    <Link prefetch={false} className="follow-match" href={href}>
      <time dateTime={at.toISOString()}>
        <b>
          {formatDate(at, { weekday: "short", day: "numeric", month: "short" })}
        </b>{" "}
        {new Intl.DateTimeFormat(lang, {
          hour: "2-digit",
          minute: "2-digit",
        }).format(at)}
      </time>
      {sides.map(([team], i) => (
        <span key={i} className="follow-team" data-own={team.own || undefined}>
          <Crest team={team} />
          <span>{clubLabel(team.name)}</span>
        </span>
      ))}
      {chances && (
        <span className="follow-odds">
          <b data-own={home.own || undefined}>{percent(chances.home)}</b>
          <span aria-hidden="true">
            <i
              data-own={home.own || undefined}
              style={{ flex: chances.home }}
            />
            <i style={{ flex: chances.draw }} />
            <i
              data-own={away.own || undefined}
              style={{ flex: chances.away }}
            />
          </span>
          <b data-own={away.own || undefined}>{percent(chances.away)}</b>
        </span>
      )}
    </Link>
  );
}

// memo: a row that learns its grades tells the page, which would draw all the others again.
const PlayerRow = memo(function PlayerRow({
  entry,
  first,
  href,
  onKnown,
  onDrop,
}) {
  const { t, formatDate } = useI18n();
  const [row, near] = useNear(first);
  const { grades, score, team, absence, settled } = usePlayerNotes(
    entry.id,
    near,
  );
  useEffect(() => onKnown(entry.id, grades), [entry.id, grades, onKnown]);
  const last = grades.findLast((m) => m.grade != null);
  const back = absence?.end && new Date(absence.end);
  return (
    <li ref={row} className="follow-player" data-settled={settled}>
      <Link prefetch={false} href={href}>
        <Media kind="player" name={entry.name} url={entry.imageUrl} />
        <span>
          <b>{entry.name}</b>
          {absence ? (
            <small data-out="">
              {back
                ? t("follow.outUntil", {
                    date: formatDate(back, { month: "short", year: "numeric" }),
                  })
                : t("follow.out")}
            </small>
          ) : (
            <small>
              {team && <Crest team={team} />}
              {score != null && t("follow.score", { score: fmt(score) })}
            </small>
          )}
        </span>
      </Link>
      <span
        className="follow-grades"
        role="img"
        aria-label={`${t("follow.lastMatches")} : ${grades.map((m) => (m.grade == null ? "–" : fmt(m.grade / 10))).join(", ")}`}
      >
        {grades.map((m) => (
          <i
            key={m.id}
            title={`${clubLabel(m.opponent)} ${m.grade == null ? "–" : fmt(m.grade / 10)}`}
            data-none={m.grade == null || undefined}
            style={
              m.grade == null
                ? undefined
                : {
                    height: `${Math.max(12, Math.min(100, m.grade))}%`,
                    "--q": Math.max(
                      0,
                      Math.min(
                        1,
                        (m.grade - GRADE_LOW) / (GRADE_FULL - GRADE_LOW),
                      ),
                    ).toFixed(2),
                  }
            }
          />
        ))}
      </span>
      <output>{last ? fmt(last.grade / 10) : "–"}</output>
      <StarButton name={entry.name} onDrop={() => onDrop(entry)} />
    </li>
  );
});

const RESULT = { W: "win", D: "draw", L: "loss" };

function ClubRow({ entry, href, onKnown, onDrop }) {
  const { t } = useI18n();
  const { figures, settled } = useClubSeason(entry.id);
  useEffect(() => onKnown(entry.id, figures), [entry.id, figures, onKnown]);
  const top = Math.max(...(figures?.places || [1]));
  const chance = (p) => (p == null ? "–" : percent(p));
  return (
    <li className="follow-club" data-settled={settled}>
      <Link prefetch={false} href={href}>
        <Crest team={entry} />
        <span>
          <b>{clubLabel(entry.name)}</b>
          {figures?.rank != null && (
            <small>
              {t("follow.standing", {
                rank: formatOrdinal(figures.rank),
                points: figures.points,
              })}
            </small>
          )}
        </span>
      </Link>
      <span className="follow-form">
        {figures?.form.map((m) => (
          <i
            key={m.id}
            data-result={m.result}
            role="img"
            aria-label={`${t(`follow.${RESULT[m.result]}`)}, ${clubLabel(m.opponent)} ${m.score}`}
            title={`${clubLabel(m.opponent)} ${m.score}`}
          >
            {t(`follow.${RESULT[m.result]}Short`)}
          </i>
        ))}
      </span>
      <span
        className="follow-places"
        role="img"
        aria-label={
          figures?.places
            ? `${t("follow.finalPlace")} : ${formatOrdinal(figures.places.indexOf(top) + 1)}, ${percent(top)}`
            : undefined
        }
      >
        {figures?.places?.map((p, i) => (
          <i
            key={i}
            data-now={i + 1 === figures.rank || undefined}
            title={`${formatOrdinal(i + 1)} : ${percent(p)}`}
            style={{ height: `${(100 * p) / top}%` }}
          />
        ))}
      </span>
      <b>{chance(figures?.title)}</b>
      <b>{chance(figures?.top4)}</b>
      <b>{figures?.projected == null ? "–" : fmt(figures.projected, 0)}</b>
      <StarButton name={clubLabel(entry.name)} onDrop={onDrop} />
    </li>
  );
}

/** F12: what is already followed is marked, and chosen again it leaves. */
function AddDialog({ kind, ids, onToggle, onClose }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const items = useSuggestions(kind, query);
  return (
    <Modal
      title={t(kind === "clubs" ? "follow.addClub" : "follow.addPlayer")}
      onClose={onClose}
      className="follow-dialog"
    >
      <label className="follow-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          autoFocus
          value={query}
          placeholder={t("follow.search")}
          aria-label={t("follow.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <ul>
        {items?.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              data-id={item.id}
              aria-pressed={ids.has(item.id)}
              onClick={() => onToggle(item)}
            >
              <Media
                kind={kind === "players" ? "player" : undefined}
                className={kind === "players" ? undefined : "crest"}
                name={item.name}
                url={item.imageUrl}
              />
              <span>
                {kind === "clubs" ? clubLabel(item.name) : item.name}
                <small>{item.subtitle}</small>
              </span>
              {ids.has(item.id) ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Plus size={16} aria-hidden="true" />
              )}
            </button>
          </li>
        ))}
      </ul>
      {items?.length === 0 && (
        <p className="follow-none">{t("follow.nothing")}</p>
      )}
    </Modal>
  );
}

export default function AccountFollowTab({ page, editCompetitions }) {
  const { t, formatDate } = useI18n();
  const { f, competitions } = page;
  const research = useResearch();
  const lists = research.data;
  const { clubs, players, nations } = useMemo(() => followed(lists), [lists]);
  const teams = useMemo(
    () => [...clubs, ...nations].map((entry) => entry.id),
    [clubs, nations],
  );
  const { matches, settled } = useUpcoming(teams);

  // What each row learns, for the three figures of the top.
  const [known, setKnown] = useState({});
  const onKnown = useCallback(
    (id, value) =>
      setKnown((now) => (now[id] === value ? now : { ...now, [id]: value })),
    [],
  );
  const top = highlights({
    matches,
    clubs: clubs.map((entry) => ({ ...entry, figures: known[entry.id] })),
    players: players.map((entry) => ({ ...entry, grades: known[entry.id] })),
  });

  const [adding, setAdding] = useState("");
  const [undo, setUndo] = useState(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const { update } = research;
  const drop = useCallback(
    (entry) => {
      update((now) => unfollow(now, entry.kind, entry.id));
      setUndo({ entry, lists: lists.lists });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setUndo(null), UNDO_MS);
    },
    [update, lists],
  );
  const toggle = (item) =>
    research.update((now) =>
      followed(now)[item.kind].some((one) => one.id === item.id)
        ? unfollow(now, item.kind, item.id)
        : follow(now, { ...item, season: f.season }),
    );

  const [shownMatches, moreMatches] = useCut(matches, MATCHES);
  const [shownPlayers, morePlayers] = useCut(players, PER_KIND);
  const [shownClubs, moreClubs] = useCut(clubs, PER_KIND);
  const jump = (id) =>
    document.getElementById(id)?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  const page_ = (kind, id, more) => f.href(PAGES[kind], { id, ...more });
  const matchHref = (m) =>
    f.href("/matchs/", { id: m.id, competition: m.league });
  const none = <p className="follow-none">{t("follow.none")}</p>;

  return (
    <div className="follow">
      {(top.match || top.title || top.grade) && (
        <div className="follow-top">
          {top.match && (
            <button type="button" onClick={() => jump("follow-matches")}>
              <b>
                {formatDate(new Date(top.match.time), {
                  day: "numeric",
                  month: "long",
                })}
              </b>
              <span>
                {clubLabel(top.match.home.name)} –{" "}
                {clubLabel(top.match.away.name)}
              </span>
            </button>
          )}
          {top.title && (
            <button type="button" onClick={() => jump("favoris")}>
              <b>{percent(top.title.figures.title)}</b>
              <span>
                {t("follow.titleOf", { team: clubLabel(top.title.name) })}
              </span>
            </button>
          )}
          {top.grade && (
            <button type="button" onClick={() => jump("follow-players")}>
              <b>{fmt(top.grade.match.grade / 10)}</b>
              <span>
                {t("follow.bestGrade", {
                  player: top.grade.player.name,
                  team: clubLabel(top.grade.match.opponent),
                })}
              </span>
            </button>
          )}
        </div>
      )}
      <div className="follow-two">
        <Section id="follow-matches" title={t("follow.nextMatches")}>
          {shownMatches.map((m) => (
            <MatchRow key={m.id} match={m} href={matchHref(m)} />
          ))}
          {settled && !matches.length && none}
          {moreMatches}
        </Section>
        <Section
          id="follow-players"
          title={t("follow.players")}
          action={<AddButton onClick={() => setAdding("players")} />}
        >
          {players.length ? (
            <>
              <p className="follow-head follow-player" aria-hidden="true">
                <span />
                <span>{t("follow.lastMatches")}</span>
                <span>{t("follow.last")}</span>
              </p>
              <ul className="account-favourites">
                {shownPlayers.map((entry, index) => (
                  <PlayerRow
                    key={entry.id}
                    entry={entry}
                    first={index < PER_KIND}
                    href={page_("players", entry.id)}
                    onKnown={onKnown}
                    onDrop={drop}
                  />
                ))}
              </ul>
            </>
          ) : (
            none
          )}
          {morePlayers}
        </Section>
      </div>
      <Section
        id="favoris"
        title={t("follow.clubs")}
        action={<AddButton onClick={() => setAdding("clubs")} />}
      >
        {clubs.length ? (
          <>
            <p className="follow-head follow-club" aria-hidden="true">
              <span />
              <span>{t("follow.form")}</span>
              <span>
                {t("follow.finalPlace")}
                <em>{t("follow.today")}</em>
              </span>
              <span>{t("follow.title")}</span>
              <span>{t("follow.top4Short")}</span>
              <span>{t("follow.projection")}</span>
            </p>
            <ul className="account-favourites">
              {shownClubs.map((entry) => (
                <ClubRow
                  key={entry.id}
                  entry={entry}
                  href={page_("clubs", entry.id, { clubView: "analysis" })}
                  onKnown={onKnown}
                  onDrop={() => drop(entry)}
                />
              ))}
            </ul>
          </>
        ) : (
          none
        )}
        {moreClubs}
      </Section>
      {nations.length > 0 && (
        <Section id="follow-nations" title={t("nav.nations")}>
          <ul className="account-favourites follow-chips">
            {nations.map((entry) => (
              <li key={entry.id}>
                <Link prefetch={false} href={page_("nations", entry.id)}>
                  <Crest team={entry} />
                  {entry.name}
                </Link>
                <StarButton name={entry.name} onDrop={() => drop(entry)} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section
        id="follow-competitions"
        title={t("account.competitions")}
        action={editCompetitions}
      >
        {competitions.length ? (
          <ul className="follow-chips">
            {competitions.map((one) => (
              <li key={one.id}>
                <span>
                  <Crest team={one} />
                  {one.name}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="follow-none">{t("account.allCompetitions")}</p>
        )}
      </Section>
      {adding && (
        <AddDialog
          kind={adding}
          ids={new Set((adding === "clubs" ? clubs : players).map((e) => e.id))}
          onToggle={toggle}
          onClose={() => setAdding("")}
        />
      )}
      {undo && (
        <div className="follow-undo" role="status">
          {t("follow.removed", { name: clubLabel(undo.entry.name) })}
          <button
            type="button"
            onClick={() => {
              const { entry, lists: before } = undo;
              research.update((now) =>
                restore(now, before, entry.kind, entry.id),
              );
              setUndo(null);
            }}
          >
            {t("account.cancel")}
          </button>
        </div>
      )}
    </div>
  );
}
