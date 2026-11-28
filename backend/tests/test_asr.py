import base64
import time

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app import asr, vision
from app.embedder import pack_embeddings
from app.main import create_app
from test_vision import FrameFakeEmbedder, frame, next_update, vec


# ------------------------------------------------------------- keyword matching

def hit(text, *kws):
    return asr.find_keyword(asr.normalize_text(text), list(kws))


def test_word_boundaries_not_substrings():
    assert hit("we took the dog out", "dog") == "dog"
    assert hit("the dogma of it", "dog") is None
    assert hit("a hotdog stand", "dog") is None
    assert hit("underdog story", "dog") is None


def test_case_punctuation_and_apostrophes():
    assert hit("Did you see MAX, the dog?", "max") == "max"
    assert hit("Max's toy", "max") == "max"
    assert hit("Max’s toy", "max") == "max"
    assert hit("Max! Come here.", "max") == "max"


def test_plurals():
    assert hit("two dogs and a puppy", "dog") == "dog"
    assert hit("lots of boxes", "box") == "box"
    assert hit("the dogged pursuit", "dog") is None


def test_multi_word_phrases():
    assert hit("he lives in new   york now", "new york") == "new york"
    assert hit("he lives in new yorker", "new york") is None
    assert hit("a golden retriever puppy", "golden retriever") == "golden retriever"


def test_first_keyword_in_list_order_and_empty():
    assert hit("the puppy and the dog", "dog", "puppy") == "dog"
    assert hit("anything", "", "  ") is None
    assert hit("", "dog") is None


# ----------------------------------------------------------- transcript & window

def test_dedupe_append_removes_overlap():
    t = asr.dedupe_append("", "my dog is called Max")
    t = asr.dedupe_append(t, "is called Max and he is big")
    assert t == "my dog is called Max and he is big"
    assert asr.dedupe_append(t, "he is big") == t            # fully overlapped: nothing added
    assert asr.dedupe_append(t, "") == t
    assert asr.dedupe_append(t, "something new") == t + " something new"


def test_dedupe_ignores_case_and_punctuation_at_boundary():
    assert asr.dedupe_append("so Max,", "max, is here") == "so Max, is here"


def test_audio_window_slides_and_signals_ready():
    w = asr.AudioWindow()
    chunk = np.ones(4000, dtype=np.int16)
    for _ in range(3):
        w.append(chunk)
    assert not w.ready()
    w.append(chunk)                      # 1 s of new audio
    assert w.ready()
    for _ in range(10):
        w.append(chunk)
    assert len(w.take()) == 3 * 16000 and not w.ready()


def test_silence_gate():
    assert asr.is_silent(np.zeros(16000, dtype=np.int16))
    assert not asr.is_silent((np.random.default_rng(0).normal(size=16000) * 3000).astype(np.int16))


# ----------------------------------------------------------- highlight tracker

def test_highlights_cap_refresh_expire():
    h = asr.HighlightTracker()
    h.trigger("p", "f1", "one", "a", None, 0)
    h.trigger("p", "f2", "two", "b", "ph", 100)
    h.trigger("p", "f3", "three", "c", None, 200)       # evicts the least recently triggered (f1)
    snap = h.snapshot("p", 300)
    assert [c["fact_id"] for c in snap] == ["f2", "f3"]
    assert snap[0]["photo_url"] == "/api/photos/ph" and snap[1]["photo_url"] is None
    assert snap[0]["expires_in_ms"] == 15000 - 200
    h.trigger("p", "f2", "two", "b", "ph", 5000)        # repeat mention: same card, timer refreshed
    snap = h.snapshot("p", 5100)
    assert [c["fact_id"] for c in snap] == ["f2", "f3"]  # order unchanged: no flicker
    assert snap[0]["expires_in_ms"] == 14900
    assert [c["fact_id"] for c in h.snapshot("p", 15250)] == ["f2"]   # f3 expired
    assert h.snapshot("p", 20001) == []


def test_highlights_retain_only_active():
    h = asr.HighlightTracker()
    h.trigger("gone", "f", "x", "k", None, 0)
    h.retain_only(["other"])
    assert h.snapshot("gone", 1) == []


# ------------------------------------------------------------ websocket pipeline

class FakeTranscriber:
    def __init__(self):
        self.text = ""
        self.calls = []
        self.delay = 0.0

    def transcribe(self, pcm, hotwords):
        self.calls.append((len(pcm), hotwords))
        time.sleep(self.delay)
        return self.text


def audio_msg(seconds=1.0, amp=3000):
    pcm = (np.random.default_rng(1).normal(size=int(16000 * seconds)) * amp).astype("<i2")
    return {"type": "audio_chunk", "timestamp_ms": 1, "sample_rate": 16000,
            "data_b64": base64.b64encode(pcm.tobytes()).decode()}


