SET LOCAL lock_timeout = '3s';

CREATE TABLE core.weather (match_id text PRIMARY KEY, celsius real, wind_kmh real);
