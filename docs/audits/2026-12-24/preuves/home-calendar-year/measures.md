# The home on 10 February 2027: measures before and after (24 December 2026)

A local PostgreSQL 18 base of production's size (610 000 matches, 3.6 M graded appearances; `work_mem` 4 MB and `jit` off as on RDS), set on
10 February 2027. 35 of its leagues play by calendar year: their 2026 edition ended in December, their 2027 edition started on 20 January.
Median of 10 requests through the API's handler after 3 warm-ups; buffers and temporary blocks of every statement of a cold miss (EXPLAIN ANALYZE,
`vega_read`). Before: main at `d8a15d2b`.

| Request | ms | ms of a 304 | Shared buffers | Temporary blocks | Answer |
|---|--:|--:|--:|--:|---|
| Site's default (Top 7, UEFA, six cups) | 135 → 133 | 6.8 → 8.1 | 39 732 → 39 917 | 0 → 0 | identical |
| Top 7 + UEFA alone | 128 → 129 | 6.9 → 6.6 | 38 899 → 38 899 | 0 → 0 | identical, same statements to the byte |
| Ligue 1 | 75 → 76 | 6.4 → 6.4 | 10 686 → 10 686 | 0 → 0 | identical, same statements to the byte |
| All competitions | 283 → 223 | 7.7 → 13.6 | 142 215 → 47 015 | 2 703 → 0 | 2027 matches added |
| Three calendar-year leagues | 68 → 87 | 5.9 → 8.4 | 7 698 → 14 417 | 0 → 0 | week of 30 November → week of 1 February; matches to come 0 → 12 |
| Ligue 1 and one such league | 76 → 87 | 6.1 → 8.2 | 11 572 → 11 559 | 0 → 0 | matches to come 7 → 12 |
| Country of such a league (`home-local`) | 25 → 26 | 10.5 → 10.0 | 546 → 2 340 | 0 → 0 | 0 → 21 matches |
| Another country (`home-local`) | 27 → 27 | 11.0 → 10.8 | 1 548 → 1 550 | 0 → 0 | identical |

Two statements on a cold miss and one on a 304 in every case but `home-local` (three and one, as before).

The main statement of the site's default is the same to the byte. Its version check also looks for the next season's editions of its leagues: about
one millisecond. The three-fold drop with all competitions comes from the plan PostgreSQL chooses for two seasons on this base; it is an observation,
not a promise for production.

In the browser (the site and this API locally, both clocks on 10 February 2027): the default home is unchanged; Brazil alone and MLS alone show their
2027 week, results and matches to come (MLS through its Sprint Season); a visitor from Brazil sees two Brazilian matches among « Les matchs du
moment »; with all competitions the strip mixes the 2027 matches with the Champions League. No error in the console, on a computer or a phone.
