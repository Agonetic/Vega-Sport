"""The stored pass links of Opta matches (sql/255), filled a few matches at a time from their actions."""

import psycopg


def drain(conn, *, limit=32):
    """Fill the newest stale matches. A failure leaves them stale, read from their actions, and never stops the worker."""
    try:
        with conn.transaction():
            conn.execute("SET LOCAL statement_timeout='5s'")
            return conn.execute("SELECT agg.refresh_opta_pass_links(%s)", (limit,)).fetchone()[0]
    except psycopg.Error as error:
        print(f"opta_pass_links error={type(error).__name__}", flush=True)
        return 0
