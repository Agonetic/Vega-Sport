"use client";

import { CompetitionPicker } from "./CompetitionPicker.jsx";
/* Projection tab: every club of a Top 7 championship sorted by how the
 * player compares with its regulars at his position, and his place in the
 * chosen club. Clubs and players come from the published compact reads. */
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useFootballData } from "../hooks/FootballContext.jsx";
import useCompactRead from "../hooks/useCompactRead.js";
import { compactGeneration } from "../services/compact-reads.js";
import { isExplicitPublication } from "../services/publication-change.js";
import {
  buildCohorts,
  roleAssessments,
  SCOUT_METRICS,
} from "../services/scouting.js";
import SelectPill from "./SelectPill.jsx";
import { localizeMetricLabel } from "../i18n/domain.js";
import { MIN_SEASON_MINUTES } from "../services/season-player.js";
import {
  clubLeagueId,
  homeLeagueId,
  LEVEL_MARGIN,
  levelCompatibility,
  roleComparison,
  projectionLeagues,
  SHORT_SAMPLE_MINUTES,
} from "../services/player-projection.js";
import { Picture } from "./ClubScoutUI.jsx";
import scout from "./PlayerScout.module.css";
import s from "./PlayerProjection.module.css";
import { Term } from "./Hint.jsx";
import { useI18n } from "../i18n/I18nProvider.jsx";
import { formatOrdinal, pluralKey } from "../i18n/engine.js";
import {
  formatLocalizedNumber,
  localizePeerGroup,
  localizeRoleProfile,
} from "../i18n/details-client.js";

const signed = (value, locale) =>
  value == null
    ? "—"
    : `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatLocalizedNumber(Math.abs(value), 0, locale)}`;

function Crests({ clubs, selected, onSelect, describe, dashed }) {
  return (
    <div className={s.crests}>
      {clubs.map((club) => (
        <button
          key={club.id}
          type="button"
          className={s.crest}
          data-short={(dashed && club.short) || undefined}
          aria-pressed={selected === club.id}
          title={describe(club)}
          aria-label={describe(club)}
          onClick={() => onSelect(club.id)}
        >
          <Picture name={club.name} url={club.imageUrl} className={s.logo} />
        </button>
      ))}
    </div>
  );
}

