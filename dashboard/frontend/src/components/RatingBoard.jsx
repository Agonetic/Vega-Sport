"use client";
import React, { useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { number } from "../services/format.js";
import { Media } from "./UI.jsx";
import Icon from "./Icon.jsx";

export const fmt = (n, digits = 1) =>
  Number.isFinite(n) ? number(n, digits) : "–";
export function Delta({ value, digits = 1 }) {
  const rounded = Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
  return (
    <span className={rounded > 0 ? "rb-up" : rounded < 0 ? "rb-down" : ""}>
      {rounded > 0 ? "+" : ""}
      {fmt(rounded, digits)}
    </span>
  );
}

export const PAGE = 12;
// Changing a filter must reset both the page and the detail in the same render.
export function useBoard(rows, scope, preferred = null) {
  const [choice, choose] = useState(null);
  const detail = useRef(null),
    active = useRef(null);
  const initial = Math.max(rows.indexOf(preferred), 0);
  const index = choice?.scope === scope ? choice.index : initial;
  const page = Math.min(
    Math.floor(index / PAGE),
    Math.max(0, Math.ceil(rows.length / PAGE) - 1),
  );
  const selected = rows[index] || rows[page * PAGE];
  const focus = (ref) => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "center", behavior: "instant" });
  };
  const select = (item, move = true) => {
    const next = rows.indexOf(item);
    if (next < 0) return;
    choose({ scope, index: next });
    if (move && window.matchMedia("(max-width: 930px)").matches)
      requestAnimationFrame(() => focus(detail));
  };
  return {
    selected,
    detail,
    visible: rows.slice(page * PAGE, (page + 1) * PAGE),
    select,
    rowProps: (item) => ({
      "data-selected": selected === item,
      onClick: (e) => {
        if (!e.target.closest("a,button")) select(item);
      },
    }),
    pickProps: (item) => ({
      type: "button",
      className: "rb-pick",
      "aria-pressed": selected === item,
      ref: selected === item ? active : null,
      onClick: () => select(item),
    }),
    back: (
      <button
        className="rb-return"
        type="button"
        onClick={() => focus(active)}
        aria-label={selected?.name}
      >
        <Icon name="chevron" />
      </button>
    ),
    page,
    total: rows.length,
    turn: (next) => select(rows[next * PAGE], false),
  };
}

