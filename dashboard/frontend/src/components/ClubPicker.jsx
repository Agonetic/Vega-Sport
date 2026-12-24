"use client";
import React, { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { localizeCountry } from "../i18n/countries.js";
import { countryLabel } from "../services/competition-selector.js";
import { compactGeneration, readCompact } from "../services/compact-reads.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import { pluralKey } from "../i18n/engine.js";
import Icon from "./Icon.jsx";
import { searchIdentities } from "../services/global-search-client.js";
import { useTools } from "../i18n/tools.js";
import { ClubCrest, Media } from "./UI.jsx";
import s from "./ClubScout.module.css";

/** Search across all published competitions, excluding the other selection. */
export default function ClubPicker({
  value,
  exclude,
  label,
  suggestions,
  suggestionsLabel,
  onSelect,
  loading,
}) {
  const { t, td, lang } = useI18n();
  const search = useClubSearch();
  return (
    <SearchMenu
      label={label}
      placeholder={td("club.compare.placeholder")}
      suggestionsLabel={suggestionsLabel}
      suggestions={suggestions}
      search={async (query, signal) =>
        (await search(query, signal))
          .filter((club) => club.id !== exclude)
          .map((club) => ({
            id: club.id,
            name: club.name,
            imageUrl: club.imageUrl,
            meta: [
              club.country &&
                (localizeCountry(club.country, lang) ||
                  countryLabel(club.country)),
              club.league,
            ]
              .filter(Boolean)
              .join(" · "),
          }))
      }
      button={
        value ? (
          <MenuItem item={value} meta={value.meta} />
        ) : (
          <span className={s.muted}>
            {loading ? t("clubs.loadingTeam") : td("club.compare.chooseClub")}
          </span>
        )
      }
      renderItem={(item) => <MenuItem item={item} meta={item.meta} />}
      onSelect={onSelect}
    />
  );
}

/** The same menu for a player; `value`: { id, name, imageUrl, meta }. */
export function PlayerPicker({ value, exclude, label, suggestions, onSelect }) {
  const f = useFootballData();
  const { td } = useI18n();
  const { tl } = useTools();
  return (
    <SearchMenu
      label={label}
      placeholder={tl("duel.search")}
      suggestions={suggestions}
      search={async (query, signal) =>
        (await searchIdentities(query, f.season, { signal })).players
          .filter((player) => player.id !== exclude)
          .map((player) => ({
            id: player.id,
            name: player.name,
            imageUrl: player.image_url,
            meta: player.team,
          }))
      }
      button={
        value ? (
          <PlayerItem item={value} />
        ) : (
          <span className={s.muted}>{tl("duel.search")}</span>
        )
      }
      renderItem={(item) => <PlayerItem item={item} />}
      onSelect={onSelect}
    />
  );
}
const PlayerItem = ({ item }) => (
  <span className={s.menuItem}>
    <Media
      kind="player"
      name={item.name}
      url={item.imageUrl}
      className={`crest ${s.picture}`}
    />
    <span>
      <strong>{item.name}</strong>
      {item.meta && <small>{item.meta}</small>}
    </span>
  </span>
);

/** Club search across every competition (published directory read). */
function useClubSearch() {
  const f = useFootballData();
  const generation = compactGeneration(f.manifest);
  const season = f.season || f.manifest?.defaultSeason;
  return async (query, signal) => {
    const result = await readCompact(
      "clubs",
      { season, leagues: "all", q: query, page: 1, limit: 8, generation },
      { signal },
    );
    return result.data?.clubs || [];
  };
}

/* ------------------------------------------------------ search menu */

/**
 * Dropdown with a search field: suggestions while the query is short, then
 * results (sync or async) as the user types. Arrow keys and Enter pick.
 */
function SearchMenu({
  label,
  button,
  placeholder,
  suggestions = [],
  suggestionsLabel,
  search,
  minLength = 2,
  itemKey = (item) => item.id,
  renderItem,
  onSelect,
}) {
  const { td } = useI18n();
  const resolvedSuggestionsLabel =
    suggestionsLabel || td("club.search.suggestions");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState({
    items: [],
    loading: false,
    error: null,
  });
  const [active, setActive] = useState(0);
  const root = useRef(null),
    input = useRef(null);
  const listId = useId();
  const typed = query.trim().length >= minLength;
  const items = typed ? found.items : suggestions;
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const down = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [open]);
  useEffect(() => {
    setActive(0);
    if (!typed) {
      setFound({ items: [], loading: false, error: null });
      return;
    }
    const controller = new AbortController();
    setFound((previous) => ({ ...previous, loading: true, error: null }));
    const timer = setTimeout(async () => {
      try {
        const result = await search(query.trim(), controller.signal);
        if (!controller.signal.aborted)
          setFound({ items: result, loading: false, error: null });
      } catch (error) {
        if (!controller.signal.aborted)
          setFound({
            items: [],
            loading: false,
            error: error?.message || td("club.search.error"),
          });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `search` is recreated on every render; the query drives the read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, typed]);
  const pick = (item) => {
    onSelect(item);
    setOpen(false);
    setQuery("");
  };
  return (
    <div className={s.menu} ref={root}>
      {label && <span className={s.menuLabel}>{label}</span>}
      <span className={s.menuAnchor}>
        <button
          type="button"
          className={s.menuButton}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <span className={s.menuValue}>{button}</span>
          <Icon name="chevron" />
        </button>
        {open && (
          <div
            className={s.menuPanel}
            role="dialog"
            aria-label={label || placeholder}
          >
            <label className={`home-settings-search ${s.menuSearch}`}>
              <Icon name="search" />
              <input
                ref={input}
                type="search"
                value={query}
                placeholder={placeholder}
                autoComplete="off"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={
                  items[active] ? `${listId}-${active}` : undefined
                }
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setOpen(false);
                  else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setActive((i) => Math.min(items.length - 1, i + 1));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive((i) => Math.max(0, i - 1));
                  } else if (event.key === "Enter" && items[active]) {
                    event.preventDefault();
                    pick(items[active]);
                  }
                }}
              />
            </label>
            <p className={s.menuHint}>
              {!typed
                ? resolvedSuggestionsLabel
                : found.loading
                  ? td("club.search.searching")
                  : found.error
                    ? found.error
                    : items.length
                      ? td(pluralKey("club.search.results", items.length), {
                          count: items.length,
                        })
                      : td("club.search.noResults")}
            </p>
            <ul className={s.menuList} id={listId} role="listbox">
              {items.map((item, i) => (
                <li
                  key={itemKey(item)}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(item)}
                >
                  {renderItem(item)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </span>
    </div>
  );
}

/** One line of a club or competition in a search menu. */
function MenuItem({ item, meta }) {
  return (
    <span className={s.menuItem}>
      <ClubCrest club={item} className={`crest ${s.picture}`} />
      <span>
        <strong>{item.name}</strong>
        {meta && <small>{meta}</small>}
      </span>
    </span>
  );
}
