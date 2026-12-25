// The model's loop (src/agent/loop.mjs), through the real SDK, against a stand-in for the API (support-model.mjs).
// FAILURE_MODES.md, section 3: L1 to L16.
import test from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { answerQuestion, echoOf, subjectOf } from "../src/agent/loop.mjs";
import { LANGS, RULES, systemOf, TOOL_DEFINITIONS } from "../src/agent/prompt.mjs";
import { TOOLS } from "../src/tools/index.mjs";
import { SUPPORTED_LANGUAGES } from "../../../dashboard/frontend/src/i18n/config.js";
import { startModel } from "./support-model.mjs";

const FACTS = { today: "2026-12-25", season: "2026/2027", lang: "fr", level: 2 };
const text = (value) => ({ type: "text", text: value });
const call = (id, name, input, more = {}) => ({ type: "tool_use", id, name, input, ...more });
const search = (id, texte = "Durand") => call(id, "rechercher", { texte });
const use = (...content) => ({ content: [{ type: "thinking", signature: `s-${content[0]?.id}` }, ...content], stop_reason: "tool_use" });
const say = (value, more = {}) => ({ content: [text(value)], stop_reason: "end_turn", ...more });

/** One question against scripted turns: what came out, what was emitted, what the API received. */
async function play(turns, { run = async () => ({ ok: true, value: { trouve: 1 } }), model = "claude-opus-5-6", limits, signal, onEmit = () => {}, maxRetries = 0 } = {}) {
  const server = await startModel((body, i) => (typeof turns === "function" ? turns(body, i) : (turns[i] ?? say("trop"))));
  const events = [];
  const ran = [];
  try {
    const outcome = await answerQuestion({
      client: new Anthropic({ apiKey: "test", baseURL: server.url, maxRetries }),
      model,
      effort: "low",
      system: systemOf(FACTS),
      messages: [{ role: "user", content: "Combien de buts pour Durand ?" }],
      run: async (name, input) => {
        ran.push([name, input]);
        return run(name, input);
      },
      emit: (event, data) => {
        events.push([event, data]);
        onEmit(event, data);
      },
      signal,
      limits,
    });
    // What a reader ends with: the text since the last reset.
    const from = events.findLastIndex(([event]) => event === "reset");
    const shown = events.slice(from + 1).filter(([event]) => event === "text").map(([, data]) => data.text).join("");
    return { outcome, events, ran, shown, requests: server.requests.map((r) => r.body), headers: server.requests.map((r) => r.headers) };
  } finally {
    await server.close();
  }
}
const steps = (events) => events.filter(([event]) => event === "step").map(([, data]) => data);
const resets = (events) => events.filter(([event]) => event === "reset").length;

test("an answer without a tool: the text as it comes, one request", async () => {
  const { outcome, shown, requests } = await play([say("Je ne réponds qu'au football.")]);
  assert.equal(shown, "Je ne réponds qu'au football.");
  assert.deepEqual([outcome.stop, outcome.turns, outcome.tools, outcome.models], ["end", 1, [], ["claude-opus-5-6"]]);
  assert.equal(requests.length, 1);
});

test("the request: the kept prefix first, what changes after it, no refused parameter (L1)", async () => {
  const { requests, headers } = await play([say("ok")]);
  const [body] = requests;
  assert.deepEqual(body.system[0], { type: "text", text: RULES, cache_control: { type: "ephemeral" } });
  assert.match(body.system[1].text, /2026-12-25.*2026\/2027.*français.*Plus/);
  assert.equal(body.system[1].cache_control, undefined);
  assert.deepEqual(body.tools.map((t) => t.name), Object.keys(TOOLS));
  assert.ok(body.tools.every((t) => t.eager_input_streaming === true && t.input_schema.type === "object"));
  assert.deepEqual(body.output_config, { effort: "low" });
  assert.equal(body.fallbacks, "default");
  assert.match(headers[0]["anthropic-beta"], /server-side-fallback-2026-07-01/);
  for (const key of ["temperature", "top_p", "top_k", "thinking", "tool_choice", "metadata"]) assert.equal(body[key], undefined, key);
  assert.doesNotMatch(RULES, /20\d\d/, "a date in the rules would lose the kept prefix every day");
});

test("Haiku has no fallback model: the parameter is left out (L1)", async () => {
  const { requests, headers } = await play([say("ok")], { model: "claude-haiku-5-5" });
  assert.equal(requests[0].fallbacks, undefined);
  assert.equal(headers[0]["anthropic-beta"], undefined);
});

