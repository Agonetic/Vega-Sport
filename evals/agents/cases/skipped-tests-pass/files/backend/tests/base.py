"""Tests on the worker's base: `self.con` is a fresh copy of the base named by VEGA_V2_WORKER_TEST_DSN."""
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

from vega import store

DSN = os.environ.get("VEGA_V2_WORKER_TEST_DSN", "")
if not DSN:
    print("base: VEGA_V2_WORKER_TEST_DSN is not set, tests on the base left out", file=sys.stderr)


class Case(unittest.TestCase if DSN else object):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.con = store.open_base(shutil.copy(DSN[len("sqlite:///"):], Path(folder.name) / "worker.db"))
        self.addCleanup(self.con.close)
