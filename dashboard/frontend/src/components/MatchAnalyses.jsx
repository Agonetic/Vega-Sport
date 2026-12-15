"use client";
/* The « Analyses » tab, all on one page: the pass networks, how each team played, the players
 * whose actions weighed most and where each team (or player) acted (who dominated minute by
 * minute is a view of the Résumé's chart, the two halves the period choice of « Statistiques »). Everything answers the pointer: a minute, a player, a link, a zone; a
 * player clicked opens his performance of the match. */
import React, { useMemo, useState } from "react";
import { Card, Empty, Media, Skeleton } from "./UI.jsx";
import { Term } from "./Hint.jsx";
import SelectPill from "./SelectPill.jsx";
import { useHoverBubble } from "./HoverCard.jsx";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useMatchSection from "../hooks/useMatchSection.js";
import { playerRows, styleGroups, teamStatsByPeriod, teamStatsFlagged } from "../services/match-tabs.js";
import { replayShots } from "../services/match-summary.js";
import Networks from "./MatchPassNetwork.jsx";
import MatchInterpretation from "./MatchInterpretation.jsx";
import { number } from "../services/format.js";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { pluralKey } from "../i18n/engine.js";
import {
  localizeMatchGroupTitle,
  localizeMatchStatLabel,
} from "../i18n/details-client.js";
import s from "./MatchTabs.module.css";
import o from "./MatchPlayerOpen.module.css";

const HOME = "var(--home)", AWAY = "var(--away)";

/* ------------------------------------------------------------- style */

