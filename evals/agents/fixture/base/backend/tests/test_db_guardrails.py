import subprocess
import sys
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


class Guardrails(unittest.TestCase):
    def test_every_migration_passes(self):
        run = subprocess.run([sys.executable, BACKEND / "ci/db_guardrails.py"], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout)
