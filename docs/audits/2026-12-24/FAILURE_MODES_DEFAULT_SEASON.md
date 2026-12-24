# Failure modes: the season the site opens on, from January to June

Written before the code (24 December 2026). Tests: `backend/api/test/read-api.test.mjs`, `tests/default-season.test.mjs`.

The site opened on the latest season with a match already played. A calendar-year league's "2027" is filed under 2027/2028, so the first one
to start in January (in 2026: São Paulo on the 10th, Colombia on the 16th) moved every page to 2027/2028 in the middle of the European
season. Ligue 1 and the rest of 2026/2027 were then read as an archive: no forecast, no live, no matches to come on the home page.

**The rule.** A season opens with its first league that starts from July on. A calendar-year league never opens it. The data decide the
day; in 2027 it should be the first European qualifiers of July.

## A. The default season

- **A1.** From January to June 2027, whatever 2027 league has started: 2026/2027.
- **A2.** The first match of a competition that starts from 1 July 2027: 2027/2028 that day, and not the day before.
- **A3.** A calendar published ahead does not open its season.
- **A4.** A base that holds calendar-year leagues alone: the latest one started. Nothing started: the latest season. Nothing at all: none.

- **A5.** In July, a league whose new season is not collected yet: its page stays on its last season. The page knew the competitions of the
  open season alone, and called the others « inconnue ».

## B. The calendar-year leagues, from January to June

They play in 2027/2028 while the site is on 2026/2027.

- **B1.** The calendar shows every match of the day: with all competitions, or one of these leagues, a day from January to June is read in both
  seasons.
- **B2.** The Top 7 Europe + UEFA, where the site opens, and the days from July to December: the same request as before, to the byte.
- **B3.** The next season is not in the base yet: one season is read.
- **B4.** MLS chosen in the calendar: its Sprint Season too.
- **B5.** The page of a league opens on its last season that has started: Brazil on 2027 from its first match, on 2026 the day before.
- **B6.** An edition asked for by the address is kept, and so is a season of the site other than its default.
- **B7.** Ligue 1 and every league with one season in progress: nothing changes.
- **B8.** The first HTML holds the start of these leagues: the page does not open on 2026 and then move.
- **B9.** In June, after the last European match, the calendar of all competitions still opens on today.

## Not covered

- The home page reads one season. With all competitions, or a bar of calendar-year leagues only, it shows no match of a 2027 league until July.
  The followed teams' next matches do not depend on the season, and stay.
- The page of a club or a player opens on the site's season: a Brazilian club on 2026, with 2027/2028 in its selector.

## Checked in the browser (24 December 2026)

The site of this branch on 10 February 2027: the public API, with Brazil's 2027 season open since 27 January, and the clock set to that day.

| Page | Former rule | This rule |
|---|---|---|
| Home, Top 7 Europe + UEFA | 2027/2028, « Aucun match terminé disponible » | 2026/2027, the week's results |
| Calendar, Top 7 Europe + UEFA | 2027/2028, 0 match | 2026/2027, 6 matches |
| Ligue 1 | « Compétition inconnue ou indisponible » | 2026/2027 |
| Brazil | — | 2027, its table after two rounds |
| Calendar, all competitions | — | 34 matches, 3 of them Brazilian |
