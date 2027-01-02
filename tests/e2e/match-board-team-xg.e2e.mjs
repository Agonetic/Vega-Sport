// PLAYWRIGHT_CORE=… node tests/e2e/match-board-team-xg.e2e.mjs ORIGIN OUTPUT
// Follow the real replay through added time. Its team total is independent
// of the shots. No own goal or deciding kick contributes to their sum.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { onScreens } from "./support/analysis-page.mjs";

const [, , root, out] = process.argv;
const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
};
const home = { id: "t_41iFW3", name: "Domicile", score: 2, xg: 0.5 };
const away = { id: "t_0tnX1I", name: "Extérieur", score: 2, xg: 0.31 };
const periods = [
  ["FirstHalf", 15, home, "Perrin", 0.18, 0.11],
  ["SecondHalf", 46, home, "Robert", null, null],
  ["SecondHalf", 59, away, "Boyer", 0.35, 0.45],
  ["ExtraTime", 120, home, "Dupont", 0.44, 0.23],
  ["Penalties", 120, home, "Lacroix", 0.79, 0.79],
].map(([period, minute, team, name, xg, vega], i) => ({
  period,
  shots: [
    {
      id: i + 1,
      team_id: team.id,
      player: { id: "p_" + name, name },
      minute,
      minute_added: i === 3 ? 2 : null,
      is_goal: true,
      event_type: i === 1 ? "OwnGoal" : "Goal",
      is_own_goal: i === 1,
      expected_goals: xg,
      expected_goals_vega: vega,
    },
  ],
}));
const team = ["0,50", "0,31"];
const raw = ["0,62", "0,35"];
const alternate = ["0,34", "0,45"];
const missing = ["–", "–"];
const cases = [
  ["team", team, raw],
  ["threshold", ["0,60", "0,37"], raw],
  ["unreliable", raw, raw],
  ["fallback", team, alternate],
  ["oneTeam", alternate, alternate],
  ["unmeasured", team, missing],
  ["countMismatch", team, missing],
  ["noNumbers", missing, missing],
];
// A chance replay requires all attempts and excludes matches with own goals.
// This variant of the same feed also supplies the actions read by the analyses.
async function analysis(page, open, scenario, parts, topic) {
  const match = parts.summary.match;
  const id = match.id;
  match.away.score = 1;
  const shots = parts.shots.periods.filter(
    (p) => p.period !== "Penalties" && !p.shots[0].is_own_goal,
  );
  shots[2].period = "ExtraSecondHalf";
  parts.shots.periods = shots;
  parts.heatmaps = {
    grid: { length: 16, width: 12, frame: "acting_ltr" },
    teams: ["home", "away"].map((side) => ({ side, cells: [[12, 6, 2]] })),
  };
  parts.stats = {
    periods: [
      {
        period: "All",
        groups: [{ items: [{ key: "total_shots", home: "2", away: "1" }] }],
      },
    ],
  };
  parts["advanced/actions"] = {
    actions: shots.map(({ shots: [shot] }, i) => ({
      id: String(shot.id),
      kind: "shot",
      side: i === 1 ? "away" : "home",
      seq: i,
      chain: i,
      period: [1, 2, 4][i],
      at: (shot.minute + (shot.minute_added || 0)) * 60,
      player: shot.player.id,
      name: shot.player.name,
      goal: true,
      x: 90,
      y: 50,
    })),
    markers: [],
    surface: Array.from({ length: 96 }, (_, i) => (i % 12) / 100),
  };
  if (
    topic === "zones" &&
    ["team", "fallback", "oneTeam", "unmeasured", "unreliable"].includes(
      scenario,
    )
  ) {
    await open("/matchs/#zones", { id, view: "analyses", layer: "danger" });
    // The chosen cell only changes the first figure. The attempts row
    // alongside the other team statistics covers the entire time range.
    const row = page
      .locator(".vx-pairs > div")
      .filter({ has: page.locator("span", { hasText: /^xG/ }) });
    await row.waitFor({ timeout: 5000 });
    const model = scenario === "oneTeam";
    assert.equal(
      await row.locator("span").innerText(),
      model ? "xG Agonetic" : "xG",
    );
    const expected = model ? alternate : scenario === "unreliable" ? raw : team;
    assert.deepEqual(await row.locator("b").allTextContents(), expected);
    await page.locator(".vx-grid button").first().click();
    assert.deepEqual(await row.locator("b").allTextContents(), expected);
  }
  if (
    topic === "chances" &&
    ["team", "threshold", "fallback"].includes(scenario)
  ) {
    await open("/matchs/#chances", { id, view: "analyses", layer: "raw" });
    const profile = page.locator(".ma-profile");
    await profile.waitFor({ timeout: 4500 });
    const sums = profile.locator('[data-stat="sum"]');
    assert.deepEqual(
      await profile.locator('[data-stat="xg"] b').allTextContents(),
      scenario === "threshold" ? ["0,60", "0,37"] : team,
    );
    assert.equal(await sums.count(), scenario === "threshold" ? 0 : 1);
    if (scenario === "fallback")
      assert.match(await sums.innerText(), /xG Agonetic/);
  }
}

