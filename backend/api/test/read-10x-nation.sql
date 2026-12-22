-- A national team and six players' careers (read-10x.test.mjs, H1-H3), in a transaction the test rolls back: five more
-- seasons of partitions would make the next suite's DROP SCHEMA exceed the default lock table.
INSERT INTO core.seasons(id,label) SELECT y,y||'/'||(y+1) FROM generate_series(2020,2025) y ON CONFLICT (id) DO NOTHING;
SELECT core.ensure_season_partitions(y::smallint) FROM generate_series(2020,2025) y;
INSERT INTO core.competitions(id,name,country_code,kind) VALUES (3900,'Sélections',NULL,'cup');
INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) SELECT 39000+y-2020,3900,y,y::text FROM generate_series(2020,2025) y;
INSERT INTO core.teams(id,name,is_national) VALUES (39000,'Nation du test',true),(39001,'Club A',false),(39002,'Club B',false),(39003,'Autre nation',true);
INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) VALUES ('team','pitchapi',39001,'t_natA01'),('team','pitchapi',39002,'t_natB02');
INSERT INTO core.players(id,name) SELECT 39000+i,'Sélectionné '||i FROM generate_series(1,6) i;
INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) SELECT 'player','pitchapi',39000+i,'p_nat00'||i FROM generate_series(1,6) i;
INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at) VALUES
  (390001,39005,2025,'pitchapi','finished',39000,39003,1,0,'2025-11-15','2025-11-15 18:00Z'),
  (390002,39005,2025,'pitchapi','finished',39001,39002,1,0,'2025-08-20','2025-08-20 18:00Z'),
  (390003,39005,2025,'pitchapi','finished',39002,39001,1,0,'2025-10-20','2025-10-20 18:00Z'),
  (390004,39004,2024,'pitchapi','finished',39001,39002,1,0,'2025-02-20','2025-02-20 18:00Z'),
  (390005,39004,2024,'pitchapi','finished',39001,39002,1,0,'2025-09-20','2025-09-20 18:00Z'),
  (390006,39005,2025,'pitchapi','finished',39001,39002,1,0,'2025-09-01',NULL),
  (390007,39004,2024,'pitchapi','finished',39001,39002,1,0,'2025-03-01',NULL),
  (390008,39000,2020,'pitchapi','finished',39002,39001,1,0,'2020-09-01','2020-09-01 18:00Z'),
  (390009,39004,2024,'pitchapi','finished',39001,39002,1,0,'2024-08-20','2024-08-20 18:00Z'),
  (390010,39003,2023,'pitchapi','finished',39002,39001,1,0,'2024-09-20','2024-09-20 18:00Z');
INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played) VALUES
  (2025,390001,39000,39001,90),(2025,390001,39000,39002,80),(2025,390001,39000,39003,70),(2025,390001,39000,39004,60),(2025,390001,39000,39005,50),
  (2025,390002,39001,39001,90),(2025,390003,39002,39001,90),
  (2024,390004,39001,39002,90),(2020,390008,39002,39002,90),
  (2025,390002,39002,39003,90),(2024,390005,39001,39003,90),
  (2025,390006,39001,39004,90),(2024,390007,39001,39004,90),(2020,390008,39002,39004,90),
  (2025,390001,39000,39006,40),(2025,390006,39001,39006,90),(2024,390009,39001,39006,90),(2023,390010,39002,39006,90);
