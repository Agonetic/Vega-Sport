/**
 * Database access of the read API: the "lecture" role reads the api schema only
 * (its views read the rest with their owner's rights). Every statement runs in a
 * read-only transaction with a timeout.
 */
import pg from "pg";

const DATE_OID = 1082;
const TIMESTAMPTZ_OID = 1184;
// A calendar date stays the text PostgreSQL sends: parsed as a Date it would be local
// midnight, one day off once serialised in UTC from a server east of Greenwich.
export const types = {
  getTypeParser: (oid, format) => (oid === DATE_OID ? (value) => value : pg.types.getTypeParser(oid, format)),
};

/** A timestamp read inside JSON as its text (`column::text`: the text the column would
 * have sent), parsed as the reader parses a timestamp column: the same Date, to the
 * millisecond, the session's offset applied. JSON's own rendering has six digits and the
 * offset (GH141). */
export const timestamp = (text) => (text == null ? null : types.getTypeParser(TIMESTAMPTZ_OID, "text")(text));
/** A real or double read inside JSON: a finite one is the shortest text PostgreSQL writes,
 * the number the reader parses from that same text; NaN and ±Infinity come as strings
 * (JSON has no such numbers) and are made the numbers the reader gives (GH141). */
export const float = (value) => (typeof value === "string" ? Number(value) : value);

/** `role`: a group role to read as (vega_read in production, see 017_roles.sql). */
/** `Pool`: the pool's class (tests give their own). */
/** `idleSessionMs`: the base closes a session of this reader left idle that long (none by
 * default). The function gives it: a copy of the function that sleeps is frozen, the
 * pool's own idle limit does not run, and the connection it kept counted against the
 * login for as long as the copy lived (20 November 2026: the login ran out, 53300). */
