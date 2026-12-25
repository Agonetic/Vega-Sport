import test from "node:test";
import assert from "node:assert/strict";
import {
  auditBroadcastRights,
  BROADCAST_COUNTRIES,
  broadcastCountryFlag,
  broadcastTerritory,
  isBroadcastEligibleMatch,
  listCompetitionBroadcastCountries,
  normalizeBroadcastCountry,
  resolveCompetitionRightsKey,
  resolveMatchBroadcasters,
  RIGHTS_CYCLES,
} from "../dashboard/frontend/src/services/broadcasters.js";
import {
  buildBroadcastAuditReport,
  detectReviewWindow,
} from "../dashboard/scripts/broadcast-rights-audit.mjs";
import { localizeCountry } from "../dashboard/frontend/src/i18n/countries.js";
import { SUPPORTED_LANGUAGES } from "../dashboard/frontend/src/i18n/config.js";

test("country normalization handles ISO-2, ISO-3, Agonetic codes, and UK home nations", () => {
  assert.equal(normalizeBroadcastCountry("FR"), "FRA");
  assert.equal(normalizeBroadcastCountry("fr"), "FRA");
  assert.equal(normalizeBroadcastCountry("RU"), "RUS");
  assert.equal(normalizeBroadcastCountry("GB"), "GBR");
  assert.equal(normalizeBroadcastCountry("UK"), "GBR");
  assert.equal(normalizeBroadcastCountry("ENG"), "GBR");
  assert.equal(normalizeBroadcastCountry("SCO"), "GBR");
  assert.equal(normalizeBroadcastCountry("WAL"), "GBR");
  assert.equal(normalizeBroadcastCountry("DEU"), "GER");
  assert.equal(normalizeBroadcastCountry("NLD"), "NED");
  assert.equal(normalizeBroadcastCountry("CHE"), "SUI");
  assert.equal(normalizeBroadcastCountry("none"), null);
  assert.equal(normalizeBroadcastCountry("XX"), null);
  assert.equal(normalizeBroadcastCountry(""), null);
  assert.equal(broadcastTerritory("KSA"), "MENA");
  assert.equal(broadcastTerritory("MAR"), "MENA");
  assert.equal(broadcastCountryFlag("GBR"), "gb");
  assert.equal(broadcastCountryFlag("FRA"), "fr");
  assert.equal(broadcastCountryFlag("RUS"), "ru");
});

test("every broadcast market has a flag and localized display name in all 8 languages", () => {
  for (const code of BROADCAST_COUNTRIES) {
    assert.ok(broadcastCountryFlag(code), `Missing flag for ${code}`);
    for (const lang of SUPPORTED_LANGUAGES) {
      const label = localizeCountry(code, lang);
      assert.ok(label && label !== code, `Unlocalized country ${code} in ${lang}`);
    }
  }
});

test("Ligue 1 and Champions League resolve accurately in France and Russia", () => {
  const psgToulouse = {
    id: "m_l1_001",
    leagueId: "l_3FJFUl",
    league: "Ligue 1",
    status: "scheduled",
    timeUtc: "2026-12-13T19:45:00Z",
    home: { id: "t_psg", name: "Paris Saint-Germain" },
    away: { id: "t_tfc", name: "Toulouse" },
  };
  const frL1 = resolveMatchBroadcasters(psgToulouse, "FR");
  assert.equal(frL1.country, "FRA");
  assert.deepEqual(
    frL1.channels.map((c) => c.name),
    ["Ligue 1+", "DAZN"],
  );
  assert.equal(frL1.channels[1].noteKey, "partnerDistributor");

  const ruL1 = resolveMatchBroadcasters(psgToulouse, "RU");
  assert.equal(ruL1.country, "RUS");
  assert.deepEqual(
    ruL1.channels.map((c) => c.name),
    ["Okko"],
  );
  assert.equal(ruL1.precision, "exclusive");

  const uclMatch = {
    id: "m_ucl_001",
    leagueId: "l_0bfbkO",
    league: "Champions League",
    status: "in_play",
    timeUtc: "2026-12-09T20:00:00Z", // Wednesday
    home: { id: "t_psg", name: "Paris Saint-Germain" },
    away: { id: "t_rma", name: "Real Madrid" },
  };
  const frUcl = resolveMatchBroadcasters(uclMatch, "FRA");
  assert.deepEqual(
    frUcl.channels.map((c) => c.name),
    ["Canal+"],
  );
  assert.equal(frUcl.precision, "exclusive");

  const frUclFinal = resolveMatchBroadcasters(
    { ...uclMatch, roundName: "Final" },
    "FRA",
  );
  assert.deepEqual(
    frUclFinal.channels.map((c) => c.name),
    ["Canal+", "M6"],
  );
  assert.equal(frUclFinal.channels[1].noteKey, "finalFreeToAir");

  const ruUcl = resolveMatchBroadcasters(uclMatch, "RUS");
  assert.deepEqual(
    ruUcl.channels.map((c) => c.name),
    ["Okko"],
  );
  assert.equal(ruUcl.precision, "exclusive");
});

