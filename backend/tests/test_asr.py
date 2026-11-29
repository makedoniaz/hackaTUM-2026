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


# --------------------------------------------------------- endpointing & transcript

SR = asr.SAMPLE_RATE


def speech(seconds, amp=3000, seed=0):
    return (np.random.default_rng(seed).normal(size=int(SR * seconds)) * amp).astype(np.int16)


def silence(seconds):
    return np.zeros(int(SR * seconds), dtype=np.int16)


class ScriptedTranscriber:
    """Returns one canned text per call and records the audio length it was given."""
    model_name, device = "scripted", "cpu"

    def __init__(self, *texts):
        self.texts = list(texts)
        self.lengths = []

    def transcribe(self, pcm, hotwords):
        self.lengths.append(len(pcm))
        return self.texts.pop(0) if self.texts else ""


def test_silence_gate():
    assert asr.plan_step(silence(1.0)).kind == "silence"
    assert asr.plan_step((np.ones(16000) * (asr.MIN_RMS - 1)).astype(np.int16)).kind == "silence"
    assert asr.plan_step(speech(1)).kind == "partial"


def test_plan_partial_while_speaking_then_final_after_pause():
    assert asr.plan_step(silence(1.0)).kind == "silence"
    p = asr.plan_step(np.concatenate([silence(0.2), speech(1.5)]))
    assert p.kind == "partial" and p.end == int(1.7 * SR)
    buf = np.concatenate([speech(1.5), silence(asr.END_SILENCE_SECONDS + 0.1)])
    p = asr.plan_step(buf)
    assert p.kind == "final"
    assert int(1.5 * SR) <= p.end <= int(1.5 * SR) + int(asr.LEAD_IN_SECONDS * SR) + 480
    assert p.cut == len(buf) - int(asr.LEAD_IN_SECONDS * SR)   # keep a lead-in for the next utterance


def test_plan_force_cuts_run_on_speech_at_quietest_point():
    quiet_at = asr.MAX_UTTERANCE_SECONDS - 2.0
    buf = speech(asr.MAX_UTTERANCE_SECONDS + 0.2)
    buf[int(quiet_at * SR): int((quiet_at + 0.06) * SR)] //= 100       # a short dip between words
    p = asr.plan_step(buf)
    assert p.kind == "final" and p.end == p.cut
    assert abs(p.cut / SR - (quiet_at + 0.03)) < 0.05


def test_live_transcript_partial_final_and_no_duplicates():
    tr = ScriptedTranscriber("my dog", "my dog is called Max", "and he is big")
    live = asr.LiveTranscript()
    live.append(speech(1.0))
    assert live.ready()
    r = live.step(tr, None)
    assert (r.text, r.final) == ("my dog", False) and live.text() == "my dog" and not live.ready()
    live.append(speech(1.0, seed=1))
    r = live.step(tr, None)                              # whole open utterance re-transcribed
    assert r.text == "my dog is called Max" and tr.lengths == [SR, 2 * SR]
    live.append(silence(1.0))
    r = live.step(tr, None)                              # pause: final, reuses the last partial
    assert r.final and r.latency_ms is None and len(tr.lengths) == 2
    assert live.committed == "my dog is called Max" and live.partial == ""
    assert live.step(tr, None) is None                   # only silence left: nothing transcribed
    live.append(speech(1.0, seed=2))
    live.step(tr, None)
    assert live.text() == "my dog is called Max and he is big"
    live.clear()
    assert live.text() == "" and not live.ready()


def test_clear_during_a_running_step_discards_its_result():
    live = asr.LiveTranscript()

    class ClearsMidway(ScriptedTranscriber):
        def transcribe(self, pcm, hotwords):
            live.clear()                 # e.g. the call ended while ASR was running
            return "leaked words"

    live.append(speech(1.0))
    assert live.step(ClearsMidway(), None) is None and live.text() == ""


def test_live_transcript_final_retranscribes_when_new_speech_arrived():
    tr = ScriptedTranscriber("hello", "hello there friend")
    live = asr.LiveTranscript()
    live.append(speech(1.0))
    live.step(tr, None)
    live.append(np.concatenate([speech(0.5, seed=3), silence(0.8)]))   # more speech, then a pause
    r = live.step(tr, None)
    assert r.final and r.text == "hello there friend" and live.committed == "hello there friend"


def test_live_transcript_passes_hotwords():
    tr = FakeTranscriber()
    live = asr.LiveTranscript()
    live.append(speech(1.0))
    live.step(tr, "max dog")
    assert tr.calls == [(SR, "max dog")]


# ------------------------------------------------------------ model selection

def test_make_transcriber_uses_env_var(monkeypatch):
    monkeypatch.delenv(asr.ENV_MODEL, raising=False)
    monkeypatch.delenv(asr.ENV_DEVICE, raising=False)
    t = asr.make_transcriber()
    assert t.model_name == asr.DEFAULT_MODEL and t.device == "unloaded"   # lazy: nothing loaded yet
    monkeypatch.setenv(asr.ENV_MODEL, "small.en")
    monkeypatch.setenv(asr.ENV_DEVICE, "cpu")
    t = asr.make_transcriber()
    assert isinstance(t, asr.FasterWhisperTranscriber)
    assert (t.model_name, t.requested_device) == ("small.en", "cpu")
    monkeypatch.setenv(asr.ENV_MODEL, "parakeet-tdt-0.6b-v2")
    assert isinstance(asr.make_transcriber(), asr.ParakeetTranscriber)
    assert asr.make_transcriber("base.en").model_name == "base.en"      # explicit name wins
    monkeypatch.setenv(asr.ENV_DEVICE, "tpu")
    with pytest.raises(ValueError):
        asr.make_transcriber()


