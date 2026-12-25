"""Probable line-up: the eleven with the most minutes in the last five matches, injured and suspended players out."""


def probable(players: list[dict], last_matches: list[dict], out: set[str]) -> list[str]:
    minutes = {p["id"]: 0 for p in players if p["id"] not in out}
    for m in last_matches[-5:]:
        for pid, played in m["minutes"].items():
            if pid in minutes:
                minutes[pid] += min(played, 90)
    return [pid for pid, _ in sorted(minutes.items(), key=lambda x: (-x[1], x[0]))[:11]]
