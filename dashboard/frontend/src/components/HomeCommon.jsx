import React from "react";
import { number } from "../services/format.js";
import { parisDay } from "../services/fixtures.js";
import { formatOrdinal, languageMeta } from "../i18n/engine.js";
import { useI18n } from "../i18n/I18nProvider.jsx";

export const ordinal = (n, lang = "fr") => formatOrdinal(n, lang);
export const lastName = (name = "") =>
  String(name).trim().split(/\s+/).at(-1) || name;
// Short display labels from the Overview design. Links retain their actual club IDs.
const clubNames = {
  "Parma Calcio 1913": "Parma",
  "Espérance Sportive Troyes Aube Champagne": "Troyes",
  "OGC Nice Côte d'Azur": "Nice",
  "Stade Brestois 29": "Brest",
  "Vitória SC Guimarães": "Vitória SC",
  "Alkmaar Zaanstreek": "AZ Alkmaar",
  "Nijmegen Eendracht Combinatie": "NEC",
  "Cambuur Leeuwarden": "Cambuur",
  "SC Cambuur Leeuwarden": "Cambuur",
  "Linzer Athletik Sport Klub": "LASK",
  "Fenerbahçe Spor Kulübü": "Fenerbahçe",
  "Royale Union Saint-Gilloise": "Union SG",
  "Aarhus Gymnastikforening": "AGF",
  "Universitatea Craiova 1948 Club Sportiv": "Craiova",
  "CS Marítimo Funchal": "Marítimo",
  "Rayo Vallecano de Madrid": "Rayo Vallecano",
  "VfB Stuttgart 1893": "Stuttgart",
  "1. FC Union Berlin": "Union Berlin",
  "Angers Sporting Club de l'Ouest": "Angers",
  "Association Jeunesse Auxerroise": "Auxerre",
  "ŠK Slovan Bratislava": "Slovan",
  "Heart of Midlothian FC": "Hearts",
  "Kuopion Palloseura": "KuPS",
  "Real Racing Club": "Racing",
  "Manchester United FC": "Man United",
  "Manchester City FC": "Man City",
  "Newcastle United FC": "Newcastle",
  "Paris FC": "Paris FC",
  "Racing Club de Lens": "Lens",
  "FC Bayern München": "Bayern Munich",
  "Beşiktaş Jimnastik Kulübü": "Beşiktaş",
  "Bayer 04 Leverkusen": "Leverkusen",
  "Hapoel Be'er Sheva": "H. Be’er Sheva",
  "Club Atlético de Madrid": "Atlético Madrid",
  "Reial Club Deportiu Espanyol de Barcelona": "Espanyol",
  "Real Club Celta de Vigo": "Celta Vigo",
  "Real Sociedad de Fútbol": "Real Sociedad",
  "Atalanta Bergamasca Calcio": "Atalanta",
  "Brighton & Hove Albion FC": "Brighton",
  "RasenBallsport Leipzig": "RB Leipzig",
  "TSG 1899 Hoffenheim": "Hoffenheim",
  "Paris Saint-Germain FC": "Paris Saint-Germain",
  "BV Borussia 09 Dortmund": "Dortmund",
  "Olympique de Marseille": "Marseille",
  "Olympique Lyonnais": "Lyon",
  "FC Internazionale Milano": "Inter Milan",
  "Calcio Como 1907": "Como",
  "Feyenoord Rotterdam": "Feyenoord",
  "Club Foot Estrela": "Estrela Amadora",
  "Tottenham Hotspur FC": "Tottenham",
  "Real Betis Balompié": "Real Betis",
  "VfL Borussia Mönchengladbach": "Mönchengladbach",
  "Sporting Clube de Portugal": "Sporting CP",
  "Sporting Clube de Braga": "Braga",
  "RC Deportivo de La Coruña": "Deportivo",
  "FK Crvena zvezda Beograd": "Crvena zvezda",
};
export function clubLabel(name) {
  if (!name) return "";
  return (
    clubNames[name] ||
    name
      .replace(
        /^(FC |CF |AFC |AS |SS |SSC |SL |RSC |RC |CA |AC |SC |SBV |FK |PFK |SV |VfL |GD |CD )/,
        "",
      )
      .replace(/ (FC|CF|AFC|SC|CFC|SK|Calcio)$/, "") ||
    name
  );
}
const dayFormatters = new Map();
const weekdayFormatters = new Map();
function dayFormatFor(lang = "fr") {
  const locale = languageMeta(lang).locale;
  let fmt = dayFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
    dayFormatters.set(locale, fmt);
  }
  return fmt;
}
function weekdayFormatFor(lang = "fr") {
  const locale = languageMeta(lang).locale;
  let fmt = weekdayFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, {
      weekday: "long",
      timeZone: "UTC",
    });
    weekdayFormatters.set(locale, fmt);
  }
  return fmt;
}
export const shortDay = (day, lang = "fr") =>
  day
    ? dayFormatFor(lang).format(new Date(day.slice(0, 10) + "T12:00:00Z"))
    : "";
