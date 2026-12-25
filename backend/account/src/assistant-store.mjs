/**
 * The store's commands for the assistant and the MCP server (sql/006): the questions an account may still ask, its
 * personal keys, its calls. The quotas are dashboard/shared/assistant-plans.js; this file is the only one that counts.
 * Counting and allowing are one transaction under the account's lock, so two questions sent together never both take
 * the last one. Failure modes: FAILURE_MODES.md, section 15.
 */
import { timingSafeEqual } from "node:crypto";
import { ASSISTANT_PLANS, KEY_NAME_MAX, MCP_KEYS_MAX, MCP_LEVEL, MCP_PLANS, REFUNDS_PER_DAY, TRIALS_PER_DAY } from "../../../dashboard/shared/assistant-plans.js";

const KEY_ID = /^[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const count = (value, most = 1e9) => Number.isSafeInteger(value) && value >= 0 && value <= most;
/** A name as a person types one: no control character, 40 characters at most. */
export const isKeyName = (value) => typeof value === "string" && value === value.trim() && value.length >= 1 && [...value].length <= KEY_NAME_MAX && !/\p{C}/u.test(value);

/** Each command's fields and the check of their values. `keyed`: the account is the key's, not the caller's word. */
export const ASSISTANT_COMMANDS = {
  getAssistant: { required: [], optional: [] },
  askQuestion: { required: [], optional: [] },
  closeQuestion: {
    required: ["day", "isTrial", "isRefunded", "usage"],
    optional: [],
    isValid: (c) => DAY.test(c.day) && typeof c.isTrial === "boolean" && typeof c.isRefunded === "boolean" && ["input", "cached", "output"].every((key) => count(c.usage?.[key])),
  },
  listMcpKeys: { required: [], optional: [] },
  createMcpKey: { required: ["keyId", "secretHash", "name"], optional: [], isValid: (c) => KEY_ID.test(c.keyId) && HASH.test(c.secretHash) && isKeyName(c.name) },
  revokeMcpKey: { required: ["keyId"], optional: [], isValid: (c) => KEY_ID.test(c.keyId) },
  useMcp: { required: ["calls"], optional: [], isValid: (c) => count(c.calls, 100) },
  useMcpKey: { required: ["keyId", "secretHash", "calls"], optional: [], keyed: true, isValid: (c) => KEY_ID.test(c.keyId) && HASH.test(c.secretHash) && count(c.calls, 100) },
};

const TODAY = "(now() AT TIME ZONE 'UTC')::date";
const USED_SQL = `SELECT account.level_of($1) AS level, ${TODAY}::text AS today,
  (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month')::date::text AS next_month, (${TODAY} + 1)::text AS tomorrow,
  coalesce(sum(questions) FILTER (WHERE day = ${TODAY}), 0)::int AS day,
  coalesce(sum(questions) FILTER (WHERE day >= date_trunc('month', now() AT TIME ZONE 'UTC')::date), 0)::int AS month,
  coalesce(sum(trials), 0)::int AS trial
  FROM account.assistant_usage WHERE account_id = $1`;
const CALLS_SQL = `SELECT account.level_of($1) AS level,
  coalesce(sum(calls) FILTER (WHERE hour = date_trunc('hour', now(), 'UTC')), 0)::int AS hour,
  coalesce(sum(calls), 0)::int AS month
  FROM account.mcp_usage WHERE account_id = $1 AND hour >= date_trunc('month', now(), 'UTC')`;
const KEYS_SQL = "SELECT key_id, name, created_at, last_used_on::text AS last_used_on FROM account.mcp_keys WHERE account_id = $1 ORDER BY created_at, key_id";

/** What is left of each limit of a plan. */
const leftOf = (plan, used) => Object.fromEntries(Object.entries(plan ?? {}).map(([limit, most]) => [limit, Math.max(0, most - used[limit])]));
const keyOf = (row) => ({ id: row.key_id, name: row.name, createdAt: row.created_at.toISOString(), lastUsedOn: row.last_used_on });

/** `transaction`, `withRetry`, `refuse` and `Refusal` are the store's own (store.mjs). */
export function assistantCommands({ transaction, withRetry, refuse, Refusal }) {
  const ensure = (client, id) => client.query("INSERT INTO account.accounts (account_id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);

  async function questionsOf(client, id) {
    const used = (await client.query(USED_SQL, [id])).rows[0];
    const level = Math.max(1, used.level);
    const plan = ASSISTANT_PLANS[level] ?? {};
    return { level, plan, used, left: leftOf(plan, used) };
  }
  async function callsOf(client, id) {
    const used = (await client.query(CALLS_SQL, [id])).rows[0];
    const plan = MCP_PLANS[used.level];
    return { level: Math.max(1, used.level), plan, left: leftOf(plan, used) };
  }

  /** `calls` tool calls counted for a verified account, or refused; 0 only asks whether its plan opens the server. */
  const use = (id, calls, keyId = null) =>
    transaction(id, async (client) => {
      const { level, plan, left } = await callsOf(client, id);
      if (!plan) throw new Refusal("LEVEL_REQUIRED", "the plan does not open the MCP server", { minimumLevel: MCP_LEVEL });
      const scope = Object.keys(plan).find((limit) => left[limit] < calls);
      if (scope) throw new Refusal("QUOTA_REACHED", "no call left", { scope, limit: plan[scope] });
      if (calls) {
        await client.query(
          "INSERT INTO account.mcp_usage AS u (account_id, hour, calls) VALUES ($1, date_trunc('hour', now(), 'UTC'), $2) ON CONFLICT (account_id, hour) DO UPDATE SET calls = u.calls + EXCLUDED.calls",
          [id, calls],
        );
        if (keyId) await client.query(`UPDATE account.mcp_keys SET last_used_on = ${TODAY} WHERE key_id = $1 AND last_used_on IS DISTINCT FROM ${TODAY}`, [keyId]);
      }
      return { accountId: id, level, left: Object.fromEntries(Object.entries(left).map(([limit, n]) => [limit, n - calls])) };
    }, { write: true });

  return {
    getAssistant: (id) =>
      transaction(id, async (client) => {
        const { level, plan, left } = await questionsOf(client, id);
        return { level, plan, left };
      }, { write: false }),
    /** One question taken, before the model is called: given back by closeQuestion when nothing was answered. */
    askQuestion: (id) =>
      transaction(id, async (client) => {
        await ensure(client, id);
        const { level, plan, used, left } = await questionsOf(client, id);
        const isTrial = plan.trial !== undefined;
        const scope = Object.keys(plan).find((limit) => left[limit] < 1);
        if (scope) throw new Refusal("QUOTA_REACHED", "no question left", { scope, limit: plan[scope], level, ...(scope !== "trial" && { resetsOn: scope === "day" ? used.tomorrow : used.next_month }) });
        if (isTrial) {
          const all = (await client.query(`SELECT coalesce(sum(trials + refunds), 0)::int AS n FROM account.assistant_usage WHERE day = ${TODAY} AND trials = questions`)).rows[0].n;
          if (all >= TRIALS_PER_DAY) throw new Refusal("QUOTA_REACHED", "the day's trials are all taken", { scope: "trials", level, resetsOn: used.tomorrow });
        }
        await client.query(
          "INSERT INTO account.assistant_usage AS u (account_id, day, questions, trials) VALUES ($1, $2, 1, $3) ON CONFLICT (account_id, day) DO UPDATE SET questions = u.questions + 1, trials = u.trials + EXCLUDED.trials",
          [id, used.today, Number(isTrial)],
        );
        return { level, day: used.today, isTrial, left: Object.fromEntries(Object.entries(left).map(([limit, n]) => [limit, n - 1])) };
      }, { write: true }),
    /** The end of a question: its tokens counted, and it given back when asked, within REFUNDS_PER_DAY if it cost anything. */
    closeQuestion: (id, { day, isTrial, isRefunded, usage }) =>
      transaction(id, async (client) => {
        const row = (await client.query("SELECT questions, refunds FROM account.assistant_usage WHERE account_id = $1 AND day = $2", [id, day])).rows[0];
        if (!row) return { closed: false, refunded: false };
        const isPaidFor = usage.input + usage.cached + usage.output > 0;
        const refunded = isRefunded && row.questions > 0 && !(isPaidFor && row.refunds >= REFUNDS_PER_DAY);
        const back = Number(refunded);
        await client.query(
          `UPDATE account.assistant_usage SET questions = questions - $3, trials = least(greatest(trials - $4, 0), questions - $3), refunds = refunds + $5,
             input_tokens = input_tokens + $6, cached_tokens = cached_tokens + $7, output_tokens = output_tokens + $8
           WHERE account_id = $1 AND day = $2`,
          [id, day, back, isTrial ? back : 0, isPaidFor ? back : 0, usage.input, usage.cached, usage.output],
        );
        return { closed: true, refunded };
      }, { write: true }),
    listMcpKeys: (id) =>
      transaction(id, async (client) => {
        const { level, plan, left } = await callsOf(client, id);
        return { level, plan: plan ?? null, left, max: MCP_KEYS_MAX, keys: (await client.query(KEYS_SQL, [id])).rows.map(keyOf) };
      }, { write: false }),
    createMcpKey: (id, { keyId, secretHash, name }) =>
      transaction(id, async (client) => {
        const { plan } = await callsOf(client, id);
        if (!plan) throw new Refusal("LEVEL_REQUIRED", "the plan does not open the MCP server", { minimumLevel: MCP_LEVEL });
        if ((await client.query("SELECT 1 FROM account.mcp_keys WHERE account_id = $1", [id])).rowCount >= MCP_KEYS_MAX) throw new Refusal("KEYS_LIMIT", "too many keys", { max: MCP_KEYS_MAX });
        const { rows } = await client.query("INSERT INTO account.mcp_keys (key_id, account_id, name, secret_hash) VALUES ($1, $2, $3, $4) RETURNING key_id, name, created_at, last_used_on::text AS last_used_on", [keyId, id, name, secretHash]);
        return keyOf(rows[0]);
      }, { write: true }),
    revokeMcpKey: (id, { keyId }) =>
      transaction(id, async (client) => ({ revoked: (await client.query("DELETE FROM account.mcp_keys WHERE account_id = $1 AND key_id = $2", [id, keyId])).rowCount === 1 }), { write: true }),
    useMcp: (id, { calls }) => use(id, calls),
    async useMcpKey(_, { keyId, secretHash, calls }) {
      const held = await withRetry(async (client) => (await client.query("SELECT account_id, secret_hash FROM account.mcp_keys WHERE key_id = $1", [keyId])).rows[0]);
      if (!held || !timingSafeEqual(Buffer.from(held.secret_hash, "hex"), Buffer.from(secretHash, "hex"))) return refuse("KEY_INVALID", "no such key");
      return use(held.account_id, calls, keyId);
    },
  };
}

/** What the base holds of all this for one account, for its export: never a key's hash. */
export async function assistantExportOf(client, id) {
  const days = (await client.query("SELECT day::text AS day, questions, trials, refunds, input_tokens::float8 AS input, cached_tokens::float8 AS cached, output_tokens::float8 AS output FROM account.assistant_usage WHERE account_id = $1 ORDER BY day", [id])).rows;
  const hours = (await client.query("SELECT hour, calls FROM account.mcp_usage WHERE account_id = $1 ORDER BY hour", [id])).rows;
  const keys = (await client.query(KEYS_SQL, [id])).rows;
  return {
    assistant: { days: days.map((d) => ({ day: d.day, questions: d.questions, trials: d.trials, refunds: d.refunds, tokens: { input: d.input, cached: d.cached, output: d.output } })) },
    mcp: { keys: keys.map(keyOf), hours: hours.map((h) => ({ hour: h.hour.toISOString(), calls: h.calls })) },
  };
}
