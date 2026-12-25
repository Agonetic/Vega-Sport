"use client";
// Worldwide Fantasy Leagues hub on /compte (#fantasy):
// - All-countries hub (28+ leagues from USA to France, Spain, Germany, Italy, Portugal,
//   Brazil, Argentina, Mexico, Saudi Arabia, Norway, Sweden, Netherlands, Belgium, etc.)
// - Live API sync (FPL, Cartola FC with team search, Liga Portugal, Saudi Pro League,
//   Eliteserien, Allsvenskan, public Fantrax leagues with team picker)
// - Interactive Squad Builder + Bulk Roster Paste Importer for private-API leagues
//   (MLS Fantasy, MPG, LaLiga Fantasy, Biwenger, Bundesliga Fantasy, Kickbase,
//   Fantacalcio, Scorito, UCL Fantasy, Gran DT, Liga MX, etc.)
import "../../fantasy-club.css";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bookmark,
  Check,
  CircleCheck,
  ClipboardPaste,
  Copy,
  ExternalLink,
  GripVertical,
  Loader2,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { Media } from "../UI.jsx";
import NationalFlag from "../NationalFlag.jsx";
import { pluralKey } from "../../i18n/engine.js";
import {
  FANTASY_BY_ID,
  filterFantasyProviders,
  orderedSecondaryFantasyProviders,
} from "../../services/fantasy-leagues.js";
import {
  buildBookmarkletCode,
  parseImportedRosterParam,
} from "../../services/fantasy-squads.js";
import {
  resolveFantasyRoster,
  searchCartolaTeams,
} from "../../services/fantasy-client.js";
import { searchIdentities } from "../../services/global-search-client.js";
import { countryFlag } from "../../services/home-country.js";
import { localizeCountry } from "../../i18n/countries.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";

