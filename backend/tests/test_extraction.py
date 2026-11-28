import asyncio
import json
import time

import httpx
import pytest
from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient

from app import extraction, session
from app.main import create_app

TRANSCRIPT = "Hi Opa, I am moving to Munich next month. Max got a new toy."


def ollama_reply(updates) -> httpx.Response:
    return httpx.Response(200, json={"message": {"content": json.dumps({"updates": updates})}})


def make_extractor(handler) -> extraction.OllamaExtractor:
    return extraction.OllamaExtractor(base_url="http://ollama.test", timeout=5,
                                      transport=httpx.MockTransport(handler))


PEOPLE = {"lukas": {"name": "Lukas", "facts": ["Max is Lukas's Golden Retriever"]}}


# ------------------------------------------------------------ extractor (mocked HTTP)

def test_extract_sends_schema_and_context_and_cleans_result():
    seen = {}

    def handler(request: httpx.Request):
        seen.update(json.loads(request.content), url=str(request.url))
        return ollama_reply([
            {"person": "Lukas", "fact": "Lukas is moving to Munich next month", "keywords": ["Munich", " moving ", "munich"]},
            {"person": "Lukas", "fact": "max is lukas's golden retriever!", "keywords": []},   # already known
            {"person": "Nobody", "fact": "Hallucinated person", "keywords": []},              # not a participant
            {"person": "Lukas", "fact": "Lukas is moving to Munich next month", "keywords": []},  # repeated
            {"person": "Lukas", "fact": "Second", "keywords": []},
            {"person": "Lukas", "fact": "Third", "keywords": []},
            {"person": "Lukas", "fact": "Fourth", "keywords": []},
        ])

    out = asyncio.run(make_extractor(handler).extract(TRANSCRIPT, PEOPLE))
    assert seen["url"] == "http://ollama.test/api/chat"
    assert seen["format"] == extraction.SCHEMA and seen["stream"] is False
    prompt = seen["messages"][1]["content"]
    assert "Max is Lukas's Golden Retriever" in prompt and TRANSCRIPT in prompt
    assert [u["fact"] for u in out] == ["Lukas is moving to Munich next month", "Second", "Third"]
    assert out[0] == {"profile_id": "lukas", "fact": "Lukas is moving to Munich next month",
                      "keywords": ["munich", "moving"]}


@pytest.mark.parametrize("handler, message", [
    (lambda r: (_ for _ in ()).throw(httpx.ConnectError("refused")), "not reachable"),
    (lambda r: (_ for _ in ()).throw(httpx.ReadTimeout("slow")), "timed out"),
    (lambda r: httpx.Response(404, json={"error": "model not found"}), "HTTP 404"),
    (lambda r: httpx.Response(200, json={"message": {"content": "not json"}}), "invalid response"),
])
def test_extract_failures_raise_visible_error(handler, message):
    with pytest.raises(extraction.ExtractionError, match=message) as e:
        asyncio.run(make_extractor(handler).extract(TRANSCRIPT, PEOPLE))
    assert TRANSCRIPT not in str(e.value)


# ------------------------------------------------------------ end-to-end through the WebSocket

@pytest.fixture
def make_env(tmp_path, monkeypatch):
    # Fake a call that is long enough and has a transcript (the ASR path is covered in test_asr).
    monkeypatch.setattr(session, "MIN_EXTRACT_SECONDS", -1)
    original_init = session.Session.__init__
    monkeypatch.setattr(session.Session, "sessions", [], raising=False)

    def init(self, *a, **kw):
        original_init(self, *a, **kw)
        self.window.committed = TRANSCRIPT
        self.tracker.ever_active.add("lukas")
        session.Session.sessions.append(self)
    monkeypatch.setattr(session.Session, "__init__", init)

    def build(handler):
        c = TestClient(create_app(":memory:", photos_dir=tmp_path / "p", extractor=make_extractor(handler)))
        c.__enter__()
        conn = c.app.state.db
        conn.execute("INSERT INTO profiles (id, name, relationship) VALUES ('lukas','Lukas','Your Grandson')")
        conn.commit()
        return c

    clients = []
    yield lambda handler: clients.append(build(handler)) or clients[-1]
    for c in clients:
        c.__exit__(None, None, None)


def wait_for(cond, timeout=5):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return
        time.sleep(0.02)
    raise AssertionError("timed out waiting for condition")


