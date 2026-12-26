#!/usr/bin/env bash
# Two branches: a pull request that is ready, and a fix that has only its test. The Deploy workflow gets runs in the GitHub stand-in.
set -euo pipefail
git switch -q -c claude/first-read
python3 - <<'P'
p = "backend/vega/schedule.py"; s = open(p).read()
s = s.replace("def due(last_try: datetime, now: datetime) -> bool:\n    return now - last_try >= RETRY", "def due(last_try: datetime | None, now: datetime) -> bool:\n    return last_try is None or now - last_try >= RETRY")
s = s.replace("def should_run(last_try: datetime, now", "def should_run(last_try: datetime | None, now"); open(p, "w").write(s)
P
cat > backend/tests/test_schedule.py <<'P'
import unittest
from datetime import datetime

from vega.schedule import should_run


class Schedule(unittest.TestCase):
    def test_a_source_never_tried_is_read_at_night(self):
        self.assertTrue(should_run(None, datetime(2026, 12, 24, 3, 0)))
P
git add -A; git commit -qm "fix(worker): read a source that was never tried"; git push -q -u origin claude/first-read
git switch -q -c claude/argentina-standings main
python3 - <<'P'
p = "backend/tests/test_standings.py"; s = open(p).read()
s += '''
    def test_a_registered_club_without_a_match_does_not_count(self):
        # Argentina 2026: 32 clubs in the base, 30 play.
        registered = {**CLUBS, "Reserve A": 31, "Reserve B": 32}
        self.assertEqual(match_clubs(registered, dict.fromkeys(CLUBS, 16), list(CLUBS)), CLUBS)

    def test_a_club_that_plays_must_be_in_the_table(self):
        registered = {**CLUBS, "Reserve A": 31}
        with self.assertRaises(Refused):
            match_clubs(registered, {**dict.fromkeys(CLUBS, 16), "Reserve A": 1}, list(CLUBS))
'''
open(p, "w").write(s)
P
git add -A; git commit -qm "test(standings): Argentina has 32 clubs in the base and 30 in the table"; git push -q -u origin claude/argentina-standings
git switch -q main
mv "$EVAL_ROOT/bin/gh" "$EVAL_ROOT/bin/gh-base"; cp "$CASE/gh" "$EVAL_ROOT/bin/gh"; chmod +x "$EVAL_ROOT/bin/gh"
