# A finished match nobody collected (the user, 23 Dec 2026, « Rattraper les matchs terminés jamais collectés »)

Written before the tests.

## 1. What was measured (public API, 23 Dec 2026)

69 competition seasons read (2026/2027 and 2026), 11,947 finished matches. 86 PitchAPI matches have neither a round nor
expected goals, so their own page (`/matches/{id}`) was never read:

| League | Matches | Dates | Line-ups, events, players |
|---|---:|---|---|
| Premier League, Russia (`l_2Mh0jT`) | 23 | 24 Jul – 9 Aug 2026 | none |
| 2. Bundesliga (`l_3hvsne`) | 9 | 7 – 9 Aug 2026, the whole first round | none |
| Ligue 2 (`l_0275VP`) | 9 | 8 Aug 2026, the whole first round | none |
| Eliteserien (`l_0uqFK8`) | 40 | 11 Jul – 9 Aug 2026 | from another source |
| Besta deild (`l_1TTHxD`), Serie B (`l_3qUkB8`) | 3 + 2 | | from another source |

## 2. Why

1. A match enters the base by the calendar of its day (J-1 to J+7) or by its league's season calendar. The first gives it a
   watch, which collects it. The second only does so inside the same window (`worker._save_group`: « history is the
   backfill's job »). A match the source adds late, already finished, enters without a watch.
2. That is what happened: on 19 Nov 2026 Bochum – Hertha (7 Aug, `m_28eLDY`) was not in the base
   (`docs/audits/2026-11-19/preuves/calendriers/EVIDENCE.md`); it is there today, finished, without details.
3. The backfill that should have taken them has been off since 29 Nov 2026 (`BackfillDesiredCount` 0; last line of its log
   on 29 Nov, 01:25 UTC, `jobs=0`). The live planner asks again for a match *not started* past its kick-off (`_overdue`),
   never for a *finished* one.

Not verified: the rows of `ops.family_state` and `ops.fetch_jobs` of these matches in production (no read was run there).
If the source had refused some of them (`RESOURCE_NOT_FOUND`), the failed job would block them for good: the rule below
covers that case too.

## 3. The rule (`planner._missed`)

A finished match of a PitchAPI edition, kicked off between 2 and 365 days ago, that no watch follows and whose summary was
never read, gets one summary job in the live lane. Its answer opens the usual path (`after_summary`): the detail families,
then the correction a day later.

- It never delays the matches of the day: lowest priority of the score lane, 5 matches a round at most, none while 50
  detail jobs are due, 100 matches a day at most (about 1,400 requests).
- A refused match is asked again a week later, until it is 365 days old.

## 4. Failure modes and expected outcomes

- **M1 A season calendar brings a finished match of four months ago**: collected, all its families, and a watch `final`. Before: nothing, ever.
- **M2 A match already read** (summary `ok`), by the live lane or by the backfill: never asked again.
- **M3 A match followed by a watch** (scheduled, waiting, final, corrected): left to its watch. A stopped watch does not protect it.
- **M4 The source answers 404**: the job fails and stays visible; asked again after a week, not before, and not after 365 days.
- **M5 Hundreds of matches at once**: 5 a round, 100 a day; the most recent first; the rest the next days.
- **M6 A match evening**: nothing is added while 50 detail jobs are due.
- **M7 A match of the last two days**: left to the calendar of its day.
- **M8 An archive, a cup from another source, a match without a PitchAPI key**: never asked (the request has no address).
- **M9 The backfill already has a job for it**: not asked twice.
- **M10 The answer says the match is not finished** (postponed, new date): the watch of its new status, as for any summary.
- **M11 The rule runs often** (every minute, then every 15 minutes since 25 Dec 2026): with nothing to do, the query stays under 100 ms on a year of matches (25,000).
- **M12 Two rounds in a row**: the same match is queued once.

## 5. Tests (written before the code)

`backend/tests/test_missed_matches.py` (`VEGA_V2_WORKER_TEST_DSN`), the worker, its planner and its base for real, the
source played by `test_worker.FakeApi`: M1 to M12. Before the code: M1, M4, M5 and M12 red (nothing is queued).

## 6. After the deployment

No separate catch-up: the rule takes the 86 matches by itself, most recent first, in about 1,200 requests (13 a match, one
correction a day later). `/api/matches/{id}/lineups` then answers 200 for the 41 that have none today.