export function createReader(connectionString, { max = 4, timeoutMs = 8000, role = null, ca = null, idleSessionMs = null, Pool = pg.Pool } = {}) {
  if (role !== null && !/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw new Error("invalid role");
  if (idleSessionMs !== null && !(Number.isInteger(idleSessionMs) && idleSessionMs > 0)) throw new Error("invalid idle session limit");
  const pool = new Pool({
    connectionString,
    max,
    types,
    // A connection is kept six minutes in the pool (strictly above api-index.mjs's 5 min
    // idleSessionMs, GH #140, so PostgreSQL always reclaims frozen Lambda sessions first;
    // pg defaults to 10 s which caused 30–75 ms reconnects after short pauses).
    idleTimeoutMillis: 360_000,
    keepAlive: true,
    // The statements of one checkout are sent together, without waiting for each answer (`transaction`, below).
    pipeline: true,
    // RDS: TLS verified against the bundled regional CA, never disabled.
    ...(ca && { ssl: { ca, rejectUnauthorized: true } }),
    // jit=off: the reads' plans are costly enough to trigger JIT, whose compile time was
    // half of a league's player list (measured: 650 ms of 1.37 s) and saves nothing here.
    // No parallel query: the reads touch a few hundred rows, and on the 2-vCPU instance
    // starting the workers cost more than the work (measured on the home: a Gather's first
    // row after 14 s for 0.8 s of work).
    options: `-c default_transaction_read_only=on -c statement_timeout=${timeoutMs} -c jit=off -c max_parallel_workers_per_gather=0 -c search_path=api${idleSessionMs ? ` -c idle_session_timeout=${idleSessionMs}` : ""}${role ? ` -c role=${role}` : ""}`,
  });
  // An idle connection the base or the network closed: the pool drops it. Unheard, the
  // event would end the process.
  pool.on("error", () => {});
  // The connections opened (GH140, docs/audits/2026-12-01/wave2-api-failure-modes.md FM-9):
  // pg-pool says "connect" for a client it has just opened, then gives that client to the
  // checkout that asked for one, in the same call. The client carries a mark until that
  // checkout takes it and tells its own statement (`opened`); a client given back before
  // any checkout took it loses it. Never the async context here: a queued request's
  // connection is opened inside another request's callback.
  const opening = new WeakMap();
  let openings = 0;
  pool.on("connect", (client) => opening.set(client, openings++ === 0));
  pool.on("release", (_error, client) => opening.delete(client));
  const taken = (client, opened) => {
    if (!opening.has(client)) return;
    const first = opening.get(client);
    opening.delete(client);
    try {
      opened?.(first);
    } catch {
      /* a count that fails takes no statement with it */
    }
  };
  // A statement that found its connection closed is sent once more, on another one: the
  // reads change nothing, so asking again is safe. A statement the base refused is not;
  // one sent on a session the base had closed for being idle (57P05) never ran.
  const lost = (error) =>
    error.code === "57P05" ||
    (!error.severity && (["ECONNRESET", "EPIPE", "ETIMEDOUT"].includes(error.code) || /Connection terminated|connection.*(closed|ended)/i.test(error.message || "")));
  // A statement as pg-pool's own pool.query sends it (pg-pool 3.14, index.js): a connection
  // taken for it alone and given back after it; dropped when the statement failed, whatever
  // the failure, or when the connection reported an error while it ran.
  const ordinary = (sql, values, opened) =>
    new Promise((resolve, reject) =>
      pool.connect((error, client) => {
        if (error) return reject(error);
        taken(client, opened);
        let released = false;
        const done = (failure, result) => {
          if (released) return;
          released = true;
          client.removeListener("error", done);
          client.release(failure || undefined);
          if (failure) reject(failure);
          else resolve(result.rows);
        };
        client.on("error", done);
        try {
          client.query(sql, values, done);
        } catch (failure) {
          done(failure);
        }
      }),
    );
  // A statement with planner settings of its own (PLANNER_SETTINGS): they are set for
  // its transaction alone, on one connection, and gone when it ends. pg-pool hears a
  // client's errors only while it is idle in the pool: an error the connection reports while
  // held is kept here (unheard, it ended the process), the statement fails as the
  // connection's queries do, and the connection is dropped.
  const planned = (sql, values, settings, opened) =>
    new Promise((resolve, reject) =>
      pool.connect((error, client) => {
        if (error) return reject(error);
        taken(client, opened);
        let reported = null;
        const heard = (failure) => {
          reported ??= failure;
        };
        client.on("error", heard);
        resolve(
          transaction(client, sql, values, settings).then(({ failure, ended, rows }) => {
            client.removeListener("error", heard);
            // Given back once its transaction has ended, dropped otherwise: the next request would run inside a failed one, and be
            // refused for it (25P02).
            client.release(reported ?? (ended ? undefined : failure));
            if (failure) throw failure;
            return rows;
          }),
        );
      }),
    );
  // One round trip for the whole transaction (`pipeline`, above), as for a statement alone: asked one after the other,
  // its settings would cost three more. Each is answered on its own: after one the base refuses, the statement does not
  // run and the COMMIT already sent rolls back. The first failure is the cause of those behind it.
  // Whether the transaction has `ended` is for the COMMIT's own answer to say: not when it is lost with the connection, nor
  // when a cancel lands on it.
  const transaction = async (client, sql, values, settings) => {
    const texts = ["BEGIN", ...settings.map((name) => `SET LOCAL ${PLANNER_SETTINGS[name]}`)];
    const answers = await Promise.allSettled([...texts.map((text) => client.query(text)), client.query(sql, values), client.query("COMMIT")]);
    return {
      failure: answers.find(({ status }) => status === "rejected")?.reason,
      ended: answers.at(-1).status === "fulfilled",
      rows: answers.at(-2).value?.rows,
    };
  };
  return {
    /** `plan`: names of PLANNER_SETTINGS the statement is planned with. `opened(first)`:
     * told of each connection a checkout for the statement opened, `first` for the pool's
     * first one (GH140; the retry's checkout included). */
    read: async (sql, values = [], { plan = [], opened = null } = {}) => {
      if (plan.some((name) => !Object.hasOwn(PLANNER_SETTINGS, name))) throw new Error("unknown planner setting");
      const run = plan.length ? () => planned(sql, values, plan, opened) : () => ordinary(sql, values, opened);
      try {
        return await run();
      } catch (error) {
        if (!lost(error)) throw error;
        return run();
      }
    },
    end: () => pool.end(),
  };
}

/**
 * What a statement may ask of the planner and of its transaction, by name.
 *
 * hashJoins: no nested loop. The players list read on the appearances joins small
 * tables it has just computed, which the planner expects to hold one row: it compared
 * them row by row (55 million comparisons for one league's home matches, 12.6 s on
 * 11 November 2026; over 120 s for the ten leagues of the European scope, so the list
 * answered 503 at the 8 s limit). Without nested loops: 1.5 s and 2.4 s at most, the
 * same players and totals (the decimal sums are added in another order: they differ
 * at their last digit).
 *
 * searchTimeout: 3 s instead of the session's 8 (createReader, timeoutMs), for the
 * statement's own transaction. A search by text (`q` on /api/fixtures) reads every
 * fixture of its scope through a LIKE no index serves: a stranger sending new words each
 * time holds a connection 3 s at most, not 8 (security review of 23 November 2026).
 * Lower only: backend/AGENTS.md A3 forbids raising the read API's timeout.
 *
 * groupedReads: a page read alone is priced four times one read in a row, PostgreSQL's
 * default. Production's 1.1 (infra/aws/database.yaml) suits the pages of a few rows; over
 * every competition the planner then walked a whole season through an index, 5,000 pages
 * from the disk one after the other. A bitmap reads the same pages in groups, asked for
 * ahead: with nothing in memory, on a disk of 1.3 ms a read, the players by goals took
 * 3.0 s instead of 10.0 on 25 December 2026, the players in form 2.8 instead of 18.4
 * (docs/audits/2026-12-25/FAILURE_MODES_COLD_READS.md, F).
 *
 * bitmapReads: no walk through an index, one page after the other. The big clubs' summary
 * reads the rows of 1,600 matches in each of its tables, and the planner expects those of ten:
 * a walk looked cheaper, even at groupedReads' price. With nothing in memory, on a disk of
 * 0.6 ms a read, 1.0 s instead of 1.9 (docs/audits/2026-12-25/FAILURE_MODES_EUROPE_SUMMARY.md).
 *
 * sortMemory: 16 MB for a sort, not 4: grouped rows come unsorted, and sorting a season's
 * would otherwise write temporary files.
 *
 * writtenJoins: the joins are made in the order the statement and its views write them. The planner otherwise compares
 * the orders of up to eight tables at a time, again at each request: for a page of the calendar, 20 to 60 ms spent
 * choosing how to make lookups by key that took 6 (25 December 2026). Only where the written order is the good one, the
 * matches first and then what each of them names: the home's statement took ten times longer that way.
 *
 * noKeptLists: no list kept in memory and compared whole with each row. In a written order the planner cannot move a table
 * it takes for one row (its statistics missing): with the key table's gone, every match was compared with 90,000 keys, 5.3 s
 * for a league's season (26 December 2026). It joins them by hash or by key instead: 0.05 s. The same plans otherwise.
 */
export const PLANNER_SETTINGS = {
  hashJoins: "enable_nestloop = off",
  searchTimeout: "statement_timeout = 3000",
  groupedReads: "random_page_cost = 4",
  bitmapReads: "enable_indexscan = off",
  sortMemory: "work_mem = '16MB'",
  writtenJoins: "join_collapse_limit = 1",
  noKeptLists: "enable_material = off",
};
