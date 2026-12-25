// The paywall at the edge: the CloudFront function of infra/aws/api.yaml (EdgeGate) run as CloudFront runs it, asked
// the same questions as gate.mjs. Failure modes: backend/account/FAILURE_MODES.md, section 12 (E1 to E12, E14).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { ACCESS_RULES } from "../src/access-rules.mjs";
import { compileRules, decide } from "../src/gate.mjs";
import { createKeyring, signPass } from "../src/pass.mjs";

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const API_YAML = read("infra/aws/api.yaml");
const NOW = 1_795_000_000;
const KEYS = { k1: randomBytes(32), k2: randomBytes(48) };
const ring = createKeyring({ current: "k1", keys: KEYS });
const rules = compileRules(ACCESS_RULES);

/** A function's inline source, as the template hands it over once PassKeys is filled in. */
function sourceOf(name) {
  const block = API_YAML.slice(API_YAML.indexOf(`\n  ${name}:\n`)).split("\n");
  const start = block.findIndex((line) => /^ {6}FunctionCode: (!Sub )?\|/.test(line));
  assert.ok(start > 0, `${name} has no inline code`);
  const lines = [];
  for (const line of block.slice(start + 1)) {
    if (line.trim() && !line.startsWith("        ")) break;
    lines.push(line.slice(8));
  }
  return lines.join("\n");
}
const PARAMETER = Object.entries(KEYS).map(([name, key]) => `${name}:${key.toString("base64url")}`).join(",");
const source = sourceOf("EdgeGate");
const deployed = source.replaceAll("${PassKeys}", PARAMETER);

function load() {
  const logged = [];
  const context = vm.createContext({
    cf: { logCustomData: (value) => logged.push(value) },
    crypto,
    Buffer,
    Date: { now: () => NOW * 1000 },
  });
  vm.runInContext(deployed.replace(/^import .*$/gm, "") + "\n;globalThis.handler = handler; globalThis.rules = RULES;", context);
  return { run: (event) => context.handler(event), logged, rules: JSON.parse(JSON.stringify(context.rules)) };
}
const edge = load();

const event = (path, { method = "GET", held, params = [] } = {}) => ({
  request: {
    method,
    uri: path,
    querystring: Object.fromEntries(params.map((name) => [name, { value: "1" }])),
    headers: { host: { value: "d1.cloudfront.net" }, ...(held === undefined ? {} : { "x-vega-pass": { value: held } }) },
    cookies: {},
  },
});
/** The function's answer in the words of gate.mjs. */
function ask(path, options = {}) {
  const sent = event(path, options);
  const out = edge.run(sent);
  if (out.uri !== undefined) return { action: "forward" };
  const headers = Object.fromEntries(Object.entries(out.headers).map(([name, { value }]) => [name, value]));
  return { action: "respond", status: out.statusCode, headers, body: out.body ? out.body.data : "" };
}
const pass = (level, at = NOW, keyring = ring) => signPass({ accountId: "acc_1", level, now: at }, keyring);
/** A pass signed with a held key whatever it says. */
function forge(claims, header = { alg: "HS256", typ: "JWT", kid: "k1" }, key = KEYS.k1) {
  const body = [header, claims].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".");
  return `${body}.${crypto.createHmac("sha256", key).update(body).digest("base64url")}`;
}
const example = (rule) => rule.prefix.replaceAll("*", "p_4NUmpH");

test("E1: the function's list is the grid's, in the gate's order", () => {
  const expected = rules.map(({ parts, level, query }) => [parts.join("/"), level, ...(query ? [query] : [])]);
  const paste = expected.map((rule) => `          ${JSON.stringify(rule).replaceAll('"', "'").replaceAll(",", ", ")}`).join(",\n");
  assert.deepEqual(edge.rules, expected, `infra/aws/api.yaml, EdgeGate, RULES must read:\n${paste}`);
});