export function PageButtons({
  page,
  total,
  turn,
  size = PAGE,
  offset = 0,
  count = total,
}) {
  const { t } = useI18n();
  if (!total) return null;
  return (
    <nav className="rb-pager" aria-label={t("ranking.pagesAria")}>
      <span aria-live="polite">
        {fmt(offset + page * size + 1, 0)}–
        {fmt(offset + Math.min((page + 1) * size, total), 0)} / {fmt(count, 0)}
      </span>
      <button
        type="button"
        disabled={!page}
        aria-label={t("ui.previous")}
        onClick={() => turn(page - 1)}
      >
        ‹
      </button>
      <button
        type="button"
        disabled={(page + 1) * size >= total}
        aria-label={t("ui.next")}
        onClick={() => turn(page + 1)}
      >
        ›
      </button>
    </nav>
  );
}
export function Panel({ title, tools, children, accent = false, detail }) {
  return (
    <section
      className="rb-panel"
      data-rb-accent={accent}
      ref={detail}
      tabIndex={detail ? -1 : undefined}
      aria-label={typeof title === "string" ? title : undefined}
    >
      <div className="rb-heading">
        <h2>{title}</h2>
        {tools}
      </div>
      {children}
    </section>
  );
}
export function Banner({
  entry,
  player,
  href,
  subtitle,
  actions,
  mark,
  title,
  medal,
}) {
  const copy = (
    <>
      {mark ?? (
        <Media
          name={entry.name}
          url={entry.imageUrl}
          kind={player ? "player" : "club"}
          className={player ? "player-avatar rb-photo" : "crest rb-big"}
        />
      )}
      <span className="rb-bio">
        <strong>{title || entry.name}</strong>
        <small>{subtitle}</small>
      </span>
    </>
  );
  return (
    <div className="rb-banner" data-medal={medal}>
      <Media
        name=""
        initials={false}
        kind="club"
        className="crest rb-watermark"
        url={player ? entry.teamImageUrl : entry.imageUrl}
      />
      {href ? (
        <Link prefetch={false} href={href} className="rb-profile">
          {copy}
        </Link>
      ) : (
        <div className="rb-profile">{copy}</div>
      )}
      {actions}
    </div>
  );
}
export function Facts({ items }) {
  return (
    <dl className="rb-facts">
      {items.map(([label, val]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{val}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Nearby({
  rows,
  selected,
  metric = "score",
  title,
  context,
  scoreLabel,
  subject,
  render,
  select,
}) {
  const { t } = useI18n();
  const gap = (r) => r[metric] - selected[metric];
  if (!Number.isFinite(selected[metric])) return null;
  const near = rows
    .filter((r) => r !== selected && Number.isFinite(r[metric]))
    .sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b)))
    .slice(0, 5);
  if (!near.length) return null;
  return (
    <Panel accent title={title} tools={context && <span>{context}</span>}>
      <table className="rb-table rb-small">
        <thead>
          <tr>
            <th>{subject}</th>
            <th>
              {scoreLabel || (metric === "elo" ? "Elo" : t("ranking.colScore"))}
            </th>
            <th>Δ</th>
          </tr>
        </thead>
        <tbody>
          {near.map((r) => (
            <tr key={r.id || r.playerId || r.teamId}>
              <td>
                {select ? (
                  <button
                    type="button"
                    className="rb-pick"
                    onClick={() => select(r, false)}
                  >
                    {render(r)}
                  </button>
                ) : (
                  render(r)
                )}
              </td>
              <td>{fmt(r[metric])}</td>
              <td>
                <Delta value={gap(r)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
// A single async module serves the four routes. Inlining this sheet in each route
// would send the same rules again on every navigation.
export const BoardStyle = React.lazy(() => import("./RatingBoardStyle.jsx"));

// Short headings used only by the ranking boards.
export function useBoardLabels() {
  const { lang } = useI18n();
  const rows = {
    fr: [
      "Scores proches",
      "Rang au poste",
      "Individuel",
      "Collectif",
      "Début",
      "Min.",
      "Max.",
      "Actuel",
      "Résultat",
      "Attendu",
      "Écart",
      "Profil",
      "Historique",
      "Tous",
      "Par région",
      "Classement",
    ],
    en: [
      "Nearest ratings",
      "Role rank",
      "Individual",
      "Team",
      "Opening",
      "Low",
      "Peak",
      "Current",
      "Result",
      "Expected",
      "Gap",
      "Profile",
      "History",
      "All",
      "By region",
      "Standings",
    ],
    es: [
      "Puntuaciones cercanas",
      "Rango por puesto",
      "Individual",
      "Equipo",
      "Inicial",
      "Mín.",
      "Máx.",
      "Actual",
      "Resultado",
      "Esperado",
      "Diferencia",
      "Perfil",
      "Historial",
      "Todos",
      "Por región",
      "Clasificación",
    ],
    de: [
      "Ähnliche Werte",
      "Positionsrang",
      "Individuell",
      "Team",
      "Start",
      "Min.",
      "Max.",
      "Aktuell",
      "Ergebnis",
      "Erwartet",
      "Differenz",
      "Profil",
      "Verlauf",
      "Alle",
      "Nach Region",
      "Rangliste",
    ],
    it: [
      "Punteggi vicini",
      "Rang. ruolo",
      "Individuale",
      "Squadra",
      "Iniziale",
      "Min.",
      "Max.",
      "Attuale",
      "Risultato",
      "Atteso",
      "Scarto",
      "Profilo",
      "Storico",
      "Tutti",
      "Per regione",
      "Classifica",
    ],
    nl: [
      "Nabije scores",
      "Positierang",
      "Individueel",
      "Team",
      "Start",
      "Min.",
      "Max.",
      "Huidig",
      "Resultaat",
      "Verwacht",
      "Verschil",
      "Profiel",
      "Historiek",
      "Alle",
      "Per regio",
      "Ranglijst",
    ],
    pt: [
      "Pontuações próximas",
      "Posição na função",
      "Individual",
      "Equipa",
      "Inicial",
      "Mín.",
      "Máx.",
      "Atual",
      "Resultado",
      "Esperado",
      "Diferença",
      "Perfil",
      "Histórico",
      "Todos",
      "Por região",
      "Classificação",
    ],
    ru: [
      "Близкие оценки",
      "По позиции",
      "Игрок",
      "Команда",
      "Старт",
      "Мин.",
      "Макс.",
      "Сейчас",
      "Итог",
      "Ожид.",
      "Разница",
      "Профиль",
      "История",
      "Все",
      "По регионам",
      "Рейтинг",
    ],
  };
  const [
    near,
    role,
    individual,
    team,
    start,
    low,
    peak,
    current,
    result,
    expected,
    gap,
    profile,
    history,
    all,
    regions,
    standings,
  ] = rows[lang] || rows.en;
  return {
    near,
    role,
    individual,
    team,
    start,
    low,
    peak,
    current,
    result,
    expected,
    gap,
    profile,
    history,
    all,
    regions,
    standings,
  };
}
