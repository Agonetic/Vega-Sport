// The cookie bar, /connexion, /compte, the welcome window of a new account and /retractation (docs/COMPTES_SITE.md,
// sections 11 to 13 and 15), on the real pages and data.
//
//   node tests/e2e/accounts-redesign.e2e.mjs [origin] [output] [engine-width-lang]
//
// The site needs accounts on: a build and a server with NEON_AUTH_BASE_URL, NEON_AUTH_COOKIE_SECRET and
// ACCOUNT_API_ORIGIN set. Nobody signs in for real: every /api/auth and /api/account call is answered here, by a
// stand-in that keeps the account's state. The real ones: tests/e2e/accounts/.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import {
  accountStandIn,
  EMAIL,
  PASSWORD,
} from "./support/account-stand-in.mjs";
const { chromium, webkit } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);

const [
  root = "http://127.0.0.1:3306",
  out = "dashboard/outputs/accounts-redesign",
  only = "",
] = process.argv.slice(2);
await mkdir(out, { recursive: true });

const CLUB = "t_41iFW3"; // Paris Saint-Germain
const PLAYER = { kind: "players", id: "p_217YMB", name: "Kylian Mbappé" };
/** A page whose account calls are answered by the stand-in. */
async function standIn(page) {
  const server = accountStandIn();
  await page.route(/\/api\/(auth|account)(\/|$)/, async (route) => {
    const request = route.request();
    let body = null;
    try {
      body = request.postDataJSON();
    } catch {}
    const { pathname } = new URL(request.url());
    const [status, value] = server.answer(request.method(), pathname, body);
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(value),
    });
  });
  return server;
}

