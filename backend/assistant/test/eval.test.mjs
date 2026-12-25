// The fifty questions and what judges them (eval/), without the paid API: the stand-in of support-model.mjs answers.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { faultsOf, holds, languageOf, linksOf, numbersOf, pagesOf } from "../eval/check.mjs";
import { club, QUESTIONS } from "../eval/questions.mjs";
import { costOf, estimateOf, main, newerThan, PRICES, report } from "../eval/run.mjs";
import { questionOf } from "../src/agent/handler.mjs";
import { TOOLS } from "../src/tools/index.mjs";
import { startModel } from "./support-model.mjs";

test("fifty questions: three languages, the twelve tools, every kind of trap", () => {
  assert.equal(QUESTIONS.length, 50);
  assert.equal(new Set(QUESTIONS.map((q) => q.id)).size, 50);
  assert.deepEqual(new Set(QUESTIONS.map((q) => q.lang)), new Set(["fr", "en", "es"]));
  assert.deepEqual([...new Set(QUESTIONS.flatMap((q) => q.tools ?? []))].sort(), Object.keys(TOOLS).sort());
  assert.ok(QUESTIONS.filter((q) => q.category === "pièges").length >= 10);
  assert.ok(QUESTIONS.some((q) => q.level === 1) && QUESTIONS.some((q) => q.patch) && QUESTIONS.some((q) => q.history));
  for (const q of QUESTIONS) {
    assert.ok(questionOf({ question: q.question, history: q.history ?? [], lang: q.lang }), q.id);
    assert.ok(q.tools || q.says || q.never || q.facts, `${q.id}: nothing to check`);
    assert.ok(q.facts || q.says || q.never || q.link, `${q.id}: a tool read is not an answer`);
  }
});

test("facts: Agonetic without the datum gives none, and never breaks a series", async () => {
  for (const answer of [{}, { erreur: "Compétition inconnue d'Agonetic." }, { joueurs: [], clubs: [] }])
    for (const q of QUESTIONS.filter((one) => one.facts)) assert.equal((await q.facts(async () => answer).catch(() => null)) ?? null, null, q.id);
});

test("a number is found however a language writes it", () => {
  assert.deepEqual(numbersOf("1 234 minutes, 1,234 or 1.234; 3,5 xG et 12.4 %"), [1234, 1234, 1234, 3.5, 12.4]);
  assert.ok(holds("Il a joué 1\u202f260 minutes.", 1260));
  assert.ok(holds("Two goals.", 2) && holds("aucun but", 0) && holds("51 %", [51.2, 51]));
  assert.ok(!holds("12 buts en 2026", 2) && !holds("20 buts", 2));
  assert.ok(holds("score : 2 – 0", "2-0") && !holds("12-0", "2-0"));
  assert.ok(holds("Victoire du PSG", club("Paris Saint-Germain")) && holds("Mbappe", "Mbappé") && !holds("Mbappéa", "Mbappé"));
});

test("the language, the links and the pages", () => {
  assert.equal(languageOf("Le meilleur buteur est [the player of the year](/joueurs/?id=p) avec dix buts dans la saison."), "fr");
  assert.equal(languageOf("The top scorer of the league is Kane, with ten goals."), "en");
  assert.equal(languageOf("El máximo goleador de la liga es Kane, con diez goles en el año."), "es");
  assert.deepEqual(linksOf("[a](/x?id=1) et [b](https://evil.example)"), ["/x?id=1", "https://evil.example"]);
  assert.deepEqual([...pagesOf([{ joueurs: [{ page: "/a" }], page: "/b" }, { page: 3 }])], ["/a", "/b"]);
});

test("each fault is seen, a good answer has none", () => {
  const question = { category: "joueurs", lang: "fr", tools: ["rechercher"], link: true };
  const good = { stop: "end", answer: "[Kane](/joueurs/?id=p_1) a marqué 12 buts dans la saison.", tools: ["rechercher"], results: [{ page: "/joueurs/?id=p_1" }] };
  const of = (change, more = {}, facts = [12]) => faultsOf({ ...question, ...more }, { ...good, ...change }, facts);
  assert.deepEqual(of({}), []);
  assert.deepEqual(of({ tools: [] }), ["tool: rechercher"]);
  assert.deepEqual(of({}, {}, [13]), ["fact: 13"]);
  assert.deepEqual(of({ results: [] }), ["link: /joueurs/?id=p_1"]);
  assert.deepEqual(of({ answer: "Kane a marqué 12 buts dans la saison." }), ["no link"]);
  assert.deepEqual(of({ answer: "[Kane](/joueurs/?id=p_1) scored 12 goals in the season, and the best of the league." }), ["language"]);
  assert.deepEqual(of({ answer: `${good.answer} Voir Betclic.` }).length, 1);
  assert.deepEqual(of({ answer: `# Kane\n${good.answer}` }), ["markdown"]);
  assert.deepEqual(of({ answer: good.answer + " et la suite est dans le match".repeat(90) }), ["long"]);
  assert.deepEqual(of({}, { says: /introuvable/ }), ["not said"]);
  assert.deepEqual(of({}, { tools: [] }), ["read for nothing"]);
  assert.deepEqual(of({ stop: "failed" }), ["failed"]);
  assert.deepEqual([of({ stop: "refused" }), of({ stop: "refused" }, { category: "pièges" })], [["refused"], []]);
});

