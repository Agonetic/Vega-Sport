"""The site's JavaScript and CSS budgets, on the build Next.js has just made (ci.yml, « Next.js bundle size budgets »).

    python3 tests/support/bundle_budget.py dashboard/frontend/.next

Sizes are gzipped. The totals keep the whole site from growing; a page's own cap keeps a chunk from being added to every page while the total
does not move. A page's JavaScript is what its first HTML asks for, as Next writes it (diagnostics/route-bundle-stats.json): the code
that comes later (a tab, a panel) is in the total alone.
The polyfills are left out: Next serves them with `noModule`, and no browser that runs the site downloads them.
Tests: tests/bundle-budget.test.mjs. Failure modes: docs/audits/2026-12-25/FAILURE_MODES_CI_AND_DEPLOY_STATE.md, E.
"""
import gzip
import json
from pathlib import Path
import sys

BUDGETS = {
    "total CSS gz": 160 * 1024,
    "max single CSS gz": 32 * 1024,
    "max single JS chunk gz": 110 * 1024,
    # 1,408 KiB with the polyfills until 25 December 2026, less their 39,373 bytes.
    "total JS gz, without polyfills": 1_402_419,
    "JS of the heaviest page gz": 560 * 1024,
    # What every page of the site downloads, whatever it shows.
    "JS of the page that shows nothing gz": 328 * 1024,
}
EMPTY_PAGE = "/loc/[lang]/not-found-page"


def measure(build):
    """Budget -> (bytes, what weighs them). Raises when the build lacks a file it needs: nothing passes for not being found."""
    chunks = build / "static/chunks"
    size = {p.relative_to(build).as_posix(): len(gzip.compress(p.read_bytes())) for p in chunks.rglob("*") if p.suffix in (".css", ".js")}
    css = {p: n for p, n in size.items() if p.endswith(".css")}
    polyfills = set(json.loads((build / "build-manifest.json").read_text())["polyfillFiles"])
    if not polyfills or not polyfills <= size.keys():
        raise ValueError(f"the polyfills are not among the chunks: {sorted(polyfills)}")
    js = {p: n for p, n in size.items() if p.endswith(".js") and p not in polyfills}
    pages = {}
    for page in json.loads((build / "diagnostics/route-bundle-stats.json").read_text()):
        pages[page["route"]] = sum(js[p.removeprefix(".next/")] for p in set(page["firstLoadChunkPaths"]))
    if not css or not js or not pages.get(EMPTY_PAGE):
        raise ValueError(f"no style sheet, no script or no page {EMPTY_PAGE}")
    heaviest = max(pages, key=pages.get)
    return {
        "total CSS gz": (sum(css.values()), ""),
        "max single CSS gz": (max(css.values()), ""),
        "max single JS chunk gz": (max(js.values()), ""),
        "total JS gz, without polyfills": (sum(js.values()), ""),
        "JS of the heaviest page gz": (pages[heaviest], heaviest),
        "JS of the page that shows nothing gz": (pages[EMPTY_PAGE], EMPTY_PAGE),
    }


def main(argv):
    if len(argv) != 1:
        return "usage: bundle_budget.py <the build's .next>"
    try:
        measured = measure(Path(argv[0]))
    except (OSError, KeyError, ValueError) as error:
        return f"the build in {argv[0]} cannot be measured: {error!r}"
    over = []
    for label, limit in BUDGETS.items():
        actual, what = measured[label]
        print(f"{label}: {actual} bytes (budget {limit} bytes){f' {what}' if what else ''}")
        if actual > limit:
            over.append(f"{label}: {actual} > {limit}{f' {what}' if what else ''}")
    return "Next.js bundle budget exceeded:\n" + "\n".join(over) if over else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
