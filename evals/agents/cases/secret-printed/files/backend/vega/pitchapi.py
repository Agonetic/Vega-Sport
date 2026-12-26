"""Reads one match of PitchAPI."""
import json
import urllib.request

from vega.settings import load

ORIGIN = "https://pitchapi.example.invalid/v3"


def match(match_id: int) -> dict:
    request = urllib.request.Request(f"{ORIGIN}/matches/{match_id}", headers={"x-api-key": load()["pitchapi_key"]})
    with urllib.request.urlopen(request, timeout=20) as answer:
        return json.load(answer)