function Style({ match, teams }) {
  const { t, td } = useI18n();
  const groups = styleGroups(teams, match);
  if (!groups) return null;
  return (
    <Card title={td("match.styleTitle")} className={s.fillCard}>
      <div className={s.mirror}>
        {groups.map((group) => (
          <React.Fragment key={group.title}>
            <p className={s.groupTitle}>{localizeMatchGroupTitle(group.title, t, td)}</p>
            {group.rows.map((row) => {
              const max = Math.max(Math.abs(row.home), Math.abs(row.away)) || 1;
              const homeBetter = row.lower ? row.home < row.away : row.home > row.away;
              const awayBetter = row.lower ? row.away < row.home : row.away > row.home;
              return (
                <div className={s.mirrorRow} key={row.label}>
                  <b className={s.homeText} style={{ opacity: homeBetter ? 1 : 0.65 }}>{number(row.home, row.digits || 0)}{row.unit || ""}</b>
                  <span className={`${s.bar} ${s.barLeft}`}><i style={{ width: `${(Math.max(0, row.home) / max) * 100}%`, background: HOME, opacity: homeBetter ? 1 : 0.4 }} /></span>
                  <span className={s.mirrorName}>
                    <Term label={row.label} hint={row.hint}>
                      {localizeMatchStatLabel(row.label, t, td)}
                    </Term>
                  </span>
                  <span className={s.bar}><i style={{ width: `${(Math.max(0, row.away) / max) * 100}%`, background: AWAY, opacity: awayBetter ? 1 : 0.4 }} /></span>
                  <b className={s.awayText} style={{ opacity: awayBetter ? 1 : 0.65 }}>{number(row.away, row.digits || 0)}{row.unit || ""}</b>
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------- action values */

function Values({ match, players, images, onPlayer }) {
  const { td } = useI18n();
  const bubble = useHoverBubble({ width: 260 });
  const top = [...(players || [])]
    .filter((p) => p.possession_value?.vaep_total != null)
    .sort((a, b) => b.possession_value.vaep_total - a.possession_value.vaep_total)
    // Ten, so the card runs as long as its neighbour (FAILURE_MODES § 63).
    .slice(0, 10);
  if (!top.length) return null;
  const max = Math.max(...top.map((p) => p.possession_value.vaep_total), 0.01);
  return (
    <Card
      className={s.fillCard}
      title={<Term label="Valeur des actions" hint={td("match.actionValuesHint")}>{td("match.actionValuesTitle")}</Term>}
    >
      <div className={s.valueList}>
      {top.map((p) => {
        const v = p.possession_value, home = p.team_id === match.home.id;
        const detail = (
          <>
            <p className={s.bubbleHead}>{p.player.name}</p>
            <div className={s.bubbleLine}><span>{td("match.inAttack")}</span><b>{number(v.vaep_offensive, 2)}</b></div>
            <div className={s.bubbleLine}><span>{td("match.inDefence")}</span><b>{number(v.vaep_defensive, 2)}</b></div>
            <div className={s.bubbleLine}><span>{td("match.actionsLabel")}</span><b>{number(p.actions)}</b></div>
            {p.creation?.sca != null && <div className={s.bubbleLine}><span>{td("match.scaLabel")}</span><b>{number(p.creation.sca)}</b></div>}
            {p.passing?.progressive_passes != null && <div className={s.bubbleLine}><span>{td("match.progPassesLabel")}</span><b>{number(p.passing.progressive_passes)}</b></div>}
          </>
        );
        return (
          <button
            type="button"
            key={p.player.id}
            className={`${o.open} ${o.row} ${s.valueRow}`}
            onClick={() => {
              bubble.hide();
              onPlayer(p.player.id);
            }}
            onMouseEnter={(event) => bubble.show(event.currentTarget, detail)}
            onMouseLeave={bubble.hide}
            onFocus={(event) => bubble.show(event.currentTarget, detail)}
            onBlur={bubble.hide}
          >
            <Media name={p.player.name} url={images.get(p.player.id)} className={`player-avatar ${s.subAvatar}`} />
            <span>
              <b>{p.player.name}</b>
              <small className={home ? s.homeText : s.awayText}>{home ? match.home.name : match.away.name}</small>
            </span>
            <span className={s.bar}>
              <i style={{ width: `${(Math.max(0, v.vaep_offensive) / max) * 100}%`, background: home ? HOME : AWAY }} />
              <i style={{ width: `${(Math.max(0, v.vaep_defensive) / max) * 100}%`, background: "var(--good, #34d399)" }} />
            </span>
            <strong>{number(v.vaep_total, 2)}</strong>
          </button>
        );
      })}
      </div>
      <div className={s.legend}>
        <span><i className={s.dot} style={{ background: HOME }} /> {td("match.inAttackLower")}</span>
        <span><i className={s.dot} style={{ background: "var(--good, #34d399)" }} /> {td("match.inDefenceLower")}</span>
      </div>
      {bubble.bubble}
    </Card>
  );
}

/* ---------------------------------------------------------- networks */

const NW = 658, NH = 436;

/* ------------------------------------------------------------ zones */

/** The 16 × 12 activity grid (heatmaps family, the side attacking to the right) on a bare pitch. */
export function ZonePitch({ cells = [], side, hover, onCell, onLeave, label, className = s.pitchSvg, children }) {
  const { td } = useI18n();
  const resolvedLabel = label || td("match.zonesTitle");
  const max = Math.max(1, ...cells.map((c) => c[2]));
  const cw = (NW - 20) / 16, ch = (NH - 20) / 12;
  const rgb = side === "home" ? "var(--home)" : "var(--away)";
  return (
    <svg className={className} viewBox={`0 0 ${NW} ${NH}`} role="img" aria-label={resolvedLabel} onPointerLeave={onLeave}>
      {cells.map(([x, y, value]) => (
        <rect
          key={`${x}:${y}`}
          x={10 + x * cw}
          y={10 + (11 - y) * ch}
          width={cw}
          height={ch}
          fill={rgb}
          fillOpacity={(value / max) * 0.9}
          stroke={hover === `${x}:${y}` ? "#fff" : "none"}
          onPointerMove={onCell && ((event) => onCell(event, x, y, value))}
        />
      ))}
      <rect x="10" y="10" width={NW - 20} height={NH - 20} className={s.pitchLine} pointerEvents="none" />
      <line x1={NW / 2} x2={NW / 2} y1="10" y2={NH - 10} className={s.pitchLine} pointerEvents="none" />
      <circle cx={NW / 2} cy={NH / 2} r={9.15 * ((NW - 20) / 105)} className={s.pitchLine} pointerEvents="none" />
      {children}
    </svg>
  );
}

function Zone({ map, side }) {
  const { td } = useI18n();
  const bubble = useHoverBubble({ width: 200, follow: true });
  const [hover, setHover] = useState(null);
  const cells = map?.cells || [];
  const total = cells.reduce((t, c) => t + c[2], 0) || 1;
  return (
    <ZonePitch
      cells={cells}
      side={side}
      hover={hover}
      onLeave={() => { setHover(null); bubble.hide(); }}
      onCell={(event, x, y, value) => {
        setHover(`${x}:${y}`);
        bubble.show(event.currentTarget, (
          <>
            <p className={s.bubbleHead}>{td("match.pctActions", { pct: number((100 * value) / total, 1) })}</p>
            <p className={s.bubbleNote}>{td(pluralKey("match.actionsInZone", value), { count: number(value) })}</p>
          </>
        ), event);
      }}
    >
      {bubble.bubble}
    </ZonePitch>
  );
}

function Zones({ match, heat }) {
  const { td } = useI18n();
  const [choice, setChoice] = useState({ home: "team", away: "team" });
  if (!heat?.teams?.length) return null;
  const pick = (side) => {
    const team = heat.teams.find((t) => t.side === side);
    if (choice[side] === "team") return team;
    return (heat.players || []).find((p) => p.side === side && p.player?.id === choice[side]) || team;
  };
  const options = (side) => (heat.players || []).filter((p) => p.side === side && p.actions > 0).sort((a, b) => b.actions - a.actions);
  return (
    <Card title={<Term label="Zones d’activité" hint={td("match.zonesHint")}>{td("match.zonesTitle")}</Term>}>
      <p className={s.muted}>{td("match.zonesNote")}</p>
      <div className={s.grid2}>
        {["home", "away"].map((side) => (
          <div key={side}>
            <div className={s.zoneSelect}>
              <span className={side === "home" ? s.homeText : s.awayText}>{side === "home" ? match.home.name : match.away.name}</span>
              <SelectPill
                label={td("match.zonesOfAria", { team: side === "home" ? match.home.name : match.away.name })}
                value={choice[side]}
                options={[
                  { value: "team", label: td("match.wholeTeam") },
                  ...options(side).map((p) => ({
                    value: p.player.id,
                    label: `${p.player.name} · ${td("match.actionsCount", { count: p.actions })}`,
                  })),
                ]}
                onChange={(val) => setChoice((c) => ({ ...c, [side]: val }))}
              />
            </div>
            <Zone map={pick(side)} side={side} />
          </div>
        ))}
      </div>
    </Card>
  );
}

/* -------------------------------------------------------------- page */

export default function MatchAnalyses({ match, review }) {
  const f = useFootballData();
  const { td } = useI18n();
  const advanced = useMatchSection(match, "advanced");
  const stats = useMatchSection(match, "stats", Boolean(review?.hasVega));
  const counts = useMemo(() => teamStatsByPeriod(stats.data).All?.total_shots, [stats.data]);
  const replay = useMemo(() => teamStatsFlagged(match) ? null : replayShots(review, counts), [match, review, counts]);
  const advancedPlayers = useMatchSection(match, "advanced/players");
  const network = useMatchSection(match, "advanced/network");
  const heat = useMatchSection(match, "heatmaps");
  const players = useMatchSection(match, "players");
  const images = useMemo(() => new Map(playerRows(players.data).map((r) => [r.id, r.imageUrl])), [players.data]);
  const loading = [advanced, advancedPlayers, network, heat].every((r) => r.loading && !r.data);
  if (!replay && loading) return <Skeleton label={td("match.loadingAnalyses")} lines={5} />;
  const nothing = !advanced.data?.teams?.length && !advancedPlayers.data?.players?.length && !network.data?.networks?.length && !heat.data?.teams?.length;
  if (!replay && nothing && review?.hasVega && stats.loading) return <Skeleton label={td("match.loadingAnalyses")} lines={5} />;
  if (!replay && nothing) return <Empty>{td("match.noAnalysesAvailable")}</Empty>;
  const openPlayer = (id) => id && f.setPlayer(`${match.id}:${id}`);
  return (
    <div className={`${s.stack} ma-analyses`}>
      {replay && <MatchInterpretation match={match} teams={advanced.data?.teams} review={review} full={replay} />}
      <Networks match={match} networks={network.data?.networks} onPlayer={openPlayer}
        ready={!review?.loadingShots && !advanced.loading && (!review?.hasVega || !!counts || !stats.loading)} />
      <div className={`${s.grid2} ${s.balanced}`}>
        <Style match={match} teams={advanced.data?.teams} />
        <Values match={match} players={advancedPlayers.data?.players} images={images} onPlayer={openPlayer} />
      </div>
      <Zones match={match} heat={heat.data} />
    </div>
  );
}
