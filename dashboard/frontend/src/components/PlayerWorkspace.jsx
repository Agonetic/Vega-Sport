"use client";
import { Modal, Skeleton } from "./UI.jsx";
import React, {
  lazy,
  Suspense,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import { useSearchParams } from "next/navigation";
import { useStaticQuery } from "../hooks/useStaticRender.js";
import PlayerDirectory, {
  DirectoryFilters,
  setForm,
} from "./PlayerDirectory.jsx";
import { directoryStyles } from "./directory-board-styles.js";
import { Filters, QueryField } from "./Layout.jsx";
import { ResearchLists, ResearchTabs, useHasSaved } from "./ResearchUI.jsx";
import { formFilter } from "../services/player-form.js";
import { useFootballData } from "../hooks/FootballContext.jsx";
import SeasonSelect from "./SeasonSelect.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import PlanGate, { LockMark } from "./PlanGate.jsx";
const PlayerReplacements = lazy(() => import("./PlayerReplacements.jsx"));
const Finds = lazy(() => import("./tools/Finds.jsx"));
const PlayerCompare = lazy(() => import("./tools/PlayerCompare.jsx"));
const Transfer = lazy(() => import("./tools/Transfer.jsx"));
const phoneQuery = "(max-width: 640px)";
function listenForPhoneChange(notify) {
  const query = window.matchMedia(phoneQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export default function PlayerWorkspace({ resource, view, duel, ...props }) {
  const { t } = useI18n();
  const params = useStaticQuery(useSearchParams()),
    hasSaved = useHasSaved("players");
  const items = [
    ...(hasSaved ? [["lists", t("players.myLists")]] : []),
    ["table", t("players.performancesTab")],
    ["finds", t("nav.finds")],
    [
      "replace",
      t("players.replacementTab"),
      <LockMark key="lock" feature="replacements" />,
    ],
    ["compare", t("research.compare")],
    ["transfer", t("nav.transfer")],
    ...(hasSaved ? [] : [["lists", t("players.myLists")]]),
  ];
  const f = useFootballData();
  // These three read the season only: the directory's filters would promise more.
  const tool = ["finds", "compare", "transfer"].includes(view);
  const seasonOnly = tool || view === "replace";
  const isTable = view === "table";
  const advanced = useState(false);
  const panelId = useId();
  const phone = useSyncExternalStore(
    listenForPhoneChange,
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
  const closeFilters = () => advanced[1](false);
  const renderSheet = (fields, count, clear) => (
    <Modal
      className="pd-filter-sheet"
      title={t("filters.advanced")}
      onClose={closeFilters}
      footer={
        <>
          <button
            type="button"
            className="filter-reset-button"
            disabled={!count}
            onClick={clear}
          >
            {t("ui.reset")}
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={closeFilters}
          >
            {t("directory.showPlayers")}
          </button>
        </>
      }
    >
      {fields}
    </Modal>
  );
  const filterProps = {
    kind: "players",
    advanced,
    panelId,
    extraCount: isTable
      ? Number(formFilter(params) !== "all") + Number(props.fantasyOnly)
      : 0,
  };
  const reset = () => {
    if (!isTable) return;
    if (props.fantasyOnly) props.onFantasyOnly(false);
    if (formFilter(params) !== "all") setForm("all");
  };
  const change = (value) => {
    const url = new URL(window.location.href);
    url.searchParams.set("playersView", value);
    if (value !== "compare") url.searchParams.delete("duel");
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  return (
    <>
      <style href="vega-directory-board" precedence="directory">
        {directoryStyles}
      </style>
      <h1 className="sr-only">{t("nav.players")}</h1>
      <div className="players-tabs-row" data-secondary-nav="row">
        {view === "transfer" ? null : seasonOnly ? (
          <div className="players-bar">
            <SeasonSelect
              value={f.season}
              seasons={f.manifest.seasons.map(({ id }) => id)}
              onChange={f.changeSeason}
            />
          </div>
        ) : (
          <Filters part="bar" {...filterProps} />
        )}
        <ResearchTabs
          label={t("players.viewsAria")}
          value={view}
          items={items}
          onChange={change}
          panelId="player-workspace-panel"
        />
        {!seasonOnly && (
          <label className="home-settings-search players-search">
            <QueryField
              bare
              label={t("players.filterAria")}
              placeholder={t("directory.search")}
            />
          </label>
        )}
        {!seasonOnly && (
          <Filters
            part="body"
            {...filterProps}
            onReset={reset}
            renderSheet={phone ? renderSheet : undefined}
          >
            {isTable && (
              <DirectoryFilters
                minimum={props.minimum}
                fantasyOnly={props.fantasyOnly}
                onFantasyOnly={props.onFantasyOnly}
              />
            )}
          </Filters>
        )}
      </div>
      <div
        id="player-workspace-panel"
        role="tabpanel"
        aria-label={items.find(([key]) => key === view)[1]}
      >
        {resource?.loading ? (
          <Skeleton
            data-page-loading=""
            kind={view === "table" ? "table" : "block"}
            lines={view === "table" ? 10 : 4}
            label={
              view === "table"
                ? t("players.loadingPlayers")
                : t("players.loadingCohort")
            }
          />
        ) : resource?.error ? (
          <div role="alert">
            {resource.error}{" "}
            <button onClick={resource.retry}>{t("errors.retry")}</button>
          </div>
        ) : (
          <>
            {resource?.refreshing && (
              <p className="notice" role="status">
                {t("players.refreshingPlayers")}
              </p>
            )}
            {resource?.refreshError && (
              <p className="notice notice-warning" role="status">
                {t("ui.lastPublicationShown")}{" "}
                <button onClick={resource.retry}>{t("errors.retry")}</button>
              </p>
            )}
            {view === "table" && <PlayerDirectory {...props} />}
            {view === "replace" && (
              <Suspense
                fallback={
                  <Skeleton
                    data-page-loading=""
                    label={t("players.loadingAnalysis")}
                  />
                }
              >
                <PlanGate
                  feature="replacements"
                  title={t("players.replacementTab")}
                  says="replacements"
                  art="orbit"
                >
                  <PlayerReplacements fallback={props.rows?.[0]} />
                </PlanGate>
              </Suspense>
            )}
            {tool && (
              <Suspense
                fallback={
                  <Skeleton
                    data-page-loading=""
                    label={t("players.loadingAnalysis")}
                    lines={8}
                  />
                }
              >
                {view === "finds" ? (
                  <Finds />
                ) : view === "transfer" ? (
                  <Transfer />
                ) : (
                  <PlayerCompare ids={duel} />
                )}
              </Suspense>
            )}
            {view === "lists" && <ResearchLists kind="players" />}
          </>
        )}
      </div>
    </>
  );
}