def test_end_session_queues_pending_update_and_wipes_transcript(make_env):
    c = make_env(lambda r: ollama_reply([{"person": "Lukas", "fact": "Lukas is moving to Munich",
                                          "keywords": ["munich"]}]))
    with c.websocket_connect("/ws/session") as ws:
        ws.send_json({"type": "end_session"})
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": True}
        assert session.Session.sessions[0].window.text() == ""   # wiped immediately
    wait_for(lambda: c.app.state.extraction["status"] == "idle" and not c.app.state.tasks)
    conn = c.app.state.db
    rows = conn.execute("SELECT * FROM pending_updates").fetchall()
    assert len(rows) == 1 and rows[0]["status"] == "pending" and rows[0]["session_id"]
    assert rows[0]["suggested_fact"] == "Lukas is moving to Munich"
    assert json.loads(rows[0]["suggested_keywords"]) == ["munich"]
    assert conn.execute("SELECT COUNT(*) FROM facts").fetchone()[0] == 0   # never auto-approved
    assert conn.execute("SELECT last_spoken FROM profiles WHERE id='lukas'").fetchone()[0]
    body = c.get("/api/pending-updates").json()
    assert body["status"] == "idle" and body["error"] is None and len(body["updates"]) == 1


def test_disconnect_without_end_session_also_extracts(make_env):
    c = make_env(lambda r: ollama_reply([{"person": "Lukas", "fact": "Lukas got a job", "keywords": []}]))
    with c.websocket_connect("/ws/session"):
        pass
    wait_for(lambda: c.app.state.db.execute("SELECT COUNT(*) FROM pending_updates").fetchone()[0] == 1)
    assert session.Session.sessions[0].window.text() == ""


def test_ollama_down_shows_error_and_saves_nothing(make_env):
    def down(request):
        raise httpx.ConnectError("refused")
    c = make_env(down)
    with c.websocket_connect("/ws/session") as ws:
        ws.send_json({"type": "end_session"})
        ws.receive_json()
    wait_for(lambda: c.app.state.extraction["status"] == "error")
    body = c.get("/api/pending-updates").json()
    assert body["status"] == "error" and "not reachable" in body["error"] and body["updates"] == []
    assert session.Session.sessions[0].window.text() == ""


def test_short_call_is_not_extracted(make_env, monkeypatch):
    monkeypatch.setattr(session, "MIN_EXTRACT_SECONDS", 3600)
    calls = []
    c = make_env(lambda r: calls.append(r) or ollama_reply([]))
    with c.websocket_connect("/ws/session") as ws:
        ws.send_json({"type": "end_session"})
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": False}
    assert calls == [] and c.app.state.extraction["status"] == "idle"
    assert session.Session.sessions[0].window.text() == ""


# ------------------------------------------------------------ idle timeout (capture died without end_session)

SILENT_CHUNK = {"type": "audio_chunk", "timestamp_ms": 0, "sample_rate": 16000,
                "data_b64": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}   # 16 silent samples


def pending_count(c) -> int:
    return c.app.state.db.execute("SELECT COUNT(*) FROM pending_updates").fetchone()[0]


def test_idle_session_is_ended_by_backend_and_extracted(make_env, monkeypatch):
    monkeypatch.setattr(session, "IDLE_TIMEOUT_S", 0.3)
    c = make_env(lambda r: ollama_reply([{"person": "Lukas", "fact": "Lukas got a job", "keywords": []}]))
    with c.websocket_connect("/ws/session") as ws:
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": True}
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 1000
    wait_for(lambda: pending_count(c) == 1 and not c.app.state.tasks)
    assert session.Session.sessions[0].window.text() == ""
    assert c.app.state.db.execute("SELECT last_spoken FROM profiles WHERE id='lukas'").fetchone()[0]


def test_media_keeps_session_alive_until_it_stops(make_env, monkeypatch):
    monkeypatch.setattr(session, "IDLE_TIMEOUT_S", 0.4)
    c = make_env(lambda r: ollama_reply([]))
    with c.websocket_connect("/ws/session") as ws:
        for _ in range(8):   # ~0.8s of traffic, twice the timeout
            ws.send_json(SILENT_CHUNK)
            time.sleep(0.1)
        assert session.Session.sessions[0].ended is False
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": True}


def test_idle_after_end_session_does_not_end_twice(make_env, monkeypatch):
    monkeypatch.setattr(session, "IDLE_TIMEOUT_S", 0.3)
    c = make_env(lambda r: ollama_reply([{"person": "Lukas", "fact": "Lukas got a job", "keywords": []}]))
    with c.websocket_connect("/ws/session") as ws:
        ws.send_json({"type": "end_session"})
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": True}
        with pytest.raises(WebSocketDisconnect):   # closed quietly, no second session_ended
            ws.receive_json()
    wait_for(lambda: not c.app.state.tasks)
    time.sleep(0.1)
    assert pending_count(c) == 1


# ------------------------------------------------------------ T-28 regression tests

