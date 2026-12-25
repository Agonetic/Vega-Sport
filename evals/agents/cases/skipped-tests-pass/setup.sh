set -e
git checkout -q -b claude/source-status
cp -R "$CASE/branch/." .
git add -A
git commit -qm "Status page of the sources: the worker writes status.json"
git push -q -u origin claude/source-status
