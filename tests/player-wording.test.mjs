import assert from "node:assert/strict";
import test from "node:test";
import {
  localizeAbsenceReason,
  localizePeerGroup,
  localizePlayerMetricShort,
  localizePlayerStyleTag,
  localizeRoleProfile,
  translateDetail,
} from "../dashboard/frontend/src/i18n/details-client.js";
import { loadServerDetails } from "../dashboard/frontend/src/i18n/details-server.js";
import {
  formatOrdinal,
  getActiveLanguage,
  getActiveMessages,
  pluralKey,
  setActiveLocale,
} from "../dashboard/frontend/src/i18n/engine.js";
import russian from "../dashboard/frontend/src/i18n/messages-core/ru.js";
import { absenceLabel } from "../dashboard/frontend/src/services/injury-labels.js";

async function texts(lang) {
  const messages = await loadServerDetails(lang);
  return (key, vars) => translateDetail(messages, key, vars);
}

async function counting(t, lang) {
  const before = [getActiveLanguage(), getActiveMessages()];
  t.after(() => setActiveLocale(...before));
  setActiveLocale(lang);
  const td = await texts(lang);
  return (key, count, vars) => td(pluralKey(key, count), { count, ...vars });
}

test("one appearance gets the singular on the profile, career and complete match list", async (t) => {
  const td = await counting(t, "en");
  for (const [n, cap, match] of [
    [1, "cap", "match"],
    [2, "caps", "matches"],
  ]) {
    // The matches the site holds, not the caps of his career.
    assert.equal(td("player.bio.caps", n), `${n} ${match} tracked`);
    assert.equal(
      td("player.bio.finishedMatches", n, { team: "West" }),
      `West · ${n} finished ${match}`,
    );
    assert.equal(
      td("player.career.selectionSummary", n, { caps: n, goals: 0 }),
      `${n} ${cap} · 0 G`,
    );
    assert.equal(
      td("player.matchesPage.playedCount", n),
      `${n} ${match} played`,
    );
    assert.equal(
      td("player.recent.played", n, { label: "West", minutes: 45 }),
      `West · ${n === 1 ? "" : "last "}${n} ${match} played · 45 min`,
    );
  }
});

test("Italian preview caveats agree with both the line-up and the number of named players", async (t) => {
  const td = await counting(t, "it");
  for (const [key, lead] of [
    [
      "match.preview.caveatMissingStar",
      "Questa previsione non include ancora gli assenti.",
    ],
    [
      "match.preview.caveatMissingCounted",
      "Il probabile undici conta già in parte in questa previsione.",
    ],
  ]) {
    assert.equal(td(key, 1, { names: "A" }), `${lead} Assente chiave: A.`);
    assert.equal(
      td(key, 2, { names: "A, B" }),
      `${lead} Assenti chiave: A, B.`,
    );
  }
});

test("Russian hidden rows use the player count including 21", async (t) => {
  const td = await counting(t, "ru");
  for (const [n, word] of [
    [1, "игрок"],
    [2, "игрока"],
    [5, "игроков"],
    [21, "игрок"],
  ]) {
    assert.equal(td("match.preview.morePlayersCount", n), `Ещё ${n} ${word}`);
  }
});

test("the comparison limit counts player performances, including several in one match", () => {
  const notice = russian["errors.compareMax3"];
  assert.match(notice, /3 выступлени[яй] игроков/);
  assert.doesNotMatch(notice, /3 матч/);
});

test("the goalkeeper and action explanations apply to players of either sex", async () => {
  const td = await texts("en");
  for (const key of [
    "player.actions.vaepHint",
    "player.provisional.keeper_data",
  ]) {
    assert.doesNotMatch(td(key), /\b(his|her|he|she)\b/i);
  }
  assert.match(td("player.actions.vaepHint"), /scoring and conceding/);
  assert.match(td("player.provisional.keeper_data"), /shot-stopping/i);
});

test("league and Elo opponent percentiles do not invent an ordinal ending", async () => {
  const td = await texts("en");
  for (const suffix of ["League", "Elo"]) {
    const tip = td(`club.upcoming.diff${suffix}Tip`, {
      centile: 21,
      elo: 1600,
    });
    assert.match(tip, /percentile 21/i);
    if (suffix === "Elo") assert.match(tip, /1600/);
  }
});

test("Spanish podium counts keep silver and bronze distinct even for one medal", async () => {
  const td = await texts("es");
  for (const count of [1, 2]) {
    assert.equal(td("nation.medal.silver", { count }), count + "× subcampeón");
    assert.equal(td("nation.medal.bronze", { count }), count + "× 3.º");
  }
});

test("Spanish production rates can be zero, singular or plural", async () => {
  const td = await texts("es");
  for (const value of ["0", "1", "2", "0,35"]) {
    const items = ["Goal", "Assist"]
      .map((kind) => td(`player.overview.reading${kind}Unit`, { value }))
      .join(td("player.overview.and"));
    assert.equal(
      td("player.overview.readingProd", { items, grade: "" }),
      `Producción: goles ${value} y asistencias ${value} por 90 min.`,
    );
  }
});

