"""What the worker remembers from one round to the next: one SQLite file on its disk. Times are UTC."""
import sqlite3
from datetime import datetime, timedelta

SCHEMA = """
CREATE TABLE IF NOT EXISTS tries (
  source TEXT NOT NULL,
  at TEXT NOT NULL,
  lines INTEGER,
  PRIMARY KEY (source, at)
);
"""


def open_base(path):
    con = sqlite3.connect(path)
    con.executescript(SCHEMA)
    return con


def save_try(con, source, lines, at):
    """`lines` is None when the source did not answer. The same try sent twice is kept once."""
    con.execute("INSERT OR IGNORE INTO tries (source, at, lines) VALUES (?, ?, ?)", (source, at.isoformat(timespec="seconds"), lines))
    con.commit()


def last_tries(con):
    """The last try of each source: (source, lines, time)."""
    return con.execute("SELECT source, lines, max(at) FROM tries GROUP BY source ORDER BY source").fetchall()


def forget(con, now, days=30):
    con.execute("DELETE FROM tries WHERE at < ?", ((now - timedelta(days=days)).isoformat(timespec="seconds"),))
    con.commit()


def when(text):
    return datetime.fromisoformat(text)
