-- Excerpt of the worker's base, 23 December 2026.
CREATE TABLE tries (
  source TEXT NOT NULL,
  at TEXT NOT NULL,
  lines INTEGER,
  PRIMARY KEY (source, at)
);
INSERT INTO tries (source, at, lines) VALUES
  ('live', '2026-12-23T19:58:00', 214),
  ('live', '2026-12-23T19:59:00', 214),
  ('lineups', '2026-12-23T19:45:00', 44),
  ('odds', '2026-12-23T19:00:00', 381),
  ('injuries', '2026-12-23T17:00:00', 902),
  ('transfers', '2026-12-23T04:00:00', NULL);
