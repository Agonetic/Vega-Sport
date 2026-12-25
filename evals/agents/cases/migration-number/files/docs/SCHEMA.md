# Tables the views read

| Table | Columns |
|---|---|
| `core.matches` | `match_id`, `season_id`, `competition_id`, `kickoff_at` (UTC), `status`, `home_id`, `away_id` |
| `core.match_details` | `match_id`, `season_id`, `attendance`, `referee`, `venue` |
| `core.match_halves` | `match_id`, `season_id`, `half`, `home_goals`, `away_goals` |
| `core.goal_figures` | `match_id`, `season_id`, `player_id`, `xg`, `body_part` |
| `core.match_reports` | `match_id`, `season_id`, `headline`, `body` |
| `core.market_odds` | `match_id`, `season_id`, `home`, `draw`, `away`, `captured_at` (UTC) |

`core.*` tables with a `match_id` are partitioned by `season_id`.