function ClubDepth({ club, result, profile }) {
  const f = useFootballData();
  const { t, td, lang, locale } = useI18n();
  const value = result.own.value;
  const fr = lang === "fr";
  const comparison = roleComparison(result.own, club);
  const other = comparison?.complement;
  const metric = (key) => localizeMetricLabel(key, t, SCOUT_METRICS[key].label);
  const rows = [
    ...club.squad.map((row) => ({ ...row, value: row.index.value })),
    {
      id: profile.id,
      name: td("player.proj.projectedTag", { name: profile.name }),
      value,
      self: true,
    },
  ].sort((a, b) => b.value - a.value);
  const peers = localizePeerGroup(profile.role, td);
  const verdictText = td(`player.proj.verdict.${club.tier}`);
  return (
    <section className={scout.card}>
      <div className={scout.cardHead}>
        <div className={s.depthHead}>
          <Picture name={club.name} url={club.imageUrl} className={s.logo} />
          <div>
            <h3>
              {peers[0].toUpperCase() + peers.slice(1)} · {club.name}
            </h3>
            <p>
              {club.level == null
                ? td("player.proj.noStarter")
                : td("player.proj.depthLead", {
                    level: formatLocalizedNumber(club.level, 0, locale),
                    name: profile.name,
                    verdict: verdictText,
                    gap: signed(
                      Math.round(result.own.value) - Math.round(club.level),
                      locale,
                    ),
                    rank: formatOrdinal(club.place, lang),
                    depth: club.depth,
                  })}
            </p>
          </div>
        </div>
      </div>
      {comparison && (
        <div className="ps-role-fit">
          <div className="ps-heading">
            <h3>
              {fr ? "Titulaire le plus proche" : "Closest regular"} ·{" "}
              {comparison.closest.name}
            </h3>
            <small>
              {fr
                ? "Par 90 min · titulaires pondérés par les minutes"
                : "Per 90 · regulars weighted by minutes"}
            </small>
          </div>
          <table className="ps-table">
            <thead>
              <tr>
                <th>
                  {localizeRoleProfile(result.own.id, td, result.own.label)}
                </th>
                <th>{profile.name}</th>
                <th>{comparison.closest.name}</th>
                <th>{fr ? "Titulaires" : "Regulars"}</th>
              </tr>
            </thead>
            <tbody>
              {comparison.parts.map((part) => (
                <tr key={part.key}>
                  <th scope="row">{metric(part.key)}</th>
                  {[part.player, part.rival, part.average].map((number, i) => (
                    <td key={i}>
                      {formatLocalizedNumber(number, 2, locale)}
                      {SCOUT_METRICS[part.key].ratio ? " %" : ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {other && (
            <p className={scout.note}>
              {fr ? "Profils complémentaires" : "Complementary profiles"} ·{" "}
              {other.name} ↑ {metric(other.strength)} · {profile.name} ↑{" "}
              {metric(other.weakness)} (
              {fr
                ? `plus de ${LEVEL_MARGIN} centiles d’écart`
                : `over ${LEVEL_MARGIN} percentile points apart`}
              )
            </p>
          )}
        </div>
      )}
      <div className="table-scroll">
        <table className="ps-table ps-depth">
          <caption className="sr-only">
            {club.name + " · " + (fr ? "Indice de rôle" : "Role index")}
          </caption>
          <thead>
            <tr>
              <th>
                <Term label="Joueur">{t("home.colPlayer")}</Term>
              </th>
              <th className={s.num}>
                <Term label="Minutes">{t("report.minutes")}</Term>
              </th>
              <th className={s.num}>
                <Term label="Profil par rôle">
                  {fr ? "Indice de rôle" : "Role index"}
                </Term>
              </th>
              <th className={s.num}>
                <Term label="Écart">{td("player.form.colDelta")}</Term>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-self={row.self || undefined}>
                <th scope="row">
                  {row.self ? (
                    <strong>{row.name}</strong>
                  ) : (
                    <Link
                      prefetch={false}
                      href={f.href("/joueurs/", {
                        id: row.id,
                        q: "",
                        playerView: "projection",
                      })}
                    >
                      {row.name}
                    </Link>
                  )}
                  {club.regulars.has(row.id) && (
                    <span className={s.regular}>
                      {td("player.phys.starter")}
                    </span>
                  )}
                  {!comparison && row.index && (
                    <small className={s.role}>
                      {localizeRoleProfile(
                        row.index.id || row.index.label,
                        td,
                        row.index.label,
                      )}
                    </small>
                  )}
                </th>
                <td className={s.num}>
                  {formatLocalizedNumber(
                    row.self ? profile.minutes : row.minutes,
                    0,
                    locale,
                  )}
                </td>
                <td className={s.num}>
                  {formatLocalizedNumber(row.value, 0, locale)}
                </td>
                <td className={s.num}>
                  {row.self
                    ? "—"
                    : signed(Math.round(value) - Math.round(row.value), locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {club.missing > 0 && (
        <small className={scout.note}>
          {fr
            ? "Joueurs sans indice pour ce rôle"
            : "Players without a score for this role"}{" "}
          · {club.missing}
        </small>
      )}
    </section>
  );
}

export default function PlayerProjection({ profile, profiles, team, ready }) {
  const f = useFootballData();
  const { t, td, locale, lang } = useI18n();
  const fr = lang === "fr";
  const leagues = useMemo(
    () => projectionLeagues(f.manifest, f.season),
    [f.manifest, f.season],
  );
  const leagueIds = useMemo(
    () => new Set(leagues.map((league) => league.id)),
    [leagues],
  );
  const generation = compactGeneration(f.manifest);
  const versionedClubs =
    !isExplicitPublication(generation) &&
    f.manifest.capabilities?.versionedReads?.clubs === true;
  const clubsRead = useCompactRead(
    "clubs",
    {
      season: f.season,
      leagues: [...leagueIds].sort().join(","),
      generation,
      ...(versionedClubs ? { versioned: 1 } : {}),
      page: 1,
      limit: 100,
    },
    {
      enabled: leagueIds.size > 0,
      allPages: true,
      refreshManifest: f.refreshManifest,
    },
  );
  const clubs = clubsRead.value?.data.clubs;
  const cohorts = useMemo(
    () => buildCohorts(profiles, MIN_SEASON_MINUTES),
    [profiles],
  );
  const home = useMemo(
    () => (clubs ? homeLeagueId(clubs, profile, team?.id, leagues) : null),
    [clubs, profile, team?.id, leagues],
  );
  const [picked, setPicked] = useState(null);
  const [pickedRole, setRole] = useState(null);
  const roles = useMemo(
    () => roleAssessments(profile, cohorts).filter((r) => r.value != null),
    [profile, cohorts],
  );
  const roleId = (roles.find((r) => r.id === pickedRole) ?? roles[0])?.id;
  const leagueId = picked || home || leagues[0]?.id;
  const league = leagues.find((item) => item.id === leagueId);
  const result = useMemo(
    () =>
      clubs && ready && leagueId
        ? levelCompatibility({
            profile,
            roleId,
            cohorts,
            clubs: clubs.filter(
              (club) => clubLeagueId(club, leagueIds) === leagueId,
            ),
            teamId: team?.id,
          })
        : null,
    [clubs, ready, leagueId, leagueIds, profile, cohorts, team?.id, roleId],
  );
  const [selectedId, setSelectedId] = useState(null);
  const selected =
    result?.clubs.find((club) => club.id === selectedId) ||
    result?.tiers.find((tier) => tier.id === "level")?.clubs[0] ||
    result?.clubs[0];

  if (!leagues.length)
    return (
      <p className="notice" role="status">
        {td("player.proj.noTop7")}
      </p>
    );
  if (clubsRead.error)
    return (
      <p className="notice notice-warning" role="alert">
        {td("player.proj.clubsUnavail")} {clubsRead.error}{" "}
        <button onClick={clubsRead.retry}>{t("errors.retry")}</button>
      </p>
    );
  if (!clubs || !ready)
    return (
      <p className="loading-state" data-page-loading="" role="status">
        {td("player.proj.loading")}
      </p>
    );
  if (!result?.own)
    return (
      <p className="notice" role="status">
        {fr ? "Indice de rôle indisponible" : "Role index unavailable"} ·{" "}
        {MIN_SEASON_MINUTES} min ·{" "}
        {fr
          ? "données complètes et groupe comparable requis"
          : "complete data and comparable group required"}
      </p>
    );

  const peers = localizePeerGroup(profile.role, td);
  const describe = (club) =>
    club.level == null
      ? td("player.proj.clubDescNone", { club: club.name })
      : td("player.proj.clubDesc", {
          club: club.name,
          level: formatLocalizedNumber(club.level, 0, locale),
          gap: signed(
            Math.round(result.own.value) - Math.round(club.level),
            locale,
          ),
          short: club.short ? td("player.proj.shortTag") : "",
        });
  const shortClubs = result.clubs.filter((club) => club.short).length;
  // Early season every club is short: one sentence, no dashed outlines.
  const allShort = shortClubs > 0 && shortClubs === result.clubs.length;

  return (
    <div className={s.root}>
      <style>{`
      .ps-role-fit{margin-bottom:20px}
      .ps-role-fit table,.ps-depth{font-size:13px}
      .ps-role-fit th,.ps-depth th{white-space:normal;overflow-wrap:anywhere}
      .ps-role-fit td:nth-child(2),.ps-depth tr[data-self] :is(th,td){color:var(--ps-blue);font-weight:600}
      .ps-depth tr[data-self]{background:var(--ps-tint)}
      .ps-proj-controls{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .ps-proj-controls>*{max-width:100%}
      @media(max-width:640px){.ps-role-fit table,.ps-depth{font-size:11.5px}.ps-role-fit .ps-heading{align-items:flex-start;flex-direction:column;gap:2px;margin:12px 0}.ps-role-fit .ps-heading small{max-width:100%;text-align:left}}
      `}</style>
      <div className={`${scout.overview} ${scout.block}`}>
        <div className={scout.sectionHead}>
          <div>
            <h2>{td("player.proj.heading")}</h2>
            <p>
              {fr ? "Indice de rôle" : "Role index"} ·{" "}
              {localizeRoleProfile(result.own.id, td, result.own.label)}{" "}
              {formatLocalizedNumber(result.own.value, 0, locale)}/100 ·{" "}
              {cohorts.groups.get(profile.role.group)?.profiles.length} {peers}{" "}
              ·{" "}
              {f.focus === "europe"
                ? td("player.proj.scopeTop7")
                : td("player.proj.scopeCompared")}{" "}
              · {f.season}
            </p>
          </div>
        </div>
        <div className="ps-proj-controls">
          <SelectPill
            label={fr ? "Rôle projeté" : "Projected role"}
            value={roleId}
            onChange={setRole}
            options={[
              ...roles.map((r) => ({
                value: r.id,
                label: localizeRoleProfile(r.id, td, r.label),
              })),
            ]}
          />
          <CompetitionPicker
            label={td("player.proj.leaguePicker")}
            value={leagueId}
            competitions={leagues.map((item) => ({
              ...item,
              name:
                item.id === home
                  ? td("player.proj.currentSuffix", { name: item.name })
                  : item.name,
            }))}
            allLabel={null}
            onChange={(id) => {
              setPicked(id);
              setSelectedId(null);
            }}
          />
        </div>
      </div>

      <section className={`${scout.card} ${scout.block}`}>
        <div className={scout.cardHead}>
          <div>
            <h3>
              {td("player.proj.compatTitle")}{" "}
              <span className={s.count}>· {result.clubs.length}</span>
            </h3>
            <p>
              {td("player.proj.compatSub", {
                league: league?.name || "",
                margin: LEVEL_MARGIN,
                excl:
                  team?.name && home === leagueId
                    ? td("player.proj.exclTeam", { team: team.name })
                    : "",
              })}
            </p>
          </div>
        </div>
        {(result.short || shortClubs > 0) && (
          <p className={s.warning}>
            <strong>{td("player.proj.shortTitle")}</strong>{" "}
            {result.short
              ? td("player.proj.shortOwn", {
                  name: profile.name,
                  minutes: formatLocalizedNumber(profile.minutes, 0, locale),
                })
              : allShort
                ? td("player.proj.shortAll", {
                    min: formatLocalizedNumber(SHORT_SAMPLE_MINUTES, 0, locale),
                  })
                : td(pluralKey("player.proj.shortSome", shortClubs), {
                    count: formatLocalizedNumber(shortClubs, 0, locale),
                    min: formatLocalizedNumber(SHORT_SAMPLE_MINUTES, 0, locale),
                  })}
          </p>
        )}
        {result.tiers.map((tier) => (
          <div className={s.tier} data-tier={tier.id} key={tier.id}>
            <span className={s.tierLabel}>
              <i aria-hidden="true" />
              {td(`player.proj.tier.${tier.id}`)}{" "}
              <small>({tier.clubs.length})</small>
            </span>
            {tier.clubs.length ? (
              <Crests
                clubs={tier.clubs}
                selected={selected?.id}
                onSelect={setSelectedId}
                describe={describe}
                dashed={!allShort}
              />
            ) : (
              <span className={s.none}>{td("player.proj.noClub")}</span>
            )}
          </div>
        ))}
      </section>

      {selected && (
        <div className={scout.block}>
          <ClubDepth club={selected} result={result} profile={profile} />
        </div>
      )}
    </div>
  );
}
