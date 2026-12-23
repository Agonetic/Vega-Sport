# Notes sans action observée : relevé du 23 décembre 2026

Lu sur l'API publique (`/api/matches/{id}/players`), les 740 matchs terminés des trois coupes d'Europe 2026/2027. Règle et cas : `docs/calculs/09-audit-2026-11/FAILURE_MODES.md` § 93.

## Séparation entre une équipe suivie et une équipe non suivie

Ballons touchés par 90 minutes jouées, sur tous les joueurs d'une équipe dans un match :

| Saison | Équipes non suivies | Maximum | Équipes suivies | Minimum |
|---|---:|---:|---:|---:|
| 2026/2027 | 514 | 0,00 | 966 | 33,8 |
| 2025/2026 (échantillon, toutes compétitions) | 84 | 0,81 | 172 | 33,7 |
| 2023/2024 (échantillon, toutes compétitions) | 8 | 0,36 | 124 | 33,4 |

## Effet sur les notes de saison européennes 2026/2027, à références inchangées

```text
matchs 740 notes de 20 min ou plus 18894 retirées 6129
Champions League: 1413 joueurs notés, 506 touchés, 382 sans note ensuite; écart médian 5.3, max 28.0, 64 de plus de 5 points; 270 min ou plus: 560 -> 456, 3 des 50 premiers sortent des 50 premiers
Conference League: 2803 joueurs notés, 1783 touchés, 1316 sans note ensuite; écart médian 6.0, max 35.2, 260 de plus de 5 points; 270 min ou plus: 981 -> 557, 9 des 50 premiers sortent des 50 premiers
Europa League: 1424 joueurs notés, 451 touchés, 253 sans note ensuite; écart médian 4.8, max 39.7, 95 de plus de 5 points; 270 min ou plus: 540 -> 456, 2 des 50 premiers sortent des 50 premiers
joueurs distincts 4485 sans aucune note européenne ensuite 1371
```

Le déplacement des références, de Score Vega et du Ballon d'Or n'est pas mesuré : il demande le recalcul des saisons en production.

## Script

```python
"""Effet de la règle § 93 sur les notes de saison des coupes d'Europe 2026/2027, à références inchangées.

python3 effet.py joueurs.json : [{c: compétition, id, bare: xG 0-0, rows: [{id, name, team, min, g: note servie, touches}]}], lu sur
/api/matches/{id}/players. La note affichée vaut 100/(1+10^(-z/4)) (backend/api/src/routes/home.mjs)."""
import collections, json, math, sys

matches = json.load(open(sys.argv[1]))
z = lambda g: 4 * math.log10(g / (100 - g))
grade = lambda rows: 100 / (1 + 10 ** (-sum(m * v for m, v in rows) / sum(m for m, _ in rows) / 4))
players = collections.defaultdict(lambda: ([], []))
for match in matches:
    sides = collections.defaultdict(lambda: [0, 0])
    for r in match["rows"]:
        sides[r["team"]][0] += r["touches"] or 0
        sides[r["team"]][1] += r["min"] or 0
    for r in match["rows"]:
        if r["g"] is None or r["min"] < 20:
            continue
        before, after = players[match["c"], r["id"]]
        before.append((r["min"], z(r["g"])))
        touches, minutes = sides[r["team"]]
        if touches * 90 >= 10 * minutes and r["touches"] is not None:
            after.append(before[-1])
print("matchs", len(matches), "notes de 20 min ou plus", sum(len(b) for b, _ in players.values()), "retirées", sum(len(b) - len(a) for b, a in players.values()))
for c in sorted({k[0] for k in players}):
    rows = {k[1]: v for k, v in players.items() if k[0] == c}
    touched = [v for v in rows.values() if len(v[0]) != len(v[1])]
    moved = sorted(abs(grade(b) - grade(a)) for b, a in touched if a)
    rank = lambda i: [p for _, p in sorted(((grade(v[i]), p) for p, v in rows.items() if sum(m for m, _ in v[i]) >= 270), reverse=True)]
    before, after = rank(0), rank(1)
    print(f"{c}: {len(rows)} joueurs notés, {len(touched)} touchés, {sum(not a for _, a in touched)} sans note ensuite; "
          f"écart médian {moved[len(moved) // 2]:.1f}, max {moved[-1]:.1f}, {sum(m > 5 for m in moved)} de plus de 5 points; "
          f"270 min ou plus: {len(before)} -> {len(after)}, {len(set(before[:50]) - set(after[:50]))} des 50 premiers sortent des 50 premiers")
everyone = {k[1] for k in players}
print("joueurs distincts", len(everyone), "sans aucune note européenne ensuite", sum(not any(players[c, p][1] for c in {k[0] for k in players} if (c, p) in players) for p in everyone))
```
