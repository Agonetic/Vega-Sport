"use client";
// « Atlas »: which styles exist, and what each is worth. Figures: services/style-atlas.js; failure
// modes: docs/FAILURE_MODES_TOOLS.md § 4.
import React, { useMemo } from "react";
import Link from "next/link";
import { EUROPE_FOCUS } from "../../../../shared/competition-scope.js";
import { useFootballData } from "../../hooks/FootballContext.jsx";
import { localizeClubMetricLabel } from "../../i18n/details-client.js";
import { useStaticHydration } from "../../hooks/useStaticRender.js";
import useToolState from "../../hooks/useToolState.js";
import { useTools } from "../../i18n/tools.js";
import { useI18n } from "../../i18n/I18nProvider.jsx";
import { keptUrl, site } from "../../services/finds-list.js";
import { useResource } from "../../services/resources.js";
import {
  STYLE_KEYS,
  styleEntries,
  unpackStyles,
} from "../../services/styles-list.js";
import {
  METRICS,
  STYLE_AXES,
  useReferential,
} from "../../services/club-scout.js";
import { atlas } from "../../services/style-atlas.js";
import { clubLabel } from "../HomeCommon.jsx";
import SelectPill from "../SelectPill.jsx";
import ToolView, { ToolFailed } from "../ToolView.jsx";
import { Empty, Segments, Skeleton } from "../UI.jsx";
import {
  Block,
  Chart,
  Crest,
  Findings,
  fmt,
  percent,
  scale,
  signed,
  toneOf,
} from "../analysis-kit.jsx";

const FIVE = EUROPE_FOCUS.slice(0, 5);
const HEIGHT = 430;

/** What a direction of the map means: its two heaviest measures, at each end. */
function ends(axis, tl) {
  const top = Object.entries(axis.weights)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 2);
  const say = (up) =>
    top
      .map(([key, w]) => tl(`atlas.${key}.${w > 0 === up ? "high" : "low"}`))
      .join(", ");
  return [say(false), say(true)];
}

function Field({ map, me, close, league, onPick, colour }) {
  const { tl } = useTools();
  const { clubs, axes } = map,
    range = (key) => {
      const v = clubs.map((c) => c[key]);
      return [Math.min(...v), Math.max(...v)];
    },
    [xa, xb] = range("x"),
    [ya, yb] = range("y"),
    near = new Set(close.map((c) => c.club.id)),
    [left, right] = ends(axes[0], tl),
    [bottom, top] = ends(axes[1], tl),
    most = Math.max(...clubs.map((c) => Math.abs(c.level)));
  return (
    <>
      <p className="tool-end">↑ {top}</p>
      <Chart
        height={HEIGHT}
        fill
        label={tl("atlas.map")}
        className="an-points tool-atlas"
        over={(w, h) => {
          const x = scale(xa, xb, 18, w - 18),
            y = scale(ya, yb, h - 18, 18);
          return clubs.map((c) => {
            const id = c.club.id,
              on = c === me || near.has(id);
            return (
              <button
                type="button"
                key={id}
                data-tone={
                  c === me ? "me" : near.has(id) ? "versus" : undefined
                }
                aria-pressed={c === me}
                aria-label={clubLabel(c.club.name)}
                data-tip={`${clubLabel(c.club.name)}\n${tl("atlas.level", { value: signed(c.level, 2) })}`}
                style={{
                  left: x(c.x),
                  top: y(c.y),
                  opacity:
                    league !== "all" && c.club.league?.id !== league && !on
                      ? 0.16
                      : 1,
                  "--glow": colour
                    ? `color-mix(in srgb,var(--an-${c.level > 0 ? "plus" : "minus"}) ${Math.round((90 * Math.abs(c.level)) / most)}%,transparent)`
                    : "transparent",
                }}
                onClick={() => onPick(id)}
              >
                <Crest team={c.club} />
                {c === me && (
                  <em data-left={x(c.x) > w - 130 || undefined}>
                    {clubLabel(c.club.name)}
                  </em>
                )}
              </button>
            );
          });
        }}
      >
        {(w, h) => {
          const x = scale(xa, xb, 18, w - 18),
            y = scale(ya, yb, h - 18, 18);
          return (
            <>
              <line className="gl" x1={x(0)} x2={x(0)} y1="0" y2={h} />
              <line className="gl" x1="0" x2={w} y1={y(0)} y2={y(0)} />
              {close.map((c) => (
                <line
                  key={c.club.id}
                  x1={x(me.x)}
                  y1={y(me.y)}
                  x2={x(c.x)}
                  y2={y(c.y)}
                  stroke="var(--an-b)"
                  opacity=".55"
                />
              ))}
            </>
          );
        }}
      </Chart>
      <p className="tool-end">↓ {bottom}</p>
      <p className="tool-end" data-across="">
        <span>← {left}</span>
        <span>{right} →</span>
      </p>
    </>
  );
}

