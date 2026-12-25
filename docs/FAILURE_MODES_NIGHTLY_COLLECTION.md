# A night that writes only what changes, and a provider that does not answer (25 Dec 2026)

Written before the tests.

## 1. What was measured

- **PannaData** rebuilds its consolidated files every day. The sync skips a file whose bytes are the same, but one new match
  changes them all: the matches of the last 60 days were then deleted, inserted and published again, equal or not. On a
  synthetic base of 400 recent matches, a night with nothing new wrote 355 MB of WAL, moved 1,370,150 rows, published 400
  matches and 1,320 players, and queued 60 teams for a calculation.
- Every row read was turned into Python objects before its match was looked at: production reads 9.7 million rows a night to
  keep those of 60 days (871 s).
- A figure corrected by Opta did not move `core.player_match_stats.updated_at`, which the grades at the final whistle
  (`arrival_grades.DUE`) and the probable line-ups read.
- **External sources**: eight adapters read their provider inside the transaction that writes. The base ends a session idle
  in a transaction for 60 s; a page can take 4 x 30 s, the Node reader of the cups 120 s. One slow provider ended the
  connection, and the rest of the daily pass with it.
- **Transfermarkt**: every hour the queue of squads proposed again each squad it already holds (production: 947,611 blocks,
  2.7 s, for almost no row).

## 2. The rule

1. A loader compares each match with what the base holds, every column but `updated_at`, and writes it only when it differs.
2. What is written is published in the same transaction, whatever the table: the match, its edition, the home page, its
   players, and its two teams for a calculation. What is not written is not published.
3. A provider is read with no transaction open, once a page and a run.

## 3. Failure modes and expected outcomes

The files:

- **N1 The same matches in a new file**: no row moves, nothing is published, nothing is queued.
- **N2 One match moves in one file**: it alone is written and published. The others keep their rows.
- **N3 An event, a shot or an action leaves a match**: the match ends with the rows of the file and is published.
- **N4 A player leaves a line-up**: as before, his row stays unless a rule of the loader removes it; that removal is published.
- **N5 A match leaves the file**: kept as it is, as before.
- **N6 The same row twice in a file**: the last one counts, as before; the match is not published again the next night.
- **N7 Nothing against zero**: `NULL` and 0 are two values; a change from one to the other is written and published.
- **N8 A figure with more digits than its column**: compared as the base stores it, so not written again every night.
- **N9 A key of the file now names another player or club of ours** (a merge, a correction): the same file writes the match again.
- **N10 What the base knows and the file does not** (halves, own goals, extra time): computed before the comparison; a second
  night finds them equal.
- **N11 The task stops in the middle**: rows and publication are committed together, batch by batch. The next pass writes
  what is missing and does not publish the rest again.
- **N12 A match cut between two batches of actions**: whatever moves, the base ends with the rows of the file.
- **N13 What a loader corrects beside its own table** (the eleven starters, the minutes of a line-up, a stale row, the
  coverage of a family): published when it moves, not otherwise.
- **N14 The live worker holds the same match**: the batch waits; after a deadlock the batch (or its whole file) is played
  again, without a double.
- **N15 The filter before the conversion**: keeps the same rows in the same order, plain or dictionary column, empty key included.
- **N16 Two keys of one match in a file of actions** (a former key replayed): the match is replaced whole, as before, never
  completed by halves.
- **N17 A match older than 60 days gains a file**: published, so the files read after it that night take it again, as they
  already did after its shots. Before, its expected goals stayed empty when its figures came last.
- **N18 A half told by the order of the shots file** (PN-182, a match without raw actions): the loader gives it before it
  compares, by the same rule. It was lost, then found again, and the match published twice a night.
- **N19 The calculator works on the same edition**: it clears its rows of `ops.dirty_scopes`, then takes
  `ops.resource_versions`, the order of every writer. A transaction of a loader publishes once, at its end, in that order: the
  matches whose score extra time or an own goal moved go with the others. Published apart, before the others were queued, they
  and the calculator blocked each other, and its transaction was rolled back.

