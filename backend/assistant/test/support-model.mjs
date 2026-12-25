/**
 * A stand-in for the Messages API, for the tests and for local runs without a key: a real HTTP server that streams
 * the API's own events, so the SDK in front of it is the real one. `reply(request, index)` gives a turn:
 *   { content, stop_reason, usage?, model?, stop_details? }   a stream; `breakAfter`: the connection cut after n events
 *   { status, type }                                          an error instead of a stream
 *   { error: type, content }                                  an error in the middle of the stream
 * A `tool_use` block may carry `json`, its input as raw text, to send one that is broken.
 */
import { createServer } from "node:http";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pieces = (text, size) => text.match(new RegExp(`[\\s\\S]{1,${size}}`, "gu")) ?? [];

function* eventsOf({ content = [], stop_reason = "end_turn", usage = {}, model, stop_details = null, error }, asked) {
  const { output_tokens = 120, ...input } = { input_tokens: 40, cache_read_input_tokens: 3000, cache_creation_input_tokens: 300, ...usage };
  yield { type: "message_start", message: { id: "msg_test", type: "message", role: "assistant", model: model ?? asked.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...input, output_tokens: 1 } } };
  yield { type: "ping" };
  for (const [index, block] of content.entries()) {
    const delta = (value) => ({ type: "content_block_delta", index, delta: value });
    if (block.type === "text") {
      yield { type: "content_block_start", index, content_block: { type: "text", text: "" } };
      for (const text of pieces(block.text, 12)) yield delta({ type: "text_delta", text });
    } else if (block.type === "tool_use") {
      yield { type: "content_block_start", index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } };
      for (const partial_json of pieces(block.json ?? JSON.stringify(block.input), 16)) yield delta({ type: "input_json_delta", partial_json });
    } else if (block.type === "thinking") {
      yield { type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } };
      yield delta({ type: "signature_delta", signature: block.signature });
    } else yield { type: "content_block_start", index, content_block: block };
    yield { type: "content_block_stop", index };
  }
  if (error) {
    yield { type: "error", error: { type: error, message: error } };
    return;
  }
  yield { type: "message_delta", delta: { stop_reason, stop_sequence: null, stop_details }, usage: { output_tokens } };
  yield { type: "message_stop" };
}

/** Starts the server: { url, requests, close }. `requests`: the bodies and headers received, in order. `models`: the list of the models it serves. */
export async function startModel(reply, { delayMs = 0, port = 0, models = [] } = {}) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const parts = [];
    for await (const chunk of request) parts.push(chunk);
    if (request.method === "GET") return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: models, has_more: false, first_id: null, last_id: null }));
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    const index = requests.push({ body, headers: request.headers }) - 1;
    const turn = await reply(body, index);
    if (turn.status) {
      response.writeHead(turn.status, { "content-type": "application/json", ...(turn.headers ?? {}) });
      return response.end(JSON.stringify({ type: "error", error: { type: turn.type, message: turn.type } }));
    }
    response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
    let sent = 0;
    for (const event of eventsOf(turn, body)) {
      if (turn.breakAfter !== undefined && sent >= turn.breakAfter) {
        await wait(30); // What was sent leaves first.
        return response.destroy();
      }
      if (response.destroyed) return undefined;
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      sent += 1;
      const pause = turn.delayMs ?? delayMs;
      if (pause) await wait(pause);
    }
    return response.end();
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((resolve) => server.close(resolve).closeAllConnections()) };
}

/* The scripted reader of local runs: a few questions, the real tools, an answer written from what they gave. */

const fold = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const link = (row) => (row.page ? `[${row.nom ?? row.joueur ?? row.club}](${row.page})` : (row.nom ?? row.joueur ?? row.club));
const table = (heads, rows) => [`| ${heads.join(" | ")} |`, `| ${heads.map((_, i) => (i > 1 ? "---:" : "---")).join(" | ")} |`, ...rows.map((row) => `| ${row.map((cell) => cell ?? "–").join(" | ")} |`)].join("\n");
const competitionIn = (question) => /premier league|serie a|bundesliga|laliga|liga|ligue 2|ligue 1|ligue des champions|champions league/.exec(fold(question))?.[0] ?? "Ligue 1";
/** The names of a question: the words with a capital, but the first of a sentence. */
const namesIn = (question) => [...question.matchAll(/(?<![.?!]\s|^)(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)*)/gu)].map(([name]) => name).filter((name) => !/^(Agonetic|Score|Ligue|Ballon|Quel|Qui|Compare)/.test(name));