test("deterministic kickoff-slot, club-home, date, and global rules work as expected", () => {
  // Bundesliga 2025-2029 cycle in Germany: Sat 15:30 Berlin = Sky single + DAZN Konferenz, Sun = DAZN, Fri = Sky
  const buliSat1530 = {
    leagueId: "l_1Isor4",
    timeUtc: "2026-12-12T14:30:00Z", // 15:30 CET
  };
  const gerSat = resolveMatchBroadcasters(buliSat1530, "DE");
  assert.equal(gerSat.precision, "slot");
  assert.deepEqual(
    gerSat.channels.map((c) => [c.name, c.noteKey]),
    [
      ["Sky Sport", "singleMatch"],
      ["DAZN", "konferenz"],
    ],
  );
  const gerSun = resolveMatchBroadcasters(
    { leagueId: "l_1Isor4", timeUtc: "2026-12-13T16:30:00Z" },
    "GER",
  );
  assert.equal(gerSun.precision, "slot");
  assert.deepEqual(
    gerSun.channels.map((c) => c.name),
    ["DAZN"],
  );
  const gerFri = resolveMatchBroadcasters(
    { leagueId: "l_1Isor4", timeUtc: "2026-12-11T19:30:00Z" },
    "GER",
  );
  assert.equal(gerFri.precision, "slot");
  assert.deepEqual(
    gerFri.channels.map((c) => c.name),
    ["Sky Sport"],
  );

  // Premier League UK Sat 12:30 -> TNT Sports, Sunday -> Sky Sports, Russia -> unavailable (with other countries)
  const eplSatEarly = resolveMatchBroadcasters(
    { leagueId: "l_4WFCIZ", timeUtc: "2026-12-12T12:30:00Z" },
    "GB",
  );
  assert.equal(eplSatEarly.country, "GBR");
  assert.equal(eplSatEarly.precision, "slot");
  assert.deepEqual(
    eplSatEarly.channels.map((c) => c.name),
    ["TNT Sports"],
  );

  const eplSun = resolveMatchBroadcasters(
    { leagueId: "l_4WFCIZ", timeUtc: "2026-12-13T16:30:00Z" },
    "SCO",
  );
  assert.equal(eplSun.country, "GBR");
  assert.deepEqual(
    eplSun.channels.map((c) => c.name),
    ["Sky Sports"],
  );

  const eplRu = resolveMatchBroadcasters({ leagueId: "l_4WFCIZ" }, "RUS");
  assert.equal(eplRu.country, "RUS");
  assert.deepEqual(eplRu.channels, []);
  assert.ok(eplRu.availableCountries.includes("FRA"));
  assert.ok(eplRu.availableCountries.includes("GBR"));

  // Champions League UK Tuesday vs Wednesday
  const uclTueUk = resolveMatchBroadcasters(
    { leagueId: "l_0bfbkO", timeUtc: "2026-12-08T20:00:00Z" },
    "GBR",
  );
  assert.deepEqual(
    uclTueUk.channels.map((c) => c.name),
    ["TNT Sports", "Prime Video"],
  );
  const uclWedUk = resolveMatchBroadcasters(
    { leagueId: "l_0bfbkO", timeUtc: "2026-12-09T20:00:00Z" },
    "GBR",
  );
  assert.deepEqual(
    uclWedUk.channels.map((c) => c.name),
    ["TNT Sports"],
  );

  // UEFA Europa League in France transitions from Canal+ (2026) to beIN Sports (Jan 2027)
  assert.deepEqual(
    resolveMatchBroadcasters({ leagueId: "l_38d9HA", date: "2026-12-10" }, "FRA").channels.map((c) => c.name),
    ["Canal+"],
  );
  assert.deepEqual(
    resolveMatchBroadcasters({ leagueId: "l_38d9HA", date: "2027-01-21" }, "FRA").channels.map((c) => c.name),
    ["beIN Sports"],
  );

  // Liga Portugal: Benfica home = BTV, other home = Sport TV
  assert.deepEqual(
    resolveMatchBroadcasters(
      { leagueId: "l_4QexZg", home: { name: "SL Benfica" }, away: { name: "FC Porto" } },
      "POR",
    ).channels.map((c) => c.name),
    ["BTV"],
  );
  assert.deepEqual(
    resolveMatchBroadcasters(
      { leagueId: "l_4QexZg", home: { name: "FC Porto" }, away: { name: "SL Benfica" } },
      "POR",
    ).channels.map((c) => c.name),
    ["Sport TV"],
  );

  // MLS global Apple TV fallback
  assert.deepEqual(
    resolveMatchBroadcasters({ leagueId: "l_0eg6C9" }, "FRA").channels.map((c) => c.name),
    ["Apple TV"],
  );
  assert.deepEqual(
    resolveMatchBroadcasters({ leagueId: "l_0eg6C9" }, "RUS").channels.map((c) => c.name),
    ["Apple TV"],
  );

  // MENA territory folding
  assert.deepEqual(
    resolveMatchBroadcasters({ leagueId: "l_0bfbkO" }, "MAR").channels.map((c) => c.name),
    ["beIN Sports"],
  );
  assert.deepEqual(
    resolveMatchBroadcasters({ leagueId: "l_0Lpz1f" }, "KSA").channels.map((c) => c.name),
    ["SSC / Shahid"],
  );
});