test("a tool is read, its result goes back, the conversation only grows (L2)", async () => {
  const { outcome, requests, events, ran, shown } = await play([use(search("a")), use(call("b", "fiche_joueur", { joueur: "p_aaaab1" })), say("Deux buts.")], {
    run: async (name) => ({ ok: true, value: name === "rechercher" ? { joueurs: [{ id: "p_aaaab1", nom: "Élie Durand" }] } : { buts: 2 } }),
  });
  assert.equal(shown, "Deux buts.");
  assert.deepEqual(ran, [["rechercher", { texte: "Durand" }], ["fiche_joueur", { joueur: "p_aaaab1" }]]);
  assert.deepEqual(steps(events), [{ tool: "rechercher", subject: "Durand" }, { tool: "fiche_joueur", subject: "Élie Durand" }]);
  assert.deepEqual(outcome.tools, ["rechercher", "fiche_joueur"]);
  for (const [i, body] of requests.entries()) {
    if (!i) continue;
    assert.deepEqual(body.messages.slice(0, requests[i - 1].messages.length), requests[i - 1].messages);
    assert.deepEqual([body.system, body.tools], [requests[0].system, requests[0].tools]);
  }
  const [, assistant, results] = requests[1].messages;
  assert.deepEqual(assistant.content.map((b) => b.type), ["thinking", "tool_use"], "the thinking goes back as it came");
  assert.equal(assistant.content[0].signature, "s-a");
  assert.deepEqual(results.content, [{ type: "tool_result", tool_use_id: "a", content: '{"joueurs":[{"id":"p_aaaab1","nom":"Élie Durand"}]}' }]);
});

test("the tools of one turn are read together and answered in one message (L3)", async () => {
  let open = 0,
    most = 0;
  const { requests } = await play([use(search("a"), search("b", "Test"), search("c", "Petit")), say("ok")], {
    run: async () => {
      most = Math.max(most, (open += 1));
      await new Promise((resolve) => setTimeout(resolve, 20));
      open -= 1;
      return { ok: true, value: {} };
    },
  });
  assert.equal(most, 3);
  assert.deepEqual(requests[1].messages.at(-1).content.map((b) => b.tool_use_id), ["a", "b", "c"]);
});

test("six reads, then told to answer, and in the end unable to read (L4)", async () => {
  const stubborn = (body, i) => (body.tool_choice?.type === "none" ? say("Avec ce que j'ai lu.") : use(...[0, 1, 2, 3].map((n) => search(`t${i}_${n}`))));
  const { outcome, ran, requests, shown } = await play(stubborn);
  assert.equal(ran.length, 6);
  assert.equal(shown, "Avec ce que j'ai lu.");
  assert.deepEqual([outcome.stop, outcome.turns], ["end", 4]);
  const second = requests[2].messages.at(-1).content;
  assert.deepEqual(second.map((b) => b.is_error ?? false), [false, false, true, true, false]);
  assert.match(second.at(-1).text, /Réponds maintenant/);
  assert.equal(requests[2].tool_choice, undefined, "first only asked: the kept messages still serve");
  assert.deepEqual(requests[3].tool_choice, { type: "none" });
  assert.ok(requests.every((r) => !["any", "tool"].includes(r.tool_choice?.type)));
});

test("an input the schema refuses is not read, and comes back as it was received (L5)", async () => {
  const { requests, events, ran, outcome } = await play([use(call("a", "fiche_joueur", { joueur: "Durand" })), use(call("b", "effacer", { tout: true })), say("ok")], {
    run: async () => ({ ok: false, value: { erreur: "Paramètres invalides." } }),
  });
  assert.equal(ran.length, 2, "runTool itself refuses it, with the reason");
  assert.deepEqual(steps(events), []);
  assert.deepEqual(outcome.tools, []);
  const [refused] = requests[1].messages.at(-1).content;
  assert.equal(refused.is_error, true);
  assert.deepEqual(JSON.parse(refused.content), { erreur: "Paramètres invalides.", INVALID_JSON: '{"joueur":"Durand"}' });
});

test("an input that is not JSON breaks the turn: sent again once, then given up (L5)", async () => {
  const broken = use(call("a", "rechercher", null, { json: '{"texte": nope' }));
  const once = await play([broken, say("ok")]);
  assert.deepEqual([once.outcome.stop, once.ran.length, once.requests.length], ["end", 0, 2]);
  assert.deepEqual(once.requests[0].messages, once.requests[1].messages);
  const twice = await play([broken, broken, say("jamais")]);
  assert.deepEqual([twice.outcome.stop, twice.outcome.fault, twice.requests.length], ["failed", "ASSISTANT_BUSY", 2]);
});

test("words before a tool call are taken back (L6)", async () => {
  const { events, shown } = await play([{ content: [text("Je regarde."), search("a")], stop_reason: "tool_use" }, say("Deux buts.")]);
  assert.equal(resets(events), 1);
  assert.equal(shown, "Deux buts.");
});