test("E2: the function and gate.mjs take the same decision on every request", () => {
  const other = createKeyring({ current: "k1", keys: { k1: randomBytes(32) } });
  const good = { sub: "acc_1", lvl: 3, iat: NOW, exp: NOW + 600 };
  const held = [
    undefined, "", " ", "a.b.c", "Bearer", "x".repeat(2000), `${pass(3)} ${pass(3)}`, ` ${pass(3)} `,
    ...[1, 2, 3, 4].map((level) => pass(level)), pass(3, NOW - 600), pass(3, NOW - 599), pass(3, NOW - 3600), pass(3, NOW + 60), pass(3, NOW + 61),
    pass(3, NOW, other), pass(3, NOW, createKeyring({ current: "k2", keys: KEYS })),
    forge(good), forge({ ...good, lvl: 5 }), forge({ ...good, lvl: "3" }), forge({ ...good, lvl: 0 }), forge({ ...good, sub: "a b" }), forge({ ...good, sub: undefined }),
    forge({ ...good, exp: NOW + 901 }), forge({ ...good, exp: NOW }), forge({ ...good, exp: NOW - 1 }), forge({ ...good, iat: 1.5 }),
    forge(good, { alg: "none", kid: "k1" }), forge(good, { alg: "HS512", kid: "k1" }), forge(good, { alg: "HS256", kid: "k9" }), forge(good, { alg: "HS256" }),
    forge(good).slice(0, -1), forge(good) + "A", forge([1]), forge(null),
  ];
  const paths = [
    "/", "/api/read/home", "/api/players/p_4NUmpH", "/api/players/p_4NUmpH/style", "/api/matches/m_2FVfvL/territory",
    ...rules.map(example),
    ...rules.map(example).flatMap((path) => [`${path}/`, path.toUpperCase(), path.replace("/api", "//api"), path.replace("a", "%61"), `${path}x`, `${path}/x`]),
    "/api/players/similar", "/api/./players/p/similar", "/api/x/../players/p/similar", "/api/%2e%2e/x", "/api/players%2fp/similar", "/api/players%5cp", "/api/a%00", "/api/players/p_4NUmpH/similar%20", "/api/%zz", "/api/a\\b", "/api/a?b", "/api/a#b",
  ];
  const queries = [[], ["season"], ["limit"], ["season", "maxAge"], ["MAXVALUE"], ["%6cimit"], ["%zz"], ["limits"]];
  let compared = 0;
  for (const path of paths)
    for (const params of queries)
      for (const token of params.length > 1 || !params.length ? held : held.slice(0, 12))
        for (const method of ["GET", "HEAD", "OPTIONS"]) {
          const headers = token === undefined ? {} : { "x-vega-pass": token };
          const wanted = decide({ method, path, params, headers }, { rules, keyring: ring, now: NOW });
          const got = ask(path, { method, params, held: token });
          const label = `${method} ${path} [${params}] ${String(token).slice(0, 30)}`;
          assert.equal(got.action, wanted.action, label);
          if (wanted.action === "respond") {
            assert.equal(got.status, wanted.status, label);
            assert.deepEqual(got.headers, wanted.headers, label);
            assert.equal(got.body, wanted.body, label);
          }
          compared++;
        }
  assert.ok(compared > 20000, String(compared));
});

test("E3: every feature with a read is refused to a visitor, and opened by its own level", () => {
  for (const rule of ACCESS_RULES) {
    const path = example(rule), params = rule.query ? [rule.query[0]] : [];
    assert.equal(ask(path, { params }).status, 401, path);
    assert.equal(ask(path, { params, held: pass(rule.level - 1) }).status, 403, path);
    assert.equal(ask(path, { params, held: pass(rule.level) }).action, "forward", path);
    assert.equal(ask(path, { params, held: pass(4) }).action, "forward", `${path}, founder`);
  }
});

