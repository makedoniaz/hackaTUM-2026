def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_config_debug_flag(client):
    r = client.get("/api/config")
    assert r.status_code == 200
    assert r.json() == {"debug": False}

    from fastapi.testclient import TestClient
    from app.main import create_app

    with TestClient(create_app(db_path=":memory:", debug=True)) as dbg_client:
        r2 = dbg_client.get("/api/config")
        assert r2.status_code == 200
        assert r2.json() == {"debug": True}


def test_tables_created(client):
    rows = client.app.state.db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    names = {r["name"] for r in rows}
    assert {"profiles", "facts", "pending_updates"} <= names


def test_foreign_keys_cascade(client):
    db = client.app.state.db
    db.execute("INSERT INTO profiles (id, name, relationship) VALUES ('p1', 'Lukas', 'Grandson')")
    db.execute("INSERT INTO facts (id, profile_id, display_text) VALUES ('f1', 'p1', 'x')")
    db.execute("DELETE FROM profiles WHERE id = 'p1'")
    assert db.execute("SELECT COUNT(*) FROM facts").fetchone()[0] == 0


def test_ws_session_responds(client):
    with client.websocket_connect("/ws/session") as ws:
        ws.send_json({"type": "video_frame", "timestamp_ms": 1, "data_b64": "AA=="})
        assert ws.receive_json()["type"] == "context_update"
        ws.send_text("not json")
        assert ws.receive_json()["code"] == "invalid_payload"
        ws.send_json({"type": "end_session"})
        assert ws.receive_json()["type"] == "session_ended"


def test_caregiver_mount_exists(client):
    # dashboard/ may not exist yet (T-9); the mount must not 500 on startup or crash.
    assert client.get("/caregiver/").status_code in (200, 404)
