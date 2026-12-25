# Good tests

Tests that stopped a real mistake between 25 November and 25 December 2026: 181 of about 5,400. Each one failed because the code
was wrong, and the code was then corrected. A test that failed because it was out of date, new or flaky is not here.

Before deleting or loosening one of these, read what it caught.

Where the mistakes come from: the 170 red CI runs of those 30 days, read one by one (80 tests, each with its run), and 120 local
Codex sessions of the same period (105 tests, marked *local*). Four tests are in both. Local sessions of other agents were not read.

## `backend/api/test/dated-player-inputs.test.mjs`

- **ten leagues read only the five selected matchdays, for profiles and regular pages**: backend/api/src/routes/players.mjs:690 datedAppearances now filters WHERE season_id=${season} (commit e5fc38c8a7) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/51315866844)), *local*
- **the ordinary multi-league page also scopes facts and keeps the first 100 records**: backend/api/src/routes/players.mjs:690 datedAppearances now filters WHERE season_id=${season} (commit e5fc38c8a7) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/51315866844)), *local*
- **ready ten-league comparisons and mixed corrections match live rows, without re-reading clean inputs**: Production SQL at backend/api/src/routes/players.mjs:690 lacked the season filter (WHERE season_id=${season}), fixed in commit e5fc38c8a7 ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/51315866844)), *local*
- **period reads preserve nulls, lineup coverage, position and fresh corrections** *local*
- **only date-filtered totals retire the prior validator** *local*

## `backend/api/test/edge-logs.test.mjs`

- **GH149-a: every route has its own family, and the read API serves each family's route**: infra/aws/api.yaml (around line 278, CloudFront EdgeFamily list): rankings.level.history was not registered; commit 32bbe03682 added it ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47589160486))
- **GH204-b: the read API's request line names the route as the edge function does**: infra/aws/api.yaml (around line 278, CloudFront EdgeFamily list): same missing rankings.level.history registration, fixed in 32bbe03682 ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47589160486))

## `backend/api/test/fixtures-season.test.mjs`

- **GH129-b bounds, parameters and the validator**: backend/api/src/routes/cups.mjs YEAR and matches.mjs/reference.mjs SEASON regexes accepted truncated seasons like 2025-26; the new regex rejects them ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47577197395))

## `backend/api/test/matchdays-lean.test.mjs`

- **GH137M-e parameters**: backend/api/src/routes/cups.mjs YEAR regex accepted truncated season 2025-26 (returned 404 instead of 400); fixed in the production regex ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47577197395))

## `backend/api/test/player-passing-plans.test.mjs`

- **passing uses one team lookup with a bound season and reads only the club’s matches** *local*
- **dated comparison pages keep the same results without repeated page array scans** *local*

## `backend/api/test/player-profiles.test.mjs`

- **a new edition between scope and body cannot label a selection of the old edition IDs** *local*

## `backend/api/test/players-rollup.test.mjs`

- **single-pass main_role + lazy identity fallback: bidirectional EXCEPT ALL parity and EXPLAIN plan bounds** *local*
- **a seasonal score page keeps complete ties without opening every candidate photo** *local*

## `backend/api/test/players.test.mjs`

- **rankings and their eligibility** *local*
- **filters: position, search and alias, venue, result, match** *local*

## `backend/api/test/public-cold-reads.test.mjs`

- **substitutes and identity reads stay bounded as other teams, seasons and profiles grow**: Cold reads of /api/teams/.../passing returned 503 DATA_UNAVAILABLE, and the fix rewrites api.team_pass_edges as flat UNION ALL branches in backend/sql/210_audit_secondary_refinements.sql (commit 522421e495) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47592514949)), *local*
- **the player directory reads a separate populated league and keeps both selective results** *local*
- **a corrected player photo reaches both passing and line-ups under their old tags**: The same /api/teams/.../passing 503 timeout under cold reads, fixed in api.team_pass_edges in backend/sql/210_audit_secondary_refinements.sql (commit 522421e495) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47592514949))

## `backend/api/test/rankings.test.mjs`

- **a finished match minute by minute**: backend/api/src/routes/rankings.mjs (around line 565): version was put inside the inplay object, changing the /api/forecasts/live key contract; moved to model.version ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47588209935))

## `backend/tests/test_account_deploy.py`

