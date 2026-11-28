import base64
import hashlib
import sqlite3
from datetime import date

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import calendar_events, db
from app.embedder import normalize
from app.main import create_app


class FakeEmbedder:
    def embed(self, data: bytes):
        seed = int.from_bytes(hashlib.sha256(data).digest()[:4], "little")
        return normalize(np.random.default_rng(seed).normal(size=512))

    def detect_embeddings(self, data: bytes):
        if data == b"empty":
            return []
        return [self.embed(data)]


def _enroll(client, name="Timur", relationship="Your Grandson", **extra):
    files = [("photos", ("p0.jpg", f"img-{name}".encode(), "image/jpeg"))]
    data = {"name": name, "relationship": relationship, **extra}
    return client.post("/api/profiles", data=data, files=files)


def test_normalize_birthday():
    assert calendar_events.normalize_birthday(None) is None
    assert calendar_events.normalize_birthday("   ") is None
    assert calendar_events.normalize_birthday("2001-11-29") == "2001-11-29"
    assert calendar_events.normalize_birthday("11-29") == "11-29"
    assert calendar_events.normalize_birthday("02-29") == "02-29"
    with pytest.raises(ValueError):
        calendar_events.normalize_birthday("13-01")
    with pytest.raises(ValueError):
        calendar_events.normalize_birthday("2026-02-30")
    with pytest.raises(ValueError):
        calendar_events.normalize_birthday("29 Nov")


def test_profile_birthday_create_patch_and_calendar(tmp_path):
    app = create_app(
        ":memory:",
        embedder=FakeEmbedder(),
        photos_dir=tmp_path / "photos",
        today_fn=lambda: date(2026, 11, 29),
    )
    with TestClient(app) as client:
        r = _enroll(client, name="Timur", relationship="Your Grandson", birthday="2000-11-29")
        assert r.status_code == 201
        p = r.json()
        assert p["birthday"] == "2000-11-29"

        cal = client.get("/api/calendar").json()
        assert cal["today"] == "2026-11-29"
        assert any(h["slug"] == "christmas" and h["month"] == 12 and h["day"] == 25 for h in cal["holidays"])
        assert any(h["slug"] == "easter" for h in cal["holidays"])
        assert len(cal["birthdays"]) == 1
        assert cal["birthdays"][0]["name"] == "Timur"
        assert cal["birthdays"][0]["month"] == 11 and cal["birthdays"][0]["day"] == 29
        assert cal["today_notifications"] == [{
            "id": f"birthday:{p['id']}",
            "kind": "birthday",
            "title": "Timur's Birthday",
            "message": "Timur has a birthday! Don't forget to congratulate him",
            "expires_in_ms": 10000,
        }]

        # Patch birthday to another date, then clear it
        r2 = client.patch(f"/api/profiles/{p['id']}", json={"birthday": "12-01"})
        assert r2.status_code == 200 and r2.json()["birthday"] == "12-01"
        assert client.get("/api/calendar").json()["today_notifications"] == []

        r3 = client.patch(f"/api/profiles/{p['id']}", json={"birthday": None})
        assert r3.status_code == 200 and r3.json()["birthday"] is None

        # Invalid birthday and unknown profile
        assert client.patch(f"/api/profiles/{p['id']}", json={"birthday": "99-99"}).status_code == 422
        assert client.patch("/api/profiles/missing", json={"birthday": "11-29"}).status_code == 404


def test_ws_session_emits_birthday_only_when_person_on_screen_and_holiday_at_start(tmp_path):
    # Birthday on Nov 29: must NOT appear until Timur is recognized on screen
    app_bday = create_app(
        ":memory:",
        embedder=FakeEmbedder(),
        photos_dir=tmp_path / "photos1",
        today_fn=lambda: date(2026, 11, 29),
    )
    with TestClient(app_bday) as client:
        _enroll(client, name="Timur", relationship="Your Grandson", birthday="11-29")
        _enroll(client, name="Laura", relationship="Your Granddaughter")
        _enroll(client, name="Patient", relationship="Self", is_self="true", birthday="11-29")
        empty_b64 = base64.b64encode(b"empty").decode()
        laura_b64 = base64.b64encode(b"img-Laura").decode()
        timur_b64 = base64.b64encode(b"img-Timur").decode()

        with client.websocket_connect("/ws/session") as ws:
            # Nobody on screen -> no birthday notification
            ws.send_json({"type": "video_frame", "timestamp_ms": 1, "data_b64": empty_b64})
            assert ws.receive_json()["notifications"] == []

            # Another person (Laura) appears on screen -> still no Timur birthday notification
            for ts in (2, 3):
                ws.send_json({"type": "video_frame", "timestamp_ms": ts, "data_b64": laura_b64})
                assert ws.receive_json()["notifications"] == []

            # Timur appears on screen (enters after 2 consecutive frames) -> birthday notification fires
            ws.send_json({"type": "video_frame", "timestamp_ms": 4, "data_b64": timur_b64})
            assert ws.receive_json()["notifications"] == []
            ws.send_json({"type": "video_frame", "timestamp_ms": 5, "data_b64": timur_b64})
            msg = ws.receive_json()
            assert msg["type"] == "context_update"
            notifs = msg["notifications"]
            assert len(notifs) == 1  # SELF birthday is excluded
            assert notifs[0]["kind"] == "birthday"
            assert notifs[0]["message"] == "Timur has a birthday! Don't forget to congratulate him"
            assert 0 < notifs[0]["expires_in_ms"] <= 10000

    # Christmas on Dec 25: holiday fires right at session start even with no face on screen
    app_xmas = create_app(
        ":memory:",
        embedder=FakeEmbedder(),
        photos_dir=tmp_path / "photos2",
        today_fn=lambda: date(2026, 12, 25),
    )
    with TestClient(app_xmas) as client:
        empty_b64 = base64.b64encode(b"empty").decode()
        with client.websocket_connect("/ws/session") as ws:
            ws.send_json({"type": "video_frame", "timestamp_ms": 1, "data_b64": empty_b64})
            msg = ws.receive_json()
            assert msg["type"] == "context_update"
            assert any(
                n["kind"] == "holiday" and n["message"] == "Today is Christmas!"
                for n in msg["notifications"]
            )


def test_init_db_migrates_existing_profiles_without_birthday(tmp_path):
    db_file = tmp_path / "legacy.db"
    raw = sqlite3.connect(db_file)
    raw.execute(
        "CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, relationship TEXT NOT NULL,"
        " is_self INTEGER NOT NULL DEFAULT 0, last_spoken TEXT,"
        " conversation_starters TEXT NOT NULL DEFAULT '[]', embeddings BLOB NOT NULL DEFAULT x'',"
        " created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z')"
    )
    raw.execute("INSERT INTO profiles (id, name, relationship) VALUES ('p1', 'Timur', 'Your Grandson')")
    raw.commit()
    raw.close()

    conn = db.init_db(db_file)
    try:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(profiles)")}
        assert "birthday" in cols
        row = conn.execute("SELECT name, birthday FROM profiles WHERE id = 'p1'").fetchone()
        assert row["name"] == "Timur" and row["birthday"] is None
    finally:
        conn.close()
