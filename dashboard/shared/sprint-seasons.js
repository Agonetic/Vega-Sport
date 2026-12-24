/**
 * The short season a league plays before it changes calendar: a competition of its own in the base
 * (backend/vega/seasons.py, SPRINTS), and one of the league's seasons on the site. MLS plays two seasons that
 * start in 2027: this one from February to May, then 2027-28 from July.
 */
export const SPRINT_SEASONS = Object.freeze([
  {
    league: "l_0eg6C9",
    id: "l_MLS27S",
    season: "2027",
    from: "2027-02-01",
    until: "2027-07-01",
  },
]);
export const sprintOf = (id) =>
  SPRINT_SEASONS.find((sprint) => sprint.league === id || sprint.id === id);
