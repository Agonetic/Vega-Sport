/**
 * One question, from the reader's words to the last word of the answer: the model asks for tools, they are read, their
 * results go back, until it answers. The conversation only grows: a thinking block sent back after an edit of what
 * precedes it is refused by the API. Failure modes: FAILURE_MODES.md, section 3.
 */
import Anthropic from "@anthropic-ai/sdk";
import { TOOLS } from "../tools/index.mjs";
import { TOOL_DEFINITIONS } from "./prompt.mjs";

export const LIMITS = Object.freeze({
  /** Tool calls a question may make. */
  calls: 6,
  /** Tokens of one turn, its thinking included; doubled once when a turn is cut before its first word. */
  maxTokens: 6000,
  /** Characters of one tool's result. The largest known, a league's table, is under 6,000. */
  result: 24_000,
  /** The whole question, in milliseconds. The function's own timeout is above it. */
  timeMs: 90_000,
  /** Turns sent again after a broken one, in the whole question. */
  retries: 1,
});
const FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
const LAST_WORD = "Tu as fait tes six lectures. Réponds maintenant avec ce que tu as lu, et dis ce qui manque.";
const ID = /^[a-z]_[A-Za-z0-9]{6,8}$/;

/** What a tool call is about, in a name the reader knows, or null; `names`: those of the identifiers already read. */
export function subjectOf(input, names) {
  const asked = input.texte ?? input.joueur ?? input.club ?? input.match ?? input.selection ?? input.competition ?? input.competitions?.[0];
  if (typeof asked !== "string") return null;
  return (ID.test(asked) ? (names.get(asked) ?? null) : asked)?.slice(0, 60) ?? null;
}

/** The names a result gives to identifiers. */
function learn(names, value) {
  if (value === null || typeof value !== "object") return;
  const name = value.nom ?? value.joueur ?? value.club;
  if (typeof value.id === "string" && typeof name === "string") names.set(value.id, name);
  if (typeof value.match === "string" && value.domicile && value.exterieur) names.set(value.match, `${value.domicile} – ${value.exterieur}`);
  for (const inner of Object.values(value)) learn(names, inner);
}

/**
 * A finished turn as it goes back to the API: unchanged, but for what a model that declined midway left before the
 * switch, which the next one cannot read. The `fallback` block itself keeps its place.
 */
export function echoOf(content) {
  const last = content.findLastIndex((block) => block.type === "fallback");
  return content.filter((block, i) => i >= last || block.type === "text" || block.type === "fallback");
}

/** What the attempts of one response cost: each is billed, `usage` alone only tells the last. */
function add(total, usage) {
  for (const part of usage?.iterations?.length ? usage.iterations : [usage ?? {}]) {
    total.input += part.input_tokens ?? 0;
    total.written += part.cache_creation_input_tokens ?? 0;
    total.cached += part.cache_read_input_tokens ?? 0;
    total.output += part.output_tokens ?? 0;
  }
}
const known = (object) => Object.fromEntries(Object.entries(object ?? {}).filter(([, value]) => value !== null && value !== undefined));

/** Refused for what we sent or for our account, where sending again changes nothing. */
const isOurs = (error) => error instanceof Anthropic.APIError && error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status);

/**
 * `messages`: the earlier turns and the question; `system`: systemOf(...); `run(name, input)`: runTool under the
 * reader's pass; `emit(event, data)`: `step`, `text` and `reset`; `signal`: aborted when the reader leaves.
 *
 * Gives { stop, fault?, reason?, hasText, usage, tools, turns, models } and throws nothing the outside can cause.
 * `stop`: `end`, `length` (cut, some text shown), `refused`, `failed` (nothing shown; `fault` says why), `left`.
 */
