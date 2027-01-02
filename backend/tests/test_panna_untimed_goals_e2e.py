"""Goals reported without clocks, from the operator command through both importers."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import test_panna_reviewed_clocks_e2e as clocks


SOLIMAN = ("7xd5vacu2uzlrpv25rypsh8no", "15yc5clzoxt89y8iis8n09r6k", "b4sh4mqtzhx4qn6y81cmn0org",
           2023, "2024-04-21", (0, 2, 0, 0, 0, 2, None, None))
HELAL, NAFFATI = "8v1swaeykxqs1xj381fhctpg4", "7jfo7em57dfs3bk1f9q7b3i8k"
KERKENNAH = ("7wfkgzudzv94l7eifx96zh05w", "ed28wb9ds6ossyofew6keox56", "3s830ae09zdviu2cnqxixflq1",
             2023, "2024-05-08", (2, 1, 1, 1, 2, 1, None, None))
MOUSSA, MERIAH, ZITOUNI = "1aiaqikgyc3exf29x117iuj8", "3bmzeljhv32c0bng6xc8jcdzp", "4i8bbpsfqak8d5gc16s8xq6tw"


@unittest.skipUnless(clocks.fixture.DSN, "needs PostgreSQL")
class UntimedGoals(unittest.TestCase):
    setUp = clocks.ReviewedClocks.setUp
    game = clocks.ReviewedClocks.game
    snapshot = clocks.ReviewedClocks.snapshot
    read = clocks.ReviewedClocks.read
    command = clocks.ReviewedClocks.command
    apply = clocks.ReviewedClocks.apply
    preview = clocks.ReviewedClocks.preview
    stage = clocks.ReviewedClocks.stage
    verified_change = clocks.ReviewedClocks.verified_change

    def soliman(self):
        return self.stage(SOLIMAN, "Tunisian_Cup", [
            ("H", "goal", 0, "first_half", HELAL),
            ("A", "goal", 0, "first_half", NAFFATI),
        ], is_penalty=False)

    def kerkennah(self):
        return self.stage(KERKENNAH, "Tunisian_Cup", [
            ("A", "goal", 0, "first_half", MERIAH),
            ("H", "goal", 0, "first_half", MOUSSA),
            ("H", "goal", 0, "first_half", ZITOUNI),
        ], is_penalty=False)

    def goals(self, mid):
        return self.x("""SELECT player_id,team_id,minute,period::text,is_own_goal,is_penalty
                         FROM core.match_events WHERE season_id=2023 AND match_id=%s ORDER BY seq""",
                      (mid,)).fetchall()

    def test_goalless_at_ninety_then_two_away_goals_with_the_own_goal_second(self):
        mid, _, away, players = self.soliman()
        self.verified_change(SOLIMAN, mid)
        self.assertEqual(self.goals(mid), [
            (players[NAFFATI], away, None, "extra_time", False, False),
            (players[HELAL], away, None, "extra_time", True, False)])
        self.assertEqual(self.preview(SOLIMAN)["held"], {})

    def test_untimed_equaliser_is_a_penalty_in_regulation_not_the_winner(self):
        mid, home, away, p = self.kerkennah()
        self.verified_change(KERKENNAH, mid)
        self.assertEqual(self.goals(mid), [
            (p[MOUSSA], home, None, "second_half", False, False),
            (p[MERIAH], away, None, "second_half", False, True),
            (p[ZITOUNI], home, None, "extra_time", False, False)])
        self.assertEqual(self.preview(KERKENNAH)["held"], {})

    def test_incomplete_or_already_timed_list_is_held_even_if_the_score_agrees(self):
        mid, *_ = self.soliman()
        for change in ("minute=107", "minute=0,source_minute='107'", "source_minute=NULL,player_id=NULL"):
            self.x(f"UPDATE core.match_events SET {change} WHERE season_id=2023 AND match_id=%s AND seq=2", (mid,))
            previous = self.snapshot()
            plan = self.preview(SOLIMAN)
            self.assertEqual(plan["matches"], 0)
            self.assertIn(SOLIMAN[0], plan["held"])
            self.assertEqual(self.snapshot(), previous)

    def test_changed_ownership_or_provenance_blocks_the_correction(self):
        mid, *_ = self.kerkennah()
        sql = "UPDATE core.provider_ids SET is_current=%s WHERE entity_type='player' AND provider='opta' AND provider_key=%s"
        self.x(sql, (False, MERIAH))
        self.assertIn(KERKENNAH[0], self.preview(KERKENNAH)["held"])
        self.x(sql, (True, MERIAH))
        self.x("UPDATE ops.family_provenance SET provider='pitchapi' WHERE match_id=%s AND family='events'", (mid,))
        self.assertIn(KERKENNAH[0], self.preview(KERKENNAH)["held"])

    def test_approval_expires_if_the_clocks_change(self):
        mid, *_ = self.soliman()
        approval = self.preview(SOLIMAN)
        self.x("UPDATE core.match_events SET minute=107 WHERE season_id=2023 AND match_id=%s AND seq=2", (mid,))
        before = self.snapshot()
        self.apply(approval, "--provider-key", SOLIMAN[0], mode=clocks.MODE, status="changed")
        self.assertEqual(self.snapshot(), before)

    @staticmethod
    def rows():
        return [dict(match_id=SOLIMAN[0], team_id=SOLIMAN[i], player_id=p, event_type="goal",
                     competition="Tunisian_Cup", season="2023-2024", minute=0, second=0,
                     player_off_id="", player_on_id="")
                for i, p in ((1, HELAL), (2, NAFFATI))]

    def write(self, records):
        import pyarrow as pa
        import pyarrow.parquet as pq
        path = Path(self.enterContext(TemporaryDirectory())) / "opta_events.parquet"
        pq.write_table(pa.Table.from_pylist(records), path)
        return path

    def test_fresh_load_and_reversed_replay_keep_the_order_through_both_readers(self):
        from vega.panna.ingest import load_events, repair_opta_events

        mid, _, away, players = self.soliman()
        self.x("DELETE FROM core.match_events WHERE season_id=2023 AND match_id=%s", (mid,))
        a, b = self.rows()
        for malformed in (dict(second=None), dict(second=12), dict(minute=0.25), dict(player_id=NAFFATI)):
            self.assertEqual(load_events(self.db, self.write([a | malformed, b]))[1], 0)
        self.assertEqual(load_events(self.db, self.write([a, b]))[1], 2)
        self.assertEqual(self.goals(mid), [
            (players[NAFFATI], away, None, "extra_time", False, False),
            (players[HELAL], away, None, "extra_time", True, False)])
        before = self.snapshot()
        for rows in ([b, a], [b], [a, a], [a, b | {"second": 1}], [a, b | {"minute": 106}]):
            path = self.write(rows)
            self.assertEqual(repair_opta_events(self.db, path, dry_run=True)["matches_needing_repair"], 0)
            self.assertEqual(load_events(self.db, path)[1], 0)
            self.assertEqual(self.snapshot()[:4], before[:4])

    def test_complete_real_minutes_can_arrive_later_and_never_revert_to_placeholder_zeroes(self):
        from vega.panna.ingest import load_events

        mid, _, away, p = self.soliman()
        self.verified_change(SOLIMAN, mid)
        a, b = self.rows()
        self.assertEqual(load_events(self.db, self.write([a | {"minute": 122}, b | {"minute": 107}]))[1], 2)
        self.assertEqual(self.goals(mid), [
            (p[NAFFATI], away, 107, "extra_time", False, False),
            (p[HELAL], away, 122, "extra_time", True, False)])
        before = self.snapshot()
        self.assertEqual(load_events(self.db, self.write([b, a]))[1], 0)
        self.assertEqual(self.snapshot()[:4], before[:4])

    def test_incomplete_or_contradictory_evidence_cannot_rewrite_an_own_goal(self):
        mid, *_ = self.soliman()
        for field in ("minute_added=3", "minute_added=NULL,is_penalty=true", "is_penalty=false,is_own_goal=true"):
            self.x(f"UPDATE core.match_events SET {field} WHERE season_id=2023 AND match_id=%s AND seq=1", (mid,))
            before = self.snapshot()
            self.assertIn(SOLIMAN[0], self.preview(SOLIMAN)["held"])
            self.assertEqual(self.snapshot(), before)

    def test_fresh_load_of_an_in_play_penalty_then_an_unrelated_half_repair(self):
        from vega.panna.ingest import load_events, repair_opta_events
        from vega.panna.halves import seat_events

        mid, home, away, p = self.kerkennah()
        self.x("DELETE FROM core.match_events WHERE season_id=2023 AND match_id=%s", (mid,))
        path = self.write([self.rows()[0] | dict(match_id=KERKENNAH[0], team_id=KERKENNAH[side], player_id=key)
                           for side, key in ((1, ZITOUNI), (2, MERIAH), (1, MOUSSA))])
        self.assertEqual(load_events(self.db, path)[1], 3)
        self.assertEqual(self.goals(mid), [
            (p[MOUSSA], home, None, "second_half", False, False),
            (p[MERIAH], away, None, "second_half", False, True),
            (p[ZITOUNI], home, None, "extra_time", False, False)])
        before = self.snapshot()
        seat_events(self.db, 2023, [mid])
        self.assertEqual(repair_opta_events(self.db, path, dry_run=True)["matches_needing_repair"], 0)
        self.assertEqual(load_events(self.db, path)[1], 0)
        self.assertEqual(self.snapshot()[:4], before[:4])

    def test_a_real_start_of_extra_time_change_does_not_push_a_goal_with_no_minute_to_kickoff(self):
        from vega.panna.ingest import load_events

        mid, _, away, players = self.soliman()
        self.verified_change(SOLIMAN, mid)
        self.x("""INSERT INTO core.match_events(season_id, match_id, seq, team_id, event_type, minute, period)
                  VALUES(2023,%s,3,%s,'substitution',111,'extra_time')""", (mid, away))
        before = self.snapshot()
        self.assertEqual(load_events(self.db, self.write(self.rows()))[1], 0)
        self.assertEqual(self.snapshot()[:4], before[:4])
        self.assertEqual(self.goals(mid)[0][0], players[NAFFATI])

    def test_the_first_seconds_in_an_unrelated_match_remain_in_the_first_half(self):
        from vega.panna.ingest import load_events

        sample = ("different", *SOLIMAN[1:4], "2024-04-23", (1, 1, 1, 1, 1, 1, None, None))
        mid, home, away, p = self.stage(sample, "Tunisian_Cup", [
            ("H", "goal", 0, "first_half", HELAL), ("A", "goal", 72, "second_half", NAFFATI)],
            half=(1, 0), is_penalty=False)
        a, b = self.rows()
        load_events(self.db, self.write([a | {"match_id": "different", "second": 18},
                                         b | {"match_id": "different", "minute": 72}]))
        self.assertEqual(self.goals(mid), [
            (p[HELAL], home, 0, "first_half", False, False),
            (p[NAFFATI], away, 72, "second_half", False, False)])

    def test_operator_and_fresh_importer_keep_the_same_evidence_boundary(self):
        from vega.panna.ingest import load_events, repair_opta_events

        mid, home, _, p = self.soliman()
        path = self.write(self.rows())
        # Keep each counterexample independent, including the two player-stat sources.
        cases = [
            ("shot", """INSERT INTO core.shots(season_id, match_id, shot_no, team_id, player_id, minute, outcome)
                        VALUES (2023,%s,1,%s,%s,40,'goal')""", (mid, home, p[HELAL]), "core.shots"),
            ("figure", """INSERT INTO ops.opta_goal_figures(season_id,match_id,team_id,player_id,goals,own_goals)
                          VALUES (2023,%s,%s,%s,1,0)""", (mid, home, p[HELAL]), "ops.opta_goal_figures"),
            ("stat", """INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,goals,own_goals)
                        VALUES (2023,%s,%s,%s,1,0)""", (mid, home, p[HELAL]), "core.player_match_stats"),
            ("action", """INSERT INTO core.match_actions(season_id,match_id,ordinal,type_code,period_code,
                                                         minute,team_id,player_id)
                          VALUES (2023,%s,1,16,1,40,%s,%s)""", (mid, home, p[HELAL]), "core.match_actions"),
        ]
        for kind, insert, args, table in cases:
            self.x(insert, args)
            with self.subTest(kind=kind, operation="preview"):
                self.assertIn(SOLIMAN[0], self.preview(SOLIMAN)["held"])
            with self.subTest(kind=kind, operation="load"):
                with self.db.transaction(force_rollback=True):
                    self.x("DELETE FROM core.match_events WHERE season_id=2023 AND match_id=%s", (mid,))
                    self.assertEqual(load_events(self.db, path)[1], 0)
                    self.assertEqual(repair_opta_events(self.db, path, dry_run=True)["matches_needing_repair"], 0)
                    self.assertEqual(self.goals(mid), [])
            self.x(f"DELETE FROM {table} WHERE season_id=2023 AND match_id=%s", (mid,))
        self.assertEqual(self.preview(SOLIMAN)["matches"], 1)

    def test_empty_event_list_is_no_exception_to_the_verified_fixture_checks(self):
        from vega.panna.ingest import load_events, repair_opta_events

        mid, *_ = self.soliman()
        self.x("DELETE FROM core.match_events WHERE season_id=2023 AND match_id=%s", (mid,))
        path = self.write(self.rows())
        for conflict in (
            "UPDATE core.matches SET home_score_ht=NULL,away_score_ht=NULL WHERE id=%s",
            "UPDATE core.matches SET computed_extra_time=ARRAY[0,2]::smallint[] WHERE id=%s",
            "DELETE FROM ops.family_provenance WHERE family='summary' AND match_id=%s",
            """INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
               VALUES ('match','pitchapi','another-game',%s)""",
        ):
            with self.subTest(conflict=conflict), self.db.transaction(force_rollback=True):
                self.x(conflict, (mid,))
                self.assertEqual(load_events(self.db, path)[1], 0)
                self.assertEqual(repair_opta_events(self.db, path, dry_run=True)["matches_needing_repair"], 0)
                self.assertEqual(self.goals(mid), [])
        self.assertEqual(load_events(self.db, path)[1], 2)

    def test_stoppage_time_equaliser_and_early_extra_time_winner_keep_their_order(self):
        from vega.panna.ingest import load_events
        from vega.panna.halves import seat_events, RawHalves, settle_opta_halves

        mid, home, away, p = self.kerkennah()
        self.verified_change(KERKENNAH, mid)
        timed = [self.rows()[0] | dict(match_id=KERKENNAH[0], team_id=KERKENNAH[side], player_id=key,
                                       minute=minute, second=second)
                 for side, key, minute, second in ((1, ZITOUNI, 96, 20), (2, MERIAH, 103, 20), (1, MOUSSA, 62, 10))]
        self.assertEqual(load_events(self.db, self.write(timed))[1], 3)
        expected = [(p[MOUSSA], home, 62, "second_half", False, False),
                    (p[MERIAH], away, 103, "second_half", False, True),
                    (p[ZITOUNI], home, 96, "extra_time", False, False)]
        self.assertEqual(self.goals(mid), expected)
        seat_events(self.db, 2023, [mid])
        self.assertEqual(self.goals(mid), expected)
        raw = RawHalves(whole=False)
        raw.add(17, 7, home, p[MOUSSA], 33, 1, 21)
        settle_opta_halves(self.db, {(2023, mid): raw})
        self.assertEqual(self.goals(mid), expected)

    def test_unrelated_refresh_cannot_put_untimed_goals_before_a_substitution(self):
        from vega.panna.halves import seat_events, RawHalves, settle_opta_halves

        mid, _, away, players = self.soliman()
        self.verified_change(SOLIMAN, mid)
        self.x("UPDATE core.match_events SET seq=seq+3 WHERE season_id=2023 AND match_id=%s", (mid,))
        self.x("""INSERT INTO core.match_events(season_id, match_id, seq, team_id, event_type, minute, period)
                  VALUES(2023,%s,1,%s,'substitution',90,'extra_time')""", (mid, away))
        original = self.goals(mid)
        raw = RawHalves(whole=False)
        raw.add(17, 7, away, players[NAFFATI], 33, 1, 21)
        for operation in ("seat", "actions"):
            with self.subTest(operation=operation), self.db.transaction(force_rollback=True):
                if operation == "seat":
                    seat_events(self.db, 2023, [mid])
                else:
                    settle_opta_halves(self.db, {(2023, mid): raw})
                self.assertEqual(self.goals(mid), original)

    def test_an_independent_booking_can_arrive_with_a_complete_timed_scorer_list(self):
        from vega.panna.ingest import load_events, repair_opta_events

        mid, home, away, p = self.soliman()
        self.verified_change(SOLIMAN, mid)
        a, b = self.rows()
        booking = a | dict(event_type="yellow_card", minute=58, second=3)
        timed = [a | {"minute": 122}, booking, b | {"minute": 107}]
        # An unrelated row must not license dropping a goal or assigning a scorer to a new side.
        for invalid in (timed[:2], [*timed, a], [*timed, booking | dict(team_id="unknown")]):
            self.assertEqual(load_events(self.db, self.write(invalid))[1], 0)
        self.assertEqual(load_events(self.db, self.write(timed))[1], 3)
        self.assertEqual(self.goals(mid), [
            (p[HELAL], home, 58, "second_half", False, False),
            (p[NAFFATI], away, 107, "extra_time", False, False),
            (p[HELAL], away, 122, "extra_time", True, False)])
        before = self.snapshot()
        for data in (timed[::-1], [timed[0], timed[-1]], [a, b]):
            path = self.write(data)
            self.assertEqual(repair_opta_events(self.db, path, dry_run=True)["matches_needing_repair"], 0)
            self.assertEqual(load_events(self.db, path)[1], 0)
            self.assertEqual(self.snapshot()[:4], before[:4])

    def test_a_richer_file_cannot_put_a_scorer_or_substitute_on_both_teams(self):
        from vega.panna.ingest import load_events, repair_opta_events

        mid, _, _, _ = self.soliman()
        self.verified_change(SOLIMAN, mid)
        pid, = self.x("INSERT INTO core.players(name) VALUES('Other') RETURNING id").fetchone()
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','opta','other',%s)""", (pid,))
        a, b = self.rows()
        goals = [a | {"minute": 122}, b | {"minute": 107}]
        card = a | dict(event_type="yellow_card", minute=58, second=3)
        sub = a | dict(event_type="substitution", minute=74, second=20,
                       player_id="", player_off_id="other", player_on_id=NAFFATI)
        before = self.snapshot()
        for case in ([card | dict(team_id=SOLIMAN[2])], [sub],
                     [sub | dict(player_off_id=NAFFATI, player_on_id=HELAL)],
                     [card | dict(player_id="other", team_id=SOLIMAN[2]), sub | dict(player_on_id=HELAL)]):
            with self.subTest(case=case), self.db.transaction(force_rollback=True):
                path = self.write([*goals, *case])
                self.assertEqual(load_events(self.db, path)[1], 0)
                self.assertEqual(repair_opta_events(self.db, path, dry_run=True)["matches_needing_repair"], 0)
                self.assertEqual(self.snapshot()[:4], before[:4])

    def test_second_report_can_confirm_periods_without_agreeing_on_exact_minutes(self):
        from vega.panna.ingest import load_events

        mid, _, _, p = self.kerkennah()
        self.x("""INSERT INTO ops.match_reports(match_id,season_id,game_key,home_score,away_score,minutes,
                                                shoot_out,applied_at)
                  VALUES(%s,2023,'4332026',2,1,120,false,now())""", (mid,))
        self.x("""INSERT INTO ops.match_report_actions(match_id,season_id,n,kind,home,minute,added,player_key)
                  VALUES(%s,2023,1,'goal',true,112,0,'1089190'), (%s,2023,2,'goal',false,90,3,'306330'),
                        (%s,2023,3,'goal',true,69,0,'1264558')""", (mid, mid, mid))
        path = self.write([self.rows()[0] | dict(match_id=KERKENNAH[0], team_id=KERKENNAH[side], player_id=key)
                           for side, key in ((1, ZITOUNI), (2, MERIAH), (1, MOUSSA))])
        for conflict in (
            "UPDATE ops.match_report_actions SET minute=94 WHERE match_id=%s AND n=2",
            "UPDATE ops.match_report_actions SET minute=61,added=0 WHERE match_id=%s AND n=2",
            "UPDATE ops.match_report_actions SET own_goal=true WHERE match_id=%s AND n=1",
            "UPDATE ops.match_report_actions SET player_key='1264558' WHERE match_id=%s AND n=1",
            """INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
               SELECT 'player','transfermarkt','306330',player_id FROM core.match_events
               WHERE season_id=2023 AND match_id=%s AND seq=2""",
        ):
            with self.subTest(conflict=conflict), self.db.transaction(force_rollback=True):
                self.x(conflict, (mid,))
                self.x("DELETE FROM core.match_events WHERE season_id=2023 AND match_id=%s", (mid,))
                self.assertEqual(load_events(self.db, path)[1], 0)
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES('player','transfermarkt','306330',%s)""", (p[MERIAH],))
        self.verified_change(KERKENNAH, mid)
        self.assertEqual([r[2] for r in self.goals(mid)], [None, None, None])
        self.x("DELETE FROM core.match_events WHERE season_id=2023 AND match_id=%s", (mid,))
        self.assertEqual(load_events(self.db, path)[1], 3)
        self.assertEqual([r[3] for r in self.goals(mid)], ["second_half", "second_half", "extra_time"])
