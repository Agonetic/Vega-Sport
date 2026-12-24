# Private model review

Use the release workstation with the authorized archives. This is a standalone analyst report. It has no API, service identity, live issue authority or deployment action. Keep the report, extracts and manifests out of static site directories and source control. The names, observations and licensed model results in the HTML remain private. All comparisons are rehearsals. Dates for the simulated ledger do not document prospective operation.

## Exchange

Use a fresh private directory per review. Capture the eight following outputs from the reviewed Prediction branches and the isolated Sport evaluator. Store only stdout of each JSON command. Generate experimental weights in a separate location. See Prediction's LOCAL_REPLAY.md, v5_1/README.md and IDENTITY_FIT.md for input formats.

| File | Producer |
|---|---|
| lem.json | programs.p01_vega_lem.nested_fit |
| feed.json | programs.p01_vega_lem.live_receipts with historical packets and the same head digest |
| settlement.json | Exact archived bytes from vega.ml_settlement, including observations, exclusions and opportunity inventory |
| matchnet.json | programs.p02_vega_matchnet.v5_1.replay_audit over that settlement and independent proof file |
| signing.json | programs.p03_vega_tactic_rl.v3_worldmodel.cli signing --identity |
| ht.json | programs.p03_vega_tactic_rl.v3_worldmodel.halftime_calibration |
| optical.json | programs.p03_vega_tactic_rl.v3_worldmodel.optical_context |
| ablation.json | programs.p03_vega_tactic_rl.v3_worldmodel.recruitment_ablation on the same research archive |

Check the producing run and independent source digests first. The custodian seals the directory once and conveys the resulting pin independently. This is a consistency check, not an origin signature. Environment variables below refer to the private review directory and its independently retained pin.

```bash
export PYTHONPATH=backend:backend/tests
python -m vega.ml_review "$VEGA_REVIEW_ARCHIVE" --seal
python -m vega.ml_review "$VEGA_REVIEW_ARCHIVE" --digest "$VEGA_REVIEW_DIGEST"
python -m unittest -v test_ml_review
```

Open review.html locally. Select competition, fixture, club observation window, role or transfer subgroup. A missing measurement remains unknown. Inspect raw JSON for full IDs, technical failure codes and per-competition intervals. Validation rejects mismatched heads, dates, source players, releases, adjustments and promotion claims. It cannot certify collection times, establish causality or convert a challenger into a production model. No database rows are created. Reverting the review code has no impact on issued forecasts. Preserve the private ledger for later reconciliation.

## Blind shortlist pilot

A coordinator prepares a private record per brief containing pseudonymous strings brief, club, window and analyst plus control and vega objects. Each arm has positive minutes and a players array of unique pseudonyms. Use the same brief, scope, quality scale and timing rules. Freeze both lists before assignment.

1. Run `python -m vega.ml_pilot blind record.json > packet.json` in the protected workspace. Keep record.json and record.allocation.json private. Only the unlabeled packet belongs in the independent review.
2. Collect one reviewer ID separate from the preparer, the same brief, scores for A and B on an integer 1–5 scale, and packet as SHA-256 of canonical packet JSON without the trailing newline. Do not select among reviews by score.
3. Assemble an array of triples containing original record, allocation and result. Run `python -m vega.ml_pilot evaluate triples.json`. The output gives total time saved relative to control, mean paired quality change and repeat use across windows. The descriptive target requires 20 briefs, at least two clubs, 30% less time and no decrease in average quality. Check independent identities, sample selection and uncertainty separately. The output cannot certify renewals, pilot adoption or sporting value.

## Archive integrity

Before sealing, the custodian may add the complete output of Prediction's external_replay as the external member of lem.json. The UCL panel remains separate from the domestic aggregate. The validator ties it to the same frozen reference and heads. Partial tracking segments below the distance threshold are counted separately from clear lanes on complete frames.

The report recomputes shooting profiles from the latest visible seal for each fixture. It checks market pairs, cohorts, denominators and competition coverage against the archived settlement. Keep season_id and match_id on every opportunity, including withdrawn schedules, for independent replication. Blind identifiers must be unpadded and reviewers must be independent of analysts.
