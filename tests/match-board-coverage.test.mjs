import test from "node:test";
import assert from "node:assert/strict";
import { board } from "./support/match-board.mjs";
import { renderToStaticMarkup, defaultI18nContext as fr } from "./support/render-component.mjs";

const rating = (name, minutes, rank, grade, gradeExact) => ({ name, playerId: "p_" + name, minutes, rank, grade, gradeExact, teamId: "H" });
const named = (name) => (node) => node.type?.name === name;
const pickBall = (view) => view.fire(named("Segments"), "onChange", "ball");

test("The Board prints the match grade out of ten from its exact value", async (t) => {
  const ratings = [rating("One", 90, 1, 84.5, 84.46), rating("Two", 60, 2, 84.3, 84.33)];
  const { view } = await board(t, { ratings });
  const best = renderToStaticMarkup(view.find(named("Best")));
  assert.equal(best.split(fr.t("ui.vegaGradeOutOf10")).length - 1, 2);
  assert.equal((best.match(/>8[.,]4<\/span>/g) ?? []).length, 2);
});

test("The Board's five best grades respect published rank and the 60-minute minimum", async (t) => {
  const ratings = [
    rating("Sub", 25, 1, 99), rating("Two", 90, 3, 84.3, 84.31), rating("One", 60, 2, 84.3, 84.33),
    ...[4, 5, 6, 7].map((n) => rating("Player" + n, 61, n, 80 - n)),
  ];
  const { page, view, ranking, opened } = await board(t, { ratings });
  const node = view.find(named("Best"));
  const best = await page.mount(node.type, node.props);
  assert.deepEqual(best.all((e) => e.type === "strong").map((e) => e.props.children), ["One", "Two", "Player4", "Player5", "Player6"]);
  assert.equal(ranking.get("p_Sub").grade, 99);
  await best.fire((e) => e.type === "button");
  assert.deepEqual(opened, ["m_tester:p_One"]);
});

test("A finished board with no shots describes the empty Ball selection without requesting actions", async (t) => {
  const { view, calls } = await board(t);
  await pickBall(view);
  assert.equal(calls.includes("advanced/actions"), false);
  assert.ok(renderToStaticMarkup(view.find(named("Missing"))).includes(fr.t("ui.noData")));
});

const shot = { id: "s", teamId: "H", minute: 10, period: "FirstHalf" };
test("A disabled Ball read for a locked visitor stays behind its gate", async (t) => {
  const { view, calls } = await board(t, { access: "locked", shots: [shot] });
  await pickBall(view);
  assert.equal(calls.includes("advanced/actions"), false);
  assert.equal(renderToStaticMarkup(view.find((e) => e.props.feature === "matchAnalysis" && e.props.says === "ball")), "locked");
});

test("An enabled action read still distinguishes waiting, retry and no compatible data", async (t) => {
  const actionRead = { loading: true, data: null, read: {} };
  const { view, calls } = await board(t, { shots: [shot], actionRead });
  await pickBall(view);
  const text = () => renderToStaticMarkup(view.find(named("Missing")));
  assert.ok(calls.includes("advanced/actions"));
  assert.equal(text(), "");
  const retry = () => {};
  Object.assign(actionRead, { loading: false, read: { error: true, retry } });
  await view.fire(named("Segments"), "onChange", "teams");
  await pickBall(view);
  assert.ok(text().includes(fr.t("errors.retry")));
  assert.equal(view.find(named("Missing")).props.read.retry, retry);
  actionRead.read = { value: null };
  await view.fire(named("Segments"), "onChange", "teams");
  await pickBall(view);
  assert.ok(text().includes(fr.t("ui.noData")));
});

test("The Board uses the same complete appearance ranking as the summary", async (t) => {
  const appearance = (name, minutes, gradeZ) => ({
    ...rating(name, minutes, null, 73), id: "m_tester:p_" + name, matchId: "m_tester", gradeZ,
  });
  const appearances = [
    appearance("Sub", 59, 3),
    appearance("Two", 65, 1),
    appearance("One", 60, 2),
  ];
  const { view, page, opened } = await board(t, { appearances });
  const node = view.find(named("Best"));
  const best = await page.mount(node.type, node.props);
  assert.deepEqual(best.all((e) => e.type === "strong").map((e) => e.props.children), ["One", "Two"]);
  await best.fire((e) => e.type === "button");
  assert.deepEqual(opened, ["m_tester:p_One"]);
});

test("A five-player summary list still defers to the complete published rankings", async (t) => {
  const ratings = Array.from({ length: 8 }, (_, i) => rating("Player" + i, 90, i + 1, 90 - i));
  const leaders = ratings.slice(3).map((r, i) => ({ ...r, gradeZ: 1 - i / 10 }));
  const { view, page } = await board(t, { leaders, ratings });
  const node = view.find(named("Best"));
  const best = await page.mount(node.type, node.props);
  assert.deepEqual(best.all((e) => e.type === "strong").map((e) => e.props.children), ratings.slice(0,5).map((r) => r.name));
});