@pytest.fixture
def env(tmp_path):
    emb, tr = FrameFakeEmbedder(), FakeTranscriber()
    with TestClient(create_app(":memory:", embedder=emb, transcriber=tr, photos_dir=tmp_path / "p")) as c:
        conn = c.app.state.db
        conn.execute("INSERT INTO profiles (id, name, relationship, is_self, embeddings)"
                     " VALUES ('lukas','Lukas','Your Grandson',0,?)", (pack_embeddings([vec("lukas")]),))
        conn.execute("INSERT INTO photos (id, profile_id, width, height) VALUES ('ph1','lukas',10,10)")
        conn.execute("INSERT INTO facts (id, profile_id, trigger_keywords, display_text, photo_id)"
                     " VALUES ('f1','lukas','[\"max\",\"dog\"]','Max is Lukas Golden Retriever','ph1')")
        conn.execute("INSERT INTO facts (id, profile_id, trigger_keywords, display_text)"
                     " VALUES ('f2','lukas','[\"munich\"]','Moving to Munich')")
        conn.commit()
        c.app.state.index = vision.build_index(conn)
        yield c, emb, tr


def enter(ws):
    for _ in range(2):
        ws.send_json(frame("lukas"))
        u = next_update(ws)
        time.sleep(0.05)
    assert u["active_people"]


def test_ws_keyword_triggers_fact_card_with_photo(env):
    c, _, tr = env
    tr.text = "Did you walk Max today?"
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg())
        u = next_update(ws)
    facts = u["active_people"][0]["highlighted_facts"]
    assert len(facts) == 1
    f = facts[0]
    assert f["fact_id"] == "f1" and f["triggered_by"] == "max" and f["photo_url"] == "/api/photos/ph1"
    assert 14000 <= f["expires_in_ms"] <= 15000
    assert isinstance(u["telemetry"]["asr_latency_ms"], int)
    assert tr.calls[0][1] == "max dog munich"            # hotwords = active person's keywords


def test_ws_no_keyword_no_card_and_no_substring_card(env):
    c, _, tr = env
    tr.text = "that is dogmatic nonsense"
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg())
        u = next_update(ws)
    assert u["active_people"][0]["highlighted_facts"] == []


def test_ws_no_cards_for_people_not_on_screen(env):
    c, _, tr = env
    tr.text = "Max is a good dog"
    with c.websocket_connect("/ws/session") as ws:
        ws.send_json(audio_msg())          # nobody recognised yet
        u = next_update(ws)
    assert u["active_people"] == []


def test_ws_silence_is_not_transcribed(env):
    c, _, tr = env
    tr.text = "max"
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg(amp=0))
        ws.send_json({"type": "end_session"})
        assert ws.receive_json()["type"] == "session_ended"
    assert tr.calls == []


def test_ws_repeat_mention_refreshes_same_card(env):
    c, _, tr = env
    tr.text = "max is here"
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg())
        first = next_update(ws)["active_people"][0]["highlighted_facts"]
        time.sleep(0.3)
        tr.text = "max and munich"
        ws.send_json(audio_msg())
        second = next_update(ws)["active_people"][0]["highlighted_facts"]
    assert [f["fact_id"] for f in first] == ["f1"]
    assert [f["fact_id"] for f in second] == ["f1", "f2"]
    assert second[0]["expires_in_ms"] >= first[0]["expires_in_ms"] - 50   # timer refreshed, not shrunk


def test_ws_asr_runs_off_the_event_loop(env):
    c, _, tr = env
    tr.text = "max"
    tr.delay = 0.5
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg())
        started = time.perf_counter()
        ws.send_json({"type": "end_session"})
        assert ws.receive_json()["type"] == "session_ended"
        assert time.perf_counter() - started < 0.4


def test_ws_transcriber_failure_does_not_end_call(env):
    c, _, tr = env

    def boom(pcm, hotwords):
        raise RuntimeError("asr down")

    tr.transcribe = boom
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg())
        time.sleep(0.2)
        ws.send_json({"type": "end_session"})
        assert ws.receive_json()["type"] == "session_ended"


def test_ws_mention_other_person_shows_photos(env):
    c, _, tr = env
    db = c.app.state.db
    with db:
        db.execute("INSERT INTO profiles (id, name, relationship, is_self) VALUES ('laura', 'Laura', 'Girlfriend', 0)")
        db.execute("INSERT INTO photos (id, profile_id, width, height) VALUES ('lp1', 'laura', 100, 100)")
    tr.text = "I saw Laura yesterday"
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg())
        upd = next_update(ws)
    assert len(upd["mentioned_people"]) == 1
    m = upd["mentioned_people"][0]
    assert m["name"] == "Laura"
    assert m["relationship"] == "Girlfriend"
    assert m["photo_urls"] == ["http://localhost:8000/api/photos/lp1"]
