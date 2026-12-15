# Private model jobs in Vega-Sport

The vega-sport app runs in Modal production-1, environment main. It reads the published Vega-Sport fixture API and invokes the private vega-lem, vega-matchnet and vega-tacticrl functions. The worker has no database credentials. It writes private reports to vega-sport-private-reports and reads the vega-sport-inbox volume. The existing public forecast, publication ledger and account API remain unchanged.

## Automatic jobs

Every 15 minutes the worker processes up to eight pending inputs, checks the last three UTC dates for finished fixtures, and reconciles one historical match day on a rotating basis. A pending request is keyed by its input and release. A repeated submission returns the same ID. The worker checks the release, cutoff and supporting evidence again before scoring. A rejected request stays rejected. Submit corrected data under a new digest.

The checked release has 1,030 common historical fixtures through 25 November 2026. A report needs a unique match on competition, season, date, both exact club names and the score. Its contents are the frozen LEM 5.1 shots, MatchNet J-2 and T-60 grids, and the two TacticRL factual reports with the original eligibility disclosures. Reports are historical. The TacticRL v5 anchors retain their own vintage. Missing coverage, name differences and ambiguous identities produce no new report. The API can list a new match without the models having the required event packets or signed calendar.

## Use from a trusted Sport process

Select the production profile and run from a Python environment with modal==1.7.0. All calls use Modal authentication. Keep the results private.

```python
import modal

def sport(name, *args):
    return modal.Function.from_name("vega-sport", name, environment_name="main").remote(*args)

latest = sport("status")
record = sport("report", "m_0vHscK")
```

For a new sealed request, use `key = sport("submit", model, request)` and retrieve `sport("result", key)` after the next cycle. An empty response means there is no receipt yet. Use `sport("infer", model, request)` when the decision deadline requires immediate evaluation. Use `sport("replay", "2026-11-25")` to reconcile a covered date without moving the schedule cursor.

| Model | Input |
| --- | --- |
| lem | mode events and packet from the sealed live_receipts contract. This is the experimental score, separate from the frozen reference. |
| matchnet | mode forecast, input from Prepared.payload, coverage from Prepared.coverage and coverage_sha256 from Prepared.coverage_sha256.hex(). Use the originally verified calendar pin. |
| tacticrl | mode signing, club_id, player_id, as_of_date, optional replace_player_id. Only use Opta identifiers. |

Sport checks the original MatchNet calendar and history hashes before converting the field name for the native model. A prospective request must satisfy the registered January–June 2027 window, lineup, source and issue deadline rules. Private inference does not issue a canonical forecast. There is no automatic conversion from a public fixture summary to missing source observations.

## Deploy or roll back

Set VEGA_FIXTURE_INDEX to the approved private JSON array of Opta fixtures common to the three pinned releases. Rows carry match_id, match_date in ISO day form, match_status, competition, season, home_team, away_team, home_score and away_score. Rebuild the index when the approved coverage changes. Keep the private data outside Git.

```sh
cd backend
MODAL_PROFILE=production-1 modal deploy --env main -m tools.modal_sport
```

The worker checks the index hash and the workspace at deployment. It checks every model response against the independently configured pins. When changing releases, verify training and production parity first, update the pins and index together, then verify the next tick and a cached replay. To roll back, restore the previous model versions, worker and corresponding index. Leave historical results in the private volume.
