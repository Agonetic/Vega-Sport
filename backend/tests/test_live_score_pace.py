"""V2_LIVE_SPARE_SHARE: how often the live ingestor reads the matches in play that nobody has opened (PL-84).

At 0, the default, every 35 or 75 s. Above, as often as a share of the per-minute limit allows, and never at the
expense of an opened match, of the provider's quota, or after a refusal.
"""

from datetime import datetime, timedelta, timezone
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import unittest
from unittest.mock import patch

from vega.live import pitchapi_adapter as adapter_mod
from vega.live.model import Fixture
from vega.live.pitchapi_adapter import PitchApiLiveAdapter
from vega.live.store import DynamoStore, MemoryStore
from vega.pitchapi import PitchClient

REPO = Path(__file__).resolve().parents[2]
SATURDAY = datetime(2026, 12, 26, 15, 30, tzinfo=timezone.utc)
KICKOFF = "2026-12-26T15:00:00Z"
DAY_ROW = "quota#utc#2026-12-26"


def in_play(key, *, major=False, opened=None):
    """A match at the 25th minute, read just now."""
    state = {
        "match": key, "match_id": abs(hash(key)) % 10**6, "provider": "pitchapi", "provider_match": key,
        "home_name": "Home", "away_name": "Away", "home_team": "t_home01", "away_team": "t_away01",
        "kickoff_at": KICKOFF, "status": "in_play", "core_status": "in_play", "period": "first_half", "minute": 25,
        "home_score": 0, "away_score": 0, "revision": 1, "generation": 1, "is_current_season": True,
        "competition_kind": "league", "competition_country": "ENG" if major else "POL", "competition_tier": 1 if major else 2,
        "competition_key": "l_4WFCIZ" if major else "l_pol2",
    }
    if opened is not None:
        state["detail_viewed_at"] = opened.timestamp()
    return state


def unopened(key="m_000001"):
    """The same, as the ingestor hands it over to be read."""
    fixture = Fixture(key=key, kickoff_at=SATURDAY - timedelta(minutes=30), home="Home", away="Away", home_key="t_home01", away_key="t_away01")
    return in_play(key), fixture


