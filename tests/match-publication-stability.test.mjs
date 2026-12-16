/**
 * A match page must not abort and replay its in-flight reads when a stale SSR manifest
 * refreshes in the background with a newer publicationVersion (WORKLOG 15 Dec 2026:
 * 16–21 requests and 6 cancelled reads instead of 9–12 on a finished match).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { selectMatchManifest } from "../dashboard/frontend/src/services/season-version.js";
import { matchResourceKey } from "../dashboard/frontend/src/services/match-resources.js";

const manifestOf = (version, extra = {}) => ({
  storage: "aws-relational",
  publicationVersion: version,
  defaultSeason: "2026/2027",
  seasons: [{ id: "2026/2027", chunks: [] }],
  competitions: [{ id: "l_1Isor4", name: "Bundesliga" }],
  ...extra,
});

test("same match keeps its initial publication token when the manifest refreshes in the background", () => {
  const ssr = manifestOf("30166866");
  const live = manifestOf("30166867");
  const held = selectMatchManifest(
    { detailId: "m_4dn4R5", requestedVersion: null, manifest: ssr },
    { detailId: "m_4dn4R5", requestedVersion: null, manifest: live },
  );
  assert.equal(held, ssr);
  assert.equal(
    matchResourceKey(held, "summary", "m_4dn4R5"),
    matchResourceKey(ssr, "summary", "m_4dn4R5"),
  );
  assert.equal(
    matchResourceKey(held, "section", "m_4dn4R5", "events", "native", 0),
    matchResourceKey(ssr, "section", "m_4dn4R5", "events", "native", 0),
  );
});

test("a slim manifest upgrading to full on the same match adopts the full catalogue without churning keys", () => {
  const slim = manifestOf("30166866", {
    _slim: true,
    _slimSeason: "2026/2027",
    seasons: [{ id: "2026/2027", chunks: [] }],
  });
  const full = manifestOf("30166867", {
    seasons: [
      { id: "2026/2027", chunks: [] },
      { id: "2025/2026", chunks: [] },
    ],
  });
  const upgraded = selectMatchManifest(
    { detailId: "m_4dn4R5", requestedVersion: null, manifest: slim },
    { detailId: "m_4dn4R5", requestedVersion: null, manifest: full },
  );
  assert.equal(upgraded._slim, undefined);
  assert.equal(upgraded.seasons.length, 2);
  assert.equal(upgraded.publicationVersion, "30166866");
  assert.equal(
    matchResourceKey(upgraded, "summary", "m_4dn4R5"),
    matchResourceKey(slim, "summary", "m_4dn4R5"),
  );
});

test("switching to another match, leaving match detail, or changing ?v= adopts the live manifest", () => {
  const ssr = manifestOf("30166866");
  const live = manifestOf("30166867");
  const prev = { detailId: "m_4dn4R5", requestedVersion: null, manifest: ssr };

  assert.equal(
    selectMatchManifest(prev, { detailId: "m_2MOmPS", requestedVersion: null, manifest: live }),
    live,
  );
  assert.equal(
    selectMatchManifest(prev, { detailId: null, requestedVersion: null, manifest: live }),
    live,
  );
  assert.equal(
    selectMatchManifest(prev, { detailId: "m_4dn4R5", requestedVersion: "99", manifest: live }),
    live,
  );
});

test("an initially missing or unversioned manifest adopts the first real manifest cleanly", () => {
  const live = manifestOf("30166867");
  assert.equal(
    selectMatchManifest(null, { detailId: "m_4dn4R5", requestedVersion: null, manifest: live }),
    live,
  );
  assert.equal(
    selectMatchManifest(
      { detailId: "m_4dn4R5", requestedVersion: null, manifest: null },
      { detailId: "m_4dn4R5", requestedVersion: null, manifest: live },
    ),
    live,
  );
  assert.equal(
    selectMatchManifest(
      { detailId: "m_4dn4R5", requestedVersion: null, manifest: { storage: "legacy" } },
      { detailId: "m_4dn4R5", requestedVersion: null, manifest: live },
    ),
    live,
  );
});
