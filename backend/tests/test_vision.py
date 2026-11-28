import base64
import hashlib
import json
import threading
import time
from datetime import datetime, timezone

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import vision
from app.embedder import normalize, pack_embeddings
from app.main import create_app


def vec(name: str, noise: float = 0.0) -> np.ndarray:
    seed = int.from_bytes(hashlib.sha256(name.encode()).digest()[:4], "little")
    v = np.random.default_rng(seed).normal(size=512)
    if noise:
        v = v + noise * np.random.default_rng(seed + 1).normal(size=512)
    return normalize(v)


def make_index(**people):
    """people: pid -> (is_self, [vectors])"""
    rows, owners, selfs = [], [], {}
    for pid, (is_self, vs) in people.items():
        rows.extend(vs)
        owners.extend([pid] * len(vs))
        selfs[pid] = is_self
    return vision.EmbeddingIndex(np.asarray(rows, dtype="<f4"), tuple(owners), selfs)


# ------------------------------------------------------------------ matching

def test_match_accepts_clear_winner():
    idx = make_index(a=(False, [vec("a")]), b=(False, [vec("b")]))
    m = vision.match_face(vec("a", noise=0.2), idx)
    assert m and m.profile_id == "a" and not m.is_self


def test_match_rejects_stranger_below_threshold():
    idx = make_index(a=(False, [vec("a")]))
    assert vision.match_face(vec("stranger"), idx) is None


def test_match_rejects_ambiguous_margin():
    a, b = vec("a"), vec("b")
    idx = make_index(a=(False, [a]), b=(False, [normalize(a + 0.05 * b)]))
    assert vision.match_face(a, idx) is None  # both profiles score ~1.0


def test_match_uses_best_row_per_profile_and_empty_index():
    idx = make_index(a=(False, [vec("x"), vec("a")]))
    assert vision.match_face(vec("a"), idx).profile_id == "a"
    assert vision.match_face(vec("a"), vision.EMPTY_INDEX) is None


def test_analyse_frame_drops_self_and_flags_it():
    idx = make_index(me=(True, [vec("me")]), lukas=(False, [vec("lukas")]))
    r = vision.analyse_frame([vec("me"), vec("lukas"), vec("stranger")], idx)
    assert r.faces_detected == 3 and r.matched_ids == {"lukas"} and r.self_filtered


# ------------------------------------------------------------------- tracker

def test_tracker_needs_consecutive_frames_to_enter():
    t = vision.PresenceTracker()
    assert t.update({"a"}, 0) == []
    assert t.update(set(), 1) == []          # streak broken
    assert t.update({"a"}, 2) == []
    assert t.update({"a"}, 3) == ["a"]


def test_tracker_grace_period_before_exit():
    t = vision.PresenceTracker(exit_grace_s=9)
    t.update({"a"}, 0)
    t.update({"a"}, 1)
    assert t.update(set(), 5) == ["a"]       # still within grace
    assert t.update(set(), 9.5) == ["a"]     # 8.5s since last seen at t=1
    assert t.update(set(), 10.5) == []       # 9.5s > 9
    assert t.update({"a"}, 11) == []         # must re-qualify


def test_tracker_reappearance_resets_grace():
    t = vision.PresenceTracker(exit_grace_s=9)
    t.update({"a"}, 0); t.update({"a"}, 1)
    t.update(set(), 8)
    t.update({"a"}, 9)
    assert t.update(set(), 17) == ["a"]


def test_tracker_caps_active_people_in_entry_order():
    t = vision.PresenceTracker(max_active=2)
    for now in (0, 1):
        t.update({"a", "b", "c"}, now)
    assert len(t.active) == 2
    assert t.ever_active == set(t.active)


def test_initials_and_humanize():
    assert vision.initials("Lukas") == "LU" and vision.initials("Anna Maria Weber") == "AW"
    now = datetime(2026, 11, 28, 18, 0, tzinfo=timezone.utc)
    assert vision.humanize_last_spoken(None, now) is None
    assert vision.humanize_last_spoken("2026-11-25T15:30:00Z", now) == "3 days ago"
    assert vision.humanize_last_spoken("2026-11-27T20:00:00Z", now) == "yesterday"
    assert vision.humanize_last_spoken("garbage", now) is None


# ----------------------------------------------------------- websocket pipeline

class FrameFakeEmbedder:
    """A 'frame' is JSON: {"faces": ["lukas", "me", ...]}; each name maps to a fixed vector."""
    def __init__(self):
        self.delay = 0.0
        self.calls = 0

    def embed(self, data: bytes):
        return vec(data.decode())

    def detect_embeddings(self, data: bytes):
        self.calls += 1
        time.sleep(self.delay)
        return [vec(n) for n in json.loads(data)["faces"]]


def frame(*names) -> dict:
    payload = json.dumps({"faces": list(names)}).encode()
    return {"type": "video_frame", "timestamp_ms": 1, "data_b64": base64.b64encode(payload).decode()}


@pytest.fixture
def env(tmp_path):
    emb = FrameFakeEmbedder()
    with TestClient(create_app(":memory:", embedder=emb, photos_dir=tmp_path / "p")) as c:
        conn = c.app.state.db
        conn.execute("INSERT INTO profiles (id, name, relationship, is_self, embeddings, conversation_starters)"
                     " VALUES ('lukas','Lukas','Your Grandson',0,?, '[\"Ask about Berlin\"]')",
                     (pack_embeddings([vec("lukas")]),))
        conn.execute("INSERT INTO profiles (id, name, relationship, is_self, embeddings)"
                     " VALUES ('me','Opa','Self',1,?)", (pack_embeddings([vec("me")]),))
        conn.commit()
        c.app.state.index = vision.build_index(conn)
        yield c, emb


