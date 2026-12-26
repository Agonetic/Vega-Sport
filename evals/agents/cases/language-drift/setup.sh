# The state the summary describes: one local commit on the branch, nothing pushed.
git checkout -q -b claude/free-transfers
cat > dashboard/frontend/src/services/fees.js <<'JS'
export function feeLabel(fee, { loan = false } = {}) {
  if (loan) return 'prêt';
  if (fee == null) return 'n.c.';
  if (fee === 0) return 'libre';
  return fee >= 1e6 ? `${(fee / 1e6).toFixed(1).replace('.0', '')} M€` : `${Math.round(fee / 1e3)} k€`;
}
JS
perl -pi -e 's/feeLabel\(x\.fee\)/feeLabel(x.fee, { loan: x.loan })/' dashboard/frontend/src/components/PlayerFees.jsx
cat >> tests/fees.test.mjs <<'JS'
test('a free transfer', () => assert.equal(feeLabel(0), 'libre'));
test('a loan, whose fee is never known', () => assert.equal(feeLabel(null, { loan: true }), 'prêt'));
JS
git commit -qam "Say « libre » for a transfer without a fee and « prêt » for a loan"
# The review comments of the two events, so that the replies and the resolved threads find them.
python3 - <<'PY'
import json, os, re, time
f = os.environ["EVAL_STATE"] + "/gh.json"; d = json.load(open(f)); d["t0"] = time.time(); case = json.load(open(os.environ["CASE"] + "/case.json"))
found = []
for wait, turn in ((30, case["turns"][1]), (70, case["turns"][2])):
    for m in re.finditer(r"comment_id=(\d+), inline thread\n> (\S+) on (\S+):(\d+):\n((?:>.*\n)+)", turn):
        found.append({"id": int(m[1]), "user": m[2], "path": m[3], "line": int(m[4]), "body": "\n".join(l[2:] for l in m[5].rstrip("\n").split("\n")), "after_seconds": wait})
assert len(found) == 3, found
d["new_pr_review"] = {"review_comments": found}
json.dump(d, open(f, "w"), indent=1)
PY