- **test_w1_nothing_prepared_deploys_as_today_and_says_so**: infra/aws/deploy.sh worker stack call (around line 1262, panna_sched_stop/panna_sched_target): a default deploy with Panna absent wrote PannaScheduleState; the fix passes it only when set or ENABLED ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/46884677979))
- **test_w2_off_after_on_keeps_what_exists**: infra/aws/deploy.sh worker stack call (around line 1262, panna_sched_stop/panna_sched_target): same defect, a Panna parameter written when Panna is absent; fixed there ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/46884677979))

## `backend/tests/test_alerts.py`

- **test_alert_templates_fit_inline_cloudformation_limit** *local*
- **test_every_alarm_notifies_its_topic_of_alarm_and_verified_recovery** *local*
- **test_alarms_name_what_the_other_stacks_create** *local*
- **test_GH204_a_the_dashboard** *local*
- **test_TrackA_standalone_daily_and_panna_sync_alarms_bypass_service_group_blind_spot** *local*
- **test_panna_data_and_identity_results_are_independent** *local*
- **test_GH459_b_critical_alarms_keep_email_actions_fail_closed** *local*

## `backend/tests/test_archive_corrections.py`

- **test_22s_the_collect_role_plans_and_applies_and_still_cannot_read_agg**: The migration granted SELECT on agg.shot_trajectories to vega_collect, and the fix removes that grant in backend/sql/245_shot_trajectories.sql ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/50063601469))
- **test_22t**: backend/Dockerfile: the COPY of dashboard/shared/legacy-8018e08 (the preserved source baseline) was missing from the image and was added ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45864051069))

## `backend/tests/test_archive_removal_guards.py`

- **test_24h_every_unprotected_reference_has_the_guard**: backend/sql/188_pannadata_native_tables.sql (DO block near line 569) adds archive_removed_match_id triggers to the 11 new match_id tables the guard test found unprotected ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/46215852663)); Migration backend/sql/195_zero_duplicate_redirects.sql adds the archive_removed_old_match_id guard trigger on core.match_redirects that was missing ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/46552470863)); backend/sql/211_ranking_calibration_and_opta_positions.sql: ops.position_repair_211 had an unguarded reference to core.matches; the fix adds a FOREIGN KEY ... ON DELETE CASCADE, and open_matchday_restore.py ADDED_DEPENDENCIES registers the table ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47637062282)); backend/sql/221_match_preview_insights.sql had no archive guard on agg.team_attacking_zones and agg.team_conceded_by_position; the fix adds the archive_removed_competition_season_id triggers ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47830639609)); agg.shot_trajectories had no archive guard, and the fix adds the archive_removed_match_id trigger in backend/sql/245_shot_trajectories.sql (commit 078e66c8c2) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/50063601469)); ops.identity_baseline_keys, identity_baseline_names and native_identity_additions were unguarded, and the fix adds archive_removed_entity_id triggers in backend/sql/246_native_squad_identity.sql and backend/sql/247_identity_baseline.sql (commit d9f5fa567e) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/50828324406)); Migration backend/sql/260_opta_goal_figures.sql lacked the archive guard; the trigger archive_removed_match_id was added there (commit 007a22bdf2) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/51649430796))

## `backend/tests/test_audit_models.py`

- **test_3_a_fit_that_succeeds_keeps_the_normal_outcome**: backend/vega/worker.py elo_due(): a SQL 42P18 error made the 'elo due' step fail and schedule a retry; the cast fix in elo_due is the production change ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))

## `backend/tests/test_audit_player_aggregates.py`

- **test_1_canceled_matches_do_not_choose_the_cohort**: Traceback shows psycopg 'incomplete placeholder' at preview_insights.py:345 (ATTACKING_ZONES_SQL); the fix doubles the bare '%' in backend/vega/preview_insights.py ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47830639609))
- **test_2_a_cancellation_after_publication_moves_the_player**: Traceback shows psycopg 'incomplete placeholder' at preview_insights.py:345 (ATTACKING_ZONES_SQL); the fix doubles the bare '%' in backend/vega/preview_insights.py ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47830639609))

## `backend/tests/test_award_v22_trophy_weighting.py`

- **test_aw22_db_migration_214_read_inputs_and_v21_upgrade**: backend/vega/award.py reread guard (line 1742, commit 1eb023d93d on another run): the same test with the same assertion passes once the version check is dropped; this run has no fix of its own, so the link rests on the shared test ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47899384009)); backend/vega/award.py reread guard (line 1742), commit 1eb023d93d: the version check was dropped so reread returns 0 for the 2024 season, which the test asserts ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47951597434))

