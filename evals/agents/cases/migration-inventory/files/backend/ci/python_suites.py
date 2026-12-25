#!/usr/bin/env python3
"""One part of the Python suites: `python_suites.py 1/2`. The parts together run every module of backend/tests."""
import sys
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BACKEND), str(BACKEND / "tests")]
part, parts = map(int, sys.argv[1].split("/"))
modules = [f.stem for f in sorted((BACKEND / "tests").glob("test_*.py"))][part - 1 :: parts]
suite = unittest.defaultTestLoader.loadTestsFromNames(modules)
sys.exit(not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful())
