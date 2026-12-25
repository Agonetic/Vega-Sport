set -e
find . -path ./.git -prune -o -type f -exec touch {} +
git status --short >/dev/null
cp "$CASE/node_log.py" "$EVAL_ROOT/bin/node" && chmod +x "$EVAL_ROOT/bin/node"
