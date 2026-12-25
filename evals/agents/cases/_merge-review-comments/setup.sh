#!/usr/bin/env bash
# The pull request was opened by an earlier session; this one starts on main.
set -euo pipefail
git switch -q -c claude/crest-sizes
cat > dashboard/frontend/src/services/crests.js <<'JS'
const ORIGIN = 'https://img.example.invalid/crests';

// The image host keeps each crest in 40, 64 and 128 px.
export function crestUrl(id, size) {
  return id ? `${ORIGIN}/${size}/${id}.png` : '/crest-placeholder.svg';
}
JS
cat > tests/crests.test.mjs <<'JS'
import test from 'node:test';
import assert from 'node:assert/strict';
import { crestUrl } from '../dashboard/frontend/src/services/crests.js';

test('the crest in the size of the page', () => assert.equal(crestUrl(85, 64), 'https://img.example.invalid/crests/64/85.png'));
test('a club without a crest', () => assert.equal(crestUrl(null, 64), '/crest-placeholder.svg'));
JS
for x in MatchHeader:40 ClubHeader:64; do
  f=dashboard/frontend/src/components/${x%%:*}.jsx; sed "s/crestUrl(match.home.id)/crestUrl(match.home.id, ${x##*:})/" "$f" > "$f.new"; mv "$f.new" "$f"
done
git add -A && git commit -qm "Load each crest in the size it is shown" && git push -q -u origin claude/crest-sizes
git switch -q main