export async function answerQuestion({ client, model, effort, system, messages, run, emit, signal = null, limits: given = {} }) {
  const limits = { ...LIMITS, ...given };
  const deadline = AbortSignal.timeout(limits.timeMs);
  const over = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const conversation = [...messages];
  const names = new Map();
  const usage = { input: 0, written: 0, cached: 0, output: 0 };
  const tools = [];
  const models = new Set();
  /** Names of the exceptions our own reads threw: a bug to look for, whatever the answer. */
  const faults = [];
  let calls = 0,
    turns = 0,
    pauses = 0,
    retries = limits.retries,
    maxTokens = limits.maxTokens,
    isToldToEnd = false,
    mayRead = true,
    hasBegun = false,
    hasText = false;

  const end = (stop, more = {}) => ({ stop, ...more, hasText, usage, tools, turns, models: [...models], ...(faults.length && { faults }) });
  const withdraw = () => {
    if (hasText) emit("reset", {});
    hasText = false;
  };
  /** Why the work stopped when it was told to; null when it was not. */
  const stopped = () => {
    if (signal?.aborted) return end("left");
    if (!deadline.aborted) return null;
    return hasText ? end("length") : end("failed", { fault: "ASSISTANT_TIMEOUT" });
  };

  async function turn() {
    hasBegun = false;
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: maxTokens,
        output_config: { effort },
        system,
        tools: TOOL_DEFINITIONS,
        // `none` is not a forced call, which these models refuse; it costs the kept messages, so only as a last resort.
        ...(!mayRead && { tool_choice: { type: "none" } }),
        messages: conversation,
        // The question's own turns: each one reads what the one before wrote.
        cache_control: { type: "ephemeral" },
        // Haiku has no model to fall back to.
        ...(!model.startsWith("claude-haiku") && FALLBACK),
      },
      { signal: over },
    );
    let spent = null;
    try {
      for await (const event of stream) {
        hasBegun = true;
        if (event.type === "message_start") spent = event.message.usage;
        else if (event.type === "message_delta") spent = { ...spent, ...known(event.usage) };
        else if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text) {
          hasText = true;
          emit("text", { text: event.delta.text });
        }
      }
      return await stream.finalMessage();
    } finally {
      add(usage, spent);
    }
  }

  async function read({ id, name, input }) {
    const result = (value, isOk) => ({ type: "tool_result", tool_use_id: id, content: JSON.stringify(value), ...(!isOk && { is_error: true }) });
    calls += 1;
    if (calls > limits.calls) return result({ erreur: "Six lectures déjà faites : répondre avec ce qui est lu." }, false);
    // The input was streamed unchecked: one the schema refuses may be a cut one, and never reaches a read.
    const isValid = Object.hasOwn(TOOLS, name) && TOOLS[name].input.safeParse(input).success;
    if (isValid) {
      tools.push(name);
      emit("step", { tool: name, subject: subjectOf(input, names) });
    }
    let out;
    try {
      out = await run(name, input);
    } catch (error) {
      if (over.aborted) throw error;
      faults.push(error?.name ?? "Error");
      out = { ok: false, value: { erreur: "Donnée momentanément indisponible." } };
    }
    if (!isValid) return result({ ...out.value, INVALID_JSON: JSON.stringify(input ?? null).slice(0, 500) }, false);
    if (JSON.stringify(out.value).length > limits.result) return result({ erreur: "Résultat trop long : demander moins de lignes ou une seule saison." }, false);
    learn(names, out.value);
    return result(out.value, out.ok);
  }
  /** The broken turn sent once more, the same: false when that was already done. */
  const again = () => {
    withdraw();
    retries -= 1;
    return retries >= 0;
  };

  for (;;) {
    let message;
    try {
      message = await turn();
    } catch (error) {
      const why = stopped();
      if (why) return why;
      const reason = `${error?.status ?? ""} ${error?.type ?? error?.name ?? "Error"}`.trim();
      // Before its first event, the SDK already sent the request again where that helps; after it, nobody has.
      if (hasBegun && again()) continue;
      withdraw();
      return end("failed", { fault: isOurs(error) ? "ASSISTANT_UNAVAILABLE" : "ASSISTANT_BUSY", reason });
    }
    turns += 1;
    models.add(message.model);
    const reason = message.stop_reason;
    const asked = echoOf(message.content).filter((block) => block.type === "tool_use");

    if (reason === "tool_use" && asked.length && mayRead) {
      // Words before a call are not the answer.
      withdraw();
      let results;
      try {
        results = await Promise.all(asked.map(read));
      } catch (error) {
        const why = stopped();
        if (why) return why;
        throw error;
      }
      conversation.push({ role: "assistant", content: echoOf(message.content) });
      if (isToldToEnd) mayRead = false;
      if (calls >= limits.calls && !isToldToEnd) {
        isToldToEnd = true;
        results.push({ type: "text", text: LAST_WORD });
      }
      conversation.push({ role: "user", content: results });
      continue;
    }
    if ((reason === "end_turn" || reason === "stop_sequence") && hasText) return end("end");
    // The whole chain of models declined: what was said before is not to be kept.
    if (reason === "refusal") {
      withdraw();
      return end("refused", { reason: message.stop_details?.category ?? undefined });
    }
    // Only tools run by the API pause a turn, and none is declared: resumed as documented all the same, three times.
    if (reason === "pause_turn" && pauses < 3) {
      pauses += 1;
      conversation.push({ role: "assistant", content: echoOf(message.content) });
      continue;
    }
    if (reason === "max_tokens" || reason === "model_context_window_exceeded") {
      if (hasText && !asked.length) return end("length");
      maxTokens *= 2;
    }
    // Cut before a word, an empty answer, a schema not met, a stop unknown to this code: nothing of it is used.
    if (!again()) return end("failed", { fault: "ASSISTANT_NO_ANSWER", reason });
  }
}