/** The clubs of the five leagues: the site's own list, or the leagues read here when it has none. */
function useClubs(season) {
  const kept = useResource(
      `tool-styles:${season}`,
      () => site(keptUrl("styles", season)).then(unpackStyles),
      Boolean(season),
    ),
    own = useReferential(!kept.value && kept.error ? FIVE : null);
  const entries = useMemo(
    () =>
      kept.value || (own.status === "ready" ? styleEntries(own.value) : null),
    [kept.value, own.status, own.value],
  );
  // Nothing from the site nor from the API: both are asked again.
  return { entries, retry: own.status === "error" ? own.retry : null };
}

const SHAPE = { ligue: "all", equipe: "", teinte: "level" };

function AtlasTool({ read }) {
  const f = useFootballData();
  const { t, td } = useI18n();
  const { tl } = useTools();
  const [state, patch] = useToolState(SHAPE),
    { equipe: picked, teinte: view } = state,
    league = FIVE.some((l) => l.id === state.ligue) ? state.ligue : "all",
    setPicked = (equipe) => patch({ equipe });
  const map = useMemo(
    () => (read.entries ? atlas(read.entries, STYLE_KEYS) : null),
    [read.entries],
  );
  if (read.retry) return <ToolFailed onRetry={read.retry} />;
  if (read.entries && !map) return <Empty>{tl("tool.failed")}</Empty>;
  if (!map) return <Skeleton label={t("ui.loading")} lines={12} />;
  const clubs = [...map.clubs].sort(
      (a, b) => b.level - b.due - (a.level - a.due),
    ),
    me =
      map.clubs.find((c) => c.club.id === picked) ||
      [...map.clubs].sort((a, b) => b.level - a.level)[0],
    close = map.near(me.club.id, 4),
    ranked = [...clubs.slice(0, 5), ...clubs.slice(-5)],
    far = Math.max(...ranked.map((c) => Math.abs(c.level - c.due))),
    x = scale(-far, far, 0, 100);
  return (
    <>
      <div className="tool-bar">
        <SelectPill
          label={t("nav.competitions")}
          value={league}
          options={[
            { value: "all", label: tl("record.five") },
            ...FIVE.map((l) => ({ value: l.id, label: l.name })),
          ]}
          onChange={(ligue) => patch({ ligue })}
        />
        <SelectPill
          label={t("nav.clubs")}
          value={me.club.id}
          searchable
          options={[...map.clubs]
            .map((c) => ({ value: c.club.id, label: clubLabel(c.club.name) }))
            .sort((a, b) => a.label.localeCompare(b.label))}
          onChange={setPicked}
        />
        <Segments
          label={tl("atlas.colour")}
          value={view}
          onChange={(teinte) => patch({ teinte })}
          items={[
            ["level", tl("atlas.colourLevel")],
            ["none", tl("atlas.colourNone")],
          ]}
        />
      </div>
      <Findings
        items={[
          {
            value: percent(map.explained),
            text: tl("atlas.findExplained"),
            to: "atlas-worth",
          },
          {
            value: tl("atlas.none"),
            text: tl("atlas.findNone"),
            to: "atlas-map",
          },
          {
            value: clubLabel(close[0].club.name),
            text: tl("atlas.findNear", { club: clubLabel(me.club.name) }),
            to: "atlas-club",
          },
          {
            value: signed(me.level - me.due, 2),
            text: tl("atlas.findGap", { club: clubLabel(me.club.name) }),
            tone: toneOf(me.level - me.due),
            to: "atlas-worth",
          },
        ]}
      />
      <div className="an-grid">
        <Block
          id="atlas-map"
          title={tl("atlas.map")}
          tools={
            <span className="an-key">
              {tl("atlas.kept", {
                share: percent(map.axes[0].share + map.axes[1].share),
              })}
            </span>
          }
        >
          <Field
            map={map}
            me={me}
            close={close}
            league={league}
            colour={view === "level"}
            onPick={setPicked}
          />
        </Block>
        <div className="an-side">
          <Block id="atlas-club" title={clubLabel(me.club.name)}>
            <div className="an-rows tool-style">
              {STYLE_AXES.map(({ key }) => {
                const at = scale(-2.6, 2.6, 0, 100),
                  held = Math.max(-2.6, Math.min(2.6, me.style[key]));
                return (
                  <div className="an-row" key={key}>
                    <span>
                      <strong className="an-cut">
                        {localizeClubMetricLabel(key, td, METRICS[key].label)}
                      </strong>
                    </span>
                    <span className="an-axis" aria-hidden="true">
                      <u style={{ left: "50%" }} />
                      {close.map((c) => (
                        <b
                          key={c.club.id}
                          data-mark="b"
                          style={{
                            left: `${at(Math.max(-2.6, Math.min(2.6, c.style[key])))}%`,
                          }}
                        />
                      ))}
                      <b data-mark="a" style={{ left: `${at(held)}%` }} />
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="an-rows tool-near">
              {close.map((c) => (
                <button
                  type="button"
                  className="an-row"
                  key={c.club.id}
                  onClick={() => setPicked(c.club.id)}
                >
                  <Crest team={c.club} />
                  <strong className="an-cut">{clubLabel(c.club.name)}</strong>
                  <output className={toneOf(c.level)}>
                    {signed(c.level, 2)}
                  </output>
                </button>
              ))}
            </div>
            <span className="tool-links">
              <Link
                href={f.href("/clubs/", {
                  id: me.club.id,
                  clubView: "evolution",
                })}
                prefetch={false}
              >
                {tl("atlas.open", { club: clubLabel(me.club.name) })} →
              </Link>
              <Link
                href={f.href("/clubs/", {
                  clubsView: "opposition",
                  teamA: me.club.id,
                  teamB: close[0].club.id,
                })}
                prefetch={false}
              >
                {tl("link.versus", { player: clubLabel(close[0].club.name) })} →
              </Link>
            </span>
          </Block>
        </div>
      </div>
      <Block
        id="atlas-worth"
        title={tl("atlas.worth")}
        tools={<span className="an-key">{tl("atlas.worthKey")}</span>}
      >
        <div className="an-rows tool-worth">
          {ranked.map((c) => {
            const gap = c.level - c.due;
            return (
              <button
                type="button"
                className="an-row"
                key={c.club.id}
                aria-pressed={c === me}
                onClick={() => setPicked(c.club.id)}
              >
                <Crest team={c.club} />
                <strong className="an-cut">{clubLabel(c.club.name)}</strong>
                <span className="an-axis" aria-hidden="true">
                  <u style={{ left: "50%" }} />
                  <i
                    data-down={gap < 0}
                    style={{
                      left: `${Math.min(50, x(gap))}%`,
                      width: `${Math.abs(x(gap) - 50)}%`,
                    }}
                  />
                </span>
                <small>
                  {signed(c.due, 2)} → {signed(c.level, 2)}
                </small>
                <output className={toneOf(gap)}>{signed(gap, 2)}</output>
              </button>
            );
          })}
        </div>
        <p className="an-card">{tl("atlas.study")}</p>
      </Block>
    </>
  );
}

export default function StyleAtlas() {
  const { season } = useFootballData(),
    hydrating = useStaticHydration();
  // Asked beside the tool's texts, not after them, and for the season of the address (SP-4).
  const read = useClubs(hydrating ? "" : season);
  return (
    <ToolView name="atlas">
      <AtlasTool read={read} />
    </ToolView>
  );
}
