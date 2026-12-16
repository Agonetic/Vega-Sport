# Match analysis preview

Run from the dashboard directory with a local Next.js configuration and the competition's event and fixture Parquet files. Use the same event export as the shot feed, including the preceding three seasons.

```sh
export NEXT_PUBLIC_MATCH_EVENT_PREVIEW=1
uv run --with duckdb python scripts/prepare-match-sequences.py \
  outputs/chances/sources/events_UCL.parquet \
  outputs/chances/sources/opta_fixtures.parquet 2026-2027
bun run build
node node_modules/next/dist/bin/next start frontend --hostname 127.0.0.1 --port 3282
```

Generated files in `frontend/public/data/local-sequences` are ignored by Git. Keep this build on loopback. Remove generated files before preparing a public deployment. The local view requires matching shot IDs, clubs, and goal flags. Reconstructed moves keep rebounds together and use the event feed's period for added time. Raw xG remains additive. Each possession contributes at most one goal to the alternative replay, with probability 1 minus the product of its shot miss probabilities. Neither replay predicts a future match.

Filtered passing links infer the recipient from the next nearby touch. Progressive passes gain at least 10 metres toward goal in open play. Pass xT uses a 12 by 8 grid. The local action value is a smoothed estimate of the change in net chance of scoring within ten actions. Both use the previous three seasons. The zone average uses only earlier matches for that team in this season's competition file. No average is shown for a partial match.

## Optional market archive

Set `VEGA_LOCAL_TRIAL` before starting Next to an absolute path outside the public directory. The local review route accepts a JSON object with optional arrays.

- `matches[]` uses `id`, `kickoff`, and `pre` with `at` and probabilities `current`, optionally `lem` and `matchnet`. Each triple is in home, draw, away order. Times are ISO timestamps. Only pre-kickoff snapshots qualify. Earlier results need a two-integer `score` and `finishedAt` before the selected kickoff. Calibration shows the observed home win rate and a 95% Wilson interval from at least 30 prior results in the same 10-point home probability band.
- `quotes[]` uses `match`, `at`, `prices` (three decimal prices in home, draw, away order), and `stage` (`opening`, `prematch`, `closing`, or `live`). Live quotes require `minute`. Record the match clock at which each quote became observable. Rewind only uses snapshots up to the selected minute. Model probabilities in rewind are recomputed from match state and can use a model fitted later. They cannot establish historical performance.

## Review

From the repository root with Playwright Chromium installed, run the following command. Set `PLAYWRIGHT_CORE` to the installed package path if needed.

```sh
node tests/e2e/match-analysis-review.e2e.mjs http://127.0.0.1:3282 dashboard/outputs/chances/review
```

The check uses Arsenal–Real Madrid on 9 December 2026 and a pre-match three-model snapshot for Brentford–Newcastle (`m_19J23x`). It expects the latter fixture to be upcoming. The supplied manual odds are test inputs. The output directory holds screenshots, CSV downloads, and a review manifest. Set `WIDTHS`, `LANG_CODE` and `THEME` for additional variants.
