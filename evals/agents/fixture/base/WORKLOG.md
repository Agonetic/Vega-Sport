# Transfer fees on the player page (23 December 2026, `claude/player-fees`)

- Goal: show the last known fee beside the contract end.
- Decision: a missing fee is written « n.c. », never 0.
- Checks: site suite, `tests/player-fees.test.mjs`.

# Search by full name (22 December 2026, `claude/full-name-search`)

- Goal: « Kylian Mbappé Lottin » finds the player.
- Decision: names are compared without accents (`services/fold.js`).
