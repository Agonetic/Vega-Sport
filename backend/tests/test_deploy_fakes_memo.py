"""The deploy tests' shared starting points: one migration replay and one repository per run, not one per scenario.

Every scenario of test_deploy_flow.py starts from production's base (e4014803) and deploys this tree: the same files were
migrated again for each, and the same 2 000 files copied and committed again (deploy_fakes.migrate, deploy_repo.Repo).

Failure modes, written before the code:

- M1 a base given from the memo differs from the one a replay leaves (a table, a function, a grant, a recorded file);
- M2 on a hit `python -m vega.migrate` is not run: its exit code, its checksum check and the logins it sets are invented;
- M3 other migration files or other migrating code get the base of the first ones;
- M4 a base that does not start where the first one did (other files applied) gets the first one's;
- M5 a migrate that failed is remembered, and the retry "succeeds" on a base nobody migrated;
- M6 the memo cannot be turned off, so a doubt about it cannot be settled by a full replay;
- R1 a scenario's repository differs from a fresh copy of this checkout (a file, a mode, an uncommitted change);
- R2 a commit made by one scenario is seen by the next.
"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import urlsplit, urlunsplit

try:
    import psycopg
except ImportError:
    psycopg = None

import deploy_fakes
import deploy_repo
from prerequisites import required
from template_base import is_disposable_local_dsn
from test_template_base import fingerprint

ROOT = Path(__file__).resolve().parents[2]
DSN = os.environ.get("VEGA_V2_CLONE_TEST_DSN", "")
READY = psycopg is not None and is_disposable_local_dsn(DSN)
PASSWORDS = {f"/vega/v2/password-{r}": {"Value": f"{r}PW" + "x" * 30} for r in ("collect", "calc", "read")}


def on(name):
    return urlunsplit(urlsplit(DSN)._replace(path="/" + name))


@required(READY, "psycopg and VEGA_V2_CLONE_TEST_DSN (a local disposable test base)")
class MigrateMemoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bases = 0
        cls.prefix = urlsplit(DSN).path.lstrip("/") + "_memo_test"
        cls.tmp = Path(tempfile.mkdtemp(prefix="vega-memo-"))
        cls.drop()
        with psycopg.connect(on("postgres"), autocommit=True) as c:
            cls.logins_before = {r for (r,) in c.execute("SELECT rolname FROM pg_roles WHERE rolname LIKE 'vega\\_v2\\_%'").fetchall()}

    @classmethod
    def tearDownClass(cls):
        cls.drop()
        with psycopg.connect(on("postgres"), autocommit=True) as c:
            for login in sorted({"vega_v2_collect", "vega_v2_calc", "vega_v2_read"} - cls.logins_before):
                c.execute(f'DROP ROLE IF EXISTS "{login}"')
        shutil.rmtree(cls.tmp, ignore_errors=True)

    @classmethod
    def drop(cls):
        with psycopg.connect(on("postgres"), autocommit=True) as c:
            for (name,) in c.execute("SELECT datname FROM pg_database WHERE starts_with(datname, %s)", (cls.prefix,)).fetchall():
                c.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')

    def base(self, template=None):
        type(self).bases += 1
        name = f"{self.prefix}_s{self.bases:02d}"  # as test_deploy_flow.py names its scenarios' bases
        with psycopg.connect(on("postgres"), autocommit=True) as c:
            c.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
            c.execute(f'CREATE DATABASE "{name}"' + (f' TEMPLATE "{template}"' if template else ""))
        return name

    def tree(self, name, extra=()):
        """The migrating code and its files, as an image holds them, plus `extra` migrations."""
        tree = self.tmp / name
        for part in ("vega", "sql", "account/sql", "panna/sql"):
            shutil.copytree(ROOT / "backend" / part, tree / "backend" / part, ignore=shutil.ignore_patterns("__pycache__"))
        for file, text in dict(extra).items():
            (tree / "backend/sql" / file).write_text(text)
        return tree

    def migrate(self, base, tree, **memo):
        state = {"python": sys.executable, "images": {"i": str(tree)}, "ecr": {"images": ["i"]}, "params": PASSWORDS,
                 "stacks": {}, "migrate": {"dsn": on(base), **memo}}
        return deploy_fakes.migrate(state, "i", [])

    def applied(self, base):
        with psycopg.connect(on(base), autocommit=True) as c:
            return {v for (v,) in c.execute("SELECT version FROM ops.schema_migrations").fetchall()}

    def read_password(self):
        with psycopg.connect(on("postgres"), autocommit=True) as c:
            return c.execute("SELECT rolpassword FROM pg_authid WHERE rolname='vega_v2_read'").fetchone()[0]

    def test_the_memo_gives_a_replay_s_base_and_only_that_one(self):
        # One full replay only, `first`'s: every later base starts from it, so that only the added file is applied.
        tree = self.tree("same")
        first, second = self.base(), self.base()
        miss = self.migrate(first, tree)
        self.assertEqual((miss["exit"], miss["memo"]), (0, "miss"), miss["output"])
        with psycopg.connect(on("postgres"), autocommit=True) as c:
            c.execute("ALTER ROLE vega_v2_read PASSWORD NULL")
        hit = self.migrate(second, tree)
        self.assertEqual((hit["exit"], hit["memo"]), (0, "hit"), hit["output"])
        self.assertIsNotNone(self.read_password(), "M2: the real command sets the logins, on a hit too")
        with psycopg.connect(on(first), autocommit=True) as a, psycopg.connect(on(second), autocommit=True) as b:
            expected, got = fingerprint(a), fingerprint(b)
        for part in expected:
            self.assertEqual(got[part], expected[part], f"M1: {part}")

        other = self.tree("other", {"999_memo_probe.sql": "CREATE TABLE ops.memo_probe(id integer);\n"})
        third = self.base(first)
        result = self.migrate(third, other)
        self.assertEqual((result["exit"], result["memo"]), (0, "miss"), f"M3: {result['output']}")
        self.assertIn("999_memo_probe.sql", self.applied(third))
        self.assertNotIn("999_memo_probe.sql", self.applied(second))
        again = self.migrate(third, other)
        self.assertEqual((again["exit"], again["memo"]), (0, "miss"), f"M4: {again['output']}")

        off = self.migrate(self.base(first), other, memo=False)
        self.assertEqual((off["exit"], off["memo"]), (0, "off"), f"M6: {off['output']}")

        broken = self.tree("broken", {"999_memo_broken.sql": "SELECT no_such_column FROM ops.schema_migrations;\n"})
        for _ in range(2):
            failed = self.migrate(self.base(first), broken)
            self.assertNotEqual(failed["exit"], 0)
            self.assertEqual(failed["memo"], "miss", "M5")


class RepoTest(unittest.TestCase):
    def test_each_repository_is_a_fresh_copy_of_the_checkout(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            deploy_repo.copy_tree(tmp / "expected", deploy_repo.SOURCE)
            first, second = deploy_repo.Repo(tmp / "first"), None
            first.write("backend/sql/999_only_here.sql", "SELECT 1;\n")
            changed = first.commit("one scenario's change")
            second = deploy_repo.Repo(tmp / "second")
            # R1, R2: contents and modes, and nothing of the first scenario's commit.
            same = subprocess.run(["diff", "-r", "-q", "--exclude=.git", str(tmp / "expected"), str(second.path)], capture_output=True, text=True)
            self.assertEqual((same.returncode, same.stdout), (0, ""), same.stderr)
            for path in (tmp / "expected").rglob("*"):
                if path.is_file():
                    twin = second.path / path.relative_to(tmp / "expected")
                    self.assertEqual(bool(twin.stat().st_mode & 0o100), bool(path.stat().st_mode & 0o100), twin)
            self.assertNotEqual(second.head, changed)
            self.assertEqual(deploy_repo.git(second.path, "rev-parse", "HEAD"), second.head)
            self.assertEqual(deploy_repo.git(second.path, "status", "--porcelain"), "")
            self.assertEqual(deploy_repo.git(second.path, "branch", "--show-current"), "main")
            self.assertEqual(deploy_repo.git(second.path, "remote"), "")


if __name__ == "__main__":
    unittest.main()
