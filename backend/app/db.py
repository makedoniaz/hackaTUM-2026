"""SQLite setup. Schema is read from contracts/schema.sql (single source of truth)."""
import os
import sqlite3
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = REPO_ROOT / "contracts" / "schema.sql"


def default_db_path() -> Path:
    # Photos/DB live only in the gitignored data/ folder.
    return Path(os.environ.get("CME_DB_PATH", REPO_ROOT / "data" / "memory.db"))


def default_photos_dir() -> Path:
    return Path(os.environ.get("CME_PHOTOS_DIR", REPO_ROOT / "data" / "photos"))


def connect(db_path: Path | str) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(db_path: Path | str) -> sqlite3.Connection:
    if str(db_path) != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = connect(db_path)
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(profiles)")}
    if "birthday" not in cols:
        conn.execute("ALTER TABLE profiles ADD COLUMN birthday TEXT")
    conn.commit()
    return conn


def touch_last_spoken(conn: sqlite3.Connection, profile_ids, now: str | None = None) -> None:
    """Set last_spoken for the people seen in a session (SELF profiles are skipped)."""
    from datetime import datetime, timezone
    now = now or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with conn:
        conn.executemany("UPDATE profiles SET last_spoken = ? WHERE id = ? AND is_self = 0",
                         [(now, pid) for pid in profile_ids])