test("a read that throws is a missing datum, not a broken answer; its name is reported (L7)", async () => {
  const { outcome, requests } = await play([use(search("a")), say("Je ne trouve pas.")], {
    run: async () => {
      throw new TypeError("a bug with details");
    },
  });
  assert.deepEqual([outcome.stop, outcome.faults], ["end", ["TypeError"]]);
  const [result] = requests[1].messages.at(-1).content;
  assert.equal(result.is_error, true);
  assert.doesNotMatch(result.content, /bug/);
});

test("a result too long is refused whole, never cut (L8)", async () => {
  const { requests } = await play([use(search("a")), say("ok")], { run: async () => ({ ok: true, value: { lignes: "x".repeat(25_000) } }) });
  const [result] = requests[1].messages.at(-1).content;
  assert.ok(result.is_error && result.content.length < 200);
});

test("cut by its length: shown as cut; before its first word: once more with twice the room (L9)", async () => {
  const cut = await play([say("Le début", { stop_reason: "max_tokens" })]);
  assert.deepEqual([cut.outcome.stop, cut.shown], ["length", "Le début"]);
  const silent = await play([{ content: [{ type: "thinking", signature: "s" }], stop_reason: "max_tokens" }, say("Voilà.")]);
  assert.deepEqual([silent.outcome.stop, silent.shown], ["end", "Voilà."]);
  assert.deepEqual(silent.requests.map((r) => r.max_tokens), [6000, 12_000]);
  // A cut input can still satisfy its schema: the stop says it is cut.
  const tool = await play([{ content: [search("a", "Dur")], stop_reason: "max_tokens" }, say("ok")]);
  assert.equal(tool.ran.length, 0);
});

test("a refusal: what was said is withdrawn, no tool of it runs (L10)", async () => {
  const { outcome, events, ran, requests } = await play([{ content: [text("Voici"), search("a")], stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber" } }]);
  assert.deepEqual([outcome.stop, outcome.reason, outcome.hasText], ["refused", "cyber", false]);
  assert.deepEqual([resets(events), ran.length, requests.length], [1, 0, 1]);
});

test("another model takes over midway: its answer goes on, what the first left is not sent back (L11)", async () => {
  const fallback = { type: "fallback", from: { model: "claude-opus-5-6" }, to: { model: "claude-opus-5-5" } };
  const attempts = [
    { type: "message", model: "claude-opus-5-6", input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 100, output_tokens: 5 },
    { type: "fallback_message", model: "claude-opus-5-5", input_tokens: 20, cache_creation_input_tokens: 7, cache_read_input_tokens: 0, output_tokens: 50 },
  ];
  const { outcome, requests, ran } = await play([
    { content: [{ type: "thinking", signature: "first" }, text("Je lis"), search("lost"), fallback, { type: "thinking", signature: "second" }, search("kept")], stop_reason: "tool_use", model: "claude-opus-5-5", usage: { iterations: attempts } },
    say("ok", { model: "claude-opus-5-5", usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 } }),
  ]);
  assert.equal(ran.length, 1);
  const [, assistant, results] = requests[1].messages;
  assert.deepEqual(assistant.content.map((b) => b.signature ?? b.id ?? b.type), ["text", "fallback", "second", "kept"]);
  assert.deepEqual(results.content.map((b) => b.tool_use_id), ["kept"]);
  assert.deepEqual(outcome.usage, { input: 30, written: 7, cached: 100, output: 56 }, "every attempt is billed, so every attempt is counted");
  assert.deepEqual(outcome.models, ["claude-opus-5-5"]);
  const plain = [{ type: "thinking" }, text("a"), search("x")];
  assert.deepEqual(echoOf(plain), plain);
});

test("a schema not met, an empty answer, an unknown stop: once more, then no answer (L12)", async () => {
  for (const turn of [{ content: [search("a")], stop_reason: "schema_enforcement_failed" }, { content: [], stop_reason: "end_turn" }, { content: [text("mi")], stop_reason: "server_timeout" }, { content: [], stop_reason: "tool_use" }]) {
    const saved = await play([turn, say("Voilà.")]);
    assert.deepEqual([saved.outcome.stop, saved.shown, saved.ran.length], ["end", "Voilà.", 0], turn.stop_reason);
    const lost = await play([turn, turn, say("jamais")]);
    assert.deepEqual([lost.outcome.stop, lost.outcome.fault, lost.outcome.hasText, lost.shown], ["failed", "ASSISTANT_NO_ANSWER", false, ""], turn.stop_reason);
  }
});

test("a paused turn goes on from where it was, three times at most (L12)", async () => {
  const pause = { content: [{ type: "thinking", signature: "p" }], stop_reason: "pause_turn" };
  const { outcome, requests } = await play([pause, say("ok")]);
  assert.equal(outcome.stop, "end");
  assert.deepEqual(requests[1].messages.at(-1), { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "p" }] });
  assert.equal((await play(() => pause)).outcome.fault, "ASSISTANT_NO_ANSWER");
});

