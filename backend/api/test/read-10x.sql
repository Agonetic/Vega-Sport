-- A season wide enough for the plans of read-10x.test.mjs to matter: 3,000 players, 1,200 fixtures of two leagues,
-- ranked, listed and graded through the calculator's own functions. Synthetic; the disposable test database only.
BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO core.competitions(id,name,country_code,kind) VALUES (3100,'Ligue large A','FRA','league'),(3101,'Ligue large B','FRA','league');
INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) VALUES ('competition','pitchapi',3100,'l_wideAA'),('competition','pitchapi',3101,'l_wideBB');
INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) VALUES (31000,3100,2025,'2025/2026'),(31001,3101,2025,'2025 Large');
INSERT INTO core.teams(id,name) SELECT i,'Club large '||i FROM generate_series(31001,31040) i;
INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) SELECT 'team','pitchapi',i,'t_w'||i FROM generate_series(31001,31040) i;
-- Names repeat, in case and accents too: 'Égal 7' ties with 'egal 7' once folded.
INSERT INTO core.players(id,name) SELECT i,CASE i%3 WHEN 0 THEN 'Égal ' WHEN 1 THEN 'egal ' ELSE 'Égal ' END||(i%40) FROM generate_series(30001,33000) i;
UPDATE core.players SET merged_into=30002 WHERE id=30001;
INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) SELECT 'player','pitchapi',i,'p_w'||i FROM generate_series(30001,32900) i;

-- 1-900 finished, 901-1200 to come, ten a day; the last six of each have no date.
INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
SELECT 300000+i,31000+i%2,2025,'pitchapi',(CASE WHEN i<=900 THEN 'finished' ELSE 'not_started' END)::core.match_status,31001+i%40,31001+(i+1+i/40)%40,
  CASE WHEN i<=900 THEN i%4 END,CASE WHEN i<=900 THEN i%3 END,d,d+time '18:00'
FROM (SELECT i,CASE WHEN i BETWEEN 895 AND 900 OR i>1194 THEN NULL WHEN i<=900 THEN date '2025-07-01'+i/14 ELSE date '2025-10-01'+(i-901)/10 END d FROM generate_series(1,1200) i) q WHERE (i%40)<>((i+1+i/40)%40);
INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key)
SELECT 'match','pitchapi',id,'m_'||lpad(to_hex((id::bigint*7919)%16777216),6,'0') FROM core.matches WHERE id BETWEEN 300001 AND 301200;
INSERT INTO core.match_coverage(season_id,match_id,player_stats,team_stats,lineups) SELECT season_id,id,'ok','ok','ok' FROM core.matches WHERE id BETWEEN 300001 AND 301200 AND status='finished';
INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter,position_id)
SELECT 2025,m.id,CASE WHEN k<13 THEN m.home_team_id ELSE m.away_team_id END,30001+(m.id*26+k)%3000,k%13<11,(ARRAY[11,32,34,35,38,64,66,73,77,103,105,64,85])[1+k%13]
FROM core.matches m CROSS JOIN generate_series(0,25) k WHERE m.id BETWEEN 300001 AND 301200 AND m.status='finished';
-- The last of each bench has no statistics; goals are few, so that many players tie.
INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,goals,assists,xg,touches)
SELECT season_id,match_id,team_id,player_id,CASE WHEN is_starter THEN 90 ELSE 20 END,(player_id*7+match_id)%9/8,(player_id+match_id)%11/10,CASE WHEN player_id%5>0 THEN ((player_id+match_id)%10)/10.0 END,30
FROM core.lineup_players WHERE match_id BETWEEN 300001 AND 301200 AND position_id<>85;
INSERT INTO core.team_match_stats(season_id,match_id,team_id,period,total_shots,xg,possession_pct)
SELECT 2025,m.id,t,'all',8+m.id%9,1.1,50 FROM core.matches m CROSS JOIN LATERAL (VALUES(m.home_team_id),(m.away_team_id)) v(t) WHERE m.id BETWEEN 300001 AND 301200 AND m.status='finished' AND m.id%7>0;

INSERT INTO agg.player_level(season_id,player_id,position,team_id,universe,eligible,linked,minutes,level,own,blocks,starts,club,start_share,club_level,score,rank,position_rank,run_id,measured)
SELECT 2025,p,CASE WHEN p%2=0 THEN 'winger' ELSE 'centre_back' END,31001+p%40,CASE WHEN p%10=0 THEN 'women' ELSE 'men' END,true,true,900,1500,1,1,1,1,1,1500,(3000-(p-30000))/40.0,
  100+row_number() OVER (PARTITION BY p%10=0 ORDER BY p),row_number() OVER (PARTITION BY p%10=0,p%2 ORDER BY p),(SELECT max(run_id) FROM agg.player_level WHERE season_id=2025),true
FROM generate_series(30002,33000) p;
INSERT INTO agg.player_award(season_id,player_id,team_id,position,universe,eligible,linked,top_division,measured,individual,collective,card_points,fair_play_minutes,fair_play,z_individual,z_collective,z_fair_play,level,score,rank,reason,run_id)
SELECT season_id,player_id,team_id,position,universe,true,true,true,true,1,1,1,1,1,1,1,1,1,score,CASE WHEN universe='men' THEN rank+100 END,CASE WHEN universe='men' THEN NULL ELSE 'minutes' END,(SELECT max(id) FROM agg.award_runs WHERE season_id=2025)
FROM agg.player_level WHERE season_id=2025 AND player_id>30000 AND EXISTS (SELECT 1 FROM agg.award_runs WHERE season_id=2025);
INSERT INTO agg.player_power(season_id,player_id,role,team_id,matches,minutes,total,rate,eligible,score,rank,role_rank,run_id,universe,index_season,linked,top_division)
SELECT season_id,player_id,CASE WHEN position='winger' THEN 'winger' ELSE 'centre_back' END,team_id,10,900,1,1,true,score,rank+100,position_rank+100,(SELECT max(run_id) FROM agg.player_power WHERE season_id=2025),universe,-1-rank/1000.0,true,true
FROM agg.player_level WHERE season_id=2025 AND player_id>30000;
SET LOCAL session_replication_role = origin;
ANALYZE;
SELECT agg.refresh_player_list(31000),agg.refresh_player_list(31001);
SELECT ops.refresh_editions();
-- Half of the finished matches have their dated facts; the others are read live (C2).
SELECT agg.refresh_dated_player_facts(2025::smallint,array_agg(id)) FROM core.matches WHERE id BETWEEN 300001 AND 300450 AND status='finished' GROUP BY id/100;
COMMIT;
VACUUM ANALYZE;
