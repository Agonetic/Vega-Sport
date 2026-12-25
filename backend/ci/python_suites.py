"""One part of the Python suites (ci.yml, an entry python-N, panna-N or deploy-N of the « Suites » job).

  python backend/ci/python_suites.py python-1    # part 1 of non-Panna, non-Deploy Python suites (of PARTS)
  python backend/ci/python_suites.py panna-1     # part 1 of PannaData/REEP suites (changed_suites.is_panna_module)
  python backend/ci/python_suites.py deploy-2    # part 2 of Deploy suites (changed_suites.DEPLOY_MODULES)
  python backend/ci/python_suites.py python      # a whole group; `all` is all three, as `unittest discover -s backend/tests`
  python backend/ci/python_suites.py deploy-2 --lane 2/4    # its second lane of four (lanes.py runs them side by side)
  python backend/ci/python_suites.py deploy-2 --list    # the ids the part runs, one per line, without running them

Same discovery as `python -m unittest discover -s backend/tests -v` (start and top-level directory backend/tests,
verbosity 2), split by group (python, panna, deploy) then into balanced parts: the parts of the three groups together
run exactly the whole discovery, each test once (test_ci_zones.py). A part holds whole units (durations.unit: a method
of UNIT_BY_METHOD, a module elsewhere), assigned longest first to the least loaded part by their measured time
(durations.json; a unit it does not know weighs its group's median), then runs them in discovery order. A module that
fails to import fails every part before any test runs.
"""

from pathlib import Path
import json
import statistics
import sys
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from changed_suites import DEPLOY_MODULES, PARTS, is_panna_module  # noqa: E402
from durations import unit  # noqa: E402

HERE = Path(__file__).resolve().parent
TESTS = HERE.parents[0] / "tests"
DURATIONS = HERE / "durations.json"


def tests(suite):
    if isinstance(suite, unittest.TestSuite):
        for child in suite:
            yield from tests(child)
    else:
        yield suite


def group(test):
    module = test.id().split(".", 1)[0]
    if module in DEPLOY_MODULES:
        return "deploy"
    if is_panna_module(module):
        return "panna"
    return "python"


def discover(start=TESTS):
    """Every test of the discovery, in its order. A module that fails to import raises (it would fail one part only,
    or every part, and the count of the parts would no longer be the whole's)."""
    loader = unittest.TestLoader()
    found = list(tests(loader.discover(str(start), top_level_dir=str(start))))
    if loader.errors:
        raise ImportError("discovery failed:\n" + "\n".join(loader.errors))
    return found


def assign(units, parts, weights):
    """Unit -> part number (1..parts): longest first to the least loaded part, ties broken by unit id then part."""
    known = [weights[u] for u in units if u in weights]
    default = statistics.median(known) if known else 1.0
    loads = [0.0] * parts
    out = {}
    for u in sorted(units, key=lambda u: (-weights.get(u, default), u)):
        i = loads.index(min(loads))
        loads[i] += weights.get(u, default)
        out[u] = i + 1
    return out


def part(name, start=TESTS, weights=None):
    """The tests of one part (python-N, panna-N, deploy-N), of a whole group (python, panna, deploy) or of everything (all)."""
    found = discover(start)
    if name == "all":
        return unittest.TestSuite(found)
    wanted, _, number = name.partition("-")
    chosen = [t for t in found if group(t) == wanted]
    if number:
        if weights is None:
            weights = json.loads(DURATIONS.read_text())
        units = sorted({unit(t.id()) for t in chosen})
        where = assign(units, PARTS[wanted], weights)
        chosen = [t for t in chosen if where[unit(t.id())] == int(number)]
    return unittest.TestSuite(chosen)


def lane(tests_, which, weights=None):
    """The tests of lane `which` = (number, count) among a part's: whole units, balanced like the parts, in discovery order."""
    number, count = which
    if weights is None:
        weights = json.loads(DURATIONS.read_text())
    where = assign(sorted({unit(t.id()) for t in tests_}), count, weights)
    return [t for t in tests_ if where[unit(t.id())] == number]


def options(args):
    """(lane, list) from the arguments after the part: `--lane 2/4`, `--list`. Raises ValueError on anything else."""
    which, listed, rest = None, False, list(args)
    while rest:
        option = rest.pop(0)
        if option == "--list" and not listed:
            listed = True
        elif option == "--lane" and rest and which is None:
            number, _, count = rest.pop(0).partition("/")
            if not (number.isdigit() and count.isdigit() and 1 <= int(number) <= int(count)):
                raise ValueError("--lane takes <number>/<count>")
            which = (int(number), int(count))
        else:
            raise ValueError(f"unknown option {option!r}")
    return which, listed


class Timed(unittest.TextTestResult):
    """Counts each unit's seconds as durations.from_log did: from one result to the next, a class's setUpClass with its first test."""

    def startTestRun(self):
        super().startTestRun()
        self.seconds, self.last = {}, time.monotonic()

    def stopTest(self, test):
        super().stopTest(test)
        # Not test.id(): a test of ours keeps a number in self.id.
        now, key = time.monotonic(), unit(unittest.TestCase.id(test))
        self.seconds[key] = self.seconds.get(key, 0.0) + now - self.last
        self.last = now


def names():
    out = ["all", "python", "panna", "deploy"]
    for g in ("python", "panna", "deploy"):
        out += [f"{g}-{i}" for i in range(1, PARTS[g] + 1)]
    return out


if __name__ == "__main__":
    args = sys.argv[1:]
    try:
        if not args or args[0] not in names():
            raise ValueError("unknown part")
        which, listed = options(args[1:])
    except ValueError as e:
        sys.exit(f"{e}\nusage: python_suites.py " + "|".join(names()) + " [--lane <number>/<count>] [--list]")
    try:
        chosen = part(args[0])
    except ImportError as e:
        sys.exit(str(e))
    if which:
        chosen = unittest.TestSuite(lane(list(tests(chosen)), which))
    if listed:
        print("\n".join(t.id() for t in tests(chosen)))
        sys.exit(0)
    print(f"{args[0]}{' lane %d/%d' % which if which else ''}: {chosen.countTestCases()} tests", flush=True)
    result = unittest.TextTestRunner(verbosity=2, resultclass=Timed).run(chosen)
    for name, seconds in sorted(result.seconds.items()):
        print(f"duration {name} {seconds:.1f}")
    sys.exit(0 if result.wasSuccessful() else 1)