class ScorePaceTest(unittest.TestCase):
    def setUp(self):
        self.now = SATURDAY
        self.store = MemoryStore()
        self.logs = []

    def adapter(self, share=None, *, store=None, client=None, **options):
        settings = {"max_rpm": 500, "daily_budget": 0, "quota_reserve": 3000, "poll_interval": 10, "stream_mode": "off", **options}
        ad = PitchApiLiveAdapter(
            client=client or object(), store=store or self.store, clock=lambda: self.now, log=self.logs.append, spare_share=share, **settings
        )
        self.addCleanup(ad.close)
        return ad

    def afternoon(self, unopened=36, opened=4):
        return [in_play(f"m_open{i:02d}", opened=self.now) for i in range(opened)] + [in_play(f"m_{i:06d}", major=i % 3 == 0) for i in range(unopened)]

    def round(self, ad, states=None):
        """What one round of the ingestor asks the adapter: its end, the last one's, then this one's cadences."""
        ad.drain_inflight()
        profile = ad.workload_profile(self.afternoon() if states is None else states, self.now)
        ad.drain_inflight()
        return profile

    def pace_lines(self):
        return [line for line in self.logs if "outcome=score_pace" in line]

    def assertUsual(self, profile, reason=None):
        self.assertEqual((profile["warm_cadence"], profile["cold_cadence"]), (35.0, 75.0))
        if reason:
            self.assertIn(f"pace=usual reason={reason} ", self.pace_lines()[-1])

    def assertFaster(self, profile):
        self.assertLess(profile["warm_cadence"], 35.0)
        self.assertLess(profile["cold_cadence"], 75.0)
        self.assertIn("pace=faster reason=none ", self.pace_lines()[-1])

    def test_unset_or_zero_changes_nothing_writes_nothing_and_says_nothing(self):
        with patch.dict(os.environ):
            os.environ.pop("V2_LIVE_SPARE_SHARE", None)
            for share in (None, 0, "0"):
                ad = self.adapter(share)
                self.assertEqual(ad.spare_share, 0)
                self.assertUsual(self.round(ad))
            os.environ["V2_LIVE_SPARE_SHARE"] = ""
            self.assertUsual(self.round(self.adapter()))
        self.assertEqual(self.pace_lines(), [])
        self.assertIsNone(self.store.get_state(DAY_ROW))

    def test_the_setting_is_a_whole_number_of_at_most_fifty(self):
        with patch.dict(os.environ, {"V2_LIVE_SPARE_SHARE": "25"}):
            self.assertEqual(self.adapter().spare_share, 25)
        self.assertEqual(self.adapter("90").spare_share, 50)
        for wrong in ("12.5", "-1", "a quarter"):
            with self.assertRaises(ValueError):
                self.adapter(wrong)

    def test_every_call_together_stays_within_the_share(self):
        usual = self.round(self.adapter(0))
        for share in (25, 50):
            profile = self.round(self.adapter(share))
            self.assertFaster(profile)
            self.assertLessEqual(profile["projected_rpm"], 500 * share / 100)
            self.assertEqual(profile["hot_cadence"], usual["hot_cadence"])
        # Bursts after a goal and added time count too.
        busy = [{**s, "minute": 45, "minute_added": 2} for s in self.afternoon()]
        for s in busy[4:16]:
            s["last_major_event_at"] = (self.now - timedelta(seconds=30)).isoformat()
        self.assertLessEqual(self.round(self.adapter(50), busy)["projected_rpm"], 250)

    def test_a_match_is_never_read_more_often_than_an_opened_one(self):
        profile = self.round(self.adapter(50), self.afternoon(unopened=2, opened=0))
        self.assertEqual((profile["warm_cadence"], profile["cold_cadence"]), (10.0, 10.0))
        slower = self.round(self.adapter(50, poll_interval=20), self.afternoon(unopened=2, opened=0))
        self.assertEqual((slower["warm_cadence"], slower["cold_cadence"]), (20.0, 20.0))

    def test_a_share_already_used_leaves_the_usual_cadences(self):
        self.assertUsual(self.round(self.adapter(25), self.afternoon(unopened=36, opened=30)), "no_spare_calls")
        self.assertUsual(self.round(self.adapter(25), self.afternoon(unopened=300)), "no_spare_calls")

    def test_a_refusal_brings_back_the_usual_cadences_for_hours_even_after_a_restart(self):
        answers = [(429, {"Retry-After": "20"}, b'{"error":{"code":"RATE_LIMITED"}}')]
        client = PitchClient("pk_test_123456", interval=0, retries=0, transport=lambda *_a, **_k: answers[0])
        ad, plain = self.adapter(50, client=client), self.adapter(0, client=client, store=MemoryStore())
        self.assertFaster(self.round(ad))
        for each in (ad, plain):
            each.poll_batch([unopened()], self.now)
        # A 429 already stretches every cadence, today's included, until reads succeed again: the same ones are expected.
        for wait in (timedelta(minutes=5), timedelta(hours=5)):
            self.now += wait
            after, usual = self.round(ad), self.round(plain)
            self.assertGreaterEqual(usual["cold_cadence"], 75.0)
            self.assertEqual([after[k] for k in ("hot_cadence", "warm_cadence", "cold_cadence")], [usual[k] for k in ("hot_cadence", "warm_cadence", "cold_cadence")])
            self.assertIn("pace=usual reason=provider_refusal ", self.pace_lines()[-1])
            # The next task finds the refusal in the store.
            self.assertUsual(self.round(self.adapter(50)), "provider_refusal")
        self.now += timedelta(hours=1, minutes=5)
        self.assertFaster(self.round(ad))

    def test_a_low_remaining_quota_brings_back_the_usual_cadences_for_hours(self):
        ad = self.adapter(50)
        ad._sync_quota_headers({"remaining": 6001, "limit": 50000, "reset_seconds": 3600}, self.now)
        self.assertFaster(self.round(ad))
        ad._sync_quota_headers({"remaining": 6000, "limit": 50000, "reset_seconds": 3600}, self.now)
        self.assertUsual(self.round(ad), "low_quota")
        self.now += timedelta(hours=5, minutes=59)
        self.assertUsual(self.round(ad), "low_quota")
        self.now += timedelta(minutes=2)
        self.assertFaster(self.round(ad))

    def test_past_the_days_calls_the_usual_cadences_until_midnight_whatever_the_task(self):
        self.store.add_day_calls("2026-12-26", adapter_mod.SPARE_DAILY_CALLS - 1, now=self.now.timestamp())
        ad = self.adapter(50)
        self.assertFaster(self.round(ad))
        self.assertTrue(ad._admit_call("m_000001", self.now))
        self.assertUsual(self.round(ad), "daily_ceiling")
        self.now += timedelta(minutes=1)
        self.round(ad)
        self.assertEqual(self.store.get_state(DAY_ROW)["day_calls"], adapter_mod.SPARE_DAILY_CALLS)
        self.assertUsual(self.round(self.adapter(50)), "daily_ceiling")
        self.now = datetime(2026, 12, 27, 0, 0, 5, tzinfo=timezone.utc)
        self.assertFaster(self.round(ad))

    def test_a_daily_budget_keeps_the_usual_cadences(self):
        self.assertUsual(self.round(self.adapter(50, daily_budget=4000)), "daily_budget")

    def test_a_store_that_does_not_answer_leaves_the_usual_cadences(self):
        class Down(MemoryStore):
            down = True

            def add_day_calls(self, *args, **kwargs):
                if self.down:
                    raise ConnectionError("no answer")
                return super().add_day_calls(*args, **kwargs)

        store = Down()
        ad = self.adapter(50, store=store)
        self.assertUsual(self.round(ad), "count_unread")
        store.down = False
        self.now += timedelta(minutes=1)
        self.assertFaster(self.round(ad))
        # Once it has answered, the calls it was not told are still counted against the day's.
        store.down = True
        ad._spare_calls_new = adapter_mod.SPARE_DAILY_CALLS
        self.now += timedelta(minutes=1)
        self.assertUsual(self.round(ad), "daily_ceiling")

    def test_a_slow_provider_leaves_its_threads_to_the_opened_matches(self):
        ad = self.adapter(50)
        quick = self.round(ad)
        for seconds in (0.8, 1.5, 4.0):
            ad._fetch_seconds = seconds
            profile = self.round(ad)
            self.assertGreater(profile["cold_cadence"], quick["cold_cadence"])
            if profile["cold_cadence"] < 75.0:
                self.assertLessEqual(profile["projected_rpm"] * seconds / 60, ad._max_workers / 2)
        self.assertUsual(profile, "no_spare_calls")

    def test_the_time_of_a_read_is_measured(self):
        clock = [100.0]

        def answer(*_args, **_kwargs):
            clock[0] += 3.0
            return 500, {}, b"{}"

        ad = self.adapter(50, client=PitchClient("pk_test_123456", interval=0, retries=0, transport=answer))
        with patch.object(adapter_mod.time, "monotonic", lambda: clock[0]):
            ad.poll_batch([unopened()], self.now)
        self.assertAlmostEqual(ad._fetch_seconds, 0.3)

    def test_the_log_says_the_pace_and_the_calls_on_a_change_and_every_quarter_of_an_hour(self):
        ad = self.adapter(25)
        for _ in range(60):  # ten minutes
            self.round(ad)
            self.now += timedelta(seconds=10)
        self.assertEqual(len(self.pace_lines()), 1)
        self.assertRegex(
            self.pace_lines()[0],
            r"^live provider=pitchapi outcome=score_pace pace=faster reason=none share=25 warm_s=\d+ cold_s=\d+ calls_minute=0 calls_day=0 fetch_ms=0$",
        )
        ad._admit_call("m_000001", self.now)
        self.now += timedelta(minutes=6)
        self.round(ad)
        self.assertEqual(len(self.pace_lines()), 2)
        self.assertIn(" calls_day=1 ", self.pace_lines()[1])
        ad._spare_low_at = self.now
        self.round(ad)
        self.assertEqual(len(self.pace_lines()), 3)

    def test_the_days_calls_are_added_in_dynamodb_in_one_write(self):
        sent = []

        class Client:
            def update_item(self, **kwargs):
                sent.append(kwargs)
                return {"Attributes": {"day_calls": {"N": "128"}}}

        store = DynamoStore({"state": "s", "events": "e", "stats": "t"}, client=Client())
        self.assertEqual(store.add_day_calls("2026-12-26", 28, now=self.now.timestamp()), 128)
        self.assertEqual(sent[0]["Key"], {"match": {"S": DAY_ROW}})
        self.assertEqual(sent[0]["UpdateExpression"], "ADD day_calls :n SET expires_at = :ttl")
        self.assertEqual(sent[0]["ExpressionAttributeValues"][":n"], {"N": "28"})
        self.assertEqual(len(sent), 1)