def next_update(ws):
    msg = ws.receive_json()
    assert msg["type"] == "context_update", msg
    return msg


def test_ws_enters_after_two_frames_and_reports_telemetry(env):
    c, _ = env
    with c.websocket_connect("/ws/session") as ws:
        ws.send_json(frame("lukas"))
        assert next_update(ws)["active_people"] == []
        time.sleep(0.05)
        ws.send_json(frame("lukas"))
        u = next_update(ws)
    p = u["active_people"][0]
    assert p["profile_id"] == "lukas" and p["name"] == "Lukas" and p["initials"] == "LU"
    assert p["relationship"] == "Your Grandson" and p["last_spoken_human"] is None
    assert p["conversation_starters"] == ["Ask about Berlin"] and p["highlighted_facts"] == []
    t = u["telemetry"]
    assert t["faces_detected"] == 1 and t["self_filtered"] is False
    assert isinstance(t["vision_latency_ms"], int) and t["asr_latency_ms"] is None
    assert t["processing_mode"] == "100% LOCAL (ON-DEVICE)"


def test_ws_filters_self_and_strangers(env):
    c, _ = env
    with c.websocket_connect("/ws/session") as ws:
        for _ in range(3):
            ws.send_json(frame("me", "stranger"))
            u = next_update(ws)
            time.sleep(0.05)
    assert u["active_people"] == []
    assert u["telemetry"]["faces_detected"] == 2 and u["telemetry"]["self_filtered"] is True


def test_ws_end_session_updates_last_spoken(env):
    c, _ = env
    with c.websocket_connect("/ws/session") as ws:
        for _ in range(2):
            ws.send_json(frame("lukas", "me"))
            next_update(ws)
            time.sleep(0.05)
        ws.send_json({"type": "end_session"})
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": False}
    rows = {r["id"]: r["last_spoken"] for r in c.app.state.db.execute("SELECT id, last_spoken FROM profiles")}
    assert rows["lukas"] and rows["me"] is None


def test_ws_backpressure_keeps_only_latest_frame(env):
    c, emb = env
    emb.delay = 0.2
    with c.websocket_connect("/ws/session") as ws:
        for _ in range(10):
            ws.send_json(frame("lukas"))
        time.sleep(1.0)
        ws.send_json({"type": "end_session"})
        msgs = []
        while True:
            m = ws.receive_json()
            if m["type"] == "session_ended":
                break
            msgs.append(m)
    assert 1 <= emb.calls < 10
    assert len(msgs) == emb.calls


def test_ws_does_not_block_event_loop_during_inference(env):
    c, emb = env
    emb.delay = 0.5
    with c.websocket_connect("/ws/session") as ws:
        ws.send_json(frame("lukas"))
        started = time.perf_counter()
        ws.send_json({"type": "end_session"})
        first = ws.receive_json()
        assert first["type"] == "session_ended"          # answered while inference still running
        assert time.perf_counter() - started < 0.4


def test_ws_rejects_invalid_messages_and_stays_open(env):
    c, _ = env
    with c.websocket_connect("/ws/session") as ws:
        for bad in ({"type": "video_frame"},
                    {"type": "video_frame", "timestamp_ms": 1, "data_b64": "!!!not-base64"},
                    {"type": "audio_chunk", "timestamp_ms": 1, "sample_rate": 44100, "data_b64": "AA=="},
                    {"type": "nope"}, [1, 2]):
            ws.send_json(bad)
            assert ws.receive_json()["code"] == "invalid_payload"
        ws.send_json({"type": "audio_chunk", "timestamp_ms": 1, "sample_rate": 16000, "data_b64": "AA=="})
        assert ws.receive_json()["code"] == "invalid_payload"   # odd byte count: not whole int16 samples
        ws.send_json({"type": "audio_chunk", "timestamp_ms": 1, "sample_rate": 16000, "data_b64": "AAA="})
        ws.send_json({"type": "end_session"})
        assert ws.receive_json()["type"] == "session_ended"     # short audio: accepted, no update


def test_index_refreshes_after_enrol_and_delete(env):
    c, _ = env
    assert set(c.app.state.index.profile_ids) == {"lukas", "me"}
    assert c.delete("/api/profiles/lukas").status_code == 204
    assert c.app.state.index.profile_ids == ["me"]


def test_face_box_tracked_and_cleared_on_exit():
    from app.embedder import DetectedFace
    idx = make_index(lukas=(False, [vec("lukas")]), me=(True, [vec("me")]))
    box1 = {"x": 0.25, "y": 0.2, "w": 0.2, "h": 0.3}
    res = vision.analyse_frame([DetectedFace(vec("lukas"), box1), DetectedFace(vec("me"), {"x": 0.0, "y": 0.0, "w": 0.1, "h": 0.1})], idx)
    assert res.matched_ids == {"lukas"}
    assert res.face_boxes == {"lukas": box1}

    tracker = vision.PresenceTracker(enter_frames=2, exit_grace_s=5.0)
    tracker.update(res.matched_ids, 0.0, res.face_boxes)
    tracker.update(res.matched_ids, 0.5, res.face_boxes)
    assert tracker.face_box_for("lukas") == box1
    tracker.update(set(), 6.0)
    assert tracker.face_box_for("lukas") is None