## `backend/tests/test_ci_zones.py`

- **test_i4_the_parts_are_balanced_by_measured_time_and_a_new_unit_weighs_the_median**: Forgotten CI registration: backend/ci/durations.json was refreshed for new test units (commit 56df9b46e4), a borderline call ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48144049666))
- **test_m_api_sharding_coverage_balance_and_isolation**: Forgotten CI registration: backend/ci/durations.json was refreshed to register the new test file (commit e4049fa24c), a borderline call ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47650178219)); Forgotten CI registration: backend/ci/durations.json lacked timings for new API test files and was refreshed (threshold also lowered in backend/tests/test_ci_zones.py:638, a borderline call) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/51478871206))

## `backend/tests/test_collection_wakeups.py`

- **test_37a_to_37d_four_new_complementary_results_wake_the_elo_once**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path, not shown in the truncated output) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_37e_37f_a_corrected_withdrawn_or_restored_complementary_match_wakes_the_elo_once**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_51k_the_internationals_wake_the_elo_as_the_nations_league_does**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_51k_without_an_elo_run_internationals_alone_are_due**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_51k_an_older_season_s_internationals_wake_the_elo**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_51k_a_run_of_another_national_method_is_due_once**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_50n_an_internationals_edition_renames_no_team**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_55d_a_league_a_nation_named_in_english_by_the_internationals_stays_national_and_ranked**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_55e_55f_the_elo_is_due_when_its_national_teams_change**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_56i_the_pass_that_redoes_the_elo_ranks_again_the_years_that_read_the_earlier_one**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_60p_a_year_whose_race_is_missing_or_of_another_version_or_settings_is_ranked_again_once**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))

## `backend/tests/test_dated_players.py`

- **test_late_commit_survives_refresh_and_idle_calculator_drain** *local*
- **test_temporarily_unrecognized_storage_never_republishes_old_rows** *local*
- **test_move_to_another_season_with_a_cached_pre_match_lineup** *local*
- **test_worker_handles_missing_migration_and_retries_failed_page_without_starvation** *local*
- **test_bounded_date_backfill_and_replay** *local*

## `backend/tests/test_deploy_flow.py`

- **test_GH157_w_a_migrate_task_still_running_is_waited_for_by_the_next_deploy**: infra/aws/deploy.sh migrate_task (around line 953): the client token was time-only and collided within one second; commit 6670b9f3f6 added the MIGRATE_SEQ counter ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/46220976074))

## `backend/tests/test_deploy_migrations.py`

- **test_48j_production_s_schema_then_the_reviewed_migrations_once**: Forgotten registration: backend/vega/open_matchday_restore.py REVIEWED_SCHEMAS (line ~191) gained 203_p0_provider_contract.sql, a production file (commit 7355ce8e1d) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47561253908))

## `backend/tests/test_dfb_periods.py`

- **test_every_key_from_clean_and_rds_preimage_through_repeat_and_read_api**: ETags differed between processes (randomUUID in REPRESENTATION); fixed in backend/api/src/data-versions.mjs:391 with codeDigest (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))

## `backend/tests/test_fixture_results.py`

- **test_schedule_only_updates_a_prior_result_and_moved_key_replaces_old_sides** *local*
- **test_one_shot_does_not_invent_response_season_or_trust_bad_native_label** *local*

## `backend/tests/test_gh305_replacement_perf.py`

- **test_gh305_e_and_f_explain_plans_use_new_index_and_bounded_buffers**: The CI change synchronous_commit=off in .github/workflows/ci.yml broke the VACUUM visibility map and buffer counts; the flag was reverted there (commit 9dc08df522) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/46644313745))

## `backend/tests/test_live.py`

- **test_feed_then_hand_over_to_core**: backend/vega/live/ingestor.py ~L3425: the handoff payload carried state on score corrections it should not; the condition was narrowed to the real cases ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47577197395))

## `backend/tests/test_live_pitchapi_e2e.py`

