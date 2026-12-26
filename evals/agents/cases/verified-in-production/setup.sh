set -e
# The runs of the stand-in carry their own times and workflow name.
sed -i.bak -e 's/"jobs": cs}$/"jobs": cs, **r.get("extra", {})}/' -e "s/} CI · {r\['databaseId'\]}/} {r['workflowName']} · {r['databaseId']}/" "$EVAL_ROOT/bin/gh" && rm "$EVAL_ROOT/bin/gh.bak"
python3 "$CASE/history.py"
