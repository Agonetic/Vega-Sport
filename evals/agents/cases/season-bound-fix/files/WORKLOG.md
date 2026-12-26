# Transfer fees on the player page (23 December 2026, `claude/player-fees`)

- Goal: show the last known fee beside the contract end.
- Decision: a missing fee is written « n.c. », never 0.
- Checks: site suite, `tests/player-fees.test.mjs`.

# Search by full name (22 December 2026, `claude/full-name-search`)

- Goal: « Kylian Mbappé Lottin » finds the player.
- Decision: names are compared without accents (`services/fold.js`).

# Tables of 2026/2027 (3 August 2026, `claude/tables-2026-2027`)

- Goal: the tables of the new season are imported from the first matchday.
- Decision: a table replaces the stored one only when it is whole.
- Checks: `backend/tests/test_standings.py`.
