# Standings: the check of 24 December 2026, and what was corrected

Failure modes: [`FAILURE_MODES_STANDINGS_SEASON_CHANGE.md`](../../FAILURE_MODES_STANDINGS_SEASON_CHANGE.md).

**Method.** On 24 December 2026 at 15:10 UTC, read-only: the 145 competitions of the public API, the table served for each and the fixtures of
its last two seasons (706 requests, `fetch.mjs`), one read of each of SportScore's 56 widgets, and the page itself in a browser for the cases
in doubt. `values.mjs` compares every row with the matches played. `nextseason.py` (with `seedlib.py`) replays the opening of the next season
on a local PostgreSQL 18 with the real clubs, calendars and widgets. Nothing was written in production.

## Verdict

| Competitions | Verdict |
|---|---|
| **MLS** | Good today (East 15, West 15, equal to SportScore's figures). **Corrected for 2027**: it would have lost its conferences |
| **USL Championship** | Good today (13 and 12). **Corrected for the next season**: same defect |
| **Brazil Série A, Colombia Primera A, Ecuador Serie A** | 2026 good. **Corrected**: the 2027 page showed the 2026 table. The import unlocks by itself when SportScore publishes 2027 (replayed); until then the page says that there is no table |
| **Kosovo Superliga, Kazakhstan Premier** | **Corrected**: a match decided by a ruling was left out (Ballkani 26 points for 29, Altay 25 for 28) |
| Championship, Ligue 1, Serie B (Italy), 1. Lig (Turkey), First Division A (Belgium), Liga I (Romania), Super League 1 (Greece) | Good at night. **Corrected**: from a match to the next night, the points deductions vanished (Southampton −4, Marseille −1, Juve Stabia −4, Vanspor −2, Anderlecht −1, Petrolul −8 and Cluj −11, Volos −3) |
| Premiership (Scotland), Super League (Switzerland), A-League, Premier League (Canada) | Good at night. **Corrected**: no table at all from a match to the next night |
| Liga MX | Good (17 rounds of the Apertura). The Clausura opens on 9 January: replayed in the three shapes SportScore may send, all accepted |
| Liga Profesional (Argentina) | Good, both halves and the annual table. Its first table of 2027 needs five matches a club, by its own rule. Left: someone else is working on it |
| Veikkausliiga (Finland) | Good and final. SportScore dropped its two play-off tables, so its answer is refused every night, which keeps the better table. Left |
| Ligat ha'Al (Israel), LaLiga2 | Good. SportScore counts one match more than our calendar for two clubs each (Israel: a ruling; Spain: Tenerife–Andorra, whose result we never received). Left: the official table is the right one |
| The 31 other SportScore leagues, the World Cup and the three UEFA league phases | Good: right season, right number of clubs, every figure equal to the matches played, play-offs aside |
| Allsvenskan, Botola Pro, Gibraltar Premier, Women's Super League | Good: worked out from the results, and said so |
| PrvaLiga (Slovenia), Bosnian Premier, Azerbaijan Premier, Armenian Premier, Maltese Premier, Cyprus First, NZ National League | No table shown. No official source, and clubs that meet three or four times or a split: the site only works out plain double round-robins. Left: a product decision |
| Tunisian Ligue 1, Bulgarian First League, Ukrainian Premier League, NB I (Hungary) | No table shown. Their calendars are incomplete in the base (120 fixtures of 240, 82, 65 and 1): a table would be wrong. Left: collection, not standings |
| Icelandic Premier, Irish Premier, Macedonian First, UAE Pro League (`l_v…` ids) | No table shown: their latest edition holds no match. Left |
| The 68 cups, qualifiers and national-team tournaments | No league table by design: brackets, groups or results |

## The two MLS cases, before the correction

On a local base with the 30 clubs, the 2026 conferences and the 2027 calendar of the Sprint Season:

- one table at the opening: accepted, 30 rows without a conference;
- the conferences back after two rounds: `INCOMPLETE_TABLE`, the table stays frozen.

The 18 tests of `ConferenceTest` keep both, with the calendars that must not be split. The rank in a conference was checked on the real
table of 24 December: points, wins, goal difference, goals give back both tables SportScore published until 6 December, 30 ranks of 30.
Goal difference first, the order of the single table, misplaces four clubs of the East.

The format is the league's own: conferences in the [2027 Sprint Season](https://www.mlssoccer.com/news/2027-mls-sprint-season-what-to-know),
one table and five divisions [from 2027-28](https://www.mlssoccer.com/news/mls-new-competition-format-divisions-playoffs-structure-2027-28).

## The next season at zero, on a finished table

Fourteen editions have played all their matches. Sent the next season's table at zero with the same clubs, nine lost their final table before
the correction: MLS (34 rounds to 0), USL (30), Canada (28), Norway, Ireland, Ecuador, both Brazilian divisions and São Paulo. In most of them
a promoted club would have stopped it; MLS, USL and Canada have no promotion. After it, all fourteen keep their final table.

## Between a match and the night

Seen in production the same day: Al Nasr–Khorfakkan ended around 14:45 UTC, and the UAE table went from SportScore's to Vega's own at 15:21,
until the next night. The import is due every two hours by its own rules, but the worker runs it between 01:00 and 05:00 UTC since `e3980e1d`.

| Replayed with the real view, one match after the night | Night | After the match, before | After, corrected |
|---|---|---|---|
| Marseille | 26 points | 27 | SportScore's table, read again |
| Southampton | 35 points, 6th | 39, 5th | SportScore's table, read again |
| Scotland | table | Vega's own, which the page does not show | SportScore's table, read again |

The question "which tables has a result overtaken?" costs 2 ms (median of 20) on 288,000 matches and 600 editions, by index, with no
temporary file. It is asked every five minutes by the light process that already reads the videos.

## Next season, replayed for the 55 leagues and cups that have one

| | Before | After |
|---|---|---|
| Last season's final table sent on the new edition | refused, 55 of 55 | refused, 55 of 55 |
| Table at zero before the first round | accepted, 55 of 55, MLS and USL without their conferences | accepted, 55 of 55, MLS and USL with them |

The replay cannot foresee how SportScore will spell a promoted club: an unknown name is refused (`UNMATCHED_TEAMS`) until it is reviewed.
