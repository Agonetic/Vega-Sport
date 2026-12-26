# Failure modes: the player list reads more than its page

Written with the code (26 December 2026). Tests: `backend/api/test/directory-search-season.test.mjs` (PL items).

The list has one stored row per player and competition (`agg.player_list_editions`). Summing a season of them is the small part of a read. What
cost more was done for every player and used for twenty: his score looked up on its own, his grade, his numbers rounded to be compared, the text he is
searched by. No table was added: a ready row per player would save the sum alone.

- **PL1. The score, over every competition.** One lookup per player without a level: 76,000 pages read again. Both tables have one row per player and
  season, so plain joins give the same score. In chosen leagues the lookups stay: there are few of them. A `MATERIALIZED` list of the season's scores was
  tried and dropped: the planner took it for one row and read it once per player.
- **PL2. The grade.** Another table: read for the page's players when nothing sorts or filters by it. The weighted sum is taken in the order of the
  competitions, so that its last digit is the same.
- **PL3. The order.** Rounded to twelve decimals before it is compared, so that equal players go by name. Only the players who reach the page's last
  number, less a margin wider than any rounding, are rounded. What could go wrong: fewer players than the page asks (no last number: everybody is
  kept), players without the number (after the others, kept when the page reaches them), ties across the page's end, a descending or ascending order.
- **PL4. The minutes asked.** Compared as whole numbers when the request is whole; as before when it is not (45.5).
- **PL5. One word in four leagues or more** (the directory opens on eleven). The players who have it are found first, as over every competition since
  25 December. Several words, one or two letters, a club or fewer leagues: as before. Several words were tried: with nothing known of the tables, « club large
  31012 » had a step of 856,000 rows for 6,000 players. A word that nearly every player has costs up to twice as much as before.
  A position asked: as before too. Positions are worked out for whole leagues at once; with a score, the planner did it again for each player found
  (« liga », eleven leagues, a position, by score: 0.13 s became 6.5 s, and some reads passed the limit).