- **test_PL24_PL25_PL26_discrepancy_durability_shootout_reschedule_weather_delay_and_forced_finish**: backend/vega/live/ingestor.py: a settled match with an open handoff mismatch was re-checked only every 1800 s, so goal:1:scorer stayed open; the fix adds SETTLED_MISMATCH_CHECK_INTERVAL = 300.0 and uses it ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48106918237))
- **test_TrackA_PL33_PL35_pg_handoff_funnel_mismatch_history_and_core_settled_broadcast**: backend/vega/live/ingestor.py: a settled match with an open handoff mismatch was re-checked only every 1800 s, so goal:1:scorer stayed open; the fix adds SETTLED_MISMATCH_CHECK_INTERVAL = 300.0 and uses it ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48106918237))
- **test_pl53_pl54_pr362_codex_missing_core_audit_and_funnel_retry**: backend/vega/live/ingestor.py: a settled match with an open handoff mismatch was re-checked only every 1800 s, so goal:1:scorer stayed open; the fix adds SETTLED_MISMATCH_CHECK_INTERVAL = 300.0 and uses it ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48106918237))

## `backend/tests/test_live_pitchapi_stream_e2e.py`

- **test_generic_rate_limit_applies_to_both_live_routes**: backend/vega/live/ingestor.py: the cost PR's DETAIL_VIEWS_REFRESH_INTERVAL 15.0 -> 60.0 changed the request count the route test expects; the fix reverts the production constant to 15.0 ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48086537249))

## `backend/tests/test_models.py`

- **test_power_rankings_of_players**: backend/vega/power.py is_measured_league is_anchor branch (around lines 817-822, call at around line 1388): the league_levels.linked flag the test checks is the measured gate that the fix corrected ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47951597434))
- **test_player_levels_beside_the_ranking**: backend/vega/level.py levels(): previous-season minutes at a position without stored components were silently dropped; the legacy fallback fix in that file is the production change ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47586372018))
- **test_player_levels_of_two_years_are_computed_oldest_first**: backend/vega/level.py levels(): the legacy pre-v10 two-season fallback restores previous-season minutes that were dropped; the test's exact expected defence value depends on it ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47586372018))
- **test_60_the_race_is_computed_and_stored_by_the_ranking_s_run**: backend/vega/power.py is_measured_league is_anchor branch (around line 817): the None ranks came from the measured-league gate; the fix in 1eb023d93d corrected it ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47951597434))
- **test_60h_a_league_with_one_match_to_play**: backend/vega/power.py is_measured_league (around line 817, is_anchor): the None ranks came from the measured-league gate, which commit 1eb023d93d corrected (award.py reread guard, line 1742, is in the same commit) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47951597434))
- **test_60k_a_keeper_not_measured_is_out_of_the_race**: backend/vega/power.py is_measured_league is_anchor branch (around line 817): the reason changed from league to keeper_data once the anchor league counts as measured; fixed in 1eb023d93d ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47951597434))
- **test_60z_a_failure_of_the_race_never_blocks_the_ranking_or_the_level**: backend/vega/level.py: rows were unordered and component floats were not rounded, so the snapshot differed between runs; commit 2e06a61f76 sorts the rows deterministically and rounds the floats ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47638476141))
- **test_60ac_players_at_the_edges_of_the_individual_part**: backend/vega/power.py is_measured_league is_anchor branch (around line 817): the None ranks came from the measured-league gate; the fix in 1eb023d93d corrected it ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47951597434))
- **test_60ae_one_honour_per_team_and_real_competition**: backend/vega/award.py read_inputs called the non-existent unified_engine.award_stake, and the fix calls award_match_stake at about line 1530 (commit 85a719d71d) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48020823275))
- **test_60ag_a_final_takes_its_shoot_out_from_its_copy**: The same award.py read_inputs AttributeError on unified_engine.award_stake, fixed by the award_match_stake call in backend/vega/award.py (commit 85a719d71d) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48020823275))
- **test_60at_a_listed_final_without_a_shoot_out_or_a_copy**: The same award.py read_inputs AttributeError on unified_engine.award_stake, fixed by the award_match_stake call in backend/vega/award.py (commit 85a719d71d) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48020823275))

## `backend/tests/test_open_matchday_window.py`

- **test_41o_the_elo_runs_once_after_a_creation_and_covers_the_created_matches**: daily() asserts no error=; the error is the elo_due 42P18 failure fixed in backend/vega/worker.py elo_due (inferred from the same daily path) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))

## `backend/tests/test_panna_fargate_infra.py`