The readers that lived on the nightly refresh:

- **R1 The calculations of a team** (`ops.dirty_scopes`): queued by a change of any file, once the change is there. Before,
  only the shots queued them, before the figures and the actions of the same night were written.
- **R2 The grades at the final whistle and the probable line-ups**: `updated_at` moves with the figure.
- **R3 The caches of the API**: the version of the edition moves with a match, whichever file brought the change.

The providers:

- **P1 A page takes longer than the base allows in a transaction**: no transaction is open; the scope succeeds, the next ones run.
- **P2 One page asked several times in a run**: read once.
- **P3 A run started again**: its writes were rolled back; each row and each version is written once.
- **P4 An adapter that asks for page after page**: stopped after 20 fresh starts, its error is visible, the next scopes run.
- **P5 A page fails**: its error reaches the adapter as before, which decides; the page is not asked again in the run.
- **P6 A provider answers nothing at all**: after 3 scopes in a row without an answer, its other scopes wait for the next
  pass (`PROVIDER_SILENT`), so it cannot hold the rankings and the models for hours.
- **P7 One league of Open Matchday cannot be read**: the others are written.
- **P8 An adapter that reads with its own client** (Wikidata and Wikipedia, the Node reader of the cups, Open Matchday): it
  reads everything first, in `prepare`, with no transaction open.
- **P9 The daily task started again and again**: `daily_work_due` starts it for whatever is due, every 5 minutes. A scope that
  was not asked waits an hour, like one that failed.
- **P10 Scopes that never answer**: the scope asked longest ago comes first, whatever was silent since: nobody loses his turn.
  `last_attempt_at` keeps the last time a scope was really asked.
- **P11 Another process read the scope meanwhile**: its status stands.
- **P12 The host of Open Matchday stops answering in the middle** (3 competitions in a row): what was read is written, the
  scope is an error (`PARTLY_READ`), due again an hour later.
- **P13 The same competitions of Open Matchday never answer**: the next pass starts after the folder where the last one stopped
  (`ops.source_runs.detail`): the others are all read, in two or three passes.

The squads queue:

- **S1** The new statement adds exactly the rows the former one added, whatever is queued already (compared both ways).
- **S2** A second pass adds nothing.

Not covered, as before this change:

- The expected goals still date again every night the rows of `core.player_match_stats` they are written to (12,000 rows on the
  synthetic base), equal or not. They publish nothing for it.
- A team given more than eleven starters by one file and corrected by the next is written twice, and published, every night.
- A player with 0 minutes in the line-ups and some in the figures: written 0, then his minutes, and the match published twice
  every night. To keep the minutes, the line-ups would have to know whether the figures read after them still give them.
- A shot of the 45th to 57th minute that the raw file of its match does not have: the order of the shots file gives its half,
  the raw file read after it takes it away, and the match is published twice every night. It ends without a half, as before.

## 4. Tests

`backend/tests/test_panna_unchanged_files_e2e.py` (N, R; `VEGA_V2_PANNADATA_E2E_DSN`), `backend/tests/test_sources.py` (P;
`VEGA_V2_SOURCES_TEST_DSN`), `backend/tests/test_transfermarkt.py` (S; same base).

## 5. After the deployment

- The first night compares every recent match and writes few of them. In the log of the sync, `rows_written` falls from every
  recent row to what changed: expected, not a failure.
- A provider that answers slowly shows in `ops.source_runs` (`TRANSPORT_ERROR`, `BRIDGE_TIMEOUT`), no longer as a lost connection.
- `PROVIDER_SILENT` and `PARTLY_READ` say that a provider stopped answering: nothing to do if they are gone the next night.
- `TOO_MANY_PAGES` means an adapter reads pages while it writes: it needs a `prepare`.
