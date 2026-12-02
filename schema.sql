-- Cloudflare D1 schema for the Personal Show Watchlist system
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  user_id  INTEGER PRIMARY KEY,
  username TEXT NOT NULL,
  email    TEXT
);

CREATE TABLE IF NOT EXISTS shows (
  show_id      INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  release_year INTEGER NOT NULL,
  country      TEXT,
  media_type   TEXT NOT NULL,
  description  TEXT
);

CREATE TABLE IF NOT EXISTS genres (
  genre_id   INTEGER PRIMARY KEY,
  genre_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS show_genre (
  show_id  INTEGER NOT NULL REFERENCES shows(show_id)  ON DELETE CASCADE,
  genre_id INTEGER NOT NULL REFERENCES genres(genre_id) ON DELETE CASCADE,
  PRIMARY KEY (show_id, genre_id)
);

CREATE TABLE IF NOT EXISTS watchlist (
  watchlist_id INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  show_id      INTEGER NOT NULL REFERENCES shows(show_id) ON DELETE CASCADE,
  watch_status TEXT NOT NULL,
  date_added   TEXT NOT NULL,
  rating       REAL CHECK (rating IS NULL OR (rating >= 0 AND rating <= 10))
);

CREATE TABLE IF NOT EXISTS watch_history (
  history_id            INTEGER PRIMARY KEY,
  user_id               INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  show_id               INTEGER NOT NULL REFERENCES shows(show_id) ON DELETE CASCADE,
  watched_at            TEXT NOT NULL,
  progress_percentage   REAL NOT NULL CHECK (progress_percentage >= 0 AND progress_percentage <= 100),
  last_watched_episode  TEXT
);

CREATE TABLE IF NOT EXISTS recommendations (
  recommendation_id   INTEGER PRIMARY KEY,
  user_id             INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  show_id             INTEGER NOT NULL REFERENCES shows(show_id) ON DELETE CASCADE,
  reason              TEXT NOT NULL,
  recommendation_date TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
  character_id   INTEGER PRIMARY KEY,
  character_name TEXT NOT NULL,
  role           TEXT NOT NULL,
  show_id        INTEGER NOT NULL REFERENCES shows(show_id) ON DELETE CASCADE
);

-- Login accounts (passwords are PBKDF2-hashed by the Worker, never stored in plain text)
CREATE TABLE IF NOT EXISTS accounts (
  username      TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  username   TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_watchlist_user ON watchlist(user_id);
CREATE INDEX IF NOT EXISTS idx_history_user   ON watch_history(user_id);
CREATE INDEX IF NOT EXISTS idx_rec_user       ON recommendations(user_id);
CREATE INDEX IF NOT EXISTS idx_char_show      ON characters(show_id);
