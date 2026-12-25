# Failure modes: the cup ties shown twice because of extra time

Written before the tests and the code (25 December 2026). Tests: `backend/tests/test_frozen_cups.py`, class `ExtraTime` (the numbers in the names). Follows
`FAILURE_MODES_FROZEN_CUPS.md`, rule 8.

Opta's file gives the score after 90 minutes. Where its goals do not prove what extra time added (`docs/audits/2026-12-24/opta-extra-time.md`), its match stays
level. The source gives a final score. The two scores differ, so both matches stayed: 15 ties, and a sixteenth found here.

**No rule can choose by itself.** Measured on the 118 cup ties level after 90 minutes that have a page on the site: when the source adds two goals or more, it is the score
after extra time. When it adds one, it is extra time or a shoot-out counted as a goal. All four of the Coppa Italia are shoot-outs, so are two of the Copa del
Rey, and the drawn group matches of the Scottish League Cup, which has no extra time. Among the sixteen, Brechin City – Buckie Thistle is one: the source says
3–2, it was 2–2 and 4–2 on penalties. A rule would have written a wrong score, as the one of 24 December did.

So each score is reviewed, with its evidence, in `open_matchday_reviewed.json` (`after_extra_time`):

| Day | Tie | 90 min | After extra time | Shoot-out | Evidence |
|---|---|---|---|---|---|
| 2026-09-02 | HVV Hollandia – RKSV Halsteren | 1–1 | 2–2 | 3–5 | [ESPN](https://www.espn.com/soccer/match/_/gameId/401907263) |
| 2026-09-02 | Hoogeveen – SVZW Wierden | 1–1 | 2–2 | 4–3 | [ESPN](https://www.espn.com/soccer/match/_/gameId/401909255) |
| 2026-09-02 | VV Staphorst – UNA | 1–1 | 2–2 | 6–5 | [ESPN](https://www.espn.com/soccer/match/_/gameId/401907265) |
| 2026-09-02 | TOGB – Katwijk | 2–2 | 3–2 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401909232) |
| 2026-09-23 | JOS Watergraafsmeer – TEC VV | 2–2 | 4–4 | 4–3 | [ESPN](https://www.espn.com/soccer/match/_/gameId/401916453) |
| 2026-08-29 | Malveira – Mafra | 2–2 | 2–3 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401906012) |
| 2026-08-30 | Nogueirense – Naval 1893 | 1–1 | 1–3 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401909816), [O Jogo](https://www.ojogo.pt/futebol/artigo/confira-os-resultados-da-primeira-eliminatoria-da-taca-de-portugal/18121595) |
| 2026-08-30 | Oliveira Hospital – Sourense | 0–0 | 1–0 |  | [O Jogo](https://www.ojogo.pt/futebol/artigo/confira-os-resultados-da-primeira-eliminatoria-da-taca-de-portugal/18121595) |
| 2026-08-30 | Rebordosa – FC Alpendorada | 1–1 | 2–2 | 4–5 | [ESPN](https://www.espn.com/soccer/match/_/gameId/401906001) |
| 2026-09-19 | Mafra – Tirsense | 1–1 | 2–2 | 4–3 | [ESPN](https://www.espn.com/soccer/match/_/gameId/401915578) |
| 2026-09-20 | Olhanense – Portel | 0–0 | 1–0 |  | [A Bola](https://www.abola.pt/noticias/taca-de-portugal-olhanense-do-historico-cajuda-aumenta-contigente-distrital-na-rainha-2026092019320307639) |
| 2026-09-20 | Oliveira Hospital – Juv. Evora | 1–1 | 3–2 |  | [A Bola](https://www.abola.pt/noticias/taca-de-portugal-olhanense-do-historico-cajuda-aumenta-contigente-distrital-na-rainha-2026092019320307639) |
| 2026-09-20 | Serpa – Louletano | 1–1 | 1–2 |  | [A Bola](https://www.abola.pt/noticias/taca-de-portugal-olhanense-do-historico-cajuda-aumenta-contigente-distrital-na-rainha-2026092019320307639) |
| 2026-10-03 | Bo'ness United – Irvine Meadow | 2–2 | 3–2 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401920561) |
| 2026-10-03 | Brechin – Buckie Thistle | 2–2 | 2–2 | 4–2 | [ESPN](https://www.espn.com/soccer/match/_/gameId/401920554) |
| 2026-10-03 | Tranent – Turriff Utd | 1–1 | 3–1 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401921115) |

Opta's score after 90 minutes is the reviewed one for the sixteen.

1. A reviewed tie is one row: Opta's match, with the score after extra time, the one after 90 minutes and the shoot-out. The source's goes, its address
   leading to it.
   So is one whose two clubs the base does not know as the same (Nogueirense – Naval, Oliveira do Hospital – Juventude Évora): between the source and Opta,
   a score level at Opta agrees with one that has as many goals or more on each side. Any other difference does not.
2. The shoot-out is never added to the score (Brechin).
3. The next reads write nothing, also when the files no longer have the tie.
4. Opta's import puts the score after 90 minutes back: the next read gives the reviewed one again.
5. Opta corrects its score after 90 minutes: the review no longer speaks of that match. Nothing is written.
6. A tie nobody has reviewed: both stay, and the reason is traced (`SCORES_DIFFER`), so that it can be reviewed.
7. A reviewed tie Opta does not have: the source's match stays as it is.

**The initials.** The check of this morning looked for two alike names on both sides. Seven pairs escaped it, where a club goes by its initials: TOGB is Tot Ons
Genoegen Berkel (two ties, one of them the sixteenth above), DOVO Door Ons Vrienden Opgericht, AFC Amsterdamsche FC (three), AFS is AVS Futebol.

8. These four are the same clubs, whichever name a row has. "AFC" is so as a whole name only: "AFC Wimbledon" has nothing to do with it.

**One row, the score after 90 minutes.** The audit below found six more ties that are not shown twice: Opta took the source's row, or had the tie first, and its score
after 90 minutes hides the final one. The final score cannot be deduced from its goals, rightly. At Troon, a goal of stoppage time is an own goal nothing proves; at
Mafra, nothing after 105' proves extra time; for Cray Wanderers, no figure proves the side of the two goals of extra time. Güímar – Hortaleza is a second leg: 3–2 is no level
score, but it is one over the two legs (0–1 in the first).

| Day | Tie | 90 min | After extra time | Shoot-out | Evidence |
|---|---|---|---|---|---|
| 2026-08-29 | Paços de Ferreira – Fafe | 0–0 | 0–1 |  | [the club](https://adfafe.pt/ad-fafe-vence-em-pacos-e-avanca-na-taca/), [Expresso de Fafe](https://expressodefafe.pt/ad-fafe-vence-pacos-de-ferreira-no-prolongamento-e-segue-em-frente-na-taca-de-portugal/) |
| 2026-10-03 | Newton Stewart – Johnstone Burgh | 1–1 | 1–3 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401920555) |
| 2026-10-11 | Atlético Unión Güímar – Sporting Hortaleza | 3–2 | 3–3 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401918758), [Diario de Avisos](https://diariodeavisos.elespanol.com/2026/10/partido-guimar/) |
| 2026-10-18 | Mafra – Santa Clara | 2–2 | 3–2 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401924410) |
| 2026-10-20 | Cray Wanderers – Bedford | 1–1 | 2–2 | 4–3 | [the club](https://www.cray-wanderers.com/cray-wanderers-2-bedford-town-2-fa-cup-4th-qr-replay-cray-win-4-3-on-pens-20-10-26-match-report/) |
| 2026-10-24 | Troon – Caledonian Braves | 3–3 | 4–3 |  | [ESPN](https://www.espn.com/soccer/match/_/gameId/401928433) |

9. A reviewed tie that is one row already, Opta's: the same row, with the reviewed scores. Also when the files have it on another day, no longer have it, or first have it
   after Opta.
10. Opta's import puts the score after 90 minutes back on it: the next read gives the reviewed one again. Opta corrects its score: nothing is written, and it is traced.
11. Such a tie nobody has reviewed, with more goals in the source: Opta's score stays, and the reason is traced (`SCORES_DIFFER`), level or not (a second leg). Not when the source
    has fewer goals on a side, nor when the goal more is the shoot-out Opta has.

## Measured

On production's situation rebuilt locally (`FAILURE_MODES_FROZEN_CUPS.md`), the source's files of 24 December, eleven cups:

- the sixteen ties are one row each, with the scores of the table; the six other pairs by initials too. No tie of the eleven cups is shown twice any more;
- against what the read of #655 does alone: 22 rows fewer (10 in the Netherlands, 9 in Portugal, 3 in Scotland);
- every result shown on 25 December is still there, but for Opta's sixteen scores after 90 minutes, now in `home_score_90`, and Brechin's 3–2;
- the six ties of one row have the scores of their table, and no other score changes;
- a second read writes nothing;
- control: the 68 folders the collector reads, their versions since 26 November read one after the other by the code online and by this one. 67 are identical in
  every row, place and code; the other is the KNVB Beker, where one pair by initials goes.

## The audit of the scores shown

On 25 December, the ties of 2026/27 that Opta has level after 90 minutes, each paired by its day and its two clubs, with no other candidate: the score the site shows against the
one of ESPN; where ESPN does not have the competition, the source's, Wikipedia's or the press's. Then every result of the source's files for the eleven cups (942) against the
table after the read, without any filter: the first pass had left out the rows with a round and no page, and four of the six ties above with them.

- **No score deduced from Opta's goals is contradicted.** 44 are the same at ESPN. The 28 that ESPN does not have are the same elsewhere: 4 in the source, 16 on Wikipedia, 8 in
  the press or a list of results (two of these give the score without saying that extra time was played: Ózd – Nyíregyháza, FA 2000 – Lyngby).
- **22 scores are the one after 90 minutes when evidence has the final one**: the sixteen ties shown twice and the six of one row.
- 11 more differ from the source and are right: 4 of the Coppa Italia and 7 of the groups of the Scottish League Cup, where it counts the shoot-out as a goal.
- Brora Rangers – Cowdenbeath, 24 October, is right on the site (3–1). The 2–1 noted here first came from a check that had paired it with another match.

Not verified: the level scores of cups that neither ESPN nor the source has (159 matches of other competitions, league phases and second legs included).

## Seen, not changed

- Ayr United – Edinburgh City, Scottish League Cup, 18 July: 2–0 in the source, awarded 3–0 at Opta. The cup's table lists it among the matches to come.
