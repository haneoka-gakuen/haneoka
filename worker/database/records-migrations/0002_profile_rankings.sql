CREATE TABLE IF NOT EXISTS game_profile_rankings (
  profile_id TEXT PRIMARY KEY NOT NULL,
  rankings_json TEXT NOT NULL CHECK (json_valid(rankings_json) AND json_type(rankings_json) = 'array')
) WITHOUT ROWID;
