import io

import pytest
from PIL import Image

from app import db, photos
from test_api import client, enroll  # noqa: F401  (client uses the fake embedder)


def make_jpeg(size=(2000, 1000), exif=True):
    img = Image.new("RGB", size, (200, 30, 30))
    buf = io.BytesIO()
    if exif:
        ex = Image.Exif()
        ex[0x010F] = "SecretCam"      # Make
        ex[0x0112] = 6                # orientation: rotate 90
        img.save(buf, "JPEG", exif=ex)
    else:
        img.save(buf, "JPEG")
    return buf.getvalue()


def upload(client, pid, data, caption=None):
    return client.post(f"/api/profiles/{pid}/photos",
                       files={"photo": ("max.jpg", data, "image/jpeg")},
                       data={"caption": caption} if caption else {})


def test_upload_resizes_strips_exif_and_serves(client):
    pid = enroll(client).json()["id"]
    r = upload(client, pid, make_jpeg(), "Max at the lake")
    assert r.status_code == 201
    p = r.json()
    assert p["caption"] == "Max at the lake" and p["url"] == f"/api/photos/{p['id']}"
    assert max(p["width"], p["height"]) == 1024
    assert (p["width"], p["height"]) == (512, 1024)  # 2000x1000 rotated by EXIF orientation
    served = client.get(p["url"])
    assert served.status_code == 200 and served.headers["content-type"] == "image/jpeg"
    img = Image.open(io.BytesIO(served.content))
    assert len(img.getexif()) == 0
    files = list(client.app.state.photos_dir.iterdir())
    assert [f.name for f in files] == [f"{p['id']}.jpg"]
    assert client.get("/api/profiles").json()[0]["photos"][0]["id"] == p["id"]


def test_upload_rejects_non_image_and_unknown_profile(client):
    pid = enroll(client).json()["id"]
    assert upload(client, pid, b"not an image").status_code == 422
    assert upload(client, "ghost", make_jpeg(exif=False)).status_code == 404
    assert not client.app.state.photos_dir.exists() or not list(client.app.state.photos_dir.iterdir())


def test_upload_rejects_oversize(client, monkeypatch):
    import app.api as api
    monkeypatch.setattr(api, "MAX_UPLOAD_BYTES", 100)
    pid = enroll(client).json()["id"]
    assert upload(client, pid, make_jpeg()).status_code == 422


def test_failed_insert_leaves_no_file(client):
    pid = enroll(client).json()["id"]
    db_ = client.app.state.db
    db_.execute("CREATE TRIGGER boom BEFORE INSERT ON photos BEGIN SELECT RAISE(ABORT, 'boom'); END")
    with pytest.raises(Exception):
        upload(client, pid, make_jpeg(exif=False))
    assert list(client.app.state.photos_dir.iterdir()) == []


def test_delete_photo_nulls_fact_photo_id_and_removes_file(client):
    pid = enroll(client).json()["id"]
    ph = upload(client, pid, make_jpeg(exif=False)).json()
    f = client.post(f"/api/profiles/{pid}/facts", json={"display_text": "Max", "photo_id": ph["id"]}).json()
    assert f["photo_id"] == ph["id"]
    assert client.delete(f"/api/photos/{ph['id']}").status_code == 204
    assert client.delete(f"/api/photos/{ph['id']}").status_code == 404
    assert client.get(f"/api/photos/{ph['id']}").status_code == 404
    assert client.get("/api/profiles").json()[0]["facts"][0]["photo_id"] is None
    assert list(client.app.state.photos_dir.iterdir()) == []


def test_delete_profile_removes_photo_files(client):
    pid = enroll(client).json()["id"]
    upload(client, pid, make_jpeg(exif=False))
    upload(client, pid, make_jpeg(exif=False))
    assert len(list(client.app.state.photos_dir.iterdir())) == 2
    assert client.delete(f"/api/profiles/{pid}").status_code == 204
    assert list(client.app.state.photos_dir.iterdir()) == []


def test_fact_photo_must_belong_to_profile(client):
    a = enroll(client).json()["id"]
    b = enroll(client).json()["id"]
    ph = upload(client, a, make_jpeg(exif=False)).json()
    r = client.post(f"/api/profiles/{b}/facts", json={"display_text": "x", "photo_id": ph["id"]})
    assert r.status_code == 422


def test_sweep_orphans(tmp_path):
    d = tmp_path / "photos"
    d.mkdir()
    keep = "11111111-1111-1111-1111-111111111111"
    (d / f"{keep}.jpg").write_bytes(b"x")
    (d / "22222222-2222-2222-2222-222222222222.jpg").write_bytes(b"x")
    (d / "33333333-3333-3333-3333-333333333333.jpg.tmp").write_bytes(b"x")
    (d / "evil.jpg").write_bytes(b"x")
    assert photos.sweep_orphans(d, {keep}) == 3
    assert [f.name for f in d.iterdir()] == [f"{keep}.jpg"]


def test_startup_sweep_on_real_db(tmp_path):
    from fastapi.testclient import TestClient
    from app.main import create_app
    d = tmp_path / "photos"
    d.mkdir()
    orphan = d / "22222222-2222-2222-2222-222222222222.jpg"
    orphan.write_bytes(b"x")
    with TestClient(create_app(tmp_path / "m.db", photos_dir=d)):
        pass
    assert not orphan.exists()


def test_facts_query(client):
    pid = enroll(client).json()["id"]
    client.post(f"/api/profiles/{pid}/facts", json={"display_text": "manual"})
    conn = client.app.state.db
    conn.execute("INSERT INTO facts (id, profile_id, display_text, source, session_id, created_at)"
                 " VALUES ('f2', ?, 'learned', 'post_call', 's1', '2026-11-24T10:00:00Z')", (pid,))
    conn.commit()
    allf = client.get("/api/facts").json()
    assert len(allf) == 2 and all(f["profile_name"] == "Lukas" for f in allf)
    pc = client.get("/api/facts?source=post_call").json()
    assert [f["id"] for f in pc] == ["f2"] and pc[0]["session_id"] == "s1"
    assert client.get("/api/facts?source=post_call&since=2026-11-25T00:00:00Z").json() == []
    assert len(client.get("/api/facts?source=post_call&since=2026-11-24T00:00:00Z").json()) == 1
    assert client.get("/api/facts?source=bogus").status_code == 422
    assert client.get("/api/facts?since=yesterday").status_code == 422


def test_last_spoken_updated_for_seen_non_self(client):
    a = enroll(client).json()["id"]
    b = enroll(client, is_self="true").json()["id"]
    conn = client.app.state.db
    db.touch_last_spoken(conn, {a, b}, now="2026-11-28T12:00:00Z")
    rows = {r["id"]: r["last_spoken"] for r in conn.execute("SELECT id, last_spoken FROM profiles")}
    assert rows[a] == "2026-11-28T12:00:00Z" and rows[b] is None
