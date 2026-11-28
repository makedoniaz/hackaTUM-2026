import hashlib
import json

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.embedder import NoFaceError, embedding_count, normalize, select_providers
from app.main import create_app


class FakeEmbedder:
    """Deterministic embedding from bytes; b'noface' raises like the real detector."""

    def embed(self, data: bytes):
        if data == b"noface":
            raise NoFaceError("No face detected in uploaded photo")
        seed = int.from_bytes(hashlib.sha256(data).digest()[:4], "little")
        return normalize(np.random.default_rng(seed).normal(size=512))


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(":memory:", embedder=FakeEmbedder(), photos_dir=tmp_path / "photos")) as c:
        yield c


def enroll(client, n=2, **extra):
    files = [("photos", (f"p{i}.jpg", f"img{i}".encode(), "image/jpeg")) for i in range(n)]
    data = {"name": "Lukas", "relationship": "Your Grandson",
            "conversation_starters": json.dumps(["Ask about Berlin"]), **extra}
    return client.post("/api/profiles", data=data, files=files)


def test_enroll_and_list(client):
    r = enroll(client, 2)
    assert r.status_code == 201
    p = r.json()
    assert p["name"] == "Lukas" and p["is_self"] is False
    assert p["embedding_count"] == 2 and p["facts"] == [] and p["photos"] == []
    assert "embeddings" not in p
    assert client.get("/api/profiles").json() == [p]


def test_embeddings_stored_as_float32_blob_and_no_photo_stored(client):
    enroll(client, 3, is_self="true")
    row = client.app.state.db.execute("SELECT * FROM profiles").fetchone()
    blob = row["embeddings"]
    assert isinstance(blob, bytes) and embedding_count(blob) == 3 and row["is_self"] == 1
    m = np.frombuffer(blob, dtype="<f4").reshape(3, 512)
    assert np.allclose(np.linalg.norm(m, axis=1), 1.0, atol=1e-5)
    # Raw image bytes must not appear anywhere in the database.
    dump = "\n".join(client.app.state.db.iterdump()).encode()
    assert b"img0" not in dump


def test_enroll_no_face_is_422_and_creates_nothing(client):
    files = [("photos", ("a.jpg", b"img0", "image/jpeg")), ("photos", ("b.jpg", b"noface", "image/jpeg"))]
    r = client.post("/api/profiles", data={"name": "X", "relationship": "Y"}, files=files)
    assert r.status_code == 422 and "Photo 2" in r.json()["detail"]
    assert client.get("/api/profiles").json() == []


def test_enroll_photo_count_limits(client):
    assert enroll(client, 4).status_code == 422
    r = client.post("/api/profiles", data={"name": "X", "relationship": "Y"})
    assert r.status_code == 422


def test_enroll_bad_starters(client):
    assert enroll(client, 1, conversation_starters="not json").status_code == 422


def test_delete_profile_cascades(client):
    pid = enroll(client).json()["id"]
    client.post(f"/api/profiles/{pid}/facts", json={"display_text": "x"})
    assert client.delete(f"/api/profiles/{pid}").status_code == 204
    assert client.delete(f"/api/profiles/{pid}").status_code == 404
    assert client.app.state.db.execute("SELECT COUNT(*) FROM facts").fetchone()[0] == 0


def test_fact_create_delete(client):
    pid = enroll(client).json()["id"]
    r = client.post(f"/api/profiles/{pid}/facts", json={
        "display_text": "Max is Lukas's Golden Retriever",
        "trigger_keywords": ["Max", " Dog "], "category": "pet"})
    assert r.status_code == 201
    f = r.json()
    assert f["trigger_keywords"] == ["max", "dog"] and f["source"] == "caregiver"
    assert f["photo_id"] is None and f["session_id"] is None
    assert client.get("/api/profiles").json()[0]["facts"] == [f]
    assert client.delete(f"/api/facts/{f['id']}").status_code == 204
    assert client.delete(f"/api/facts/{f['id']}").status_code == 404


def test_fact_errors(client):
    assert client.post("/api/profiles/nope/facts", json={"display_text": "x"}).status_code == 404
    pid = enroll(client).json()["id"]
    assert client.post(f"/api/profiles/{pid}/facts", json={"display_text": ""}).status_code == 422
    r = client.post(f"/api/profiles/{pid}/facts", json={"display_text": "x", "photo_id": "ghost"})
    assert r.status_code == 422


def seed_update(client, pid, session="s1"):
    client.app.state.db.execute(
        "INSERT INTO pending_updates (id, profile_id, suggested_fact, suggested_keywords, session_id)"
        " VALUES ('u1', ?, 'Lukas is moving to Munich', '[\"munich\"]', ?)", (pid, session))
    client.app.state.db.commit()


def test_pending_list_and_filter(client):
    pid = enroll(client).json()["id"]
    seed_update(client, pid)
    body = client.get("/api/pending-updates").json()
    assert body["status"] == "idle" and body["error"] is None
    assert body["updates"][0]["profile_name"] == "Lukas"
    assert len(client.get("/api/pending-updates?session_id=s1").json()["updates"]) == 1
    assert client.get("/api/pending-updates?session_id=other").json()["updates"] == []


def test_approve_with_edit(client):
    pid = enroll(client).json()["id"]
    seed_update(client, pid)
    r = client.post("/api/pending-updates/u1/approve",
                    json={"display_text": "Lukas moves to Munich next month", "category": "location"})
    assert r.status_code == 200
    f = r.json()
    assert f["source"] == "post_call" and f["session_id"] == "s1"
    assert f["display_text"] == "Lukas moves to Munich next month"
    assert f["trigger_keywords"] == ["munich"] and f["category"] == "location"
    row = client.app.state.db.execute("SELECT * FROM pending_updates").fetchone()
    assert row["status"] == "approved" and row["resolved_at"]
    assert client.get("/api/pending-updates").json()["updates"] == []
    assert client.post("/api/pending-updates/u1/approve").status_code == 404


def test_approve_without_body_and_dismiss(client):
    pid = enroll(client).json()["id"]
    seed_update(client, pid)
    assert client.post("/api/pending-updates/u1/approve").json()["display_text"] == "Lukas is moving to Munich"
    seed2 = client.app.state.db
    seed2.execute("INSERT INTO pending_updates (id, profile_id, suggested_fact) VALUES ('u2', ?, 'y')", (pid,))
    seed2.commit()
    assert client.post("/api/pending-updates/u2/dismiss").status_code == 204
    row = seed2.execute("SELECT * FROM pending_updates WHERE id='u2'").fetchone()
    assert row["status"] == "dismissed" and row["resolved_at"]
    assert client.post("/api/pending-updates/u2/dismiss").status_code == 404


def test_select_providers():
    assert select_providers(["CPUExecutionProvider", "CUDAExecutionProvider"])[0] == "CUDAExecutionProvider"
    assert select_providers(["CoreMLExecutionProvider", "CPUExecutionProvider"])[0] == "CoreMLExecutionProvider"
    assert select_providers(["AzureExecutionProvider"]) == ["CPUExecutionProvider"]
