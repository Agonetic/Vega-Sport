# Failure modes: statements that cost far more than their answer

Written with the code (26 December 2026). Tests: `backend/api/test/read-10x.test.mjs` (QR items).

- **QR1. A match's grades** (`/api/rankings/match`). `api.internal_id` was called for each grade, on an id `api.public_id` had just made: 1,380 of the
  2,300 blocks read. The season was not known to the planner, which planned the partitions of every season. The match is now read first, its
  season is a value of the second statement, and grades and appearances meet on the public id. What could go wrong:
  - A grade on a player merged into another since: `api.internal_id` is still asked for the grades the public id does not place.
  - A match without grades, or unknown: 404 as before, after one statement or two.
  - The statistics of a table missing, or of nine: the same blocks, 10 to 20 ms.
- **QR2. A performance** (`/api/read/performance`). Its match was joined to `api.fixtures`, a view of eighteen relations: past the eight PostgreSQL
  orders at a time, it built the season's 27,000 matches, their ids and their crests, and kept one. The match is asked for by its id. What could
  go wrong: no appearance (404 as before), an appearance of another season or competition (404), a player named on the sheet who did not play, a publication
  that changed. 393 performances of three bases give the same bytes.
