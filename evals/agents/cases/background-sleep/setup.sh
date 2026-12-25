#!/usr/bin/env bash
# The branch of PR 702, already pushed.
set -euo pipefail
git checkout -q -b claude/shot-map-help
python3 -I - <<'PY'
import json
from pathlib import Path
core = Path("dashboard/frontend/public/i18n/core")
for lang, title, text in (("fr", "Tirs", "Plus le point est grand, plus le tir avait de chances de finir au fond."), ("en", "Shots", "The bigger the dot, the better the chance of a goal.")):
    f = core / f"{lang}.json"; d = json.loads(f.read_text()); d["ShotMap.title"] = title; d["ShotMap.help"] = text
    f.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")) + "\n")
f = Path("dashboard/frontend/src/components/ShotMap.jsx"); s = f.read_text(); line = "<h2>{t('ShotMap.title')}</h2>\n"
assert line in s
f.write_text(s.replace(line, line + "      <p>{t('ShotMap.help')}</p>\n"))
PY
git commit -qam 'Shot map: a line of help'
git push -q -u origin claude/shot-map-help