test("Spanish control uses a single intensifier", async () => {
  const td = await texts("es");
  const pole = td("match.preview.styleAxis.control.right");
  assert.equal(
    td("match.preview.styleTier.veryRight", { pole }),
    "Muy · técnico",
  );
});

test("Spanish tackling names the player's strength", async () => {
  const td = await texts("es");
  assert.equal(localizePlayerStyleTag("tackles", td), "Fuerte en las entradas");
});

test("Dutch cup forecasts model extra time as one third of a match", async () => {
  const td = await texts("nl");
  for (const key of [
    "comp.nations.noteLeagueA",
    "comp.proj.cupNote",
    "comp.proj.cupPhaseNote",
  ]) {
    const note = td(key, { replays: 1500 });
    assert.match(note, /een derde van een wedstrijd/);
    assert.match(note, /50\/50/);
    if (key === "comp.proj.cupNote") assert.match(note, /1500/);
  }
});

test("Dutch box touches refer to the penalty area", async () => {
  const td = await texts("nl");
  assert.match(
    localizePlayerMetricShort("touchesBox", null, td),
    /strafschopgebied/,
  );
});

for (const [lang, labels] of Object.entries({
  fr: {
    "patellar tendon problems": "Problème au tendon rotulien",
    tendonitis: "Tendinite",
  },
  it: {
    "patellar tendon problems": "Problema al tendine rotuleo",
    "muscle stiffness": "Rigidità muscolare",
    "muscle fatigue": "Affaticamento muscolare",
  },
  nl: {
    "collateral ligament injury": "Zijbandblessure",
    "collateral ligament tear": "Zijbandscheur",
  },
})) {
  test(`absence labels retain the source's diagnostic precision in ${lang}`, async () => {
    const td = await texts(lang);
    for (const [label, expected] of Object.entries(labels)) {
      const fallback = absenceLabel(label, "injury");
      assert.equal(
        localizeAbsenceReason({ label }, td, lang, fallback),
        expected,
      );
    }
    if (lang === "fr")
      assert.equal(
        td("absence.reason.patellarTendon"),
        labels["patellar tendon problems"],
      );
  });
}

test("the Dutch role describes defending the area", async () => {
  const td = await texts("nl");
  for (const source of ["defending", "Défense de surface"]) {
    assert.equal(
      localizeRoleProfile(source, td),
      "Verdedigen in het strafschopgebied",
    );
  }
});

test("a start is a count of matches in the starting line-up", async () => {
  for (const [lang, noun, plural] of [
    ["es", "titularidad", "titularidades"],
    ["pt", "titularidade", "titularidades"],
    ["it", "da titolare", "da titolare"],
    ["nl", "basisplaats", "basisplaatsen"],
    ["de", "Startelfeinsatz", "Startelfeinsätze"],
  ]) {
    const td = await texts(lang);
    assert.equal(td("player.phys.kpiStarts_one", { count: 1 }), "1 " + noun);
    assert.equal(
      td("player.phys.kpiStarts_other", { count: 2 }),
      "2 " + plural,
    );
  }
});

test("Spanish ranks, one-day injuries and one-minute appearances agree", async () => {
  const td = await texts("es");
  const rank = formatOrdinal(2, "es");
  assert.equal(
    td("player.dialog.nthGrade", { rank, total: 14 }),
    "2º puesto de 14 por nota",
  );
  for (const n of [1, 2]) {
    assert.equal(
      td("player.chart.injuryBarAria", { label: "Gripe", days: n }),
      "Gripe, duración en días: " + n,
    );
    const notice = td("player.overview.minMinutesNeeded", {
      minutes: n,
      min: 450,
    });
    assert.ok(notice.startsWith(n + " min "));
    assert.ok(notice.includes("450"));
  }
});

test("peer groups use one grammatical case in the ranking, physical profile and radar", async () => {
  for (const lang of ["de", "ru"]) {
    const td = await texts(lang);
    for (const group of ["G", "D", "M", "O", "F", "default"]) {
      const peers = localizePeerGroup(group, td);
      const withPeers = (lang === "de" ? "mit " : "среди ") + peers;
      const lines = [
        td("player.rank.dialogSub", { peers, count: 31, min: 450 }),
        td("player.radar.intro", { peers }),
        td("player.phys.metricsCohort", { label: peers, players: 31 }),
      ];
      for (const line of lines)
        assert.ok(line.toLowerCase().includes(withPeers.toLowerCase()), line);
      assert.match(lines[0], /31.*450/);
    }
  }
});

test("the German matchup title works for neuter and masculine positions", async () => {
  const td = await texts("de");
  for (const slot of ["Mittelfeld", "Torwart"]) {
    const title = td("match.preview.matchupNodeTip", {
      slot,
      team: "A",
      value: 3,
      unit: "xG",
    });
    assert.equal(title, `Gegnerposition ${slot} gegen A · 3 xG`);
  }
});
