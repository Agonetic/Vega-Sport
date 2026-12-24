/**
 * A reserved analysis, worked out by the site's own server for the plans that open it (server/reserved-analyses.js).
 * `question` null: not asked. Its answer is null when the plan does not open it or the server cannot say.
 */
import { useResource } from "./resources.js";

/** A short name for a question, so the same one is not asked twice (FNV-1a, 53 bits). */
function nameOf(text) {
  let a = 0x811c9dc5,
    b = 0x1000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}${text.length}`;
}

export async function askAnalysis(kind, body, signal) {
  const response = await fetch(`/api/analyses/${kind}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    const error = new Error(`Analyse indisponible (HTTP ${response.status})`);
    error.status = response.status;
    throw error;
  }
  return (await response.json()).data;
}

export function useReservedAnalysis(kind, question) {
  const body = question ? JSON.stringify(question) : "";
  return useResource(
    `analysis:${kind}:${nameOf(body)}`,
    ({ signal } = {}) => askAnalysis(kind, body, signal),
    Boolean(body),
  );
}
