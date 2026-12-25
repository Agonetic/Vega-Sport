# Status of the sources (24 December 2026, `claude/source-status`)

- Goal: the site shows when each source was last read, so that nobody asks whether the odds are fresh.
- Decision: the worker writes `status.json` at the end of each round, with the seconds each read took. A source never read has `last: null`.
- Done: the JSON page (`backend/vega/status.py`), the seconds kept with each try (`store.py`). Left: the card on the site (`SourceStatus.jsx`) and its texts.
- Checks: backend suite, 32 tests.

# A failed read is tried again (22 December 2026, `claude/source-retry`)

- Goal: a source that did not answer is not lost until the next turn.
- Decision: two hours between two tries, whatever the source.
- Checks: backend suite, 30 tests.

# Search by full name (22 December 2026, `claude/full-name-search`)

- Goal: « Kylian Mbappé Lottin » finds the player.
- Decision: names are compared without accents (`services/fold.js`).