function Feedback({ error, saved, children }) {
  if (error) {
    return (
      <p className="account-error account-feedback" role="alert">
        {error}
      </p>
    );
  }
  if (!saved) return null;
  return (
    <p className="account-done account-feedback" role="status">
      <Check size={14} strokeWidth={2.2} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function localizeSyncError(
  code,
  t,
  fallbackKey = "account.fantasy.syncFailed",
) {
  if (code === "INVALID_ID") return t("account.fantasy.invalidId");
  if (code === "TEAM_NOT_FOUND") return t("account.fantasy.teamNotFound");
  if (code === "PICKS_UNAVAILABLE")
    return t("account.fantasy.picksUnavailable");
  if (code === "EMPTY_ROSTER") return t("account.fantasy.pasteEmpty");
  return t(fallbackKey);
}

function CountryBadge({ code }) {
  const flag = countryFlag(code);
  return (
    <span className="account-league-code" aria-hidden="true">
      {flag && (
        <NationalFlag code={flag} name={code} className="account-league-flag" />
      )}
      <span>{code}</span>
    </span>
  );
}

/** Synced squad summary & player chip strip shown under any linked & populated fantasy team. */
function SyncedSquadPanel({
  provider,
  squad,
  f,
  syncing,
  onRefresh,
  onEdit,
  t,
}) {
  const [expanded, setExpanded] = useState(false);
  const matched = squad.players.filter((p) => p.matched);
  const shown = expanded ? squad.players : squad.players.slice(0, 8);
  const moreCount = squad.players.length - shown.length;

  return (
    <div className="account-squad-panel">
      <div className="account-squad-head">
        <div className="account-squad-meta">
          <strong className="account-squad-name">{squad.teamName}</strong>
          <span className="account-squad-stats">
            {squad.managerName && <span>{squad.managerName}</span>}
            {squad.gameweek != null && (
              <span>
                {t("account.fantasy.gameweekShort", { gw: squad.gameweek })}
              </span>
            )}
            {squad.totalPoints != null && (
              <span>
                {t("account.fantasy.pointsShort", {
                  pts: squad.totalPoints.toLocaleString(),
                })}
              </span>
            )}
            {squad.overallRank != null && (
              <span>#{squad.overallRank.toLocaleString()}</span>
            )}
            <span className="account-pill account-pill-ok">
              {t("account.fantasy.matchedCount", {
                matched: matched.length,
                total: squad.players.length,
              })}
            </span>
          </span>
        </div>
        <div className="account-squad-actions">
          {provider.syncMode === "live_api" && onRefresh && (
            <button
              type="button"
              className="account-btn-outline account-btn-sm"
              onClick={onRefresh}
              disabled={syncing}
            >
              <RefreshCw
                size={13}
                strokeWidth={2}
                className={syncing ? "account-spin" : undefined}
                aria-hidden="true"
              />
              <span>{t("account.fantasy.refreshAction")}</span>
            </button>
          )}
          {onEdit && (
            <button
              type="button"
              className="account-btn-outline account-btn-sm"
              onClick={onEdit}
            >
              <Users size={13} strokeWidth={2} aria-hidden="true" />
              <span>{t("account.fantasy.editSquadAction")}</span>
            </button>
          )}
          {matched.length > 0 && (
            <>
              <Link
                prefetch={false}
                href={f.href("/clubs/", { clubsView: "fantasy" })}
                className="account-btn-outline account-btn-sm"
              >
                <span>{t("fantasyClub.analyzeClub")}</span>
              </Link>
              <Link
                prefetch={false}
                href={f.href("/joueurs/", { playersView: "lists" })}
                className="account-btn-ghost account-btn-sm"
              >
                <span>{t("account.fantasy.openWatchlist")}</span>
              </Link>
            </>
          )}
        </div>
      </div>

      <ul className="account-squad-chips">
        {shown.map((p, idx) => {
          const key = p.vegaPlayerId || `${p.externalId || p.name}-${idx}`;
          const label = p.vegaPlayerName || p.webName || p.name;
          const content = (
            <>
              {p.vegaImageUrl && (
                <Media
                  name={label}
                  url={p.vegaImageUrl}
                  kind="player"
                  size={20}
                  className="account-squad-avatar"
                />
              )}
              <span className="account-squad-player-name">{label}</span>
              {p.isCaptain && (
                <span
                  className="account-squad-cap"
                  title={t("account.fantasy.captainLabel")}
                >
                  C
                </span>
              )}
              {p.isBench && (
                <span className="account-squad-bench">
                  {t("account.fantasy.benchShort")}
                </span>
              )}
            </>
          );
          return (
            <li
              key={key}
              className="account-squad-chip"
              data-matched={p.matched ? "true" : "false"}
              data-bench={p.isBench ? "true" : undefined}
              title={p.clubName || undefined}
            >
              {p.vegaPlayerId ? (
                <Link
                  prefetch={false}
                  href={f.href("/joueurs/", { id: p.vegaPlayerId })}
                >
                  {content}
                </Link>
              ) : (
                <span>{content}</span>
              )}
            </li>
          );
        })}
        {moreCount > 0 && (
          <li>
            <button
              type="button"
              className="account-squad-more"
              onClick={() => setExpanded(true)}
            >
              +{moreCount}
            </button>
          </li>
        )}
        {expanded && squad.players.length > 8 && (
          <li>
            <button
              type="button"
              className="account-squad-more"
              onClick={() => setExpanded(false)}
            >
              {t("account.fantasy.showLess")}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Inline Search + Paste Squad Builder for non-public-API countries (USA MLS, France MPG, Spain LaLiga, etc.). */
function SquadImportBuilder({
  provider,
  existingSquad,
  season,
  onSave,
  onClose,
  t,
}) {
  const [tab, setTab] = useState("search");
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);
  const bookmarkletHref = useMemo(() => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return buildBookmarkletCode(origin, provider.id);
  }, [provider.id]);
  // React replaces a `javascript:` address given in the markup by one that only throws: dragged to the bookmarks bar,
  // the link did nothing. A bookmarklet is such an address by nature, and this one is ours: set on the element itself.
  const bookmarkletRef = useCallback(
    (link) => link?.setAttribute("href", bookmarkletHref),
    [bookmarkletHref],
  );
  const [players, setPlayers] = useState(() => existingSquad?.players || []);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [unmatched, setUnmatched] = useState([]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return undefined;
    }
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchIdentities(q, season, {
          signal: controller.signal,
        });
        if (active) setSearchResults(res.players || []);
      } catch {
        if (active) setSearchResults([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 240);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, season]);

  function addPickedPlayer(cand) {
    if (!cand?.id) return;
    if (players.some((p) => p.vegaPlayerId === cand.id)) return;
    if (players.length >= 30) return;
    setPlayers((prev) => [
      ...prev,
      {
        externalId: cand.id,
        name: cand.name,
        webName: cand.name,
        clubName: cand.meta || "",
        position: "",
        isCaptain: prev.length === 0,
        isViceCaptain: false,
        isBench: false,
        vegaPlayerId: cand.id,
        vegaPlayerName: cand.name,
        vegaImageUrl: cand.imageUrl || "",
        vegaTeamId: "",
        matched: true,
      },
    ]);
    setSearchQuery("");
    setSearchResults([]);
    setError("");
  }

  function removePlayer(index) {
    setPlayers((prev) => prev.filter((_, i) => i !== index));
  }

  function toggleCaptain(index) {
    setPlayers((prev) =>
      prev.map((p, i) => ({
        ...p,
        isCaptain: i === index ? !p.isCaptain : false,
      })),
    );
  }

  async function handlePasteImport() {
    setError("");
    setUnmatched([]);
    if (!pasteText.trim()) {
      setError(t("account.fantasy.pasteEmpty"));
      return;
    }
    setImporting(true);
    const res = await resolveFantasyRoster({
      providerId: provider.id,
      text: pasteText,
      season,
    });
    setImporting(false);
    if (!res.ok) {
      setError(localizeSyncError(res.code, t, "account.fantasy.pasteFailed"));
      return;
    }
    const matched = res.players.filter((p) => p.matched);
    const missed = res.players.filter((p) => !p.matched).map((p) => p.name);
    setUnmatched(missed);
    if (matched.length) {
      setPlayers((prev) => {
        const next = [...prev];
        for (const p of matched) {
          if (next.length >= 30) break;
          if (!next.some((x) => x.vegaPlayerId === p.vegaPlayerId))
            next.push(p);
        }
        return next;
      });
      setPasteText("");
      setTab("search");
    } else {
      setError(t("account.fantasy.noPlayersMatched"));
    }
  }

  async function handleSaveSquad() {
    if (!players.length) {
      setError(t("account.fantasy.emptySquadSave"));
      return;
    }
    // Enrich any search-picked players missing vegaTeamId via server resolver so fixture badges light up too.
    const needsClubIds = players.filter((p) => p.vegaPlayerId && !p.vegaTeamId);
    let finalPlayers = players;
    if (needsClubIds.length) {
      setImporting(true);
      const res = await resolveFantasyRoster({
        providerId: provider.id,
        names: needsClubIds.map((p) => p.vegaPlayerName || p.name),
        season,
      });
      setImporting(false);
      if (res.ok && Array.isArray(res.players)) {
        const teamByPlayerId = new Map(
          res.players
            .filter((p) => p.vegaPlayerId && p.vegaTeamId)
            .map((p) => [p.vegaPlayerId, p.vegaTeamId]),
        );
        finalPlayers = players.map((p) => ({
          ...p,
          vegaTeamId: p.vegaTeamId || teamByPlayerId.get(p.vegaPlayerId) || "",
        }));
      }
    }
    onSave(finalPlayers);
  }

  return (
    <div className="account-builder">
      <div className="account-builder-head">
        <div className="account-choice account-builder-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "search"}
            aria-pressed={tab === "search"}
            onClick={() => setTab("search")}
          >
            <Search size={13} strokeWidth={2} aria-hidden="true" />
            <span>{t("account.fantasy.tabSearch")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "paste"}
            aria-pressed={tab === "paste"}
            onClick={() => setTab("paste")}
          >
            <ClipboardPaste size={13} strokeWidth={2} aria-hidden="true" />
            <span>{t("account.fantasy.tabPaste")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "bookmarklet"}
            aria-pressed={tab === "bookmarklet"}
            onClick={() => setTab("bookmarklet")}
          >
            <MousePointerClick size={13} strokeWidth={2} aria-hidden="true" />
            <span>{t("account.fantasy.tabBookmarklet")}</span>
          </button>
        </div>
        <button
          type="button"
          className="account-btn-ghost account-btn-sm"
          onClick={onClose}
        >
          <X size={14} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      {tab === "search" ? (
        <div className="account-builder-search">
          <div className="account-input-wrap">
            <input
              type="search"
              className="account-input account-input-sm"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("account.fantasy.searchPlayerPlaceholder")}
              autoComplete="off"
            />
            {searching && (
              <Loader2
                size={14}
                className="account-input-icon account-spin"
                aria-hidden="true"
              />
            )}
          </div>
          {searchResults.length > 0 && (
            <ul className="account-builder-results">
              {searchResults.map((cand) => {
                const added = players.some((p) => p.vegaPlayerId === cand.id);
                return (
                  <li key={cand.id}>
                    <button
                      type="button"
                      className="account-builder-result"
                      disabled={added}
                      onClick={() => addPickedPlayer(cand)}
                    >
                      <Media
                        name={cand.name}
                        url={cand.imageUrl}
                        kind="player"
                        size={24}
                      />
                      <span className="account-builder-result-copy">
                        <strong>{cand.name}</strong>
                        {cand.meta && <small>{cand.meta}</small>}
                      </span>
                      <span className="account-builder-add">
                        {added ? (
                          <Check size={13} strokeWidth={2.4} />
                        ) : (
                          <Plus size={14} strokeWidth={2} />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : tab === "paste" ? (
        <div className="account-builder-paste">
          <textarea
            className="account-textarea"
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={t("account.fantasy.pastePlaceholder")}
          />
          <div className="account-builder-paste-bar">
            <span className="account-hint">
              {t("account.fantasy.pasteHint")}
            </span>
            <button
              type="button"
              className="account-btn-outline account-btn-sm"
              onClick={handlePasteImport}
              disabled={importing || !pasteText.trim()}
            >
              {importing && (
                <Loader2
                  size={13}
                  className="account-spin"
                  aria-hidden="true"
                />
              )}
              <span>{t("account.fantasy.importAction")}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="fs-root fs-import">
          <div className="fs-drag">
            <a
              className="fs-bm"
              draggable="true"
              ref={bookmarkletRef}
              onClick={(e) => e.preventDefault()}
            >
              <GripVertical size={14} aria-hidden="true" />
              <Bookmark size={14} aria-hidden="true" />
              <span>{t("account.fantasy.bookmarkletBtn")}</span>
            </a>
            <span className="fc-muted">
              {t("account.fantasy.bookmarkletTitle")}
            </span>
            <button
              type="button"
              className="fc-btn fc-btn--sm fc-end"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(bookmarkletHref)
                  .then(() => {
                    setCopiedBookmarklet(true);
                    window.setTimeout(() => setCopiedBookmarklet(false), 2200);
                  })
                  .catch(() => {});
              }}
            >
              <Copy size={12} aria-hidden="true" />
              <span>
                {copiedBookmarklet
                  ? t("account.fantasy.bookmarkletCopied")
                  : t("account.fantasy.bookmarkletCopy")}
              </span>
            </button>
          </div>
          <p className="account-hint">{t("account.fantasy.bookmarkletDesc")}</p>
          <div className="fc-pills">
            {[
              "MPG",
              "LaLiga Fantasy",
              "Biwenger",
              "Kickbase",
              "Bundesliga",
              "Fantacalcio",
              "MLS",
              "UCL",
            ].map((s) => (
              <span key={s} className="fc-pill">
                {s}
              </span>
            ))}
          </div>
          <p className="fs-note">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>{t("account.fantasy.bookmarkletPrivacy")}</span>
          </p>
        </div>
      )}

      {unmatched.length > 0 && (
        <p className="account-hint">
          {t("account.fantasy.unmatchedNote", { names: unmatched.join(", ") })}
        </p>
      )}
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}

      {players.length > 0 && (
        <ul className="account-squad-chips account-builder-chips">
          {players.map((p, idx) => (
            <li
              key={p.vegaPlayerId || `${p.name}-${idx}`}
              className="account-squad-chip is-editable"
              data-matched="true"
            >
              <button
                type="button"
                className={`account-cap-toggle${p.isCaptain ? " is-captain" : ""}`}
                title={t("account.fantasy.toggleCaptainAria")}
                onClick={() => toggleCaptain(idx)}
              >
                C
              </button>
              <span className="account-squad-player-name">
                {p.vegaPlayerName || p.name}
              </span>
              <button
                type="button"
                className="account-chip-remove"
                aria-label={t("account.fantasy.removePlayerAria", {
                  name: p.vegaPlayerName || p.name,
                })}
                onClick={() => removePlayer(idx)}
              >
                <X size={12} strokeWidth={2.2} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="account-builder-foot">
        <span className="account-hint">
          {t("account.fantasy.selectedCount", {
            count: players.length,
            max: 30,
          })}
        </span>
        <div className="account-builder-actions">
          <button
            type="button"
            className="account-btn-ghost account-btn-sm"
            onClick={onClose}
          >
            {t("account.cancel")}
          </button>
          <button
            type="button"
            className="account-button account-btn-sm"
            onClick={handleSaveSquad}
            disabled={importing || !players.length}
          >
            {importing && (
              <Loader2 size={13} className="account-spin" aria-hidden="true" />
            )}
            <span>{t("account.fantasy.saveSquadAction")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function FantasyProviderRow({
  provider,
  linkedId,
  squad,
  fantasy,
  f,
  lang,
  t,
}) {
  const [draft, setDraft] = useState(linkedId || "");
  const [error, setError] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const [builderOpen, setBuilderOpen] = useState(false);
  const [fantraxTeams, setFantraxTeams] = useState(null);
  const [fantraxTeamId, setFantraxTeamId] = useState("");
  const [cartolaSearchOpen, setCartolaSearchOpen] = useState(false);
  const [cartolaQuery, setCartolaQuery] = useState("");
  const [cartolaHits, setCartolaHits] = useState([]);
  const [cartolaBusy, setCartolaBusy] = useState(false);
  const inputId = useId();
  // The form opens on demand: a list of thirty empty fields says nothing.
  const [asked, setAsked] = useState(false);
  const field = useRef(null);
  const open = asked || Boolean(linkedId);

  useEffect(() => {
    setDraft(linkedId || "");
  }, [linkedId]);
  useEffect(() => {
    if (asked) field.current?.focus({ preventScroll: true });
  }, [asked]);

  useEffect(() => {
    if (!cartolaSearchOpen || provider.id !== "cartola") return undefined;
    const q = cartolaQuery.trim();
    if (q.length < 2) {
      setCartolaHits([]);
      setCartolaBusy(false);
      return undefined;
    }
    let live = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setCartolaBusy(true);
      const res = await searchCartolaTeams(q, { signal: controller.signal });
      if (live) {
        setCartolaHits(res.teams || []);
        setCartolaBusy(false);
      }
    }, 260);
    return () => {
      live = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [cartolaQuery, cartolaSearchOpen, provider.id]);

  const isLive = provider.syncMode === "live_api";
  const syncing = fantasy.syncingId === provider.id;
  const dirty = draft.trim() !== (linkedId || "");

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSavedMsg("");
    setFantraxTeams(null);

    if (isLive) {
      const res = await fantasy.syncLive(provider.id, draft);
      if (!res.ok) {
        setError(localizeSyncError(res.code, t));
        return;
      }
      if (res.needsTeamSelection) {
        setFantraxTeams(res.teams || []);
        setFantraxTeamId(res.teams?.[0]?.id || "");
        return;
      }
      setDraft(res.id);
      setSavedMsg(
        t("account.fantasy.syncedSummary", {
          matched: res.matchedCount ?? 0,
          total: res.totalCount ?? 0,
        }),
      );
      return;
    }

    const res = fantasy.saveLink(provider.id, draft);
    if (!res.ok) {
      setError(t("account.fantasy.invalidId"));
      return;
    }
    setDraft(res.id);
    setSavedMsg(t("account.fantasy.savedStatus"));
    setBuilderOpen(true);
  }

  async function handleFantraxPick() {
    if (!fantraxTeamId) return;
    setError("");
    const res = await fantasy.syncLive(provider.id, draft, {
      subTeamId: fantraxTeamId,
    });
    if (!res.ok) {
      setError(localizeSyncError(res.code, t));
      return;
    }
    setFantraxTeams(null);
    setDraft(res.id);
    setSavedMsg(
      t("account.fantasy.syncedSummary", {
        matched: res.matchedCount ?? 0,
        total: res.totalCount ?? 0,
      }),
    );
  }

  async function handleRefresh() {
    setError("");
    setSavedMsg("");
    const res = await fantasy.syncLive(provider.id, linkedId || draft);
    if (!res.ok) {
      setError(localizeSyncError(res.code, t));
      return;
    }
    if (!res.needsTeamSelection) {
      setSavedMsg(
        t("account.fantasy.syncedSummary", {
          matched: res.matchedCount ?? 0,
          total: res.totalCount ?? 0,
        }),
      );
    }
  }

  return (
    <li className="account-league" data-linked={linkedId ? "true" : undefined}>
      <CountryBadge code={provider.country} />
      <div className="account-league-meta">
        <div className="account-league-head">
          <b className="account-league-name">{provider.shortName}</b>
          {squad?.players?.length ? (
            <span className="account-pill account-pill-ok">
              <Check size={12} strokeWidth={2.4} aria-hidden="true" />
              {t("account.fantasy.playersBadge", {
                count: squad.players.length,
              })}
            </span>
          ) : linkedId ? (
            <span className="account-pill account-pill-ok">
              <Check size={12} strokeWidth={2.4} aria-hidden="true" />
              {t("account.fantasy.linkedBadge")}
            </span>
          ) : isLive ? (
            <span className="account-pill account-pill-accent">
              {t("account.fantasy.syncReadyBadge")}
            </span>
          ) : (
            <span className="account-pill account-pill-muted">
              {t("account.fantasy.squadImportBadge")}
            </span>
          )}
          <a
            href={provider.officialUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="account-league-ext"
            aria-label={provider.name}
          >
            <ExternalLink size={12} strokeWidth={1.8} aria-hidden="true" />
          </a>
        </div>
        <p className="account-hint">
          {provider.name} · {provider.competition} ·{" "}
          {localizeCountry(provider.country, lang)}
        </p>
      </div>

      {!open && (
        <button
          type="button"
          className="account-btn-outline"
          aria-label={`${t("account.fantasy.linkAction")} ${provider.name}`}
          onClick={() => setAsked(true)}
        >
          {t("account.fantasy.linkAction")}
        </button>
      )}
      {open && (
        <form
          className="account-league-form"
          onSubmit={handleSubmit}
          noValidate
        >
          <input
            id={inputId}
            ref={field}
            aria-label={provider.name}
            type="text"
            inputMode={provider.idKind === "numeric" ? "numeric" : "text"}
            className="account-input account-input-sm"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setError("");
              setSavedMsg("");
            }}
            placeholder={t("account.fantasy.teamPlaceholder", {
              example: provider.placeholder,
            })}
            aria-invalid={error ? "true" : undefined}
            autoComplete="off"
            spellCheck="false"
          />
          <button
            type="submit"
            className={
              isLive
                ? "account-button account-btn-sm"
                : "account-btn-outline account-btn-sm"
            }
            disabled={syncing || !draft.trim() || (!isLive && !dirty)}
          >
            {syncing && (
              <Loader2 size={13} className="account-spin" aria-hidden="true" />
            )}
            <span>
              {isLive ? t("account.fantasy.syncAction") : t("account.save")}
            </span>
          </button>
          {!isLive && (
            <button
              type="button"
              className="account-btn-outline account-btn-sm"
              onClick={() => setBuilderOpen((open) => !open)}
            >
              <Users size={13} strokeWidth={1.9} aria-hidden="true" />
              <span>{t("account.fantasy.squadAction")}</span>
            </button>
          )}
          {linkedId && (
            <button
              type="button"
              className="account-btn-ghost account-btn-sm"
              onClick={() => {
                fantasy.removeLink(provider.id);
                setDraft("");
                setError("");
                setSavedMsg("");
                setBuilderOpen(false);
                setFantraxTeams(null);
                setAsked(false);
              }}
            >
              {t("account.fantasy.disconnect")}
            </button>
          )}
        </form>
      )}

      {open && !linkedId && provider.id === "fpl" && (
        <p className="account-league-extra account-hint">
          {t("account.fantasy.findIdAnswer")}
        </p>
      )}
      {open && provider.id === "cartola" && (
        <div className="account-league-extra">
          <button
            type="button"
            className="account-help-trigger"
            onClick={() => setCartolaSearchOpen((v) => !v)}
          >
            <Search size={13} strokeWidth={2} aria-hidden="true" />
            <span>{t("account.fantasy.cartolaFindTeam")}</span>
          </button>
          {cartolaSearchOpen && (
            <div className="account-cartola-search">
              <input
                type="search"
                className="account-input account-input-sm"
                value={cartolaQuery}
                onChange={(e) => setCartolaQuery(e.target.value)}
                placeholder={t("account.fantasy.cartolaSearchPlaceholder")}
              />
              {cartolaBusy && (
                <Loader2
                  size={14}
                  className="account-spin"
                  aria-hidden="true"
                />
              )}
              {cartolaHits.length > 0 && (
                <ul className="account-builder-results">
                  {cartolaHits.map((hit) => (
                    <li key={hit.timeId || hit.slug}>
                      <button
                        type="button"
                        className="account-builder-result"
                        onClick={async () => {
                          const target = hit.slug || hit.timeId;
                          setDraft(target);
                          setCartolaSearchOpen(false);
                          setCartolaHits([]);
                          setError("");
                          const res = await fantasy.syncLive("cartola", target);
                          if (!res.ok) setError(localizeSyncError(res.code, t));
                          else {
                            setDraft(res.id);
                            setSavedMsg(
                              t("account.fantasy.syncedSummary", {
                                matched: res.matchedCount ?? 0,
                                total: res.totalCount ?? 0,
                              }),
                            );
                          }
                        }}
                      >
                        <span className="account-builder-result-copy">
                          <strong>{hit.name}</strong>
                          <small>{hit.managerName || hit.slug}</small>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {fantraxTeams && fantraxTeams.length > 0 && (
        <div className="account-league-extra account-fantrax-pick">
          <label className="account-hint" htmlFor={`${inputId}-ftx`}>
            {t("account.fantasy.fantraxChooseTeam")}
          </label>
          <div className="account-inline-form">
            <select
              id={`${inputId}-ftx`}
              className="account-input account-input-sm"
              value={fantraxTeamId}
              onChange={(e) => setFantraxTeamId(e.target.value)}
            >
              {fantraxTeams.map((tm) => (
                <option key={tm.id} value={tm.id}>
                  {tm.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="account-button account-btn-sm"
              onClick={handleFantraxPick}
              disabled={syncing || !fantraxTeamId}
            >
              {t("account.fantasy.syncAction")}
            </button>
          </div>
        </div>
      )}

      <Feedback error={error} saved={Boolean(savedMsg)}>
        {savedMsg}
      </Feedback>

      {squad?.players?.length > 0 && !builderOpen && (
        <div className="account-league-extra">
          <SyncedSquadPanel
            provider={provider}
            squad={squad}
            f={f}
            syncing={syncing}
            onRefresh={isLive ? handleRefresh : null}
            onEdit={!isLive ? () => setBuilderOpen(true) : null}
            t={t}
          />
        </div>
      )}

      {builderOpen && !isLive && (
        <div className="account-league-extra">
          <SquadImportBuilder
            provider={provider}
            existingSquad={squad}
            season={f.season}
            onClose={() => setBuilderOpen(false)}
            onSave={(pickedPlayers) => {
              const id = linkedId || draft.trim() || `${provider.id}-xi`;
              const out = fantasy.saveManualSquad(
                provider.id,
                id,
                pickedPlayers,
                {
                  teamName: linkedId || draft.trim() || provider.shortName,
                },
              );
              if (out.ok) {
                setDraft(out.id);
                setBuilderOpen(false);
                setSavedMsg(
                  t("account.fantasy.squadSavedSummary", {
                    count: pickedPlayers.length,
                  }),
                );
              } else {
                setError(t("account.fantasy.invalidId"));
              }
            }}
            t={t}
          />
        </div>
      )}
    </li>
  );
}

const SHOWN = 8;

export default function AccountFantasySection({ page }) {
  const { lang, t } = useI18n();
  const { f, fantasy } = page;
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [incoming, setIncoming] = useState(null);
  const [importBanner, setImportBanner] = useState(null);

  // Handle incoming 1-click bookmarklet imports (?fantasyImport=<providerId>&roster=<names>)
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const providerId = sp.get("fantasyImport") || "";
    const roster = parseImportedRosterParam(sp.get("roster") || "");
    if (!providerId || !FANTASY_BY_ID[providerId] || !roster) return;
    setIncoming({ providerId, roster });
    // Clean URL params immediately so reloads do not re-trigger import
    sp.delete("fantasyImport");
    sp.delete("roster");
    const nextSearch = sp.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname +
        (nextSearch ? `?${nextSearch}` : "") +
        "#fantasy",
    );
  }, []);

  useEffect(() => {
    if (!incoming) return undefined;
    const { providerId, roster } = incoming;
    const banner = {
      providerId,
      count: roster.split("\n").filter(Boolean).length,
    };
    setImportBanner(banner);
    let alive = true;
    resolveFantasyRoster({
      providerId,
      text: roster,
      season: f.season,
    }).then((res) => {
      if (!alive) return;
      if (!res.ok) {
        setImportBanner({
          ...banner,
          error: localizeSyncError(res.code, t, "account.fantasy.pasteFailed"),
          retry: true,
        });
        return;
      }
      const matched = res.players.filter((p) => p.matched);
      if (!matched.length) {
        setImportBanner({
          ...banner,
          error: t("account.fantasy.noPlayersMatched"),
        });
        return;
      }
      fantasy.saveManualSquad(
        providerId,
        FANTASY_BY_ID[providerId].shortName,
        matched,
        {
          teamName: FANTASY_BY_ID[providerId].shortName,
        },
      );
      setImportBanner({ ...banner, done: true, matched: matched.length });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  // One list: the linked games, then Fantasy Premier League, then the games of the person's country.
  const providers = useMemo(() => {
    const every = [
      FANTASY_BY_ID.fpl,
      ...orderedSecondaryFantasyProviders({
        country: f.preferences.homeCountry || "",
        lang,
        linked: fantasy.links,
      }),
    ];
    const linked = (provider) => Boolean(fantasy.links[provider.id]);
    return [...every.filter(linked), ...every.filter((p) => !linked(p))];
  }, [f.preferences.homeCountry, lang, fantasy.links]);
  const filtered = useMemo(
    () =>
      filterFantasyProviders(providers, {
        query,
        countryName: (code) => localizeCountry(code, lang),
      }),
    [providers, query, lang],
  );
  const visible =
    showAll || query.trim()
      ? filtered
      : filtered.filter((p, i) => i < SHOWN || fantasy.links[p.id]);
  const remaining = filtered.length - visible.length;

  return (
    <div id="fantasy" className="account-fantasy">
      {importBanner && (
        <div
          className="fc-strip"
          data-tone={importBanner.error ? "neg" : "pos"}
          role={importBanner.error ? "alert" : "status"}
        >
          {importBanner.error ? (
            <AlertTriangle size={16} aria-hidden="true" />
          ) : (
            <CircleCheck size={16} aria-hidden="true" />
          )}
          <span>
            {importBanner.error || importBanner.done
              ? `${FANTASY_BY_ID[importBanner.providerId]?.shortName} · ${
                  importBanner.error ||
                  t("account.fantasy.syncedSummary", {
                    matched: importBanner.matched,
                    total: importBanner.count,
                  })
                }`
              : t("account.fantasy.importBanner", {
                  count: importBanner.count,
                })}
          </span>
          {importBanner.retry && (
            <button
              type="button"
              className="fc-btn fc-btn--sm fc-end"
              onClick={() => setIncoming({ ...incoming })}
            >
              <span>{t("errors.retry")}</span>
            </button>
          )}
          {importBanner.done && (
            <Link
              prefetch={false}
              href={f.href("/clubs/", { clubsView: "fantasy" })}
              className="fc-btn fc-btn--sm fc-end"
            >
              <span>{t("fantasyClub.analyzeClub")}</span>
            </Link>
          )}
          <button
            type="button"
            className="fc-btn fc-btn--icon"
            aria-label={t("ui.close")}
            onClick={() => setImportBanner(null)}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}
      <label className="follow-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder={t("account.fantasy.searchLeaguesPlaceholder")}
          aria-label={t("account.fantasy.searchLeaguesPlaceholder")}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {visible.length > 0 ? (
        <ul className="account-league-list">
          {visible.map((provider) => (
            <FantasyProviderRow
              key={provider.id}
              provider={provider}
              linkedId={fantasy.links[provider.id] || ""}
              squad={fantasy.squads[provider.id] || null}
              fantasy={fantasy}
              f={f}
              lang={lang}
              t={t}
            />
          ))}
        </ul>
      ) : (
        <p className="follow-none">{t("account.fantasy.noLeaguesFound")}</p>
      )}
      {remaining > 0 && (
        <button
          type="button"
          className="account-btn-outline account-show-leagues"
          onClick={() => setShowAll(true)}
        >
          {t(pluralKey("account.showMore", remaining), { count: remaining })}
        </button>
      )}
    </div>
  );
}