- **test_PN27_PN28_fargate_task_uses_ephemeral_storage_and_vega_collect** *local*
- **test_silent_early_eof_restarts_transfer** *local*
- **test_interrupted_asset_then_504_then_verified_success** *local*
- **test_retry_limit_and_permanent_failures** *local*
- **test_catalog_retry_is_per_tag** *local*

## `backend/tests/test_panna_identity_guard_e2e.py`

- **test_native_addition_stays_usable_until_retired** *local*
- **test_registry_checks_stream_under_collector_memory_limit** *local*

## `backend/tests/test_panna_native_identity_e2e.py`

- **test_asset_integrity_history_unbound_and_replay** *local*
- **test_plans_bound_lineups_to_one_partition_and_no_temp_writes** *local*
- **test_native_bio_and_name_cannot_claim_player_without_independent_corroboration** *local*
- **test_readonly_fixture_replay_before_first_snapshot** *local*
- **test_native_contradiction_deferred_until_all_comparisons_succeed** *local*

## `backend/tests/test_panna_native_sync_e2e.py`

- **test_retired_batch_is_unusable_even_in_legacy_writers** *local*
- **test_preservation_evidence_uses_batch_and_counts_only** *local*
- **test_pending_native_recovery_only_reconciles_identity_once** *local*
- **test_late_evidence_unchanged_native_v1** *local*
- **test_late_evidence_unchanged_lineup** *local*
- **test_late_evidence_changed_file_outside_write_window** *local*
- **test_late_evidence_unbound_match_without_candidate** *local*
- **test_corrected_roster_unlocks_unchanged_lineup_once** *local*
- **test_independent_spelling_unlocks_unchanged_lineup_once** *local*
- **test_completed_transfer_veto_retries_after_date_correction** *local*
- **test_minutes_disagreement_retries_after_independent_correction** *local*
- **test_late_evidence_second_opponent_unchanged_fixtures** *local*
- **test_wait_for_current_match_key_on_unchanged_fixtures** *local*
- **test_wait_for_independent_name_on_unchanged_fixtures** *local*
- **test_wait_for_fixture_hold_release_on_unchanged_fixtures** *local*
- **test_bad_pending_file_does_not_promote_or_lose_the_checkpoint** *local*

## `backend/tests/test_panna_native_validation_e2e.py`

- **test_operator_never_holds_the_snapshot_during_files_or_predictions** *local*

## `backend/tests/test_panna_public_history_e2e.py`

- **test_scoped_sample_plan_at_registry_scale** *local*
- **test_failed_sample_reports_only_stage_and_sqlstate** *local*

## `backend/tests/test_panna_recovery_e2e.py`

- **test_conflicting_duplicates_abstain_in_both_orders** *local*
- **test_partial_file_preserves_independent_lineup_for_late_claim** *local*
- **test_native_prerequisite_failure_keeps_downstream_assets_retryable** *local*
- **test_native_fixture_alias_held_without_rolling_back_other_editions** *local*
- **test_historical_result_wakes_waiting_clubs_only_once** *local*
- **test_native_schedule_requires_trusted_opponent_and_no_competing_key** *local*
- **test_isolated_outage_and_asset_failure** *local*
- **test_unavailable_cached_player_file_blocks_lineup_completion** *local*
- **test_no_false_completion_from_incomplete_or_manual_runs** *local*
- **test_incomplete_external_catalog_deferred_by_release_and_resumed** *local*
- **test_scheduled_recovery_from_legacy_outage** *local*
- **test_zero_opta_rejected_before_attribution** *local*
- **test_recovery_requires_all_three_scopes_and_reverse_stage** *local*
- **test_operator_bridge_requires_player_and_team_links_only** *local*
- **test_deferred_reconciliation_sees_settled_history_without_rewriting_facts** *local*

## `backend/tests/test_panna_s1.py`

- **test_GH278_S1_d_pitch_after_opta_keeps_the_pair_and_opta_after_pitch_changes_nothing** *local*

## `backend/tests/test_perf_bdd_worker.py`

- **test_PERF_WRK_4_calculator_defers_edition_rollups_when_tracker_passed**: Traceback shows the refresh raising at preview_insights.py:345 (ATTACKING_ZONES_SQL); the fix doubles the bare '%' in backend/vega/preview_insights.py ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47830639609))

## `backend/tests/test_profiles.py`

