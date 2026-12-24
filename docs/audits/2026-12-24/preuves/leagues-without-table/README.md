# The fifteen leagues without a table: what was found, what each gets (24 December 2026)

Sources read on 24 December: the public API (the fixtures production serves), Opta's public fixtures file (`peteowen1/pannadata`, `opta_fixtures.parquet` of
12:25 UTC), open-matchday's tables as production serves them, SportScore's public widget (one read a league), RSSSF for Malta and Cyprus 2025/26.

| League | Cause | After |
|---|---|---|
| Azerbaijan, Armenia, Bosnia, Tunisia | the official table was never asked for | official table (SportScore) |
| Bulgaria | the same, and 93 of 175 matches in the other copy | 82 → 179 matches, official table |
| Ukraine | the same, and 174 of 239 matches elsewhere | 65 → 238 matches, official table |
| Hungary | the same, and 196 of 197 | 1 → 198 matches, official table |
| North Macedonia | the same, and 85 of 85 | 0 → 90 matches, official table |
| Slovenia | no official source found | computed (ten clubs, four meetings, no split) |
| Malta | SportScore stops at the opening round's eleven matches | computed phase by phase |
| Cyprus | the 2026/27 matches are in no source we collect | 2025/26, final table, computed |
| New Zealand | the regional leagues and the championship in one edition | the 2026 national championship, computed |
| Iceland, Ireland, UAE | Opta's empty twin of a league that has its table | one entry, the twin's 2021–2023 seasons kept |

## The official tables against the results

Each row (played, won, drawn, lost, goals, points) against the same club's results in Opta's file: Bosnia 10 of 10; Ukraine 14 of 16, Hungary 10 of 12, Tunisia
9 of 16, Azerbaijan 8 of 12 and Armenia 8 of 12, where the others are one match ahead; Bulgaria and North Macedonia one round ahead of the file. The real import
(`sportscore.run`, every check on) accepts the eight on a base holding the whole calendar.

## The matches moved, on production's situation rebuilt locally

One read of open-matchday (`open_matchday.save`) moves 557 matches: 97 in Bulgaria, 197 in Hungary, 90 in North Macedonia, 173 in Ukraine, none in Bosnia. No match is
lost, none is held twice, the second read moves nothing. 36 to 166 ms a league. A first version of the rule doubled Bosnia (its two copies share no club) and three
Ukrainian matches (moved fixtures); both cases are now tests.

## The computed tables

Malta 2025/26 gives RSSSF's opening tables (both groups) and closing table (before the groups) line by line; twelve results of May 2026 are missing at the
source, so that season shows no table. Malta 2026/27 after eleven matches is SportScore's, 12 rows of 12. Cyprus 2025/26 has RSSSF's points (87, 69… 35, 33, 5). New Zealand
2026 is SportScore's championship: nine rows equal, the two finalists differ by the final, which SportScore's table leaves out as this one does.
