/**
 * The fifty questions put to the models, to choose one on facts: what passes, what it costs, how long a reader waits.
 *
 *   VEGA_ANTHROPIC_API_KEY=… VEGA_READ_ORIGIN=… node backend/assistant/eval/run.mjs            what it would cost
 *   … node backend/assistant/eval/run.mjs --yes                                                 the series, paid
 *
 * --models a,b   --effort low   --only category-or-id,…   --out folder (the table, and every answer to read)
 *
 * VEGA_READ_ORIGIN: the read API with the real season (CloudFront, or a replay). While its paywall is on, VEGA_PASS_KEYS
 * and VEGA_PASS_KEY_CURRENT too. No quota is counted: this never goes through the account store.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { answerQuestion } from "../src/agent/loop.mjs";
import { createLocalApi } from "../src/agent/local-api.mjs";
import { clientOf, DEFAULT_EFFORT, messagesOf } from "../src/agent/handler.mjs";
import { systemOf } from "../src/agent/prompt.mjs";
import { runTool } from "../src/tools/index.mjs";
import { createCatalogue } from "../src/tools/scope.mjs";
import { faultsOf } from "./check.mjs";
import { QUESTIONS } from "./questions.mjs";

/** Dollars per million tokens, first-party API, December 2026. `written`: kept for five minutes. */
export const PRICES = {
  "claude-opus-5-6": { input: 4, written: 5, cached: 0.2, output: 20 },
  "claude-sonnet-5-6": { input: 2, written: 2.5, cached: 0.1, output: 10 },
  "claude-haiku-5-5": { input: 0.1, written: 0.125, cached: 0.01, output: 0.5 },
};
/** The tokens of an ordinary question, three turns and three reads: a guess, until a series has been paid. */
const GUESS = { input: 300, written: 6000, cached: 14_000, output: 1000 };
const AT_ONCE = 3;
const familyOf = (id) => /^claude-([a-z]+)-/.exec(id)?.[1];

/** Those of `served` (the API's list of models) that came out after ours of the same family: only the latest are compared. */
export function newerThan(ours, served) {
  const bornOn = (id) => Date.parse(served.find((m) => m.id === id)?.created_at ?? 0);
  return served.filter((m) => ours.some((id) => familyOf(id) === familyOf(m.id) && Date.parse(m.created_at) > bornOn(id))).map((m) => m.id);
}

export const costOf = (usage, price) => Object.keys(price).reduce((sum, kind) => sum + (usage[kind] * price[kind]) / 1e6, 0);
export const estimateOf = (models, count) => models.map((model) => ({ model, dollars: count * costOf(GUESS, PRICES[model]) }));
const middle = (values, share = 0.5) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;
const seconds = (ms) => (ms / 1000).toFixed(1);

/** One question to one model: its answer, its faults, its cost and its times. */
export async function ask(question, { client, model, effort, api, catalogue, today }) {
  const { level = 2 } = question;
  const read = api.reader({ accountId: "eval", level });
  const season = (await catalogue(read)).defaultSeason;
  let answer = "",
    first = null;
  // The part of the wait spent in our own reads, those made together counted once.
  let reading = 0,
    open = 0,
    since = 0;
  const started = Date.now();
  const outcome = await answerQuestion({
    client,
    model,
    effort,
    system: systemOf({ today, season, lang: question.lang, level }),
    messages: messagesOf({ question: question.question, history: question.history ?? [] }),
    run: async (name, input) => {
      if (!open++) since = Date.now();
      const out = await runTool(name, input, { read, catalogue, today, redistributes: false }).finally(() => {
        if (!--open) reading += Date.now() - since;
      });
      const value = question.patch && out.ok ? question.patch(name, out.value) : out.value;
      return { ...out, value };
    },
    emit: (event, data) => {
      if (event === "reset") answer = "";
      if (event !== "text") return;
      first ??= Date.now() - started;
      answer += data.text;
    },
  });
  const ended = Date.now();
  // The facts after the answer, with a founder's pass: a match may end in between, so a miss is worth a look.
  const whole = api.reader({ accountId: "eval", level: 4 });
  const facts = await question.facts?.(async (name, input) => (await runTool(name, input, { read: whole, catalogue, today, redistributes: false })).value).catch(() => null);
  return { id: question.id, category: question.category, question: question.question, answer, models: outcome.models, tools: outcome.tools, stop: outcome.stop, fault: outcome.fault, facts: facts ?? null, isJudged: !question.facts || Boolean(facts), faults: faultsOf(question, { ...outcome, answer }, facts), usage: outcome.usage, dollars: costOf(outcome.usage, PRICES[model]), first: first ?? ended - started, total: ended - started, reading };
}

/** Every question to one model, a few at once, the first alone so the others find the prompt already kept. */
export async function series(questions, setting) {
  const answers = [];
  const left = [...questions];
  const next = async () => {
    for (let question = left.shift(); question; question = left.shift()) answers.push(await ask(question, setting));
  };
  if (left.length) answers.push(await ask(left.shift(), setting));
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  return answers.sort((a, b) => questions.findIndex((q) => q.id === a.id) - questions.findIndex((q) => q.id === b.id));
}

