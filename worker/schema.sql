-- KSFlogs log index (D1). Replay bytes live in R2 under recs/<file>.
CREATE TABLE IF NOT EXISTS logs (
  file        TEXT PRIMARY KEY,          -- replay_css_<mapID>_<zone>_<playerID>_<unixtime>.rec
  map_id      INTEGER NOT NULL,
  zone        INTEGER NOT NULL,
  player_id   INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,          -- unix time from the filename
  map         TEXT,                      -- map name as resolved by the uploader's client
  time        REAL,                      -- run time in seconds
  ticks       INTEGER,
  version     INTEGER,                   -- .rec format version (2 or 3)
  size        INTEGER,
  summary     TEXT,                      -- KSF.summarize() output as JSON
  verified    INTEGER NOT NULL DEFAULT 0,-- 1 = uploaded with the admin key (e.g. the KSF dump)
  uploaded_at INTEGER NOT NULL
);
-- no secondary indexes: every query goes by file (the primary key) or reads the whole table for the snapshot,
-- and each index would add a row write per upload against D1's free 100k writes a day