const SCRIPT = [
  [/\b(pari|parier|paris sportifs|mise|cote|bet|odds|apuesta)\b/, () => [], () => "Je ne donne pas de conseil de pari. Je peux en revanche vous dire ce que le modèle d'Agonetic estime pour un match, comme une probabilité et sans certitude."],
  [
    /buteur|scorer|goleador|marque le plus/,
    (question) => [["meilleurs_joueurs", { statistique: "buts", competitions: [competitionIn(question)], limite: 5 }]],
    ([{ joueurs = [], competitions, saison }]) =>
      joueurs.length
        ? `**${link(joueurs[0])}** (${joueurs[0].club}) est le meilleur buteur de ${competitions[0]} en ${saison}, avec ${joueurs[0].buts} buts en ${joueurs[0].matchs} matchs.\n\n${table(["Joueur", "Club", "Buts", "Matchs", "Minutes"], joueurs.map((j) => [link(j), j.club, j.buts, j.matchs, j.minutes]))}`
        : "Je ne trouve pas de buteur pour cette compétition dans Agonetic.",
  ],
  [
    /classement|standings|table|clasificacion/,
    (question) => [["classement", { competition: competitionIn(question) }]],
    ([{ competition, saison, tableaux = [], page }]) => {
      const clubs = tableaux[0]?.clubs ?? [];
      return clubs.length
        ? `${clubs[0].club} est en tête de [${competition}](${page}) en ${saison}, avec ${clubs[0].points} points.\n\n${table(["Rang", "Club", "Points", "Joués", "Diff."], clubs.slice(0, 10).map((c) => [c.rang, `[${c.club}](/clubs/?id=${c.id})`, c.points, c.joues, c.diff > 0 ? `+${c.diff}` : c.diff]))}`
        : "Je ne trouve pas ce classement dans Agonetic.";
    },
  ],
  [
    /ballon d.or/,
    () => [["ballon_or", { limite: 5 }]],
    ([{ lignes = [], saison }]) => `${link(lignes[0])} mène la course au Ballon d'Or ${saison} telle qu'Agonetic la calcule. Ce n'est pas le vote officiel.\n\n${table(["Joueur", "Club", "Note"], lignes.map((l) => [link(l), l.club, l.note]))}`,
  ],
];

/** The demonstration's `reply`: one or two reads, then the answer. */
export function demo(body) {
  const from = body.messages.findLastIndex((m) => m.role === "user" && typeof m.content === "string");
  const question = body.messages[from].content;
  const read = body.messages.slice(from + 1).filter((m) => m.role === "user").map((m) => m.content.filter((b) => b.type === "tool_result").map((b) => JSON.parse(b.content)));
  const call = (list) => ({ content: [{ type: "thinking", signature: "demo" }, ...list.map(([name, input], i) => ({ type: "tool_use", id: `toolu_${read.length}_${i}`, name, input }))], stop_reason: "tool_use" });
  const say = (text) => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });
  const scene = SCRIPT.find(([words]) => words.test(fold(question)));
  if (scene) {
    const [, reads, write] = scene;
    const wanted = reads(question);
    return wanted.length && !read.length ? call(wanted) : say(read[0]?.some((r) => r.erreur) ? "Je ne trouve pas cette donnée dans Agonetic." : write(read[0] ?? []));
  }
  // One person or club, or two to compare: their identifiers, then their pages.
  const names = namesIn(question).slice(0, 2);
  if (!names.length) return say("Je ne trouve pas cela dans Agonetic. Donnez-moi un joueur, un club, un match ou une compétition.");
  if (!read.length) return call(names.map((texte) => ["rechercher", { texte }]));
  if (read.length === 1) {
    const found = read[0].map((r) => (r.joueurs?.[0] ? ["fiche_joueur", { joueur: r.joueurs[0].id }] : r.clubs?.[0] ? ["fiche_club", { club: r.clubs[0].id }] : null)).filter(Boolean);
    return found.length ? call(found) : say(`Je ne trouve pas ${names.join(" ni ")} dans Agonetic.`);
  }
  const people = read[1].filter((r) => r.saison_total);
  if (people.length === 2) {
    const line = (label, key) => [label, ...people.map((p) => p.saison_total[key])];
    return say(`Voici leur saison ${people[0].saison}, toutes compétitions suivies par Agonetic.\n\n${table(["", ...people.map(link)], [line("Matchs", "matchs"), line("Buts", "buts"), line("Passes décisives", "passes_decisives"), line("xG", "xg"), line("Note Agonetic", "note_agonetic")])}`);
  }
  const [one] = read[1];
  const total = one.saison_total;
  return say(
    total
      ? `${link(one)}${one.club ? ` (${one.club})` : ""} a joué ${total.matchs} matchs en ${one.saison} : **${total.buts ?? 0} buts**${total.xg ? ` pour ${total.xg} xG` : ""}, et une note Agonetic moyenne de ${total.note_agonetic ?? "–"} sur 100.`
      : `${link(one)} : ${(one.competitions ?? []).map((c) => `${c.bilan?.points ?? c.bilan?.victoires ?? "–"} victoires en ${c.nom}`).join(", ") || "aucun match cette saison dans Agonetic"}.`,
  );
}