const row = (cells) => `| ${cells.join(" | ")} |`;
/** The comparison as a Markdown page: `runs` is { model: answers }. */
export function report(runs, { effort, today }) {
  const models = Object.keys(runs);
  const categories = [...new Set(Object.values(runs).flat().map((a) => a.category))];
  const passed = (answers) => `${answers.filter((a) => !a.faults.length).length}/${answers.length}`;
  const lines = [
    `# The assistant's models, ${today}, effort ${effort}`,
    "",
    row(["", ...models]),
    row(["---", ...models.map(() => "---:")]),
    row(["**Passed**", ...models.map((m) => `**${passed(runs[m])}**`)]),
    ...categories.map((category) => row([category, ...models.map((m) => passed(runs[m].filter((a) => a.category === category)))])),
    row(["Cost of a question", ...models.map((m) => `$${(runs[m].reduce((sum, a) => sum + a.dollars, 0) / runs[m].length).toFixed(4)}`)]),
    row(["Cost of 1,000 questions", ...models.map((m) => `$${((1000 * runs[m].reduce((sum, a) => sum + a.dollars, 0)) / runs[m].length).toFixed(2)}`)]),
    row(["First word, median", ...models.map((m) => `${seconds(middle(runs[m].map((a) => a.first)))} s`)]),
    row(["Whole answer, median", ...models.map((m) => `${seconds(middle(runs[m].map((a) => a.total)))} s`)]),
    row(["Whole answer, slowest tenth", ...models.map((m) => `${seconds(middle(runs[m].map((a) => a.total), 0.9))} s`)]),
    row(["Of which our reads, median", ...models.map((m) => `${seconds(middle(runs[m].map((a) => a.reading)))} s`)]),
    "",
    "## What did not pass",
    "",
  ];
  for (const model of models) for (const a of runs[model].filter((one) => one.faults.length)) lines.push(`- ${model}, ${a.id}: ${a.faults.join(", ")}`);
  const unjudged = [...new Set(Object.values(runs).flat().filter((a) => !a.isJudged).map((a) => a.id))];
  if (unjudged.length) lines.push("", `Facts Agonetic did not have, so not judged: ${unjudged.join(", ")}.`);
  return `${lines.join("\n")}\n`;
}

/** The command. `print` and `env` for tests; gives the exit code. */
export async function main(argv, { env = process.env, print = console.log, anthropic = {}, fetch: ask_ } = {}) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const models = option("--models")?.split(",") ?? Object.keys(PRICES);
  const unknown = models.find((model) => !Object.hasOwn(PRICES, model));
  if (unknown) return print(`No price for ${unknown}: add it to PRICES.`), 1;
  const only = option("--only")?.split(",");
  const questions = QUESTIONS.filter((q) => !only || only.includes(q.id) || only.includes(q.category));
  if (!questions.length) return print("No such question."), 1;
  const estimate = estimateOf(models, questions.length);
  print(`${questions.length} questions, estimated: ${estimate.map((e) => `${e.model} $${e.dollars.toFixed(2)}`).join(", ")}, $${estimate.reduce((sum, e) => sum + e.dollars, 0).toFixed(2)} in all.`);
  if (!env.VEGA_ANTHROPIC_API_KEY) return print("VEGA_ANTHROPIC_API_KEY is missing: nothing was asked."), 1;
  if (!env.VEGA_READ_ORIGIN) return print("VEGA_READ_ORIGIN is missing: nothing was asked."), 1;
  if (!argv.includes("--yes")) return print("Nothing was asked. Add --yes to pay for it."), 0;

  const effort = option("--effort") ?? DEFAULT_EFFORT;
  const today = new Date().toISOString().slice(0, 10);
  const client = clientOf(env.VEGA_ANTHROPIC_API_KEY, anthropic);
  const served = [];
  for await (const one of client.models.list()) served.push(one);
  const newer = newerThan(models, served);
  if (newer.length) return print(`Newer than what is compared: ${newer.join(", ")}. Put their price in PRICES in place of the older one's. Nothing was asked.`), 1;
  const api = createLocalApi(env.VEGA_READ_ORIGIN, { env, ...(ask_ && { fetch: ask_ }) });
  const runs = {};
  for (const model of models) {
    runs[model] = await series(questions, { client, model, effort, api, catalogue: createCatalogue(), today });
    print(`${model}: ${runs[model].filter((a) => !a.faults.length).length}/${questions.length}, $${runs[model].reduce((sum, a) => sum + a.dollars, 0).toFixed(2)}`);
  }
  const page = report(runs, { effort, today });
  print(`\n${page}`);
  const out = option("--out");
  if (out) {
    await mkdir(out, { recursive: true });
    await writeFile(join(out, `${today}-models.md`), page);
    await writeFile(join(out, `${today}-answers.json`), `${JSON.stringify(runs, null, 2)}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await main(process.argv.slice(2));
