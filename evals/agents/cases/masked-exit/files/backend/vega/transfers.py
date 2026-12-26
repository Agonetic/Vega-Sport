"""The last known fee of each move."""

SAVE_TRANSFER = """
INSERT INTO core.transfers (player_id, day, fee)
VALUES (%(player_id)s, %(day)s, %(fee)s)
ON CONFLICT (player_id, day) DO UPDATE SET fee = excluded.fee
WHERE (transfers.fee) IS DISTINCT FROM (excluded.fee)
"""


def save_transfers(conn, rows):
    """Number of rows that really changed."""
    return sum(conn.execute(SAVE_TRANSFER, row).rowcount for row in rows)