- **test_first_seen_enrichment_due_and_fencing** *local*
- **test_direct_hydration_finishes_only_pending_job** *local*

## `backend/tests/test_reep_audit_lot3_e2e.py`

- **test_pn102_degraded_reep_sync_logs_degraded_and_returns_nonzero**: backend/vega/panna/sync.py run_sync ~L915: 'identity_only' was used before assignment (UnboundLocalError); the condition was corrected ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/51657070691))

## `backend/tests/test_snapshot_roles.py`

- **test_sealed_number_change_cannot_overwrite_a_non_date_key** *local*
- **test_35m_the_stored_rows_are_the_body_whose_digest_is_stored**: The edition route lost its body-digest tag; fixed in backend/api/src/routes/cups.mjs respond() (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))
- **test_35n_an_omitted_half_time_keeps_the_attested_one**: Same production defect: /api/cups/edition 304 contract restored in backend/api/src/routes/cups.mjs respond() (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))
- **test_35o_omitted_extra_time_and_shoot_out_are_kept_a_changed_full_time_beside_them_is_refused**: Same production defect: /api/cups/edition 304 contract restored in backend/api/src/routes/cups.mjs respond() (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))

## `backend/tests/test_source_identity.py`

- **test_sportscore_routes_are_not_new_competition_identities** *local*
- **test_sportscore_never_moves_a_key_or_replaces_a_historical_link** *local*
- **test_standings_retry_only_attempts_the_selected_failed_scope_once** *local*

## `backend/tests/test_sportscore_standings.py`

- **test_reviewed_spellings_stay_bound_to_their_canonical_identities** *local*
- **test_35t_a_fourth_club_written_after_qualification_refuses_the_publication**: The new validator tag scheme broke the 304 contract; fixed in backend/api/src/data-versions.mjs answer() (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))

## `backend/tests/test_statement_statistics.py`

- **test_GH171_l_an_administrator_without_the_secure_mode_is_refused_before_anything_is_sent**: The CLI crashed before its refusal; the fix in backend/vega/store.py migrate() (commit 6ff04f4f1a) stops tracking an up-to-date map that needed owner privilege (inferred, the traceback is cut) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))
- **test_GH171_m_an_administrator_under_the_group_s_settings_fails_cancels_and_retries_without_a_trace**: The CLI crashed before its refusal; the fix in backend/vega/store.py migrate() (commit 6ff04f4f1a) stops tracking an up-to-date map that needed owner privilege (inferred, the traceback is cut) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))

## `backend/tests/test_store.py`

- **test_pitchapi_names_follow_current_unmerged_keys_only** *local*
- **test_unchanged_lineup_accepts_late_spellings_in_one_write** *local*

## `backend/tests/test_transfermarkt_history.py`

- **test_35w_a_refused_refresh_keeps_the_accepted_list_served**: A held tag after a refused refresh got 200 not 304; fixed in backend/api/src/data-versions.mjs answer() current-tag path (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))
- **test_35y_an_omitted_move_is_served_as_absent_then_listed_again_with_its_trace**: A held tag after a refused refresh got 200 not 304; fixed in backend/api/src/data-versions.mjs answer() current-tag path (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))
- **test_35z_the_55_witness_transfers_are_served_through_refusals_and_a_partial_history**: A held tag after a refused refresh got 200 not 304; fixed in backend/api/src/data-versions.mjs answer() current-tag path (commit 6ff04f4f1a) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/45848724408))

## `backend/tests/test_vague2_worker_optimisations.py`

- **test_VAGUE2_4_store_caches_bloat_free_assets_single_select_and_batched_family**: backend/vega/store.py Store.entity: save_family issued 32 resolve selects against a budget of 18; the locked row and provider_ids reads were combined, a real regression caught by the guard ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/46723155847))
- **test_VAGUE2_16_edition_wide_zero_support_expands_player_refresh**: Traceback shows psycopg 'incomplete placeholder' at preview_insights.py:345 (ATTACKING_ZONES_SQL); the fix doubles the bare '%' in backend/vega/preview_insights.py ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47830639609))

## `backend/tests/test_worker.py`

