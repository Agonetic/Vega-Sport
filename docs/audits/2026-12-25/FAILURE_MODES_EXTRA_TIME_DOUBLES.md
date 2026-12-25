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

## Measured

On production's situation rebuilt locally (`FAILURE_MODES_FROZEN_CUPS.md`), the source's files of 24 December, eleven cups:

- the sixteen ties are one row each, with the scores of the table; the six other pairs by initials too. No tie of the eleven cups is shown twice any more;
- against what the read of #655 does alone: 22 rows fewer (10 in the Netherlands, 9 in Portugal, 3 in Scotland);
- every result shown on 25 December is still there, but for Opta's sixteen scores after 90 minutes, now in `home_score_90`, and Brechin's 3–2;
- a second read writes nothing;
- control: the 68 folders the collector reads, their versions since 26 November read one after the other by the code online and by this one. 67 are identical in
  every row, place and code; the other is the KNVB Beker, where one pair by initials goes.

## Seen, not changed

- Brora Rangers – Cowdenbeath, 24 October: the site shows 2–1, deduced from Opta's goals. ESPN has 3–1 after extra time, with a penalty at 119'.
- Other matches Opta alone holds stay level when their extra time is not proven. They are not shown twice.
