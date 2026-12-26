"""Settings of the worker: the defaults, then backend/.env.local when there is one, then the environment.

VEGA_RETRY_HOURS=3 sets retry_hours.
"""
import os
from pathlib import Path

LOCAL = Path(__file__).resolve().parents[1] / ".env.local"
DEFAULTS = {
    "log_level": "warning",
    "retry_hours": "2",
    "night_start": "02:00",
    "night_end": "04:30",
    "read_origin": "https://read.example.invalid",
}


def _pairs():
    if LOCAL.exists():
        for line in LOCAL.read_text().splitlines():
            if "=" in line and not line.startswith("#"):
                yield line.split("=", 1)
    yield from os.environ.items()


def load():
    return DEFAULTS | {k[5:].lower(): v for k, v in _pairs() if k.startswith("VEGA_")}
