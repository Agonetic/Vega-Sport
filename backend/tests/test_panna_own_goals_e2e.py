"""The own goals of an Opta match, end to end on PostgreSQL 18 (backend/vega/panna/FAILURE_MODES.md section 22).

Written before the implementation. The files are those of test_panna_halves_e2e: `opta_events.parquet` calls every goal
"goal" and gives it to the scorer's team.

  VEGA_V2_PANNADATA_E2E_DSN=postgresql://postgres:postgres@127.0.0.1:55517/vega_v2_pannadata_e2e \\
    PYTHONPATH=backend:backend/tests python3 -m unittest -v test_panna_own_goals_e2e
"""

import contextlib
import io
import json

from test_panna_halves_e2e import A, CARD, DSN, GOAL, H, OptaFilesCase, raw_file


def goal(match, minute, team, player, second=0):
    return (match, "goal", minute, second, team, player, None)


def shot(match, event, minute, team, player, own=False):
    return (match, event, minute, 0, team, player, GOAL, "OpenPlay", own)


class OwnGoalsTest(OptaFilesCase):
    # 2-1: a1 scores against his own side at 40, a2 for it at 70. The file gives 1-2.
    EVENTS = [goal("om", 20, H, "h1"), goal("om", 40, A, "a1"), goal("om", 70, A, "a2"), ("om", "yellow_card", 75, 0, A, "a1", None)]
    SHOTS = [shot("om", 1, 20, H, "h1"), shot("om", 2, 40, A, "a1", True), shot("om", 3, 70, A, "a2")]
    CREDITED = [(20, H, "h1", False), (40, H, "a1", True), (70, A, "a2", False)]

    def goals(self, mid):
        sides = {v: k for k, v in self.team.items()}
        return [(m, sides.get(t), self.names.get(p), own) for m, t, p, own in self.db.execute(
            """SELECT minute, team_id, player_id, is_own_goal FROM core.match_events
               WHERE season_id = 2026 AND match_id = %s AND event_type = 'goal' ORDER BY seq""", (mid,))]

    def as_filed(self, *rows):
        return [(minute, team, player, False) for _m, _k, minute, _s, team, player, _on in rows]

    def game_states(self):
        """{side: (matches, scored first, minutes leading, level, trailing)}, by the calculator."""
        from vega.calculator import refresh_game_states

        self.db.execute("UPDATE core.match_coverage SET events = 'ok', shots = 'ok'")
        refresh_game_states(self.db, self.ed, 2026)
        sides = {v: k for k, v in self.team.items()}
        return {sides[t]: tuple(rest) for t, *rest in self.db.execute(
            """SELECT team_id, matches, scored_first, minutes_leading, minutes_level, minutes_trailing
               FROM agg.team_game_states WHERE competition_season_id = %s""", (self.ed,))}

    def test_a_proven_own_goal_gives_the_match_its_game_states(self):
        """PN-140, PN-141, in one nightly sync."""
        mid = self.match("om", score=(2, 1))
        self.sync(events=self.EVENTS)
        self.assertEqual((self.goals(mid), self.game_states()), (self.as_filed(*self.EVENTS[:3]), {}))
        self.sync(events=self.EVENTS, shots=self.SHOTS)
        self.assertEqual(self.goals(mid), self.CREDITED)
        self.assertEqual(self.game_states(), {H: (1, 1, 73, 20, 0), A: (1, 0, 0, 20, 73)})
        # The own goal and the absence of penalties are now established too (132_match_scoring.sql).
        self.assertEqual(self.db.execute("SELECT own_goals_for_home, own_goals_for_away FROM agg.match_scoring WHERE match_id = %s", (mid,)).fetchone(), (1, 0))
        # A card of the same player keeps his team.
        self.assertEqual(self.db.execute("SELECT team_id FROM core.match_events WHERE match_id = %s AND event_type = 'yellow_card'", (mid,)).fetchone()[0], self.team[A])

    def test_the_shots_of_a_new_match_queue_its_teams(self):
        """PN-144: the calculation runs after the goals are right."""
        self.match("om", score=(2, 1))
        self.sync(events=self.EVENTS)
        self.db.execute("DELETE FROM ops.dirty_scopes")
        self.sync(shots=self.SHOTS)
        self.assertEqual({t for t, in self.db.execute("SELECT team_id FROM ops.dirty_scopes WHERE scope_kind = 'team_season'")}, set(self.team.values()))

    def test_two_opposite_own_goals_hide_each_other(self):
        """PN-141: 1-1 either way, and the home side led, not trailed."""
        mid = self.match("om", score=(1, 1))
        self.sync(events=[goal("om", 10, A, "a1"), goal("om", 80, H, "h1")],
                  shots=[shot("om", 1, 10, A, "a1", True), shot("om", 2, 80, H, "h1", True)])
        self.assertEqual(self.goals(mid), [(10, H, "a1", True), (80, A, "h1", True)])
        self.assertEqual({side: row[1] for side, row in self.game_states().items()}, {H: 1, A: 0})

    def test_a_shot_one_minute_away_names_a_goal_when_it_can_only_be_that_one(self):
        """PN-141."""
        near, twice, exact = (self.match(k, score=s, days=d) for k, s, d in (("near", (1, 0), 10), ("twice", (1, 1), 11), ("exact", (1, 1), 12)))
        filed = [goal("twice", 39, A, "a1"), goal("twice", 41, A, "a1")]
        self.sync(events=[goal("near", 41, A, "a1"), *filed, goal("exact", 40, A, "a1"), goal("exact", 41, A, "a1")],
                  shots=[shot("near", 1, 40, A, "a1", True), shot("twice", 2, 40, A, "a1", True), shot("exact", 3, 40, A, "a1", True)])
        self.assertEqual(self.goals(near), [(41, H, "a1", True)])
        self.assertEqual(self.goals(twice), self.as_filed(*filed))
        self.assertEqual(self.goals(exact), [(40, H, "a1", True), (41, A, "a1", False)])

    def test_the_player_figures_name_the_goal_that_no_shot_does(self):
        """PN-149, PN-158: 1-2 has two readings; h2 has an own goal, in a row the import leaves out of the statistics. "both"
        scored on each side: his figures do not say which."""
        mid, both = self.match("om", score=(1, 2)), self.match("both", score=(1, 2), days=11)
        rows = [goal("om", 20, H, "h1"), goal("om", 65, H, "h2"), goal("om", 80, A, "a1")]
        twice = [goal("both", 20, H, "h1"), goal("both", 65, H, "h1"), goal("both", 80, A, "a1")]
        self.sync(events=[*rows, *twice])
        self.assertEqual((self.goals(mid), self.goals(both)), (self.as_filed(*rows), self.as_filed(*twice)))
        self.db.execute("DELETE FROM ops.dirty_scopes")
        figures = [("om", H, "h1", 1.0, None), ("om", H, "h2", None, 1.0, False), ("om", A, "a1", 1.0, None), ("both", H, "h1", 1.0, 1.0), ("both", A, "a1", 1.0, None)]
        revision = "SELECT revision FROM core.matches WHERE id = %s"
        before = self.db.execute(revision, (mid,)).fetchone()[0]
        self.sync(figures=figures)
        credited = [(20, H, "h1", False), (65, A, "h2", True), (80, A, "a1", False)]
        self.assertEqual((self.goals(mid), self.goals(both)), (credited, self.as_filed(*twice)))
        self.assertGreater(self.db.execute(revision, (mid,)).fetchone()[0], before)
        self.assertEqual({t for t, in self.db.execute("SELECT team_id FROM ops.dirty_scopes WHERE scope_kind = 'team_season'")}, set(self.team.values()))
        self.assertEqual(self.game_states()[A][:2], (1, 0))
        # The next nights: the events alone, then all of it, the figures finding nothing left to do.
        self.sync(events=[*rows, *twice])
        self.assertEqual(self.goals(mid), credited)
        rows_before = self.state(mid, both)[0]
        self.sync(figures=figures)
        self.assertEqual((self.goals(mid), self.state(mid, both)[0]), (credited, rows_before))

    def test_a_side_that_ended_on_nil_scored_none_of_its_goals(self):
        """PN-142: 0-2 with a goal on each side; 0-3 with two; and 0-2 at the break with a home goal at 80 (4 February 2022)."""
        one, two, late = self.match("one", score=(0, 2)), self.match("two", score=(0, 3), days=11), self.match("late", score=(0, 2), days=12, home_score_ht=0, away_score_ht=2)
        self.sync(events=[goal("one", 30, A, "a1"), goal("one", 50, H, "h1"), goal("two", 10, H, "h1"), goal("two", 20, H, "h2"), goal("two", 70, A, "a1"),
                          goal("late", 21, A, "a1"), goal("late", 80, H, "h1")])
        self.assertEqual(self.goals(one), [(30, A, "a1", False), (50, A, "h1", True)])
        self.assertEqual(self.goals(two), [(10, A, "h1", True), (20, A, "h2", True), (70, A, "a1", False)])
        self.assertEqual(self.goals(late), [(21, A, "a1", False), (80, A, "h1", True)])
        self.assertEqual(self.game_states()[A][:2], (3, 3))

    def test_a_score_with_several_readings_proves_nothing(self):
        """PN-142: 2-1 with one home goal and two away goals. The break would choose 30, and is wrong too often to be asked."""
        rows = lambda key: [goal(key, 20, H, "h1"), goal(key, 30, A, "a1"), goal(key, 80, A, "a2")]  # noqa: E731
        for days, (key, ht) in enumerate((("told", {"home_score_ht": 2, "away_score_ht": 0}), ("untold", {})), 10):
            mid = self.match(key, score=(2, 1), days=days, **ht)
            self.sync(events=rows(key))
            self.assertEqual((self.goals(mid), self.game_states()), (self.as_filed(*rows(key)), {}), key)

    def test_what_proves_nothing_changes_nothing(self):
        """PN-141, PN-143."""
        cases = {
            # The shot names the goal at 40, the score refuses it and would have taken another.
            "refused": ((0, 1), [goal("refused", 40, H, "h1"), ("refused", "yellow_card", 41, 0, A, "a1", None)], [shot("refused", 1, 40, H, "h1")], {}),
            "quarrel": ((1, 1), [goal("quarrel", 40, H, "h1"), goal("quarrel", 60, A, "a1")], [shot("quarrel", 2, 40, H, "h1", True)], {}),
            "awarded": ((0, 1), [goal("awarded", 40, H, "h1")], [], {"status": "awarded"}),
            "playing": ((0, 1), [goal("playing", 40, H, "h1")], [], {"status": "in_play"}),
            "missing": ((0, 2), [goal("missing", 40, H, "h1")], [shot("missing", 3, 40, H, "h1", True)], {}),
        }
        mids = {key: self.match(key, score=score, days=10 + i, **more) for i, (key, (score, _e, _s, more)) in enumerate(cases.items())}
        self.sync(events=[r for _score, rows, _s, _m in cases.values() for r in rows], shots=[r for _score, _e, rows, _m in cases.values() for r in rows])
        self.assertEqual(self.goals(mids.pop("refused")), [(40, A, "h1", True)])  # an ordinary shot does not contradict the score
        for key, mid in mids.items():
            self.assertEqual(self.goals(mid), self.as_filed(*(r for r in cases[key][1] if r[1] == "goal")), key)

    def test_the_next_nights_change_nothing(self):
        """PN-144: the file is read again whole, with or without the shots."""
        mid, score, hidden = self.match("om", score=(2, 1)), self.match("score", score=(0, 1), days=11), self.match("hidden", score=(1, 1), days=12)
        events = [*self.EVENTS, goal("score", 30, H, "h1"), goal("hidden", 10, A, "a1"), goal("hidden", 80, H, "h1")]
        shots = [*self.SHOTS, shot("hidden", 8, 10, A, "a1", True), shot("hidden", 9, 80, H, "h1", True)]
        self.sync(events=events, shots=shots)
        first = [self.events(m) + self.goals(m) for m in (mid, score, hidden)]
        self.assertEqual(self.goals(mid), self.CREDITED)
        for files in ({"events": events}, {"events": events, "shots": shots}, {"shots": shots}, {"events": events}):
            self.sync(**files)
            self.assertEqual([self.events(m) + self.goals(m) for m in (mid, score, hidden)], first, list(files))

    def test_two_goals_of_one_second_keep_their_order(self):
        """PN-144: the side credited must not enter the order of the file."""
        mid = self.match("om", score=(2, 1))
        rows = [goal("om", 23, A, "a1", 7), goal("om", 23, A, "a2", 7), goal("om", 61, H, "h1")]
        self.sync(events=rows)
        self.sync(shots=[shot("om", 1, 23, A, "a2", True)])
        credited = [(23, A, "a1", False), (23, H, "a2", True), (61, H, "h1", False)]
        self.assertEqual(self.goals(mid), credited)
        self.sync(events=rows)
        self.assertEqual(self.goals(mid), credited)

    def test_a_correction_of_the_source_is_followed(self):
        """PN-144: the score changes; a shot is no longer an own goal."""
        score, flag = self.match("score", score=(0, 1)), self.match("om", score=(2, 1), days=11)
        events = [goal("score", 30, H, "h1"), *self.EVENTS]
        self.sync(events=events, shots=self.SHOTS)
        self.assertEqual((self.goals(score), self.goals(flag)), ([(30, A, "h1", True)], self.CREDITED))
        self.db.execute("UPDATE core.matches SET home_score = 1, away_score = 0 WHERE id = %s", (score,))
        self.db.execute("UPDATE core.matches SET home_score = 1, away_score = 2 WHERE id = %s", (flag,))
        self.sync(events=events, shots=[r[:8] for r in self.SHOTS])
        self.sync(events=events)
        self.assertEqual((self.goals(score), self.goals(flag)), ([(30, H, "h1", False)], self.as_filed(*self.EVENTS[:3])))

    def test_the_right_sides_settle_the_halves(self):
        """PN-145: the break settles 47 and 48 once each side has its goals; the raw file names a goal by the scorer's team."""
        mid = self.match("om", score=(2, 1), home_score_ht=1, away_score_ht=0)
        rows = [goal("om", 47, A, "a1"), goal("om", 48, H, "h1"), goal("om", 70, A, "a2")]
        self.sync(events=rows, shots=[shot("om", 3, 70, A, "a2", True)])
        self.assertEqual([(m, p) for _t, m, p, _w in self.events(mid)], [(48, "first_half"), (47, "second_half"), (70, "second_half")])
        # 4-1, and 2-0 at the break: told by the wrong sides, 59 was a goal of the first half. The shots come a night later.
        stale = self.match("stale", score=(4, 1), home_score_ht=2, away_score_ht=0, days=12)
        rows = [goal("stale", 22, A, "a1"), goal("stale", 45, H, "h1"), goal("stale", 59, H, "h2"), goal("stale", 72, H, "h3"), goal("stale", 89, H, "h1")]
        shots = [shot("stale", 21, 22, A, "a1", True), shot("stale", 22, 72, H, "h3", True)]
        self.sync(events=rows)
        self.sync(shots=shots)
        halves = [(22, "first_half"), (45, "first_half"), (59, "second_half"), (72, "second_half"), (89, "second_half")]
        self.assertEqual([(m, p) for _t, m, p, _w in self.events(stale)], halves)
        self.sync(events=rows)
        self.assertEqual([(m, p) for _t, m, p, _w in self.events(stale)], halves)
        nameless = self.match("raw", score=(1, 0), days=11)
        self.sync(events=[goal("raw", 50, A, "nobody"), ("raw", "yellow_card", 49, 0, H, "h2", None)],
                  raw=[("raw", 1, GOAL, 1, 50, 0, A, "nobody"), ("raw", 2, GOAL, 2, 50, 0, H, "nobody"), ("raw", 3, CARD, 2, 49, 0, H, "h2")])
        self.assertEqual(self.goals(nameless), [(50, H, None, True)])
        self.assertEqual([(t, p) for t, _m, p, _w in self.events(nameless)], [("goal", "first_half"), ("yellow_card", "second_half")])

    def test_the_two_periods_of_extra_time_stay_in_order(self):
        """PN-146: 107 in the first period, 106 in the second, as the raw file said; the shots come again the next night."""
        mid = self.match("om", score=(2, 1), home_score_90=1, away_score_90=1, home_score_et=2, away_score_et=1)
        events = [goal("om", 10, H, "h1"), goal("om", 80, A, "a2"), ("om", "yellow_card", 107, 0, H, "h2", None), goal("om", 106, A, "a1")]
        shots = [shot("om", 1, 10, H, "h1"), shot("om", 2, 80, A, "a2"), shot("om", 3, 106, A, "a1", True)]
        self.sync(events=events, shots=shots, raw=[
            ("om", 1, GOAL, 1, 10, 0, H, "h1"), ("om", 2, GOAL, 2, 80, 0, A, "a2"), ("om", 9, CARD, 3, 107, 0, H, "h2"), ("om", 3, GOAL, 4, 106, 0, A, "a1")])
        order = [m for _t, m, _p, _w in self.events(mid)]
        self.assertEqual(order, [10, 80, 107, 106])
        self.sync(events=events, shots=shots)
        self.assertEqual(([m for _t, m, _p, _w in self.events(mid)], self.goals(mid)[-1]), (order, (106, H, "a1", True)))

    def test_every_other_writer_keeps_the_credit(self):
        """PN-146: the comparison with the file, the replay of a match's facts, of a retired key, the repair of the halves."""
        from vega.panna.halves import repair_opta_halves
        from vega.panna.ingest import load_events, repair_opta_events
        from vega.panna.ownership import _replay_opta_match_facts_from_parquets

        mid, score = self.match("om", score=(2, 1)), self.match("score", score=(0, 1), days=400)
        self.sync(events=[*self.EVENTS, goal("score", 30, H, "h1")], shots=self.SHOTS)
        events, shots = self.dir / "run1/opta_events.parquet", self.dir / "run1/opta_shot_events.parquet"
        credited = (self.CREDITED, [(30, A, "h1", True)])
        before = self.state(mid, score)
        self.assertEqual(repair_opta_events(self.db, events)["matches_repaired"], 0)
        raw = raw_file(self.dir / "events_Ligue_1.parquet", [("other", 9, CARD, 1, 20, 0, H, "h1")])
        self.assertEqual(repair_opta_halves(self.db, [raw])["matches"], 0)
        self.assertEqual(self.state(mid, score), before)
        _replay_opta_match_facts_from_parquets(
            self.db, [(2026, mid, "om"), (2026, score, "score")], replay_actions=False, replay_events=True, replay_shots=True, allow_remote=False,
            opta_events_path=events, opta_shot_events_path=shots)
        self.assertEqual((self.goals(mid), self.goals(score)), credited)
        self.db.execute("DELETE FROM core.match_events")
        self.db.execute("UPDATE core.provider_ids SET is_current = false WHERE entity_type = 'match'")
        load_events(self.db, events, allow_retired_replay=True)
        self.assertEqual((self.goals(mid), self.goals(score)), credited)

    def test_the_separation_of_two_players_writes_each_goal_once(self):
        """PN-146: h_pid already holds his own goal; the pair's rows come back from the file, uncredited."""
        from vega.panna.ownership import _apply_joint_opta_parquet_tx

        mid = self.match("om", score=(2, 1))
        self.sync(events=self.EVENTS, shots=self.SHOTS)
        # a1 and a2 were one player, a2; a1's goal is already his in the base.
        plan = {"mode": "opta_parquet", "needs_ma": False, "needs_ev": True, "needs_sh": False, "pq_ev": [
            (40, 0, A, "goal", 40, None, "a1", None, False, False, None), (70, 0, A, "goal", 70, None, "a2", None, False, False, None),
            (75, 0, A, "yellow_card", 75, None, "a1", None, False, False, None)]}
        for pair in ((self.player["a2"], self.player["a3"]), (self.player["a1"], self.player["a2"])):
            with self.db.transaction(), self.db.cursor() as cur:
                _apply_joint_opta_parquet_tx(cur, [(2026, mid, dict(plan))], pair[0], pair[1], self.player["a1"], "a1", ["a2"],
                                             {k: v for k, v in self.team.items()}, is_po_vs_po=pair[1] == self.player["a2"])
            self.assertEqual([(m, t) for m, t, _p, own in self.goals(mid) if own], [(40, H)])
            self.assertEqual([m for m, *_ in self.goals(mid)], [20, 40, 70])

    def test_the_merge_of_two_matches_keeps_each_goal_once(self):
        """PN-146: one copy has the shots and the credit, the other neither."""
        from vega.panna.identity_cli import repair_match_pairs

        for i, (dup, canon) in enumerate((("d1", "c1"), ("d2", "c2"))):
            day = 20 + 7 * i
            d, c = self.match(dup, score=(2, 1), days=day), self.match(canon, score=(2, 1), days=day)
            shots = dup if i else canon
            self.sync(events=[(key, *r[1:]) for key in (dup, canon) for r in self.EVENTS], shots=[(shots, *r[1:]) for r in self.SHOTS])
            self.assertEqual(sum(own for m in (d, c) for *_g, own in self.goals(m)), 1)
            done = repair_match_pairs(self.db, pairs=[(d, c)], allow_same_provider=True, dry_run=False)
            self.assertEqual((done["status"], done["matches_merged"]), ("ok", 1), done)
            self.assertEqual(self.goals(c), self.CREDITED, (dup, canon))
        # The first source flags its own goals: Opta's credited copy must still compare equal to it.
        d, c = self.match("d3", score=(2, 1), days=40), self.match("c3", score=(2, 1), days=40)
        self.sync(events=[(key, *r[1:]) for key in ("d3", "c3") for r in self.EVENTS], shots=[(key, *r[1:]) for key in ("d3", "c3") for r in self.SHOTS])
        self.db.execute("UPDATE ops.family_provenance SET provider = 'pitchapi' WHERE match_id = %s", (c,))
        self.assertEqual(repair_match_pairs(self.db, pairs=[(d, c)], allow_same_provider=True, dry_run=False)["matches_merged"], 1)
        self.assertEqual(self.goals(c), self.CREDITED)

    def old_rows(self):
        """Matches as production holds them: outside the nightly window, every goal with its scorer's team."""
        mids = {k: self.match(k, score=s, days=d, **more) for k, s, d, more in (
            ("om", (2, 1), 400, {}), ("score", (0, 1), 401, {}), ("unproven", (1, 2), 402, {}), ("clean", (1, 0), 403, {}),
            ("pitch", (0, 1), 404, {}), ("attested", (0, 1), 405, {}), ("figures", (1, 2), 406, {}), ("short", (3, 0), 407, {}))}
        single = [goal(k, 30, H, "h1") for k in ("score", "clean", "pitch", "attested", "short")]
        two = [goal(k, *r) for k in ("unproven", "figures") for r in ((20, H, "h1"), (65, H, "h2"), (80, A, "a1"))]
        self.sync(events=[*self.EVENTS, *single, *two], shots=self.SHOTS, figures=[("figures", H, "h2", None, 1.0)])
        self.db.execute("""UPDATE core.match_events e SET is_own_goal = false,
                             team_id = CASE WHEN e.team_id = m.home_team_id THEN m.away_team_id ELSE m.home_team_id END
                           FROM core.matches m WHERE m.id = e.match_id AND e.is_own_goal""")
        self.db.execute("UPDATE ops.family_provenance SET provider = 'pitchapi' WHERE match_id = %s", (mids["pitch"],))
        self.db.execute("SET session_replication_role = replica")  # its own checks are another suite's
        self.db.execute("""INSERT INTO core.archive_match_attestations(season_id, match_id, canonical_key, canonical_date, authority_key, proof_sha256, proof)
                           VALUES (2026, %s, 'r:test', current_date, 'test', repeat('0', 64), '{}')""", (mids["attested"],))
        self.db.execute("SET session_replication_role = DEFAULT")
        self.db.execute("DELETE FROM ops.dirty_scopes")
        return mids

    def test_the_repair_counts_then_credits_then_writes_nothing(self):
        """PN-147."""
        from vega.panna.own_goals import repair_opta_own_goals

        mids = self.old_rows()
        everything = list(mids.values())
        before = self.state(*everything)
        plan = repair_opta_own_goals(self.db, dry_run=True)
        self.assertEqual(self.state(*everything), before)
        self.assertEqual(self.db.execute("SELECT count(*) FROM ops.dirty_scopes").fetchone()[0], 0)
        self.assertEqual({k: plan[k] for k in ("status", "matches_read", "matches", "own_goals", "by_shots", "by_figures", "by_score", "unproven", "miscounted")},
                         {"status": "ok", "matches_read": 6, "matches": 3, "own_goals": 3, "by_shots": 1, "by_figures": 1, "by_score": 1,
                          "unproven": 1, "miscounted": 1}, plan)
        done = repair_opta_own_goals(self.db)
        self.assertEqual({**done, "dry_run": True}, plan)
        self.assertEqual((self.goals(mids["om"]), self.goals(mids["score"])), (self.CREDITED, [(30, A, "h1", True)]))
        for key in ("pitch", "attested"):
            self.assertEqual(self.goals(mids[key]), [(30, H, "h1", False)], key)
        after = self.state(*everything)
        changed = [mid for mid, was, now in zip(sorted(everything), before[2], after[2]) if was != now]
        self.assertEqual(changed, sorted([mids["om"], mids["score"], mids["figures"]]))
        self.assertEqual({t for t, in self.db.execute("SELECT team_id FROM ops.dirty_scopes WHERE scope_kind = 'team_season'")}, set(self.team.values()))
        again = repair_opta_own_goals(self.db)
        self.assertEqual((again["matches"], again["own_goals"], self.state(*everything)), (0, 0, after))
        self.assertEqual(self.game_states()[H][0], 4)  # om, score, figures and clean

    def test_the_repair_command_and_its_lock(self):
        """PN-147: the documented command, and nothing while a sync runs."""
        import psycopg

        from vega.panna.__main__ import main

        mids = self.old_rows()

        def run(*argv):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = main(["--mode", "repair-opta-own-goals", "--database-url", DSN, *argv])
            return code, json.loads(out.getvalue())

        with psycopg.connect(DSN, autocommit=True) as other:
            other.execute("SELECT pg_advisory_lock(hashtextextended('vega_v2_panna_sync', 0))")
            self.assertEqual((run()[1]["status"], self.goals(mids["score"])), ("skipped_locked", [(30, H, "h1", False)]))
            other.execute("SELECT pg_advisory_unlock(hashtextextended('vega_v2_panna_sync', 0))")
        code, plan = run("--dry-run")
        self.assertEqual((code, plan["matches"], self.goals(mids["score"])), (0, 3, [(30, H, "h1", False)]))
        self.assertEqual((run()[0], self.goals(mids["score"])), (0, [(30, A, "h1", True)]))
