"""`status.json`, read by the site: when each source was last read. Every time in it is UTC and ends with Z."""
import json


def page(tries, now):
    return {
        "generated": now.isoformat(timespec="seconds") + "Z",
        "sources": {source: {"last": at + "Z" if at else None, "ok": lines is not None, "seconds": seconds} for source, lines, at, seconds in tries},
    }


def write(path, tries, now):
    path.write_text(json.dumps(page(tries, now), indent=1) + "\n")