// A regulation-time match with a rebound. Even an empty window still uses
// the same model as the whole sequence and the individual chances.
async function shotLabels(page, open, name, parts) {
  const match = parts.summary.match;
  const { id } = match;
  const [first, , last] = parts.shots.periods;
  const [a, b, c] = parts["advanced/actions"].actions;
  last.period = "SecondHalf";
  Object.assign(last.shots[0], { minute: 75, minute_added: null });
  Object.assign(c, { period: 2, at: 4500 });
  first.shots.unshift({
    ...first.shots[0],
    id: 7,
    is_goal: false,
    event_type: "AttemptSaved",
    expected_goals_vega: 0.09,
  });
  parts.stats.periods[0].groups[0].items[0].home = "3";
  parts["advanced/actions"].actions = [
    { ...a, id: "6", kind: "recovery", goal: false, ok: true, at: a.at - 8 },
    { ...a, id: "7", goal: false, at: a.at - 2 },
    a,
    b,
    c,
  ].map((e, seq) => ({ ...e, seq }));
  await page.route("**/api/forecasts/live?match=" + id, (r) =>
    r.fulfill({
      headers,
      json: {
        match: id,
        status: "finished",
        rates: { home: 1.6, away: 1.1 },
        rho: -0.03,
        model: { version: "inplay-v3" },
        inplay: {
          profile: [0.13, 0.14, 0.18, 0.16, 0.16, 0.16, 0.07],
          down: 0.6,
          up: 1.7,
          ahead: 0.9,
          behind: 1.1,
        },
        points: [],
        events: [a, b, c].map((s) => ({
          kind: "goal",
          side: s.side,
          minute: s.at / 60,
        })),
      },
    }),
  );
  for (const [topic, selectors, range] of [
    ["chances", [".ma-highlight b:last-child"], { layer: "raw" }],
    [
      "chances",
      [
        ".ma-situations h3",
        '[data-stat="npxg"] span',
        '[data-stat="average"] span',
      ],
      { layer: "possessions" },
    ],
    [
      "chances",
      ['[data-stat="xg_share"]', '[data-stat="per_shot"] span'],
      { layer: "raw", period: "first" },
    ],
    [
      "chances",
      [".vx-zone-table thead th:last-child", ".vx-xg"],
      { layer: "shots" },
    ],
    [
      "momentum",
      ['.vx-momentum [data-metric="xg"]', ".vx-momentum .vx-pairs"],
      { period: "custom", lo: 1, hi: 6 },
    ],
    ["pressing", ["[data-press-xg]"]],
    ["zones", [".vx-pairs"], { layer: "danger", period: "first" }],
    ["turns", [".mt-panel", "[data-people]"]],
  ])
    try {
      await open("/matchs/#" + topic, { id, view: "analyses", ...range });
      for (const selector of selectors) {
        const section = page.locator(selector).first();
        await section.waitFor({ timeout: 5000 });
        const text = await section.textContent();
        if (!text.includes("xG Agonetic"))
          failures.push([name, topic, selector, text.slice(0, 200)]);
      }
      if (range?.layer === "possessions") {
        const note = await page
          .locator(".ma-highlight small")
          .innerText({ timeout: 2000 });
        if (!note.includes("Somme des tirs") || !note.includes("47"))
          failures.push([name, "shot share", note]);
      }
      if (range?.layer === "shots") {
        const area = page
          .locator('.vx-zgrid svg [role="button"][aria-label*="0,43"]')
          .first();
        const description = await area.getAttribute("aria-label", {
          timeout: 2000,
        });
        if (!description.includes("xG Agonetic"))
          failures.push([name, "shot area", description]);
        await area.click({ timeout: 2000 });
        const shot = await page
          .locator(".vx-shot-list button")
          .first()
          .innerText({ timeout: 2000 });
        if (!shot.includes("xG Agonetic"))
          failures.push([name, "zone selection", shot]);
        if (name === "chromium-1440") {
          const [download] = await Promise.all([
            page.waitForEvent("download", { timeout: 5000 }),
            page.locator('[data-export="zones"]').click({ timeout: 2000 }),
          ]);
          const csv = await readFile(await download.path(), "utf8");
          assert.match(csv.split("\r\n")[0], /xG Agonetic"?$/);
          assert.match(csv, /;0,43\r?$/m);
        }
      }
      if (topic === "turns") {
        const shot = page.locator("[data-turns] [data-shot]").first();
        for (const attr of ["aria-label", "data-tip"])
          if (
            !(await shot.getAttribute(attr, { timeout: 1500 }))?.includes(
              "xG Agonetic",
            )
          )
            failures.push([name, topic, attr]);
      }
    } catch (error) {
      failures.push([name, topic, error.message.slice(0, 220)]);
    }

  // An extra shot without a team invalidates a match total. Each identified
  // shot in the area still carries its own estimate.
  first.shots.push({ ...first.shots[0], id: 93, team_id: "t_unknown" });
  await open("/matchs/#chances", { id, view: "analyses", layer: "shots" });
  const firstZone = page.locator(".vx-zone-table thead th:last-child").first();
  const label = await firstZone.innerText({ timeout: 5000 });
  if (!label.includes("xG Agonetic"))
    failures.push([name, "zone without team", label]);
}

// Different reports can disagree even when each looks plausible on its own.
async function crossCheck(page, open, name, scenario, parts) {
  const match = parts.summary.match;
  const { id } = match;
  const totals = parts.stats.periods[0].groups[0].items[0];
  match.away.xg = null;
  const read = async (reason, expected) => {
    await open("/matchs/", { id });
    const table = page.locator(".ms-compare");
    await table
      .locator('[data-metric="shots"]')
      .first()
      .waitFor({ timeout: 4500 });
    const actual = await table.locator('[data-metric="xg"]').allTextContents();
    if (actual.join("/") !== expected.join("/"))
      failures.push([name, reason, actual, expected]);
    return table;
  };
  if (scenario === "countMismatch") {
    // The full summary says three, but the list and the separate breakdown say two.
    const table = await read("conflicting counts", []);
    if (await table.locator('[data-metric="perShot"]').count())
      failures.push([name, "conflicting average"]);
    if (await page.locator(".ms-odds-table").count())
      failures.push([name, "conflicting replay"]);
    return;
  }
  const table = await read("complete", alternate);
  const headline = await table.locator("h2").first().innerText();
  if (!headline.includes("0,11 xG Agonetic"))
    failures.push([name, "headline", headline]);
  // Like the board, count the chance even if it is missing from player totals.
  const first = parts.shots.periods[0].shots;
  first.push({
    ...first[0],
    id: 95,
    player: null,
    minute: 17,
    is_goal: false,
    event_type: "AttemptSaved",
    expected_goals_vega: 0.09,
  });
  match.home.shots = 2;
  const anonymous = ["0,43", "0,45"];
  for (const shots of [2, 3]) {
    totals.home = String(shots);
    if (shots === 3) await read("different counts with one unnamed player", []);
    match.home.shots = shots;
    const table = await read("unattributed " + shots, anonymous);
    for (const [key, expected] of [
      ["shots", [String(shots), "1"]],
      ["perShot", [shots === 2 ? "—" : "0,143", "0,450"]],
    ]) {
      const actual = await table
        .locator('[data-metric="' + key + '"]')
        .allTextContents();
      if (actual.join("/") !== expected.join("/"))
        failures.push([name, "unattributed " + shots, key, actual, expected]);
    }
    await open("/matchs/", { id, view: "board" });
    await page
      .getByRole("slider", { name: "Minute" })
      .waitFor({ timeout: 5000 });
    const row = page
      .locator("li")
      .filter({ has: page.locator("span", { hasText: /^xG/ }) })
      .last();
    const rows = row.locator("..").locator("li");
    const values = await rows.first().locator("b").allTextContents();
    const amounts = await row.locator("b").allTextContents();
    if (
      values.join("/") !== shots + "/1" ||
      amounts.join("/") !== anonymous.join("/")
    )
      failures.push([name, "anonymous board " + shots, values, amounts]);
  }
  first.pop();
  // The number of attempts agrees but a goal is absent from the source.
  parts.shots.periods.pop();
  totals.home = "1";
  match.home.shots = 1;
  await read("unaccounted goal", []);
}

// The scoreboard can have a complete count even when the distribution
// of possible results is unavailable, e.g. one goal was an own goal.
async function coverage(page, open, scenario, parts) {
  const match = parts.summary.match;
  const { id } = match;
  const counts = { key: "total_shots", home: "2", away: "1" };
  parts.stats = { periods: [{ period: "All", groups: [{ items: [counts] }] }] };
  await open("/matchs/", { id });
  await page
    .locator('.ms-compare [data-metric="shots"]')
    .first()
    .waitFor({ timeout: 5000 });
  const metric = page.locator('.ms-compare [data-metric="xg"]');
  assert.deepEqual(
    await metric.allTextContents(),
    scenario === "oneTeam" ? alternate : raw,
  );
  if (scenario === "oneTeam")
    assert.match(
      await page.locator(".ms-metrics").first().innerText(),
      /xG Agonetic/,
    );
}
async function orphanShot(page, open, parts) {
  const match = parts.summary.match;
  const first = parts.shots.periods[0].shots;
  first.push({
    ...first[0],
    id: 99,
    team_id: "t_unknown",
    minute: 16,
    is_goal: false,
    event_type: "AttemptSaved",
  });
  try {
    await open("/matchs/", { id: match.id, view: "board" });
    await page
      .getByRole("slider", { name: "Minute" })
      .waitFor({ timeout: 6500 });
    await page
      .locator("li button")
      .filter({ hasText: "Perrin" })
      .last()
      .click({ timeout: 3000 });
    const item = page.locator("dt").filter({ hasText: /^xG/ }).first();
    assert.equal(await item.innerText({ timeout: 2200 }), "xG Agonetic");
    assert.equal(
      await page.locator("h3").filter({ hasText: /^xG/ }).count(),
      1,
    );
    assert.deepEqual(
      await page
        .locator("section")
        .filter({ has: page.locator("h3", { hasText: /^xG/ }) })
        .last()
        .locator("span[data-side] b")
        .allTextContents(),
      missing,
    );
  } finally {
    first.pop();
  }
}

const failures = [];
await onScreens(root, out, async ({ page, open, name }) => {
  const unavailable = (r) => r.fulfill({ status: 404, headers, json: {} });
  await page.route("**/api/rankings/match*", unavailable);
  await page.route("**/api/forecasts/live*", unavailable);
  for (const [i, [scenario, final, sum]] of cases.entries()) {
    const id = "m_v" + (9201600 + i);
    const model = sum === alternate ? "xG Agonetic" : "xG";
    const clock = new Date(Date.now() - 3 * 3600000);
    const match = {
      id,
      status: "finished",
      timeUtc: clock.toISOString(),
      date: clock.toISOString().slice(0, 10),
      season: String(clock.getUTCFullYear()),
      leagueId: "l_4fFAUG",
      league: "Coupe",
      summaryVersion: 1,
      home: { ...home },
      away: { ...away },
      coverage: { shots: true, teamStatsReliable: scenario !== "unreliable" },
      shots: [],
      stats: [],
    };
    const source = structuredClone(periods);
    if (scenario === "countMismatch") match.home.shots = 3;
    else {
      if (sum !== raw) source[0].shots[0].expected_goals = null;
      if (sum === missing) source[2].shots[0].expected_goals_vega = null;
    }
    if (scenario === "oneTeam" || scenario === "noNumbers")
      match.away.xg = null;
    if (scenario === "threshold") {
      match.home.xg = 0.6;
      match.away.xg = 0.37;
    }
    const parts = {
      summary: { state: "ready", match },
      shots: { match_id: id, periods: source },
    };
    const prefix = "/api/matches/" + id + "/";
    await page.route("**" + prefix + "**", (r) => {
      const path = new URL(r.request().url()).pathname;
      const data = path.startsWith(prefix) && parts[path.slice(prefix.length)];
      return r.fulfill({
        status: data ? 200 : 404,
        headers,
        json: data ? { data } : {},
      });
    });
    try {
      await open("/matchs/", { id, view: "board" });
      const slider = page.getByRole("slider", { name: "Minute" });
      await slider.waitFor({ timeout: 8000 });
      const tile = page
        .locator("section")
        .filter({ has: page.getByRole("heading", { name: /^xG/ }) })
        .last();
      const row = page
        .locator("li")
        .filter({ has: page.locator("span").filter({ hasText: /^xG/ }) })
        .last();
      const check = async (expected, label) => {
        assert.deepEqual(
          await tile.locator("span[data-side] b").allTextContents(),
          expected,
        );
        assert.deepEqual(await row.locator("b").allTextContents(), expected);
        assert.equal(
          await tile.locator("h3").textContent({ timeout: 2000 }),
          label,
        );
        assert.equal(
          await row.locator("span").textContent({ timeout: 2000 }),
          label,
        );
      };
      assert.ok(Number(await slider.getAttribute("max")) > 120);
      const fullLabel = final === sum ? model : "xG";
      await check(final, fullLabel);
      const apart = scenario === "team" || scenario === "fallback";
      const text = await tile.innerText();
      assert.equal(text.includes("Somme des tirs"), apart);
      if (apart) for (const n of sum) assert.ok(text.includes(n), text);
      if (model !== "xG") {
        assert.ok(text.includes(model), text);
        assert.equal(
          await page
            .locator("dt")
            .filter({ hasText: /^xG Agonetic$/ })
            .count(),
          1,
        );
      }
      assert.equal(await tile.locator("svg").count(), sum === missing ? 0 : 1);
      if (scenario === "fallback")
        await tile.screenshot({
          path: out + "/" + name + "-end.png",
          animations: "disabled",
        });
      // Selecting the last shot is still a point in the match.
      await page
        .locator("li button")
        .filter({ hasText: "Dupont" })
        .last()
        .click({ timeout: 3000 });
      assert.ok(
        Number(await slider.inputValue()) <
          Number(await slider.getAttribute("max")),
      );
      await check(sum, model);
      assert.doesNotMatch(await tile.innerText(), /Somme des tirs/);
      await page
        .locator("li button")
        .filter({ hasText: "Perrin" })
        .last()
        .click({ timeout: 3000 });
      await check(
        sum === missing ? missing : [sum === raw ? "0,18" : "0,11", "0,00"],
        model,
      );
      await slider.press("Home");
      await check(sum === missing ? missing : ["0,00", "0,00"], model);
      await slider.press("End");
      await check(final, fullLabel);
    } catch (error) {
      failures.push([name, scenario, error.message.slice(0, 320)]);
    }
    if (["oneTeam", "unreliable"].includes(scenario))
      try {
        await coverage(page, open, scenario, parts);
      } catch (error) {
        failures.push([
          name,
          scenario,
          "own goal",
          error.message.slice(0, 200),
        ]);
      }
    if (scenario === "oneTeam")
      try {
        await orphanShot(page, open, parts);
      } catch (error) {
        failures.push([
          name,
          scenario,
          "unknown team",
          error.message.slice(0, 200),
        ]);
      }
    for (const topic of ["chances", "zones"])
      try {
        await analysis(page, open, scenario, parts, topic);
      } catch (error) {
        failures.push([name, scenario, topic, error.message.slice(0, 320)]);
      }
    if (scenario === "fallback") await shotLabels(page, open, name, parts);
    if (scenario === "oneTeam" || scenario === "countMismatch") {
      try {
        await crossCheck(page, open, name, scenario, parts);
      } catch (error) {
        failures.push([name, scenario, "summary", error.message.slice(0, 200)]);
      }
    }
  }
});
assert.deepEqual(failures, []);