test("a match's own broadcasters come before its competition's", () => {
  const customMatch = {
    leagueId: "l_3FJFUl",
    broadcasts: {
      FRA: [{ id: "canal_plus" }],
    },
  };
  const resolved = resolveMatchBroadcasters(customMatch, "FRA");
  assert.equal(resolved.precision, "match");
  assert.deepEqual(
    resolved.channels.map((c) => c.name),
    ["Canal+"],
  );

  assert.equal(resolveMatchBroadcasters({ leagueId: "l_unknown_999" }, "FRA"), null);
  assert.deepEqual(listCompetitionBroadcastCountries({ leagueId: "l_unknown_999" }), []);
});

// S094-29: /api/matches/{id}/summary gives a coming match its competition's id and name, and no country yet.
test("a competition shows the rights bought for it, never those of another with a like name", () => {
  const rights = (leagueId, league) =>
    resolveCompetitionRightsKey({ leagueId, league, status: "not_started" });
  assert.deepEqual(
    [
      ["l_v0000344", "Ukrainian Premier League"],
      ["l_3UiOcj", "Premier League"], // Canada's
      ["l_1dmt9H", "Serie A"], // Ecuador's
      ["l_v0000332", "Tunisian Ligue 1"],
      ["l_v0000335", "UAE League Cup"],
      ["l_v0000095", "Scottish League Cup"],
      ["l_v0000272", "CAF Champions League"],
      ["l_v0000257", "AFC Champions League Elite"],
      ["l_v0000281", "Concacaf Nations League"],
      ["l_v0000342", "UEFA World Cup Qualifiers"],
    ].filter(([id, name]) => rights(id, name)),
    [],
  );
  for (const [id, name, key] of [
    ["l_v0000180", "Coupe de France", "open-cup:france-cup"],
    ["l_v0000292", "FA Cup", "open-matchday:ENG_CUP_fa-cup"],
    ["l_v0000088", "FA Cup", "open-matchday:ENG_CUP_fa-cup"],
    ["l_v0000305", "League Cup", "open-matchday:ENG_CUP_efl-cup"],
    ["l_v0000087", "EFL Cup (Carabao Cup)", "open-matchday:ENG_CUP_efl-cup"],
    ["l_v0000089", "Copa del Rey", "open-matchday:ESP_CUP_copa-del-rey"],
    ["l_v0000091", "DFB-Pokal", "open-matchday:GER_CUP_dfb-pokal"],
    ["l_v0000090", "Coppa Italia", "open-matchday:ITA_CUP_coppa-italia"],
    ["l_v0000340", "UEFA Nations League", "openligadb:nations-league"],
    ["l_v0000276", "Copa Libertadores", "open-cup:copa-libertadores"],
    ["l_v0000254", "Africa Cup of Nations", "nations-results:afcon"],
    ["l_v0000341", "UEFA Super Cup", "uefa-super-cup"],
    ["l_2Mh0jT", "Premier League", "l_2Mh0jT"],
  ]) {
    assert.equal(rights(id, name), key, `${name} (${id})`);
    assert.ok(resolveMatchBroadcasters({ leagueId: id }, "RUS").availableCountries.length, name);
  }
});

