// What a missing starter changes: each player's rate as the forecast's line-up model reads it
// (/api/forecasts/swap), and the Elo his club loses with a substitute of the same role.
// Failure modes: tests/lineup-swaps.test.mjs.
import { pool } from "./pool.js";

/** The API gives no estimate under these minutes over two seasons (SWAP_MIN_MINUTES). */
const MIN_MINUTES = 450;

/**
 * Every player's {rate, role, minutes, measured}, asked two by two: an answer holds both rates
 * whatever their roles. `ask(out, into)`: the API's answer, null for an unknown player.
 * { model, players: Map(id → …) }, or null without any answer; the failure when that is why there is none.
 */
export async function readRates(ids, ask) {
  const players = new Map();
  let model = null,
    failure = null;
  const learn = (answer) => {
    if (!answer?.out || !answer.in) return;
    model ||= answer.model;
    const keepers = answer.role === "goalkeeper" && !answer.reason;
    const put = (p, role) => {
      if (role && (!players.has(p.id) || keepers))
        players.set(p.id, {
          rate: p.rate,
          role,
          minutes: p.minutes,
          measured: keepers,
        });
    };
    put(answer.out, answer.role);
    // « goalkeeper » says that one of the two is, not what the other plays.
    put(
      answer.in,
      answer.inRole ?? (answer.reason === "goalkeeper" ? null : answer.role),
    );
  };
  const question = async ([out, into]) =>
    learn(await ask(out, into).catch((error) => void (failure = error)));
  const pairs = [];
  for (let i = 0; i + 1 < ids.length; i += 2) pairs.push([ids[i], ids[i + 1]]);
  await pool(pairs, question);
  // Those left are asked again with a player the API knows.
  const known = [...players.keys()][0];
  const left = ids.filter((id) => !players.has(id));
  await pool(
    left.flatMap((id, i) => {
      const other = known ?? left[(i + 1) % left.length];
      return other && other !== id ? [[id, other]] : [];
    }),
    question,
  );
  if (failure && !players.size) throw failure;
  return players.size ? { model, players } : null;
}

/** The Elo a club gains with `coming` in `leaving`'s place, null without an estimate. */
export function swapElo(leaving, coming, model) {
  if (!leaving || !coming || !model || leaving.role !== coming.role)
    return null;
  if (Math.min(leaving.minutes, coming.minutes) < MIN_MINUTES) return null;
  const keepers = leaving.role === "goalkeeper";
  if (keepers && !(leaving.measured && coming.measured)) return null;
  return (keepers ? 0.5 : 1) * model.eloPerUnit * (coming.rate - leaving.rate);
}

/** The substitutes who can take a starter's place, the best first: [{player, elo}]. */
export function replacements(starter, bench, rates, used = new Set()) {
  const own = rates?.players.get(starter.id);
  if (!own) return [];
  return bench
    .filter((player) => !used.has(player.id))
    .map((player) => ({
      player,
      elo: swapElo(own, rates.players.get(player.id), rates.model),
    }))
    .filter((r) => r.elo != null)
    .sort((a, b) => b.elo - a.elo);
}
