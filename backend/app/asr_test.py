"""/ws/asr-test: backend of the dashboard's "Speech test" page (T-31).

Runs the SAME `asr.LiveTranscript` + keyword matching as /ws/session, against the keywords of all enrolled
facts, so the page shows real live-call behaviour. Test audio and transcripts stay in RAM only: nothing
is written to disk or the DB and nothing is logged. Disconnecting discards everything.
"""
from __future__ import annotations

import asyncio
import base64
import json

import numpy as np
from fastapi import WebSocket, WebSocketDisconnect

from . import asr
from .session import _error, validate

# Offered in the page's model dropdown. Any faster-whisper name also works via $CME_ASR_MODEL.
TEST_MODELS = ["parakeet-tdt-0.6b-v2", "large-v3-turbo", "distil-large-v3", "small.en", "base.en"]


def all_facts(conn) -> tuple[asr.Facts, dict[str, str]]:
    """Facts of every enrolled profile (same tuple shape as the live session) and profile names."""
    names = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM profiles")}
    facts: asr.Facts = {}
    for r in conn.execute("SELECT id, profile_id, display_text, trigger_keywords, photo_id FROM facts"):
        facts.setdefault(r["profile_id"], []).append(
            (r["id"], r["display_text"], json.loads(r["trigger_keywords"]), r["photo_id"]))
    return facts, names


def available_models(app) -> list[str]:
    default = app.state.transcriber.model_name
    return [default] + [m for m in TEST_MODELS if m != default]


def get_transcriber(app, name: str):
    """The live default, or a test model (loaded on demand; only the most recent one is kept in RAM)."""
    if name == app.state.transcriber.model_name:
        return app.state.transcriber
    cache = app.state.asr_test_models
    if name not in cache:
        cache.clear()
        cache[name] = app.state.transcriber_factory(name)
    return cache[name]


class AsrTest:
    def __init__(self, app, ws: WebSocket):
        self.app = app
        self.ws = ws
        self.live = asr.LiveTranscript()
        self.transcriber = app.state.transcriber
        self.loading = False
        self.ready = asyncio.Event()
        self.send_lock = asyncio.Lock()

    async def send(self, payload: dict) -> None:
        async with self.send_lock:
            await self.ws.send_json(payload)

    def status(self, error: str | None = None) -> dict:
        facts, _ = all_facts(self.app.state.db)
        return {
            "type": "asr_status",
            "model": self.transcriber.model_name,
            "device": getattr(self.transcriber, "device", "unknown"),
            "loading": self.loading,
            "available_models": available_models(self.app),
            "keywords": sorted({k for fs in facts.values() for f in fs for k in f[2]}),
            "error": error,
        }

    async def switch(self, name: str) -> None:
        """Load (if needed) and select a model; the transcript restarts so models can be compared."""
        self.loading = True
        error = None
        try:
            new = get_transcriber(self.app, name)
            await self.send(self.status())
            if hasattr(new, "load"):
                await asyncio.to_thread(new.load)
            self.transcriber = new
            self.live.clear()
        except Exception as e:   # unknown/undownloadable model: keep the current one
            error = f"Could not load model {name!r}: {e}"
        self.loading = False
        await self.send(self.status(error))

    async def worker(self) -> None:
        while True:
            await self.ready.wait()
            self.ready.clear()
            if self.loading or not self.live.ready():
                continue
            facts, names = all_facts(self.app.state.db)
            tr = self.transcriber
            try:
                res = await asyncio.to_thread(self.live.step, tr, asr.hotwords_for(facts))
            except Exception as e:
                await self.send(_error(f"ASR failed: {e}") | {"code": "asr_failed"})
                continue
            if res is None:   # silence
                continue
            await self.send({
                "type": "asr_result",
                "text": res.text,
                "final": res.final,
                "transcript": self.live.text(),
                "committed": self.live.committed,
                "partial": self.live.partial,
                "latency_ms": res.latency_ms,
                "audio_ms": res.audio_ms,
                "model": tr.model_name,
                "device": getattr(tr, "device", "unknown"),
                "keyword_hits": [{"keyword": kw, "fact_id": f[0], "display_text": f[1],
                                  "profile_id": pid, "profile_name": names.get(pid, "")}
                                 for pid, f, kw in asr.match_facts(res.text, facts)],
            })

    async def run(self) -> None:
        await self.ws.accept()
        worker = asyncio.create_task(self.worker())
        try:
            error = None
            if hasattr(self.transcriber, "load"):   # report the real device, not "unloaded"
                self.loading = True
                await self.send(self.status())
                try:
                    await asyncio.to_thread(self.transcriber.load)
                except Exception as e:
                    error = f"Could not load model {self.transcriber.model_name!r}: {e}"
                self.loading = False
            await self.send(self.status(error))
            while True:
                try:
                    msg = json.loads(await self.ws.receive_text())
                except ValueError:
                    await self.send(_error("Expected JSON object with a 'type' field"))
                    continue
                kind = msg.get("type") if isinstance(msg, dict) else None
                if kind == "set_model":
                    name = msg.get("model")
                    if name not in available_models(self.app):
                        await self.send(_error(f"Unknown model: {name!r}"))
                    else:
                        await self.switch(name)
                elif kind == "reset":
                    self.live.clear()
                    await self.send(self.status())
                else:
                    problem = validate(msg) or (None if kind == "audio_chunk" else "Expected audio_chunk,"
                                                " set_model or reset")
                    if problem:
                        await self.send(_error(problem))
                        continue
                    self.live.append(np.frombuffer(base64.b64decode(msg["data_b64"]), dtype="<i2"))
                    if self.live.ready():
                        self.ready.set()
        except WebSocketDisconnect:
            pass
        finally:
            worker.cancel()
            self.live.clear()   # nothing from the test is kept
