-- Local Cognitive Memory Engine — SQLite Schema
-- Strict Privacy: face embeddings only (BLOB). No face-enrolment photos are kept.
-- Caregiver memory photos (e.g. "Max the dog") live as files in data/photos/<id>.jpg; only metadata is stored here.
-- All timestamps are ISO-8601 UTC strings (YYYY-MM-DDTHH:MM:SSZ).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,                          -- UUID v4 string
    name TEXT NOT NULL,                           -- e.g. "Lukas"
    relationship TEXT NOT NULL,                   -- e.g. "Your Grandson" (or "Self" when is_self=1)
    is_self INTEGER NOT NULL DEFAULT 0 CHECK (is_self IN (0, 1)),
    birthday TEXT,                                -- optional YYYY-MM-DD or MM-DD, nullable
    last_spoken TEXT,                             -- ISO-8601 UTC timestamp, nullable
    conversation_starters TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
    embeddings BLOB NOT NULL DEFAULT x'',         -- n*512 little-endian float32, L2-normalised rows (np.asarray(v,'<f4').tobytes()); empty = none
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,                          -- UUID v4 string; file is data/photos/<id>.jpg
    profile_id TEXT NOT NULL,
    caption TEXT,                                 -- optional, e.g. "Max at the lake"
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS facts (
    id TEXT PRIMARY KEY,                          -- UUID v4 string
    profile_id TEXT NOT NULL,
    trigger_keywords TEXT NOT NULL DEFAULT '[]',  -- JSON array of lowercase strings
    display_text TEXT NOT NULL,                   -- e.g. "Max is Lukas's Golden Retriever"
    category TEXT NOT NULL DEFAULT 'general',     -- e.g. "pet", "work", "family", "location"
    photo_id TEXT REFERENCES photos(id) ON DELETE SET NULL, -- photo shown on the fact card, nullable
    source TEXT NOT NULL DEFAULT 'caregiver' CHECK (source IN ('caregiver', 'post_call')), -- 'post_call' = approved AI suggestion
    session_id TEXT,                              -- UUID of the call it was learned in, nullable
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pending_updates (
    id TEXT PRIMARY KEY,                          -- UUID v4 string
    profile_id TEXT NOT NULL,
    suggested_fact TEXT NOT NULL,
    suggested_keywords TEXT NOT NULL DEFAULT '[]', -- JSON array of lowercase strings
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
    session_id TEXT,                              -- groups suggestions by call, nullable
    resolved_at TEXT,                             -- ISO-8601 UTC, set when approved / dismissed
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS links (
    id TEXT PRIMARY KEY,                          -- UUID v4 string
    from_profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    to_profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    label TEXT NOT NULL,                          -- e.g. "son of", "married to"
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_facts_profile_id ON facts(profile_id);
CREATE INDEX IF NOT EXISTS idx_pending_updates_status ON pending_updates(status);
CREATE INDEX IF NOT EXISTS idx_photos_profile_id ON photos(profile_id);
CREATE INDEX IF NOT EXISTS idx_facts_source_created ON facts(source, created_at);
CREATE INDEX IF NOT EXISTS idx_pending_updates_session_id ON pending_updates(session_id);