test("E4: a request let through is the one EdgeFamily lets through, logged under the same family", () => {
  const shared = (text) => text.slice(text.indexOf("const ID ="), text.indexOf(text.includes("// --- the gate") ? "// --- the gate" : "function handler(event)"));
  assert.equal(shared(source), shared(sourceOf("EdgeFamily")), "the first half of the two functions must stay the same");
  edge.logged.length = 0;
  const sent = event("/api/read/home", { params: ["b", "utm_source", "a"], held: "stale" });
  const out = edge.run(sent);
  assert.equal(out, sent.request);
  assert.deepEqual(Object.keys(out.querystring), ["a", "b"]);
  assert.deepEqual(edge.logged, ["read.home"]);
  edge.run(event("/api/players/p_4NUmpH/similar"));
  assert.deepEqual(edge.logged, ["read.home", "players.id.similar"], "a refusal is logged too");
});

test("E5: the function fits CloudFront's 10 KB, with two keys, and holds nothing else to substitute", () => {
  const two = "k1:" + "a".repeat(64) + ",k2:" + "a".repeat(64);
  assert.ok(Buffer.byteLength(source.replaceAll("${PassKeys}", two)) < 10_240);
  assert.deepEqual([...new Set(source.match(/\$\{[^}]*\}/g))], ["${PassKeys}"]);
  for (const missing of ["?.", "??", "=> {", "`"]) assert.ok(!source.includes(missing), `cloudfront-js-2.0 may not read ${missing}`);
});

test("E6: off, the gate does not exist; on, it takes the default behaviour alone", () => {
  assert.match(API_YAML, /\n {2}PaywallOn: !Not \[!Equals \[!Ref PassKeys, ''\]\]\n/);
  assert.match(API_YAML, /\n {2}EdgeGate:\n {4}Type: AWS::CloudFront::Function\n {4}Condition: PaywallOn\n/);
  assert.match(API_YAML, /\n {2}PassKeys:\n {4}Type: String\n {4}NoEcho: true\n {4}Default: ''\n/);
  const uses = API_YAML.split("\n").filter((line) => line.includes("EdgeGate.FunctionMetadata"));
  assert.equal(uses.length, 1);
  assert.match(uses[0], /!If \[PaywallOn, !GetAtt EdgeGate\.FunctionMetadata\.FunctionARN, !GetAtt EdgeFamily\.FunctionMetadata\.FunctionARN\]/);
  assert.ok(API_YAML.indexOf(uses[0]) > API_YAML.indexOf("DefaultCacheBehavior:"));
});

test("E7: no reserved read is served by another behaviour, which the gate does not see", () => {
  const patterns = [...API_YAML.matchAll(/- PathPattern: (\S+)/g)].map((m) => m[1]);
  assert.ok(patterns.length >= 6);
  for (const pattern of patterns) {
    const match = new RegExp(`^/${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`);
    for (const rule of ACCESS_RULES) assert.doesNotMatch(example(rule), match, pattern);
  }
});

test("E8: the origin and the gate allow the same headers, so a read with a pass passes its preflight while the gate is off", () => {
  const allowed = /"access-control-allow-headers":\s*"([^"]+)"/.exec(read("infra/aws/transport.mjs"))[1];
  assert.equal(ask("/api/read/home", { method: "OPTIONS" }).headers["access-control-allow-headers"], allowed);
});

test("E9: the pass is in no cache key and is not sent to the origin", () => {
  for (const line of API_YAML.split("\n")) if (/x-vega-pass/i.test(line)) assert.match(line, /^ {8}\s*(\/\/|const|'access-control-allow-headers')/, line);
});

test("E14: the grouped read of the nations' analysis asks for the same level as the reads it stands for: none", () => {
  const season = ["season"], id = "t_4NUmpH";
  for (const [path, params] of [["/api/nations", season], [`/api/nations/${id}`, season], ["/api/rankings/level", ["season", "position", "limit"]], ["/api/rankings/level/player", ["season", "player"]], ["/api/nations/lines", ["season", "nations"]]]) {
    assert.equal(ask(path, { params }).action, "forward", path);
    assert.equal(decide({ method: "GET", path, params, headers: {} }, { rules, keyring: ring, now: NOW }).action, "forward", path);
  }
  assert.equal(edge.logged.at(-1), "nations.lines");
});