async function run([engine, width, height, lang = "fr"]) {
  const name = `${engine.name()}-${width}${lang === "fr" ? "" : `-${lang}`}`;
  const phone = width < 600,
    theme = width === 390 || width === 1100 ? "light" : "dark";
  const french = lang === "fr";
  const browser = await engine.launch();
  const errors = [];
  const visit = async ({
    consent = true,
    motion = "no-preference",
    seed = null,
  } = {}) => {
    const context = await browser.newContext({
      viewport: { width, height },
      locale: lang,
      colorScheme: theme,
      reducedMotion: motion,
      acceptDownloads: true,
      ...(phone
        ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
        : {}),
    });
    await context.addCookies([{ name: "vega.lang", value: lang, url: root }]);
    await context.addInitScript(
      ([given, entries]) => {
        try {
          if (given)
            localStorage.setItem(
              "vega.consent.v1",
              JSON.stringify({
                measurement: false,
                at: new Date().toISOString(),
              }),
            );
          if (entries && !sessionStorage.getItem("seeded")) {
            sessionStorage.setItem("seeded", "1");
            for (const [key, value] of Object.entries(entries))
              localStorage.setItem(key, JSON.stringify(value));
          }
        } catch {}
      },
      [consent, seed],
    );
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    page.on("pageerror", (e) => {
      if (!/due to access control checks/.test(e.message))
        errors.push(e.message.slice(0, 200));
    });
    page.on("console", (m) => {
      if (
        m.type() === "error" &&
        /hydrat|unique.*key|TypeError|ReferenceError/i.test(m.text())
      )
        errors.push(m.text().slice(0, 200));
    });
    const server = await standIn(page);
    const $ = (selector) => page.locator(selector);
    const tap = async (selector) => {
      const target =
        typeof selector === "string" ? $(selector).first() : selector;
      return phone ? target.tap() : target.click();
    };
    const go = (path) =>
      page.goto(root + path, { waitUntil: "domcontentloaded" });
    /** The page is whole: nothing sideways, no raw key, every target a finger can press, but those of
     *  a former design, `small`. */
    const whole = async (state, scope = "main", small = "none") => {
      const seen = await page.evaluate(
        ([where, except]) => {
          const box = (n) => n.getBoundingClientRect();
          return {
            wide:
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
            text: document.querySelector(where)?.innerText ?? "",
            low: [
              ...document.querySelectorAll(`${where} button, .consent button`),
            ]
              .filter(
                (n) =>
                  n.offsetParent && !n.matches(except) && box(n).height < 28,
              )
              .map((n) => n.className || n.textContent),
          };
        },
        [scope, small],
      );
      assert.ok(
        seen.wide <= 0,
        `${name} ${state}: scrolls sideways by ${seen.wide}`,
      );
      assert.doesNotMatch(
        seen.text,
        /\b(account|signin|follow|consent|onboarding)\.[a-zA-Z.]+|\{[a-z]+\}|\bNaN\b|\bundefined\b|\bnull\b/,
        `${name} ${state}`,
      );
      assert.deepEqual(seen.low, [], `${name} ${state}: targets too low`);
      const over = await page.evaluate(() => {
        const list = [
          ...document.querySelectorAll(".signin-column > *, .signin-form > *"),
        ].filter((n) => n.offsetParent && !n.matches(".signin-form"));
        return list.flatMap((n, i) => {
          const next = list[i + 1];
          return next &&
            n.getBoundingClientRect().bottom >
              next.getBoundingClientRect().top + 1
            ? [`${n.className} over ${next.className}`]
            : [];
        });
      });
      assert.deepEqual(over, [], `${name} ${state}: texts overlap`);
      await page.screenshot({
        path: `${out}/${name}-${state}.png`,
        fullPage: true,
        animations: "disabled",
      });
    };
    const kept = (key) =>
      page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), key);
    return { context, page, server, $, tap, go, whole, kept };
  };
  const step = (text, value) => assert.ok(value, `${name}: ${text}`);

  try {
    // ---------------------------------------------------------------- the cookie bar
    {
      const { context, page, $, tap, go, whole, kept } = await visit({
        consent: false,
      });
      await go("/confidentialite");
      await $(".consent").waitFor();
      await page.waitForTimeout(500);
      await whole("cookies", ".consent");
      const boxes = await $(".consent-button").evaluateAll((list) =>
        list.map((n) => {
          const r = n.getBoundingClientRect(),
            s = getComputedStyle(n);
          return [
            Math.round(r.width),
            Math.round(r.height),
            s.color,
            s.backgroundColor,
            s.fontWeight,
            s.fontSize,
          ].join();
        }),
      );
      assert.equal(
        boxes[0],
        boxes[1],
        `${name}: refusing looks like accepting`,
      );
      if (phone)
        step("a finger's height", Number(boxes[0].split(",")[1]) >= 44);
      else
        step(
          "one line",
          (await $(".consent").boundingBox()).height < 70 || !french,
        );
      await tap(".consent-button >> nth=0");
      await $(".consent").waitFor({ state: "detached" });
      assert.equal((await kept("vega.consent.v1")).measurement, false);

      // From the footer: the choice made, no link under the bar, the focus given back.
      await $(".site-footer .consent-settings-link, .site-footer button")
        .first()
        .scrollIntoViewIfNeeded();
      await page.evaluate(() =>
        scrollTo(0, document.documentElement.scrollHeight),
      );
      await tap(page.locator(".site-footer button", { hasText: /cookie/i }));
      await $('.consent-button[aria-pressed="true"]').waitFor();
      await page.waitForTimeout(500);
      if (phone)
        await page.evaluate(() =>
          scrollTo(0, document.documentElement.scrollHeight),
        );
      await page.waitForTimeout(150);
      const under = await page.evaluate(() => {
        const bar = document.querySelector(".consent").getBoundingClientRect();
        return [
          ...document.querySelectorAll(".site-footer a, .site-footer button"),
        ]
          .filter((n) => {
            const r = n.getBoundingClientRect();
            return (
              r.width &&
              r.left < bar.right &&
              r.right > bar.left &&
              r.top < bar.bottom &&
              r.bottom > bar.top
            );
          })
          .map((n) => n.textContent);
      });
      assert.deepEqual(under, [], `${name}: links under the bar`);
      await $(".consent-button").nth(1).focus();
      await page.keyboard.press("Escape");
      await $(".consent").waitFor({ state: "detached" });
      if (!phone)
        step(
          "the focus goes back",
          await page.evaluate(() =>
            /cookie/i.test(document.activeElement?.textContent ?? ""),
          ),
        );
      await context.close();
    }

    if (!phone) {
      // A page that could not load is short, its footer high up: the bar stays on the screen, off the footer.
      const { context, page, $, go } = await visit({ consent: false });
      await page.route(/cloudfront\.net\/api\//, (route) => route.abort());
      await go("/clubs/");
      await $(".consent").waitFor();
      await page.waitForTimeout(1500);
      const seen = await page.evaluate(() => {
        const bar = document.querySelector(".consent").getBoundingClientRect(),
          footer = document
            .querySelector(".site-footer")
            .getBoundingClientRect();
        return {
          inside: bar.top >= 0 && bar.bottom <= innerHeight,
          clear: bar.bottom <= footer.top || bar.top >= footer.bottom,
        };
      });
      assert.deepEqual(
        seen,
        { inside: true, clear: true },
        `${name}: the bar on a short page`,
      );
      await context.close();
    }

    // ---------------------------------------------------------------- signing in
    {
      const { context, page, server, $, tap, go, whole, kept } = await visit();
      await go("/connexion?next=/compte");
      await $(".scene-score").waitFor();
      await whole("connexion");
      if (height > 700)
        step(
          "the form fits the screen",
          await page.evaluate(
            () =>
              document.querySelector(".signin-submit").getBoundingClientRect()
                .bottom < innerHeight,
          ),
        );
      if (!phone) {
        await tap(".scene-reel button >> nth=1");
        assert.match(await $(".scene-score").innerText(), /Barcelona/);
      }
      await tap(".scene-pause");
      const at = await $(".scene-score time").innerText();
      await page.waitForTimeout(500);
      assert.equal(
        await $(".scene-score time").innerText(),
        at,
        `${name}: V2 the pause holds`,
      );

      await $("input[name=email]").fill(EMAIL);
      await $("input[name=password]").fill("mauvais");
      // V7: the field being typed in is a lighter fill, never a line around it; its label moves up and stays whole.
      const fields = await $(".signin-field").evaluateAll((list) =>
        list.map((field) => {
          const input = field.querySelector("input"),
            style = getComputedStyle(input);
          return [
            style.borderTopWidth,
            style.boxShadow,
            style.outlineStyle === "none" || /, 0\)$/.test(style.outlineColor),
          ].join();
        }),
      );
      assert.deepEqual(
        fields,
        ["0px,none,true", "0px,none,true"],
        `${name}: V7 a line around a field`,
      );
      await page.waitForTimeout(250);
      const [resting, typed] = await $(".signin-field input").evaluateAll(
        (list) => list.map((n) => getComputedStyle(n).backgroundColor),
      );
      assert.notEqual(typed, resting, `${name}: V7 the field in use shows`);
      await tap(".signin-submit");
      await $(".signin-error").waitFor();
      if (french)
        assert.equal(
          await $(".signin-error").innerText(),
          "Adresse ou mot de passe incorrect.",
        );
      assert.equal(await $("input[name=password]").inputValue(), "mauvais");
      await tap(".signin-eye");
      assert.equal(
        await $("input[name=password]").getAttribute("type"),
        "text",
      );

      // Creating an account, with a club to follow.
      await tap(".signin-switch button");
      assert.equal(
        await $("input[name=email]").inputValue(),
        EMAIL,
        `${name}: the address is kept`,
      );
      await $(`.scene-grid [data-club=${CLUB}]`).waitFor();
      await whole("inscription");
      if (!phone) {
        await $(".scene-search input").fill("juventus");
        await $(".scene-grid button", { hasText: "Juventus" })
          .first()
          .waitFor();
        await $(".scene-search input").fill("");
      }
      await tap(`.scene-grid [data-club=${CLUB}]`);
      await $(".signin-club", { hasText: "Paris Saint-Germain" }).waitFor();
      await $(".scene-club dl").waitFor();
      assert.match(await $(".scene-club dl").innerText(), /\d+\s?%/);
      if (!phone) assert.equal(await $(".scene-places li").count(), 18);
      await whole("club");
      assert.equal(
        await kept("statarena.research.v1").then((v) =>
          JSON.stringify(v ?? "").includes(CLUB),
        ),
        false,
        `${name}: V4 looking is not following`,
      );

      await $("input[name=password]").fill("court");
      assert.equal(await $(".signin-length [data-on]").count(), 5);
      await $("input[name=password]").fill(PASSWORD);
      await $(".signin-length[data-ok]").waitFor();
      await tap(".signin-submit");
      await $(".signin-code").waitFor();
      await whole("code");
      step("a new code waits", await $(".signin-resend").isDisabled());
      await $("input[name=code]").fill("000000");
      await tap(".signin-submit");
      await $(".signin-error").waitFor();
      await $("input[name=code]").fill("12 34-56");
      assert.equal(await $("input[name=code]").inputValue(), "123456");
      await tap(".signin-submit");

      // ------------------------------------------------------------ the account, with that club
      await page.waitForURL("**/compte*");
      await $(".account-hero").waitFor();
      step(
        "the page is not outlined",
        await $("#main").evaluate(
          (n) => getComputedStyle(n).outlineStyle === "none",
        ),
      );
      step(
        "V4: the club is followed",
        (await $("#favoris").innerText()).includes("Paris Saint-Germain"),
      );
      await page.waitForFunction(() =>
        document.querySelector(
          ".follow-club[data-settled=true] .follow-places i",
        ),
      );
      for (
        let i = 0;
        i < 40 && !JSON.stringify(server.state.contract ?? "").includes(CLUB);
        i++
      )
        await page.waitForTimeout(200);
      step(
        "and kept by the account",
        JSON.stringify(server.state.contract).includes(CLUB),
      );
      await $(".follow-match").first().waitFor();

      // A player found by his name.
      await tap("#follow-players header button");
      await $(".follow-dialog input").fill("mbappe");
      await tap(`.follow-dialog [data-id=${PLAYER.id}]`);
      await $(
        `.follow-dialog [data-id=${PLAYER.id}][aria-pressed=true]`,
      ).waitFor();
      await tap(".follow-dialog .modal-close");
      await $(".follow-player[data-settled=true] output").waitFor();
      assert.match(
        await $(".follow-player output").first().innerText(),
        /^\d[.,]\d$/,
      );
      await $(".follow-top").waitFor();
      await whole("suivi");
      const wrong = await page.evaluate(
        () =>
          [...document.querySelectorAll(".follow-player, .follow-club")].filter(
            (n) => n.scrollWidth > n.clientWidth + 1,
          ).length,
      );
      assert.equal(wrong, 0, `${name}: a row overflows`);

      // F1: no longer followed, then followed again.
      await tap(".follow-club .follow-star");
      await $("#favoris .follow-none").waitFor();
      await tap(".follow-undo button");
      await $(".follow-club .follow-star").waitFor();

      // The name.
      await tap(".account-heading button");
      await $(".account-heading input").fill("Léa Martin");
      await page.keyboard.press("Enter");
      await $(".account-heading", { hasText: "Léa Martin" }).waitFor();
      assert.equal(server.state.name, "Léa Martin");

      // Fantasy: a form opens on demand.
      await tap("#account-tab-fantasy");
      await $(".account-league").first().waitFor();
      assert.equal(await $(".account-league form").count(), 0);
      step(
        "the search's icon has its room",
        await $("#fantasy input[type=search]").evaluate(
          (n) => parseFloat(getComputedStyle(n).paddingLeft) >= 40,
        ),
      );
      await $("#fantasy input[type=search]").fill("mpg");
      await page.waitForFunction(
        () => document.querySelectorAll(".account-league").length === 1,
      );
      await tap(".account-league > button");
      await $(".account-league form input").fill("ma-ligue");
      await tap(".account-league form button[type=submit]");
      await $(".account-league[data-linked]").waitFor();
      await whole("fantasy");

      // Settings.
      await tap("#account-tab-settings");
      await $("#parametres").waitFor();
      await whole("reglages");
      const switches = $("#notifications [role=switch]");
      const before = await switches.nth(1).getAttribute("aria-checked");
      await tap(switches.nth(1));
      assert.notEqual(
        await switches.nth(1).getAttribute("aria-checked"),
        before,
      );
      await tap("#securite button >> nth=-1");
      await page.waitForFunction(
        () =>
          document.querySelectorAll("#securite .settings-icon").length === 1,
      );
      await tap(".settings-tools summary");
      await $(".settings-tools table").waitFor();
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        tap("#donnees .account-action button >> nth=0"),
      ]);
      assert.match(
        await readFile(await file.path(), "utf8"),
        /vega-account-export/,
      );
      await tap("#donnees .account-btn-danger-outline");
      const erase = $("#donnees form button[type=submit]");
      step("the deletion is guarded", await erase.isDisabled());
      await $("#donnees form input").fill("SUPPRIMER");
      step("then allowed", await erase.isEnabled());
      await tap("#donnees form button[type=button]");

      // F11: the former addresses.
      for (const [hash, id] of [
        ["#securite", "securite"],
        ["#abonnement", "abonnement"],
        ["#assistants", "assistants"],
        ["#parametres", "parametres"],
      ]) {
        await go("/compte?x=" + id + hash);
        await $(`#${id}`).waitFor();
        await page
          .waitForFunction(
            (key) => {
              const { top } = document
                .getElementById(key)
                .getBoundingClientRect();
              const end =
                innerHeight + scrollY >=
                document.documentElement.scrollHeight - 2;
              return top > 40 && (top < 180 || end);
            },
            id,
            { timeout: 8000 },
          )
          .catch(() =>
            assert.fail(`${name}: ${hash} does not land on its part`),
          );
      }

      await tap(".account-signout");
      await page.waitForURL((url) => url.pathname === "/");
      assert.equal(server.state.session, false);
      await context.close();
    }

    // ---------------------------------------------------------------- the welcome window
    {
      const open = async ({ $, tap }) => {
        await $('.onb-card[data-step="0"]').waitFor();
        await tap(".onb-cta");
        await $('.onb-card[data-step="1"]').waitFor();
        await tap(".onb-cta");
        await $('.onb-card[data-step="2"] .onb-tile').first().waitFor();
      };
      const followed = (research, id) =>
        research.lists.flatMap((l) => l.entries).filter((e) => e.id === id)
          .length;
      const FRANCE = "t_2ysHaw";
      const thin = ".onb-progress-bar, .onb-skip";

      // B11: a club chosen at sign-up is not asked for again; the national teams still are.
      const first = await visit();
      const { server, $, tap, go, whole, kept } = first;
      server.state.onboarded = false;
      await go("/connexion?mode=creer&next=/");
      await tap(`.scene-grid [data-club=${CLUB}]`);
      await $(".signin-club").waitFor();
      await $("input[name=email]").fill(EMAIL);
      await $("input[name=password]").fill(PASSWORD);
      await tap(".signin-submit");
      await $("input[name=code]").fill("123456");
      await tap(".signin-submit");
      await open(first);
      assert.equal(await $(".onb-segment").count(), 0, `${name}: B11 no clubs`);
      assert.equal(await $(`.onb-tile[data-id=${CLUB}]`).count(), 0);
      if (french) assert.match(await $(".onb-title").innerText(), /^Nations/);
      await whole("accueil-nations", ".onb-card", thin);
      await $(".onb-search input").fill(french ? "france" : "fra");
      await tap(`.onb-tile[data-id=${FRANCE}]`);
      // Back to « Bienvenue » and forward again: the same steps, the choice kept.
      await tap(".onb-progress-bar >> nth=0");
      await open(first);
      assert.equal(await $(".onb-segment").count(), 0);
      assert.equal(
        await $(`.onb-tile[data-id=${FRANCE}]`).getAttribute("aria-pressed"),
        "true",
      );
      await tap(".onb-cta");
      await $('.onb-card[data-step="3"]').waitFor();
      await tap(".onb-cta");
      await $(".onb-card").waitFor({ state: "detached" });
      const saved = await kept("statarena.research.v1");
      assert.equal(followed(saved, CLUB), 1, `${name}: the club, once`);
      assert.equal(followed(saved, FRANCE), 1);
      step("finished on the account", server.state.onboarded);
      const { contract } = server.state;
      step("saved there", JSON.stringify(contract).includes(FRANCE));
      await first.context.close();

      // The same person elsewhere: the club comes from the account, not from this browser.
      const signedIn = { "vega.account.hint.v1": 1 };
      const second = await visit({ seed: signedIn });
      Object.assign(second.server.state, {
        session: true,
        onboarded: false,
        contract,
        revision: 1,
      });
      await second.go("/");
      await open(second);
      assert.equal(await second.$(".onb-segment").count(), 0);
      await second.context.close();

      // Nobody followed yet: the clubs are asked for, as before.
      const third = await visit({ seed: signedIn });
      Object.assign(third.server.state, { session: true, onboarded: false });
      await third.go("/");
      await open(third);
      assert.equal(await third.$(".onb-segment button").count(), 2);
      await third.tap(".onb-tile");
      await third.whole("accueil-clubs", ".onb-card", thin);
      await third.context.close();
    }

    // ---------------------------------------------------------------- what may go wrong
    {
      const { context, page, $, tap, go } = await visit();
      await page.route("**/replays.json", (route) =>
        route.fulfill({ status: 500, body: "" }),
      );
      await page.route("**/api/rankings/power?*", (route) => route.abort());
      await go("/connexion?next=/");
      await $(".signin-form").waitFor();
      await tap(".signin-switch button");
      await $("input[name=email]").fill(EMAIL);
      await $("input[name=password]").fill(PASSWORD);
      await tap(".signin-submit");
      await $(".signin-code").waitFor(); // V1, V6
      await context.close();
    }
    {
      // V1: the scene's own code cannot be read (a cut, a newer version online): signing in must still work.
      const { context, page, $, tap, go } = await visit();
      let cut = 0;
      await page.route(/_next\/static\/.*\.js/, async (route) => {
        const answer = await route.fetch();
        if (!(await answer.text()).includes("branding/vega/replays.json"))
          return route.fulfill({ response: answer });
        cut += 1;
        return route.abort();
      });
      await go("/connexion?next=/compte");
      await $(".signin-form").waitFor();
      for (let k = 0; k < 75 && !cut; k++) await page.waitForTimeout(200);
      step("the scene's code was cut", cut > 0);
      await page.waitForTimeout(500);
      await $("input[name=email]").fill(EMAIL);
      await $("input[name=password]").fill(PASSWORD);
      await tap(".signin-submit");
      await page.waitForURL("**/compte*");
      // The account opens without « Suivi », says so, and its settings and sign-out still answer.
      await $(".account-tabpanel [role=alert]").waitFor();
      await tap("#account-tab-settings");
      await $("#parametres").waitFor();
      await tap(".account-signout");
      await page.waitForURL((url) => url.pathname === "/");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
    {
      const { context, page, $, go } = await visit({ motion: "reduce" });
      await go("/connexion");
      await $(".scene-score time").waitFor();
      await page.waitForTimeout(600);
      assert.match(
        (await $(".scene-score").innerText()).replace(/\s+/g, ""),
        /2–?4|24/,
        `${name}: V2 the finished match`,
      );
      await context.close();
    }
    if (!phone) {
      // F3, F10: a nation and a club outside the projected leagues; nothing else followed.
      const lists = [
        {
          id: "main",
          name: "Ma sélection",
          entries: [
            {
              kind: "clubs",
              id: "t_1zzzzz",
              name: "Club Inconnu",
              imageUrl: "",
              season: "",
            },
            {
              kind: "nations",
              id: "t_2ysHaw",
              name: "France",
              imageUrl: "",
              season: "",
            },
          ],
        },
      ];
      const { context, page, server, $, go, whole } = await visit({
        seed: {
          "vega.account.hint.v1": 1,
          "statarena.research.v1": {
            version: 1,
            lists,
            activeList: "main",
            comparison: [],
          },
        },
      });
      server.state.session = true;
      await go("/compte");
      await $(".follow-club[data-settled=true]", {
        hasText: "Club Inconnu",
      }).waitFor();
      assert.match(await $("#favoris li.follow-club").innerText(), /–\s+–\s+–/);
      assert.equal(await $("#favoris .follow-places i").count(), 0);
      await $("#follow-players .follow-none").waitFor();
      await $("#follow-nations", { hasText: "France" }).waitFor();
      await whole("inconnu");
      await context.close();
      void page;
    }
    // ---------------------------------------------------------------- withdrawing
    {
      const { context, page, server, $, tap, go, whole } = await visit();
      const sent = [];
      await page.route("**/api/retractation", async (route) => {
        sent.push(route.request().postDataJSON());
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ ok: true, next: "NEXT", received: "WHEN" }),
        });
      });
      const refused = () =>
        $("main form [aria-invalid=true]").evaluateAll((list) =>
          list.map((n) => n.name).join(),
        );
      const receipt = $("input[name=receipt]");
      // Signed out: what is missing is shown in its place, and nothing leaves.
      await go("/retractation");
      await page.waitForLoadState("load");
      await page.waitForTimeout(300);
      await tap("main form [type=submit]");
      await $("main form [data-error]").waitFor();
      assert.equal(await refused(), "name,account,receipt", `${name}: L9`);
      await whole("retractation-refus");
      // The receipt follows the address of the sentence until another one is typed.
      await $("input[name=name]").fill("Jeanne Dupont");
      await $("input[name=account]").fill(EMAIL);
      assert.equal(await receipt.inputValue(), EMAIL, `${name}: L9 the copy`);
      assert.equal(await refused(), "", `${name}: L9 corrected`);
      await receipt.fill("autre@mail.example");
      const long = `${"jeanne-dupont.".repeat(6)}abonnement@mail.example`;
      await $("input[name=account]").fill(long);
      assert.equal(await receipt.inputValue(), "autre@mail.example");
      await whole("retractation");
      await tap("main form [type=submit]");
      await page.getByText("NEXT").waitFor();
      assert.equal(await $("main form").count(), 0);
      const { name: who, account, receipt: to, own } = sent[0];
      assert.deepEqual(
        [sent.length, who, account, to, own],
        [1, "Jeanne Dupont", long, "autre@mail.example", false],
        `${name}: L9 the statement`,
      );
      // Signed in: the sentence is already written with the account's address.
      server.state.session = true;
      await page.evaluate(() =>
        localStorage.setItem("vega.account.hint.v1", "1"),
      );
      await go("/retractation");
      await page.waitForFunction(
        (email) =>
          document.querySelector("input[name=receipt]").value === email,
        EMAIL,
      );
      await $("input[name=name]").fill("Jeanne Dupont");
      await tap("main form [type=submit]");
      await page.getByText("NEXT").waitFor();
      assert.deepEqual([sent[1].account, sent[1].own], [EMAIL, true]);
      await context.close();
    }
    assert.deepEqual(errors, [], name);
    return `ok ${name}`;
  } finally {
    await browser.close();
  }
}

const SCREENS = [
  [chromium, 1440, 900],
  [webkit, 1440, 900],
  [chromium, 1100, 760],
  [webkit, 390, 844],
  [webkit, 320, 640],
  [webkit, 390, 844, "de"],
  [chromium, 1440, 900, "ru"],
];
const wanted = SCREENS.filter(
  ([engine, width, , lang = "fr"]) =>
    !only || only === `${engine.name()}-${width}-${lang}`,
);
assert.ok(wanted.length, `unknown screen ${only}`);
for (const screen of wanted) console.log(await run(screen));