def test_app_default_transcriber_comes_from_env(monkeypatch, tmp_path):
    monkeypatch.setenv(asr.ENV_MODEL, "distil-large-v3")
    app = create_app(":memory:", photos_dir=tmp_path / "p")
    assert app.state.transcriber.model_name == "distil-large-v3"


def test_snap_hotwords():
    assert asr.snap_hotwords("I saw Lucas and Munick", "lukas munich max") == "I saw Lukas and Munich"
    assert asr.snap_hotwords("a dot and a mix", "dog max") == "a dot and a mix"      # short words untouched
    assert asr.snap_hotwords("Lucas", None) == "Lucas"
    assert asr.snap_hotwords("Bucas", "lukas") == "Bucas"                              # first letter differs
    assert asr.snap_hotwords("the lukas toy", "lukas") == "the lukas toy"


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
    model_name, device = "fake", "cpu"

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


def test_ws_mention_matches_unique_first_name_but_not_ambiguous(env):
    c, _, tr = env
    db = c.app.state.db
    with db:
        db.execute("INSERT INTO profiles (id, name, relationship, is_self) VALUES ('clara', 'Clara Lindqvist', 'Cardiologist', 0)")
        db.execute("INSERT INTO profiles (id, name, relationship, is_self) VALUES ('a1', 'Anna Weber', 'Friend', 0)")
        db.execute("INSERT INTO profiles (id, name, relationship, is_self) VALUES ('a2', 'Anna Klein', 'Cousin', 0)")
    tr.text = "Did Clara call about Anna?"
    with c.websocket_connect("/ws/session") as ws:
        enter(ws)
        ws.send_json(audio_msg())
        upd = next_update(ws)
    names = [m["name"] for m in upd["mentioned_people"]]
    assert names == ["Clara Lindqvist"]


# ------------------------------------------------------------------ /ws/asr-test

def db_counts(conn):
    tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")]
    return {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}


def test_asr_test_streams_transcript_latency_model_and_keyword_hits(env, caplog):
    c, _, tr = env
    tr.text = "Did you walk Max today?"
    before = db_counts(c.app.state.db)
    with c.websocket_connect("/ws/asr-test") as ws:
        st = ws.receive_json()
        assert st["type"] == "asr_status" and st["model"] == "fake" and st["device"] == "cpu"
        assert st["loading"] is False and st["error"] is None
        assert st["keywords"] == ["dog", "max", "munich"] and st["available_models"][0] == "fake"
        ws.send_json(audio_msg())
        r = ws.receive_json()
    assert r["type"] == "asr_result" and r["text"] == "Did you walk Max today?" and r["transcript"] == r["text"]
    assert r["final"] is False and isinstance(r["latency_ms"], int) and r["audio_ms"] == 1000
    assert (r["model"], r["device"]) == ("fake", "cpu")
    assert r["keyword_hits"] == [{"keyword": "max", "fact_id": "f1", "display_text": "Max is Lukas Golden Retriever",
                                  "profile_id": "lukas", "profile_name": "Lukas"}]
    assert tr.calls[0][1] == "max dog munich"            # hotwords: all enrolled keywords
    assert db_counts(c.app.state.db) == before           # nothing written to the DB ...
    assert "walk Max" not in caplog.text                 # ... and nothing logged


def test_asr_test_silence_reset_and_bad_messages(env):
    c, _, tr = env
    tr.text = "max"
    with c.websocket_connect("/ws/asr-test") as ws:
        ws.receive_json()
        ws.send_json(audio_msg(amp=0))                   # silence: nothing transcribed, no result
        ws.send_json({"type": "reset"})
        assert ws.receive_json()["type"] == "asr_status"
        ws.send_json({"type": "video_frame", "timestamp_ms": 1, "data_b64": ""})
        assert ws.receive_json()["code"] == "invalid_payload"
        ws.send_json({"type": "set_model", "model": "no-such-model"})
        assert "Unknown model" in ws.receive_json()["message"]
        ws.send_text("not json")
        assert ws.receive_json()["type"] == "error"
    assert tr.calls == []


class NamedFake(FakeTranscriber):
    def __init__(self, name):
        super().__init__()
        self.model_name, self.device, self.loaded = name, "unloaded", False

    def load(self):
        self.loaded, self.device = True, "cuda"


def test_asr_test_switches_model_without_touching_live_session(env):
    c, _, tr = env
    made = []
    c.app.state.transcriber_factory = lambda name: made.append(NamedFake(name)) or made[-1]
    with c.websocket_connect("/ws/asr-test") as ws:
        ws.receive_json()
        ws.send_json({"type": "set_model", "model": "small.en"})
        assert ws.receive_json()["loading"] is True
        st = ws.receive_json()
        assert (st["model"], st["device"], st["loading"]) == ("small.en", "cuda", False)
        made[0].text = "hello max"
        ws.send_json(audio_msg())
        r = ws.receive_json()
    assert r["model"] == "small.en" and r["text"] == "hello max" and made[0].loaded
    assert tr.calls == [] and c.app.state.transcriber is tr      # the live default is unchanged