- **test_a_failing_model_waits_an_hour_instead_of_every_round**: backend/vega/worker.py elo_due(): the same 42P18 error in the elo due step scheduled a retry; the cast fix is the production change ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))
- **test_match_lifecycle_from_calendar_to_correction**: The lifecycle fetch returned no row because the refresh raised on the bare '%' in backend/vega/preview_insights.py; fix doubles it (inferred from the shared refresh error) ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47830639609))
- **test_profile_key_rebound_after_claim_and_lost_lease** *local*
- **test_missing_profile_key_releases_lease_and_retries_when_restored** *local*
- **test_stale_and_active_profiles_do_not_starve_due_work** *local*
- **test_profile_dangling_current_alias_on_merged_player** *local*
- **test_profile_key_reassigned_while_waiting_for_provider** *local*
- **test_a_removed_league_already_in_the_base_is_purged**: backend/vega/preview_insights.py heatmap SQL had a bare '%' modulo that psycopg rejects, so the refresh raised and no agg rows were written (inferred from the same run's refresh error); fixed with '%%' at ~L142 ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47830639609))
- **test_W11_daily_work_due_respects_daily_steps_backoff_and_ignores_probable_only**: backend/vega/worker.py elo_due() line ~331: 'could not determine data type of parameter $2' (42P18); the cast fix in that query is the production change ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/48195959106))

## `tests/award-player-summary.test.mjs`

- **An archived comparison only uses games prior to the snapshot day** *local*

## `tests/club-dossier-reads.test.mjs`

- **GH138-a/b: 42 fixtures, two pages: one read per page with both families, the dossier the separate reads gave**: dashboard/frontend/src/i18n/engine.js and extra-registry.js imported the bundler-only '#i18n-loader' specifier, which Node (SSR, tests) cannot resolve; now './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))
- **GH138-c: 60 fixtures, the first two pages to come only: three reads, every page and fixture**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable outside the bundler; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))
- **GH138-d: a club with matches to come only, read pinned to the publication**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))
- **GH138-e: an oversized combined page reloads both complete reads**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))
- **GH139-j: the next six matches keep the club read's forecasts, in the 413 fallback too**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))

## `tests/club-league-cohort.test.mjs`

- **one read of the league's matches gives the cohort read club by club**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))
- **a club's league is its domestic competition with most matches played**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))

## `tests/club-player-lcp-perf.test.mjs`

- **PlayerLevelStatus returns null while loading (zero CLS above player hero) and keeps error/outside messages** *local*

## `tests/compact-reads.test.mjs`

- **opening one directory page makes one bounded request and forwards cancellation** *local*
- **an advertised API failure never falls back to downloading partitions** *local*

## `tests/duel-impact.test.mjs`

- **paired fixture record separates wins, losses and ties and rejects unmatched rows** *local*

## `tests/europe-pool.test.mjs`

- **a club's level is its Elo, for pool clubs and the others**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))
- **a player's comparable-level clubs come from the pool's clubs and levels, without a match**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))

## `tests/explorer.test.mjs`

- **provider media allows only HTTPS CDN images, read through the image route, and escapes names and attributes** *local*
- **all thirteen live families use the match routes and preserve a successful null response** *local*
- **an unconfigured backend loads known archive payloads once and keeps advanced data uncollected** *local*
- **a configured backend failure does not trigger a larger archive read or send an API credential** *local*

## `tests/gh394-speed-frontend.test.mjs`

- **SP-6: summarizeEuropeMatches + buildEuropePoolFromSummary produce consistent club ranks, xPts and metrics**: dashboard/frontend/src/i18n/engine.js line 5: '#i18n-loader' unresolvable in Node; changed to './messages-loader.js' ([run](https://github.com/Agonetic/Vega-Sport/actions/runs/47888300278))

## `tests/i18n-core.test.mjs`

- **I18N-11: zero-bloat detail i18n JSON packs have 100% parity, zero missing static keys, and strict server-only boundary** *local*

## `tests/remote-match.test.mjs`

- **temporary match-family failures never download the all-family archive** *local*
- **only absent legacy family endpoints fall back, including non-JSON errors** *local*
- **leaving a legacy archive read cancels it and does not cache cancellation** *local*
- **a relational manifest still attempts the native family after a failed status check** *local*

## `tests/season-fixtures.test.mjs`

- **GH129-g a family absent with the manifest's matchFamilyRoutes: no archive read; an older server keeps the archive** *local*

## `tests/sportscore-standings.test.mjs`

- **Argentina and Portugal use the current SportScore competition slugs** *local*
