-- Local Cognitive Memory Engine — SQLite Schema
-- Strict Privacy: 512-d embeddings only (JSON float arrays). Zero raw photos or thumbnails.
-- All timestamps are ISO-8601 UTC strings (YYYY-MM-DDTHH:MM:SSZ).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,                          -- UUID v4 string
    name TEXT NOT NULL,                           -- e.g. "Lukas"
    relationship TEXT NOT NULL,                   -- e.g. "Your Grandson" (or "Self" when is_self=1)
    is_self INTEGER NOT NULL DEFAULT 0 CHECK (is_self IN (0, 1)),
    last_spoken TEXT,                             -- ISO-8601 UTC timestamp, nullable
    conversation_starters TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
    embeddings TEXT NOT NULL DEFAULT '[]',        -- JSON array of normalized 512-d float arrays
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS facts (
    id TEXT PRIMARY KEY,                          -- UUID v4 string
    profile_id TEXT NOT NULL,
    trigger_keywords TEXT NOT NULL DEFAULT '[]',  -- JSON array of lowercase strings
    display_text TEXT NOT NULL,                   -- e.g. "Max is Lukas's Golden Retriever"
    category TEXT NOT NULL DEFAULT 'general',     -- e.g. "pet", "work", "family", "location"
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pending_updates (
    id TEXT PRIMARY KEY,                          -- UUID v4 string
    profile_id TEXT NOT NULL,
    suggested_fact TEXT NOT NULL,
    suggested_keywords TEXT NOT NULL DEFAULT '[]', -- JSON array of lowercase strings
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_facts_profile_id ON facts(profile_id);
CREATE INDEX IF NOT EXISTS idx_pending_updates_status ON pending_updates(status);
