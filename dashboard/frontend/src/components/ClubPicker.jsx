"use client";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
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
  const { t, td } = useI18n();
  return (
    <SearchMenu
      label={label}
      placeholder={td("club.compare.placeholder")}
      suggestionsLabel={suggestionsLabel}
      suggestions={suggestions}
      exclude={exclude}
      button={
        value ? (
          <MenuItem item={value} />
        ) : (
          <span className={s.muted}>
            {loading ? t("clubs.loadingTeam") : td("club.compare.chooseClub")}
          </span>
        )
      }
      onSelect={onSelect}
    />
  );
}

/** The same menu for a player; `value`: { id, name, imageUrl, meta }. */
export function PlayerPicker({ value, exclude, label, suggestions, onSelect }) {
  const { tl } = useTools();
  return (
    <SearchMenu
      label={label}
      placeholder={tl("duel.search")}
      suggestions={suggestions}
      player
      exclude={exclude}
      button={
        value ? (
          <MenuItem player item={value} />
        ) : (
          <span className={s.muted}>{tl("duel.search")}</span>
        )
      }
      onSelect={onSelect}
    />
  );
}

async function searchItems({ term, season, generation, player, lang }, signal) {
  if (player) {
    const { players } = await searchIdentities(term, season, {
      signal,
      generation,
    });
    return players.map(({ id, name, imageUrl, meta }) => ({
      id,
      name,
      imageUrl,
      meta,
    }));
  }
  const result = await readCompact(
    "clubs",
    { season, leagues: "all", q: term, page: 1, limit: 8, generation },
    { signal },
  );
  return (result.data?.clubs || []).map(
    ({ id, name, imageUrl, country, league }) => ({
      id,
      name,
      imageUrl,
      meta: [
        country && (localizeCountry(country, lang) || countryLabel(country)),
        league,
      ]
        .filter(Boolean)
        .join(" · "),
    }),
  );
}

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
  player = false,
  exclude,
  onSelect,
}) {
  const { td, lang } = useI18n();
  const f = useFootballData();
  const season = f.season || f.manifest?.defaultSeason;
  const generation = compactGeneration(f.manifest);
  const resolvedSuggestionsLabel =
    suggestionsLabel || td("club.search.suggestions");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [cursor, setActive] = useState(0);
  const term = query.trim();
  const request = useMemo(
    () =>
      term.length >= 2 ? { term, season, generation, player, lang } : null,
    [term, season, generation, player, lang],
  );
  const result = found?.request === request ? found : null;
  const choices = request ? result?.items || [] : suggestions;
  const items = exclude
    ? choices.filter((item) => item.id !== exclude)
    : choices;
  const active = cursor < items.length ? cursor : 0;
  const root = useRef(null),
    input = useRef(null);
  const listId = useId();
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
    if (!request) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const items = await searchItems(request, controller.signal);
        if (!controller.signal.aborted) setFound({ request, items });
      } catch (error) {
        if (!controller.signal.aborted) setFound({ request, error });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);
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
            <label className="home-settings-search">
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
                    if (items.length)
                      setActive(Math.min(items.length - 1, active + 1));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setActive(Math.max(0, active - 1));
                  } else if (event.key === "Enter" && items[active]) {
                    event.preventDefault();
                    pick(items[active]);
                  }
                }}
              />
            </label>
            <p className={s.menuHint}>
              {!request
                ? resolvedSuggestionsLabel
                : !result
                  ? td("club.search.searching")
                  : !result.items
                    ? result.error?.message || td("club.search.error")
                    : items.length
                      ? td(pluralKey("club.search.results", items.length), {
                          count: items.length,
                        })
                      : td("club.search.noResults")}
            </p>
            <ul className={s.menuList} id={listId} role="listbox">
              {items.map((item, i) => (
                <li
                  key={item.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(item)}
                >
                  <MenuItem item={item} player={player} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </span>
    </div>
  );
}

function MenuItem({ item, player }) {
  const className = `crest ${s.picture}`;
  return (
    <span className={s.menuItem}>
      {player ? (
        <Media
          kind="player"
          name={item.name}
          url={item.imageUrl}
          className={className}
        />
      ) : (
        <ClubCrest club={item} className={className} />
      )}
      <span>
        <strong>{item.name}</strong>
        {item.meta && <small>{item.meta}</small>}
      </span>
    </span>
  );
}
