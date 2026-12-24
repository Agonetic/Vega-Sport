# How fast the tools open, 24 December 2026

Failure modes: `docs/FAILURE_MODES_TOOLS.md`, section 11. Tests: `tests/tool-speed.test.mjs` (written before the code) and `tests/e2e/tool-speed.e2e.mjs`.

## In production, before (17:01 to 17:26 UTC)

Direct link, empty cache, medians of 5 loads on a computer and 4 on a simulated iPhone (Chrome, 390 px, 4G at 9 Mb/s and 170 ms, processor 4 times slower). One connection, no physical iPhone. « Useful »: the tool's own content is on screen. « Jump »: cumulative layout shift; 0.1 is good, over 0.25 is poor.

| Page | Useful, computer | Useful, iPhone | Jump, iPhone |
|---|---:|---:|---:|
| Players' list (control) | 0.5 s | 0.8 s | 0.00 |
| Pépites | 1.1 s | 2.8 s | 0.80 |
| Comparer | 1.0 s | 2.5 s | 0.84 |
| A duel | 2.0 s | 4.2 s | 1.01 |
| Styles de jeu | 3.6 s | 5.6 s | 0.04 |
| Précision | 1.2 s | 2.9 s | 0.05 |

The API works out the list of Pépites in 0.7 to 3.6 s when its cache has expired (`server-timing`, 4 reads).

## Before and after, on one machine

Both builds served locally, loads interleaved, same slow-phone profile, medians of 4. These times compare the two builds; they are not production's.

| Page | iPhone, before | iPhone, after | Computer, before | Computer, after | Downloaded, iPhone |
|---|---:|---:|---:|---:|---|
| Players' list (control) | 1.05 s | 1.05 s | 0.23 s | 0.22 s | 737 → 737 KB |
| Pépites | 3.64 s | 2.90 s | 1.78 s | 0.77 s | 1,223 → 960 KB |
| Comparer | 3.39 s | 3.16 s | 1.01 s | 0.96 s | 1,078 → 1,011 KB |
| A duel | 5.30 s | 5.06 s | 2.56 s | 2.26 s | 1,958 → 1,865 KB |
| Styles de jeu | 8.18 s | 3.13 s | 3.77 s | 0.82 s | 1,953 → 1,541 KB |
| Précision | 3.82 s | 3.41 s | 1.11 s | 0.87 s | 980 → 854 KB |

- The kept lists: Pépites 208 → 57 KB on the wire, Styles de jeu about 300 KB in 16 answers → 13 KB in one.
- That run still had jumps on a phone, 0.36 on Styles de jeu and 0.29 on Précision, made by a first version of SP-11. Corrected since: the end-to-end check holds every tool under 0.05 and a duel under 0.1, at 390 and 1440 px, twice in a row.

## Same figures

The tool's whole text was compared between the two builds on Pépites (forwards, midfielders, defenders of 2024/2025), Styles de jeu (2026/2027 and 2024/2025), Précision and Comparer, and with the site's lists refused: identical in the nine cases.

## What a stranger can make the site read

The security review of the pull request found that `/api/styles/2098-2099` cost ten reads of the API at each request (SP-14). On the corrected build, served locally: 404 in 18 ms the first time, then 3 ms from the cache, and no read of the API. A published season never asked before (2021/2022) is read once: 5.0 s for the styles, 2.6 s for the players' read alone. During a network cut both answered an error after 9 s, then recovered after the minute's pause.

## Not settled

- The first request for a past season or for a role nobody opened since the last deployment still waits for the API (3.2 s measured on 2024/2025).
- A duel on a phone still needs 13 answers of the API.
