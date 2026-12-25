import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


class Zones(unittest.TestCase):
    def test_the_workflow_covers_site_and_backend(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text()
        for job in ("site:", "lint:", "suites:"):
            self.assertIn(job, workflow)