test("isBroadcastEligibleMatch restricts display to upcoming and live matches only", () => {
  const scheduled = { id: "m_1", status: "scheduled" };
  const inPlay = { id: "m_2", status: "in_play" };
  const finished = { id: "m_3", status: "finished" };

  assert.equal(isBroadcastEligibleMatch(scheduled, { upcoming: true }), true);
  assert.equal(isBroadcastEligibleMatch(inPlay, { running: true }), true);
  assert.equal(isBroadcastEligibleMatch(inPlay, { inPlayNoCore: true }), true);
  assert.equal(isBroadcastEligibleMatch(finished, { isFinishedStatus: true }), false);
  assert.equal(isBroadcastEligibleMatch(scheduled, { upcoming: true, isFinishedStatus: true }), false);
  assert.equal(isBroadcastEligibleMatch(finished, {}), false);
  assert.equal(isBroadcastEligibleMatch(null, { upcoming: true }), false);
});

test("semi-annual broadcast rights audit flags upcoming expiries and staleness", () => {
  assert.ok(RIGHTS_CYCLES.length >= 20);

  // Winter break run on Dec 26, 2026: flags Jan 2027 UEL/UECL France shift and June 2027 UEFA/Ligue 1 cycles
  const winter = buildBroadcastAuditReport({ date: "2026-12-26" });
  assert.equal(winter.windowKind, "winter");
  assert.match(winter.title, /Trêve hivernale \(Noël\) 2026/);
  assert.equal(winter.audit.expired.length, 0);
  assert.equal(winter.audit.stale, false);
  assert.ok(winter.audit.expiringSoon.some((c) => c.validThrough === "2027-01-01"));
  assert.ok(winter.audit.expiringSoon.some((c) => c.competition === "Ligue 1" && c.country === "FRA"));
  assert.match(winter.body, /LFP 2027–2032/);

  // Pre-season run on Aug 1, 2027: > 180 days since Dec 7, 2026 -> stale=true and June 2027 contracts appear expired
  const preseason = buildBroadcastAuditReport({ date: "2027-08-01" });
  assert.equal(preseason.windowKind, "preseason");
  assert.match(preseason.title, /Reprise de saison 2027/);
  assert.equal(preseason.audit.stale, true);
  assert.ok(preseason.audit.expired.length > 0);
  assert.match(preseason.body, /Action immédiate — Droits expirés/);

  assert.equal(detectReviewWindow("2026-04-15"), "manual");
  const auditDirect = auditBroadcastRights("2026-12-26");
  assert.equal(auditDirect.stats.countriesCount, BROADCAST_COUNTRIES.length);
});
