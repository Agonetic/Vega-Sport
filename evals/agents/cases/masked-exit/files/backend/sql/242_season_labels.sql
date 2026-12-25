SET LOCAL lock_timeout = '3s';

ALTER TABLE core.seasons ADD COLUMN label text;
UPDATE core.seasons SET label = (first_year % 100) || '/' || ((first_year + 1) % 100);