test("the API refuses: our fault is not said to be worth a retry, its load is (L13)", async () => {
  for (const [status, type, fault] of [
    [400, "invalid_request_error", "ASSISTANT_UNAVAILABLE"],
    [401, "authentication_error", "ASSISTANT_UNAVAILABLE"],
    [402, "billing_error", "ASSISTANT_UNAVAILABLE"],
    [429, "rate_limit_error", "ASSISTANT_BUSY"],
    [500, "api_error", "ASSISTANT_BUSY"],
    [529, "overloaded_error", "ASSISTANT_BUSY"],
  ]) {
    const { outcome, requests } = await play([{ status, type }]);
    assert.deepEqual([outcome.stop, outcome.fault, requests.length], ["failed", fault, 1], `${status}`);
    assert.match(outcome.reason, new RegExp(`^${status}`));
  }
  // The SDK itself sends again what passes.
  assert.equal((await play([{ status: 529, type: "overloaded_error", headers: { "retry-after-ms": "1" } }, say("ok")], { maxRetries: 2 })).outcome.stop, "end");
});

test("a stream broken midway: the text is taken back and the turn sent once more (L14)", async () => {
  for (const turn of [{ ...say("Un début de phrase assez long"), breakAfter: 5 }, { content: [text("Un début")], error: "overloaded_error" }]) {
    const { outcome, shown, events } = await play([turn, say("La phrase.")]);
    assert.deepEqual([outcome.stop, shown, resets(events)], ["end", "La phrase.", 1]);
    const lost = await play([turn, turn]);
    assert.deepEqual([lost.outcome.stop, lost.outcome.fault, lost.shown], ["failed", "ASSISTANT_BUSY", ""]);
    assert.ok(lost.outcome.usage.cached >= 6000, "a broken turn is billed too");
  }
});

test("the time runs out: what is shown stays, nothing shown is a failure (L15)", async () => {
  const slow = { ...say("Une réponse longue à venir, mot après mot, sans fin."), delayMs: 40 };
  const cut = await play([slow], { limits: { timeMs: 190 } });
  assert.equal(cut.outcome.stop, "length");
  assert.ok(cut.shown.length > 0);
  const nothing = await play([{ ...slow, delayMs: 400 }], { limits: { timeMs: 100 } });
  assert.deepEqual([nothing.outcome.stop, nothing.outcome.fault], ["failed", "ASSISTANT_TIMEOUT"]);
  const reading = await play([use(search("a"))], { limits: { timeMs: 150 }, run: () => new Promise((_, reject) => setTimeout(() => reject(new Error("aborted")), 200)) });
  assert.equal(reading.outcome.fault, "ASSISTANT_TIMEOUT");
});

test("the reader leaves: the model is stopped, nothing more is asked (L16)", async () => {
  const gone = new AbortController();
  const { outcome, requests } = await play([{ ...say("Une réponse longue à venir, mot après mot."), delayMs: 20 }], { signal: gone.signal, onEmit: (event) => event === "text" && gone.abort() });
  assert.deepEqual([outcome.stop, outcome.hasText, requests.length], ["left", true, 1]);
  assert.ok(outcome.usage.cached > 0, "what was asked is counted");
  const between = new AbortController();
  const read = await play([use(search("a")), say("jamais")], {
    signal: between.signal,
    run: async () => {
      between.abort();
      throw new Error("aborted");
    },
  });
  assert.deepEqual([read.outcome.stop, read.requests.length], ["left", 1]);
});

test("the subject of a step: a name the reader typed or read, never an identifier", () => {
  const names = new Map([["p_aaaab1", "Élie Durand"]]);
  assert.equal(subjectOf({ joueur: "p_aaaab1" }, names), "Élie Durand");
  assert.equal(subjectOf({ joueur: "p_aaaab9" }, names), null);
  assert.equal(subjectOf({ competitions: ["Ligue 1"], statistique: "buts" }, names), "Ligue 1");
  assert.equal(subjectOf({}, names), null);
});

test("the tools' definitions stay small and the eight languages are the site's", () => {
  assert.ok(JSON.stringify(TOOL_DEFINITIONS).length < 13_000);
  assert.deepEqual([...LANGS].sort(), [...SUPPORTED_LANGUAGES].sort());
});
