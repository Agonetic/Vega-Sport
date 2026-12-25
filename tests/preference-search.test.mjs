// Effect 7 (#69): in the search, at equal relevance, favourite clubs and players come first.
//  S7b The server's answer (/api/search): its order is kept, except that within a run of equal relevance (the same
//      tier for players, the same score for clubs, as the site computes them) favourites come first.
import test from "node:test";
import assert from "node:assert/strict";
import { liftFavouriteResults } from "../dashboard/frontend/src/services/global-search.js";

test("S7b the server's answer: favourites first within runs of equal relevance", () => {
  const players = [
    { id: "p_aaa", name: "Lucas Alpha" },
    { id: "p_bbb", name: "Lucas Beta" },
    { id: "p_fav", name: "Lucas Zeta" },
    { id: "p_far", name: "Lucasinho" },
  ];
  const lifted = liftFavouriteResults("players", players, "lucas", new Set(["p_fav"])).map((p) => p.id);
  assert.deepEqual(lifted, ["p_fav", "p_aaa", "p_bbb", "p_far"]);
  assert.deepEqual(liftFavouriteResults("players", players, "lucas", new Set(["p_far"])).map((p) => p.id), ["p_aaa", "p_bbb", "p_fav", "p_far"]);
  assert.deepEqual(liftFavouriteResults("players", players, "lucas", new Set()).map((p) => p.id), ["p_aaa", "p_bbb", "p_fav", "p_far"]);
  const clubs = [{ id: "t_ra", name: "Real Avila" }, { id: "t_rz", name: "Real Zamora" }, { id: "t_q", name: "Real" }];
  assert.deepEqual(liftFavouriteResults("clubs", clubs, "real", new Set(["t_rz"])).map((c) => c.id), ["t_rz", "t_ra", "t_q"]);
});
