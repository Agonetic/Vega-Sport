"""PN-122. Run the operator audit on a disposable migrated PostgreSQL 18 instance."""
from contextlib import redirect_stdout
import io
import json
import os
import unittest

from template_base import fresh, is_disposable_local_dsn
from vega.panna import __main__ as cli

DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN")


@unittest.skipUnless(DSN, "disposable local PostgreSQL 18 required")
class OptaCoverage(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN, exact=("vega_v2_pannadata_e2e",), prefixes=("vega_v2_reep_",)):
            raise RuntimeError("local disposable database required")
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)

    def test_operator_snapshot(self):
        ids = [self.db.execute("INSERT INTO core.players(name) VALUES ('Test') RETURNING id").fetchone()[0]
               for _ in range(7)]
        for i, pid in enumerate(ids):
            self.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                               VALUES ('player','opta',%s,%s)""", (f"secret-opta-{i}", pid))
            if i != 3:
                self.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                                   VALUES ('player','transfermarkt',%s,%s)""", (f"secret-tm-{i}", pid))
        self.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current)
                           VALUES ('player','opta','secret-previous',%s,false),
                                  ('player','pitchapi','secret-pitch',%s,true),
                                  ('team','opta','secret-team',%s,true)""", (ids[0], ids[0], ids[0]))
        self.db.execute("""INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule,quarantined_at)
                           VALUES ('player','opta','secret-opta-1',%s,'reep_bridge',null),
                                  ('player','transfermarkt','secret-tm-2',%s,'reep_bridge',now())""", (ids[1], ids[2]))
        self.db.execute("""INSERT INTO ops.reep_links(entity_type,target_provider,target_key,entity_id,reep_id,
                           release_stamp,release_sha256,direction,anchor_tier,anchor_provider,anchor_key)
                           VALUES ('player','transfermarkt','secret-tm-4',%s,'secret-rid','test',repeat('a',64),
                           'reverse','tier0a','opta','secret-opta-4')""", (ids[4],))
        self.db.execute("""INSERT INTO ops.identity_review(entity_type, provider, provider_key, provider_name,
                           candidate_entity_ids, reason, status)
                           VALUES ('player','opta','another','Test',ARRAY[%s],'test','pending'),
                                  ('player','transfermarkt','secret-tm-6','Test','{}','test','ignored')""", (ids[5],))

        def versions():
            return self.db.execute("SELECT xmin::text,updated_at FROM core.provider_ids ORDER BY provider_key").fetchall()

        def run():
            buf = io.StringIO()
            url = DSN + ("&" if "?" in DSN else "?") + "options=-crole%3Dvega_collect"
            with redirect_stdout(buf):
                self.assertEqual(cli.main(["--mode", "opta-coverage", "--database-url", url]), 0)
            self.assertNotIn("secret-", buf.getvalue())
            return json.loads(buf.getvalue())

        before = versions()
        result = run()
        self.assertEqual(result["event"], "opta_coverage")
        self.assertEqual(result["entities"]["player"]["current_opta"], 7)
        self.assertEqual(result["entities"]["player"]["providers"]["transfermarkt"],
                         dict(unattributed_to_reep=1, reep=2, withheld=3, absent=1))
        self.assertEqual(result["entities"]["player"]["providers"]["pitchapi"]["unattributed_to_reep"], 1)
        self.assertEqual(result["entities"]["team"]["providers"]["transfermarkt"]["absent"], 1)
        self.assertEqual(result["entities"]["match"]["current_opta"], 0)
        self.assertEqual(run(), result)
        self.assertEqual(before, versions())
        from vega.panna.opta_coverage import CURRENT
        plan = self.db.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + CURRENT,
                               ("player", ["opta"])).fetchone()[0][0]["Plan"]
        self.assertEqual(plan["Temp Written Blocks"], 0)
        self.assertEqual(plan["Relation Name"], "provider_ids")
        self.assertEqual(plan["Actual Rows"], 7)
