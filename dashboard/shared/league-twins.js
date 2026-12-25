/**
 * One league, two competitions in the base (docs/audits/2026-12-24/FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md, C). `league` is
 * the one listed, with its table; `id` is Opta's own, whose matches went to the first one: it only holds older seasons.
 */
export const LEAGUE_TWINS = Object.freeze([
  { league: "l_1TTHxD", id: "l_v0000299" }, // Iceland
  { league: "l_1eJSA7", id: "l_v0000301" }, // Ireland
  { league: "l_0aEfof", id: "l_v0000337" }, // United Arab Emirates
]);
export const twinOf = (id) =>
  LEAGUE_TWINS.find((twin) => twin.league === id || twin.id === id);
/**
 * The folders of open-matchday that copy a league the site has (backend/vega/sources/open_matchday.py: COPIES_OPTA, and
 * COVERED for the others), and the copy's own id where a page can still ask for it.
 */
export const LEAGUE_COPIES = Object.freeze({
  "BEL_2_challenger-pro-league": "l_1pQOHK",
  l_v0000253: "l_1pQOHK",
  "BIH_1_wwin-liga": "l_v0000267",
  "BUL_1_efbet-liga": "l_v0000270",
  "HUN_1_nb-i": "l_v0000312",
  "IRE_1_premier-division": "l_1eJSA7",
  l_v0000245: "l_1eJSA7",
  "ISL_1_besta-deild-karla": "l_1TTHxD",
  l_v0000246: "l_1TTHxD",
  "ISR_1_premier-league": "l_16Sq13",
  l_v0000348: "l_16Sq13",
  "MKD_1_1-mfl": "l_v0000308",
  "TUR_2_1-lig": "l_1BFfna",
  l_v0000251: "l_1BFfna",
  "UKR_1_premier-league": "l_v0000344",
});
