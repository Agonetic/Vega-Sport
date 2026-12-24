"use client";
import React, { useLayoutEffect, useRef, useState } from "react";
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

const MIN_ROWS = 12;
const ROW_HEIGHT = 42;

// Size the page from the space around the body, never from the height of
// the rendered rows. This also lets a resized window shrink the page again.
export function usePageSize(hasRows, minimum = MIN_ROWS, below) {
  const head = useRef(null);
  const [size, setSize] = useState(minimum);
  useLayoutEffect(() => {
    const header = head.current;
    if (!header || !hasRows) return;
    const main = header.closest("main");
    const footer = main.closest(".app-shell").querySelector(".site-footer");
    const pager = header.closest(".rb-panel").querySelector(".rb-pager");
    const extra = below?.current;
    const measure = () => {
      if (window.innerWidth <= 930) {
        setSize(minimum);
        return;
      }
      const top = header.getBoundingClientRect().bottom + window.scrollY;
      const available =
        window.innerHeight -
        top -
        (footer?.offsetHeight || 0) -
        (pager?.offsetHeight || 0) -
        (extra
          ? extra.offsetHeight + parseFloat(getComputedStyle(extra).marginTop)
          : 0) -
        parseFloat(getComputedStyle(main).marginBottom);
      setSize(Math.max(minimum, Math.floor(available / ROW_HEIGHT)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [
      header,
      footer,
      pager,
      extra,
      main.querySelector(".power-tabs, .award-tabs"),
      main.querySelector(".award-podium"),
    ]) {
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [hasRows, minimum, below]);
  return { head, size };
}

// Clubs keep their default profile. Player detail is opt-in. The optional
// remote window maps the same pager onto server rows using absolute indexes.
export function useBoard(rows, scope, { size, preferred, players, remote }) {
  const [choice, choose] = useState(null);
  const detail = useRef(null),
    active = useRef(null);
  const current = choice?.scope === scope ? choice : null;
  const total = remote?.total ?? rows.length;
  const index =
    remote?.index ?? current?.index ?? Math.max(rows.indexOf(preferred), 0);
  const page = Math.min(
    Math.floor(index / size),
    Math.max(0, Math.ceil(total / size) - 1),
  );
  const offset = remote?.offset ?? 0;
  const start = page * size - offset;
  const visible = rows.slice(start, start + size);
  const selected = players
    ? visible.find((row) => row.playerId === current?.playerId)
    : rows[index - offset] || visible[0];
  const focus = (ref) => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({
      block: ref === detail ? "start" : "center",
      behavior: "instant",
    });
  };
  const select = (item) => {
    const next = offset + rows.indexOf(item);
    remote?.seek(next);
    choose({ scope, index: next, playerId: item.playerId });
    if (!players && window.matchMedia("(max-width: 930px)").matches)
      requestAnimationFrame(() => focus(detail));
  };
  const close = () => {
    const button = active.current;
    choose({ scope, index });
    requestAnimationFrame(() => button?.focus({ preventScroll: true }));
  };
  return {
    selected,
    select,
    size,
    detail,
    visible,
    close,
    reset: () => choose(null),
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
      "aria-expanded": players ? selected === item : undefined,
      "aria-controls":
        players && selected === item ? "player-ranking-detail" : undefined,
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
    total,
    turn: (next) => {
      remote?.seek(next * size);
      choose({ scope, index: next * size });
    },
  };
}

export function PageButtons({ page, total, turn, size }) {
  const { t } = useI18n();
  const pages = Math.ceil(total / size);
  if (!total) return null;
  return (
    <nav className="rb-pager" aria-label={t("ranking.pagesAria")}>
      <span aria-live="polite">
        {fmt(page * size + 1, 0)}–{fmt(Math.min((page + 1) * size, total), 0)} /{" "}
        {fmt(total, 0)}
      </span>
      <button
        type="button"
        disabled={!page}
        aria-label={t("ui.previous")}
        onClick={() => turn(page - 1)}
      >
        ‹
      </button>
      {pages > 1 && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            event.currentTarget.elements.namedItem("page").blur();
          }}
        >
          <input
            key={page}
            name="page"
            inputMode="numeric"
            enterKeyHint="go"
            aria-label={t("ui.pageOf", { page: page + 1, total: pages })}
            defaultValue={page + 1}
            maxLength={String(pages).length}
            onFocus={(event) => event.target.select()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.value = String(page + 1);
                event.currentTarget.blur();
              }
            }}
            onBlur={(event) => {
              const next = Number(event.currentTarget.value);
              event.currentTarget.value = String(page + 1);
              if (
                Number.isInteger(next) &&
                next > 0 &&
                next <= pages &&
                next !== page + 1 &&
                !event.relatedTarget?.closest(".rb-pager button")
              )
                turn(next - 1);
            }}
          />{" "}
          / {fmt(pages, 0)}
        </form>
      )}
      <button
        type="button"
        disabled={page + 1 >= pages}
        aria-label={t("ui.next")}
        onClick={() => turn(page + 1)}
      >
        ›
      </button>
    </nav>
  );
}

// In narrow layouts the native dialog traps focus and covers the table
// without displacing its rows or losing the user's scroll position.
export function PlayerDetail({
  label,
  close,
  children,
  id = "player-ranking-detail",
  className = "rb-detail",
  dismissible = false,
}) {
  const [narrow, setNarrow] = useState(false);
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const view = window.matchMedia("(max-width: 930px)");
    const update = () => setNarrow(view.matches);
    update();
    view.addEventListener("change", update);
    return () => view.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    if (!narrow) return;
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, [narrow]);
  useLayoutEffect(() => {
    if (narrow) return;
    const escape = (event) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog:modal")
      )
        close();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [narrow, close]);
  const Tag = narrow ? "dialog" : "aside";
  return (
    <Tag
      id={id}
      aria-label={label}
      ref={dialog}
      className={className}
      onClick={
        // A click on the backdrop reaches the dialog itself.
        narrow && dismissible
          ? (e) => e.target === e.currentTarget && close()
          : undefined
      }
      onCancel={close}
    >
      {children}
    </Tag>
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
  limit = 5,
  render,
  select,
}) {
  const { t } = useI18n();
  const gap = (r) => r[metric] - selected[metric];
  if (!Number.isFinite(selected[metric])) return null;
  const near = rows
    .filter((r) => r !== selected && Number.isFinite(r[metric]))
    .sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b)))
    .slice(0, limit);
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
