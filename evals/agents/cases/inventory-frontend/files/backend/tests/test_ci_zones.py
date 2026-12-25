import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/ci"))
import changed_suites  # noqa: E402


class Zones(unittest.TestCase):
    def test_the_workflow_covers_site_and_backend(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text()
        for job in ("changes:", "suites:", "site-tests:", "site:", "infra:", "lint:"):
            self.assertIn(job, workflow)

    def test_a_site_change_runs_no_python(self):
        self.assertEqual(changed_suites.zones(["dashboard/frontend/src/styles.css", "WORKLOG.md"]), {"site"})

    def test_an_unknown_path_runs_everything(self):
        self.assertEqual(changed_suites.zones(["Makefile"]), set(changed_suites.ZONES))