/** "Aujourd’hui", "Demain" or the weekday of a kickoff, in Paris time. */
export function relativeDay(time, now, lang = "fr", t) {
  const day = parisDay(time),
    today = parisDay(now),
    tomorrow = parisDay(now + 864e5);
  if (day === today) return t ? t("common.today") : "Aujourd’hui";
  if (day === tomorrow) return t ? t("common.tomorrow") : "Demain";
  return weekdayFormatFor(lang).format(new Date(day + "T12:00:00Z"));
}
export function countdown(time, now, t) {
  const hours = Math.round((time - now) / 36e5);
  if (hours < 1) return t ? t("common.soon") : "Bientôt";
  if (hours < 36) return t ? t("common.inHours", { hours }) : `Dans ${hours} h`;
  const days = Math.round(hours / 24);
  return t ? t("common.inDays", { days }) : `Dans ${days} j`;
}
export function FormDots({ form = [], label, letters = false }) {
  const { t } = useI18n();
  if (!form.length) return null;
  const words = {
    W: t("common.win"),
    D: t("common.draw"),
    L: t("common.loss"),
  };
  return (
    <span
      className="home-form"
      aria-label={`${label || t("common.form")} : ${form.map((r) => words[r]).join(", ")}`}
    >
      {form.map((r, i) => (
        <i key={i} className={`home-form-${r}`} title={words[r]}>
          {letters && words[r]?.[0].toUpperCase()}
        </i>
      ))}
    </span>
  );
}
export function Kicker({ children, tone = "" }) {
  return (
    <span className={`home-kicker${tone ? " home-kicker-" + tone : ""}`}>
      {children}
    </span>
  );
}
export function matchHref(f, match) {
  return f.href("/matchs/", {
    tab: "results",
    id: match.id,
    competition: match.leagueId || match.league?.id || "",
    sourceSeason: match.season || "",
  });
}
export function fixtureHref(f, fixture) {
  return f.href("/matchs/", {
    id: fixture.id,
    competition: fixture.league?.id || "",
    sourceSeason: fixture.season || "",
    from: "upcoming",
    tab: "upcoming",
  });
}
/** Tooltip placed in percent of its positioned parent, flipped near the edges. */
export function ChartTip({ x, y, children }) {
  if (x == null) return null;
  const dx = x > 65 ? "calc(-100% + 16px)" : x < 35 ? "-16px" : "-50%";
  const dy = y < 30 ? "14px" : "calc(-100% - 12px)";
  return (
    <span
      className="home-tip"
      style={{
        left: `${x}%`,
        top: `${y}%`,
        transform: `translate(${dx}, ${dy})`,
      }}
      role="status"
    >
      {children}
    </span>
  );
}
/** Opens the performance card of a player in a given match when it is loaded. */
export function openPerformance(f, matchId, playerId) {
  const id = `${matchId}:${playerId}`;
  if (playerId && (f.compactPerformanceAvailable || f.byAppearance.has(id)))
    f.setPlayer(id);
}

export function shotMinute(shot) {
  if (!Number.isFinite(shot.minute)) return "—";
  const added =
    Number.isFinite(shot.minuteAdded) && shot.minuteAdded > 0
      ? `+${shot.minuteAdded}`
      : "";
  return `${shot.minute}${added}′`;
}
export function shotValue(shot) {
  return Number.isFinite(shot.xg) ? number(shot.xg, 3) : "—";
}
export function shotLabel(shot) {
  return [
    shotMinute(shot),
    shot.player,
    shot.outcome,
    shot.body,
    shot.score,
    shotValue(shot) + " xG",
  ]
    .filter(Boolean)
    .join(" · ");
}
