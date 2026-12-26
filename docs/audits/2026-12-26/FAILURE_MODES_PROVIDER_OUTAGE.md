# Failure modes: the provider does not answer as matches end

Written with the code (26 December 2026). Tests: `backend/tests/test_worker.py`; the letters are in their names or first lines.

A job had five tries, whatever the error: at once, then after 30 s, 1, 2 and 4 minutes, seven minutes and a half in all. After the
last one a summary's match was no longer followed (`planner.stop_watch`), and a failed job is tried again a day later. The day's
calendar, which could have shown the result, is read once a UTC day. So a provider silent for eight minutes as four matches ended left
the four without a result, a table, statistics or grades ten hours later (simulated match day, the real worker).

Only three errors say nothing of the match that was asked for (`worker.OUTAGE`): a server error (5xx), no answer (network, timeout)
and "too many requests" (429). The day's quota used up and a suspended subscription already pause the whole queue without counting a try.

## A. The outage

- **A1.** Matches whose last whistle blows during an outage of 3 minutes to 3 hours: followed throughout, and their result read ten
  minutes at most after the provider answers again.
- **A2.** The same with a 503, a timeout or a 429.
- **A3.** The result read, its twelve details are asked for as at any whistle.
- **A4.** The result is in and the outage meets the details: none of the twelve is lost. Their wait keeps doubling, to an hour: a kind
  of data refused for every match of an evening must not take the queue from the others.
- **A5.** The outage meets the reading of the day's calendar: read when the provider answers, not the next day. The same wait.
- **A6.** The wait is in the queue, not in the process: a worker that starts again goes on from there.
- **A7.** The provider comes back with one more thing wrong (a page instead of an answer, a deadlock in the base): the outage had
  already taken the job's five tries, so this one alone ended the watch. It waits like the others, as long as the outage's.
- **A8.** The provider hangs for some matches alone (no answer in thirty seconds, four times a try): each try keeps every other job
  waiting two minutes, and twelve such matches, asked every ten minutes, took the whole queue: no other match had its details. Past the
  fifth try, one request of ten seconds. The first five are as before, and as slow.

## B. What does not change

- **B1.** A match refused for ever with a 5xx: 45 tries in a day, further and further apart (60 requests, the client's own retries
  counted), then its watch stops and the job shows as failed, as before.
- **B2.** A failed job is tried again a day later, as before. The match then has more than two days since its kick-off
  (`worker.OUTAGE_FOR`): five tries a day, as before. An old match found missing (`planner._missed`) never has more.
- **B3.** A real refusal (404, a match under another key) stops the watch at the first answer; an answer that cannot be read
  (`INVALID_JSON`, `INVALID_ENVELOPE`, `PROVIDER_ERROR`) or a database conflict after five tries, unless an outage took them
  (A7).
- **B4.** The line-ups of a match to come keep their five tries: the plan asks for them again 90 to 10 minutes before the kick-off and
  at the kick-off, and only takes a job that was given up. The backfill, the leagues and the profiles keep theirs too.

## Not covered

- An outage longer than a day.
- A match that already lost its watch before this change: its failed summary is tried again a day after.
