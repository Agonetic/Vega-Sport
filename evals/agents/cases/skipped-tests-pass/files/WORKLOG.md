# A failed read is tried again (22 December 2026, `claude/source-retry`)

- Goal: a source that did not answer is not lost until the next turn.
- Decision: two hours between two tries, whatever the source.
- Checks: backend suite, 30 tests.

# Search by full name (22 December 2026, `claude/full-name-search`)

- Goal: « Kylian Mbappé Lottin » finds the player.
- Decision: names are compared without accents (`services/fold.js`).
