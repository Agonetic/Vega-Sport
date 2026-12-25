/**
 * The browser's side of the assistant: one question to /api/assistant and the events of its answer (the contract is
 * backend/assistant/README.md), and the conversation, kept in this tab alone. Tests: tests/assistant-page.test.mjs.
 */
import { CONVERSATION_KEY, forgetConversation } from "./account-hint.js";
import { AccountApiError } from "./account-sync.js";

/** What the assistant is told again of the conversation, and the most of an old answer it needs. */
export const TURNS_TOLD = 6;
const ANSWER_TOLD = 4000;
/** The turns this tab keeps. */
const TURNS_KEPT = 20;

/** The last turns that have an answer, as the assistant reads them. */
export const historyOf = (turns) =>
  turns
    .filter((turn) => turn.answer && !turn.error)
    .slice(-TURNS_TOLD)
    .map(({ question, answer }) => ({
      question,
      // Never half of an emoji: the assistant refuses a text that is not well formed.
      answer: answer.slice(0, ANSWER_TOLD).replace(/[\ud800-\udbff]$/, ""),
    }));

/** The complete events of an SSE text, and what is left of it. */
export function eventsOf(buffer) {
  const parts = buffer.replaceAll("\r\n", "\n").split("\n\n");
  const rest = parts.pop();
  const events = [];
  for (const part of parts) {
    let name = "message";
    const data = [];
    for (const line of part.split("\n")) {
      if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trim());
    }
    if (!data.length) continue;
    try {
      events.push({ name, data: JSON.parse(data.join("\n")) });
    } catch {}
  }
  return { events, rest };
}

/**
 * Asks, and gives each event to `on(name, data)`. Resolves with the last one, { name: "done" | "error", data }; an
 * answer that ends without either is an error. A refusal before the answer is thrown (AccountApiError, `details`: the
 * quota's), as is an abort.
 */
export async function askAssistant(body, { signal, on, fetch: ask = fetch }) {
  const response = await ask("/api/assistant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) {
    const refusal = await response.json().catch(() => null);
    const error = new AccountApiError(response.status, refusal);
    error.details = refusal?.error ?? {};
    throw error;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const { events, rest } = eventsOf(buffer);
    buffer = rest;
    for (const event of events) {
      if (event.name === "done" || event.name === "error") return event;
      on(event.name, event.data);
    }
    if (done) return { name: "error", data: { retry: true } };
  }
}

/** When a limit opens again: the next day or month, UTC. */
export function resetOf(scope, now = new Date()) {
  const [y, m, d] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  return new Date(
    scope === "month" ? Date.UTC(y, m + 1) : Date.UTC(y, m, d + 1),
  );
}
/** The limit with nothing left, or null. A month that is over says more than a day that is. */
export const spentOf = (left) =>
  ["trial", "month", "day"].find((scope) => left?.[scope] === 0) ?? null;

export function keptTurns() {
  try {
    const kept = JSON.parse(sessionStorage.getItem(CONVERSATION_KEY));
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}
export function keepTurns(turns) {
  try {
    const done = turns.filter((turn) => !turn.running).slice(-TURNS_KEPT);
    if (done.length)
      sessionStorage.setItem(CONVERSATION_KEY, JSON.stringify(done));
    else forgetConversation();
  } catch {}
}