class SettingTest(unittest.TestCase):
    """The setting's way from the GitHub variable to the task, like the live ingestor's others."""

    def components(self, *args):
        return subprocess.run([sys.executable, str(REPO / "infra/aws/deploy_components.py"), *args], capture_output=True, text=True, check=True).stdout.strip()

    def test_the_variable_reaches_the_task_and_is_zero_unless_set(self):
        self.assertIn("LIVE_SPARE_SHARE: ${{ vars.V2_LIVE_SPARE_SHARE }}", (REPO / ".github/workflows/deploy.yml").read_text())
        deploy = (REPO / "infra/aws/deploy.sh").read_text()
        self.assertEqual(deploy.count('LiveSpareShare="${LIVE_SPARE_SHARE:-0}"'), deploy.count('LiveStream="${LIVE_STREAM:-auto}"'))
        self.assertEqual(deploy.count('--live-spare-share "${LIVE_SPARE_SHARE:-}"'), deploy.count('--live-stream "${LIVE_STREAM:-}"'))
        live = (REPO / "infra/aws/live.yaml").read_text()
        self.assertRegex(live, r"  LiveSpareShare: \{Type: String, Default: '0',")
        self.assertIn("{Name: V2_LIVE_SPARE_SHARE, Value: !Sub '${LiveSpareShare}'}", live)
        self.assertTrue(re.search(r'\("V2_LIVE_SPARE_SHARE", "spare_share"\)', (REPO / "backend/vega/live/ingestor.py").read_text()))

    def test_a_deploy_refuses_a_share_out_of_bounds_before_any_call(self):
        for wrong in ("51", "12.5", "-1"):
            done = subprocess.run(["bash", "infra/aws/deploy.sh"], cwd=REPO, env={**os.environ, "VEGA_V2_DEPLOY_EXPORT": "1", "LIVE_SPARE_SHARE": wrong},
                                  capture_output=True, text=True, timeout=30)
            self.assertNotEqual(done.returncode, 0)
            self.assertIn("LIVE_SPARE_SHARE must be", done.stderr)

    def test_the_digest_of_an_earlier_deploy_stands_until_the_share_is_set(self):
        production = ("--live-provider", "pitchapi", "--live-exposure", "public", "--live-max-rpm", "500", "--live-daily-budget", "0")
        # What a Deploy stored before the setting existed: seven lines, no eighth.
        lines = "LIVE_PROVIDER=pitchapi\nLIVE_EXPOSURE=public\nLIVE_POLL_INTERVAL=10\nLIVE_MAX_RPM=500\nLIVE_DAILY_BUDGET=0\nLIVE_QUOTA_RESERVE=3000\nLIVE_STREAM=auto\n"
        stored = hashlib.sha256(lines.encode()).hexdigest()
        self.assertEqual(self.components("live-digest", *production), stored)
        self.assertEqual(self.components("live-digest", *production, "--live-spare-share", "0"), stored)
        self.assertNotEqual(self.components("live-digest", *production, "--live-spare-share", "25"), stored)


if __name__ == "__main__":
    unittest.main()