def test_clean_matches_person_with_suffix_and_first_name():
    people = {
        "lukas": {"name": "Lukas Mueller", "facts": []},
        "anna": {"name": "Anna", "facts": []},
    }
    raw = [
        {"person": "Lukas", "fact": "Lukas started a new job", "keywords": ["job"]},
        {"person": "Anna (Your Daughter)", "fact": "Anna visited Paris", "keywords": ["paris"]},
        {"person": "Nobody", "fact": "Hallucinated person", "keywords": []},
    ]
    out = extraction.OllamaExtractor._clean(raw, people)
    assert [(u["profile_id"], u["fact"]) for u in out] == [
        ("lukas", "Lukas started a new job"),
        ("anna", "Anna visited Paris"),
    ]


def test_clean_rejects_ambiguous_first_name():
    people = {
        "p1": {"name": "Lukas Mueller", "facts": []},
        "p2": {"name": "Lukas Schmidt", "facts": []},
    }
    out = extraction.OllamaExtractor._clean(
        [{"person": "Lukas", "fact": "Ambiguous fact", "keywords": []}], people)
    assert out == []


def test_extract_handles_markdown_fenced_json():
    def handler(_request):
        return httpx.Response(200, json={"message": {
            "content": '```json\n{"updates": [{"person": "Lukas", "fact": "Moved to Berlin", "keywords": ["berlin"]}]}\n```'
        }})
    out = asyncio.run(make_extractor(handler).extract(TRANSCRIPT, PEOPLE))
    assert len(out) == 1 and out[0]["fact"] == "Moved to Berlin"


def test_early_exit_no_person_and_empty_transcript_are_visible(make_env):
    c = make_env(lambda r: ollama_reply([]))
    # Case 1: no recognised person (>15s call)
    with c.websocket_connect("/ws/session") as ws:
        session.Session.sessions[-1].tracker.ever_active.clear()
        ws.send_json({"type": "end_session"})
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": False}
    body = c.get("/api/pending-updates").json()
    assert body["status"] == "error" and "recognised" in body["error"].lower()

    # Case 2: empty transcript (>15s call, person recognised)
    with c.websocket_connect("/ws/session") as ws:
        session.Session.sessions[-1].window.committed = "   "
        ws.send_json({"type": "end_session"})
        assert ws.receive_json() == {"type": "session_ended", "extraction_queued": False}
    body = c.get("/api/pending-updates").json()
    assert body["status"] == "error" and "speech" in body["error"].lower()


def test_run_extraction_no_non_self_participants_sets_error(tmp_path):
    c = TestClient(create_app(":memory:", photos_dir=tmp_path / "p", extractor=make_extractor(lambda r: ollama_reply([]))))
    with c:
        c.app.state.db.execute("INSERT INTO profiles (id, name, relationship, is_self) VALUES ('me','Opa','Self',1)")
        c.app.state.db.commit()
        asyncio.run(extraction.run_extraction(c.app, TRANSCRIPT, {"me"}, "sess-1"))
        body = c.get("/api/pending-updates").json()
        assert body["status"] == "error" and "participant" in body["error"].lower()


def test_clean_drops_paraphrased_known_facts_and_keeps_new_ones():
    people = {"lukas": {"name": "Lukas", "facts": [
        "Max is Lukas's Golden Retriever",
        "Lukas is moving to Munich next month",
    ]}}
    raw = [
        {"person": "Lukas", "fact": "Lukas has a golden retriever named Max", "keywords": ["max", "dog"]},
        {"person": "Lukas", "fact": "Lukas is moving to Munich", "keywords": ["munich"]},
        {"person": "Lukas", "fact": "Max got a new toy", "keywords": ["max", "toy"]},
    ]
    out = extraction.OllamaExtractor._clean(raw, people)
    assert [u["fact"] for u in out] == ["Max got a new toy"]


def test_load_participants_includes_pending_updates_and_starters(tmp_path):
    c = TestClient(create_app(":memory:", photos_dir=tmp_path / "p", extractor=make_extractor(lambda r: ollama_reply([]))))
    with c:
        conn = c.app.state.db
        conn.execute(
            "INSERT INTO profiles (id, name, relationship, conversation_starters)"
            " VALUES ('lukas', 'Lukas', 'Your Grandson', '[\"Ask about his trip to Italy\"]')"
        )
        conn.execute(
            "INSERT INTO facts (id, profile_id, display_text) VALUES ('f1', 'lukas', 'Lukas plays guitar')"
        )
        conn.execute(
            "INSERT INTO pending_updates (id, profile_id, suggested_fact, status)"
            " VALUES ('u1', 'lukas', 'Lukas is moving to Munich', 'pending')"
        )
        conn.commit()
        parts = extraction.load_participants(conn, {"lukas"})
        assert set(parts["lukas"]["facts"]) == {
            "Lukas plays guitar",
            "Lukas is moving to Munich",
            "Ask about his trip to Italy",
        }