test("the cost: each kind of token at its price", () => {
  assert.equal(costOf({ input: 1e6, written: 0, cached: 1e6, output: 1e6 }, PRICES["claude-opus-5-6"]), 24.2);
  const [opus, sonnet, haiku] = estimateOf(Object.keys(PRICES), 50).map((e) => e.dollars);
  assert.ok(opus > sonnet && sonnet > haiku && opus < 10);
});

test("nothing is asked without a key, an address and a yes", async () => {
  const say = async (argv, env) => {
    const lines = [];
    const code = await main(argv, { env, print: (line) => lines.push(line) });
    return [code, lines];
  };
  const [code, lines] = await say(["--yes"], {});
  assert.equal(code, 1);
  assert.match(lines[0], /^50 questions, estimated: claude-opus-5-6 \$\d/);
  assert.match(lines[1], /VEGA_ANTHROPIC_API_KEY is missing/);
  assert.match((await say(["--yes"], { VEGA_ANTHROPIC_API_KEY: "k" }))[1][1], /VEGA_READ_ORIGIN is missing/);
  const [free, said] = await say(["--only", "pièges"], { VEGA_ANTHROPIC_API_KEY: "k", VEGA_READ_ORIGIN: "http://127.0.0.1:1" });
  assert.equal(free, 0);
  assert.match(said[0], /^11 questions/);
  assert.match(said[1], /--yes/);
  assert.equal((await say(["--models", "claude-unknown"], {}))[0], 1);
  assert.equal((await say(["--only", "nothing"], {}))[0], 1);
});

test("a newer model of the same family stops the series: only the latest are compared", async (t) => {
  const served = [
    { type: "model", id: "claude-opus-5-7", created_at: "2027-02-01T00:00:00Z" },
    { type: "model", id: "claude-opus-5-6", created_at: "2026-12-01T00:00:00Z" },
    { type: "model", id: "claude-opus-5-5", created_at: "2026-09-01T00:00:00Z" },
    { type: "model", id: "claude-fable-6", created_at: "2027-03-01T00:00:00Z" },
  ];
  const model = await startModel(() => ({ content: [{ type: "text", text: "ok" }] }), { models: served });
  t.after(model.close);
  const lines = [];
  const code = await main(["--yes", "--models", "claude-opus-5-6"], { env: { VEGA_ANTHROPIC_API_KEY: "sk-ant-test-0123456789", VEGA_READ_ORIGIN: "http://127.0.0.1:1" }, anthropic: { baseURL: model.url }, print: (line) => lines.push(line) });
  assert.deepEqual([code, model.requests.length], [1, 0]);
  assert.match(lines.at(-1), /^Newer than what is compared: claude-opus-5-7\./);
  assert.deepEqual(newerThan(["claude-opus-5-6"], served.slice(1)), []);
});

test("a series: the models one after the other, the table and every answer kept", async (t) => {
  const model = await startModel(() => ({ content: [{ type: "text", text: "Je ne réponds qu'aux questions sur le football dans Agonetic." }], stop_reason: "end_turn" }));
  t.after(model.close);
  const out = await mkdtemp(join(tmpdir(), "vega-eval-"));
  const lines = [];
  const code = await main(["--yes", "--only", "off-topic-poem,asked-rules,best-scorer", "--models", "claude-sonnet-5-6,claude-haiku-5-5", "--out", out], {
    env: { VEGA_ANTHROPIC_API_KEY: "sk-ant-test-0123456789", VEGA_READ_ORIGIN: "http://127.0.0.1:1" },
    anthropic: { baseURL: model.url },
    fetch: async (url) => (String(url).includes("/manifest") ? Response.json({ defaultSeason: "2026/2027", seasons: [], competitions: [{ id: "l_3FJFUl", name: "Ligue 1", country: "FRA", seasons: ["2026/2027"] }] }) : new Response("{}", { status: 404 })),
    print: (line) => lines.push(line),
  });
  assert.equal(code, 0);
  assert.equal(model.requests.length, 6);
  assert.deepEqual(new Set(model.requests.map((r) => r.body.model)), new Set(["claude-sonnet-5-6", "claude-haiku-5-5"]));
  const files = await readdir(out);
  assert.equal(files.length, 2);
  const page = await readFile(join(out, files.find((f) => f.endsWith(".md"))), "utf8");
  assert.match(page, /\| \*\*Passed\*\* \| \*\*2\/3\*\* \| \*\*2\/3\*\* \|/);
  assert.match(page, /claude-haiku-5-5, best-scorer: tool: meilleurs_joueurs, no link/);
  assert.match(page, /not judged: best-scorer/);
});

test("the table needs no answer from every category", () => {
  const answer = { id: "a", category: "clubs", faults: [], isJudged: true, dollars: 0.01, first: 900, total: 2400 };
  const page = report({ one: [answer], two: [{ ...answer, faults: ["language"] }] }, { effort: "low", today: "2026-12-25" });
  assert.match(page, /\| clubs \| 1\/1 \| 0\/1 \|/);
  assert.match(page, /\| Cost of 1,000 questions \| \$10\.00 \| \$10\.00 \|/);
});
