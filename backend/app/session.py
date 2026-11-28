"""One live call: /ws/session handler (video path = T-6; audio path lands in T-7)."""
from __future__ import annotations

import asyncio
import base64
import binascii
import json
import time

from fastapi import WebSocket, WebSocketDisconnect

from . import db, vision

PROCESSING_MODE = "100% LOCAL (ON-DEVICE)"
MAX_VIDEO_B64 = 1_500_000
MAX_AUDIO_B64 = 350_000


def _error(message: str) -> dict:
    return {"type": "error", "code": "invalid_payload", "message": message}


def validate(msg) -> str | None:
    """Return an error message, or None if the message matches ws_messages.schema.json."""
    if not isinstance(msg, dict) or "type" not in msg:
        return "Expected JSON object with a 'type' field"
    t = msg["type"]
    if t == "end_session":
        return None
    if t not in ("video_frame", "audio_chunk"):
        return f"Unknown message type: {t!r}"
    ts = msg.get("timestamp_ms")
    if isinstance(ts, bool) or not isinstance(ts, int) or ts < 0:
        return "timestamp_ms must be a non-negative integer"
    data = msg.get("data_b64")
    limit = MAX_VIDEO_B64 if t == "video_frame" else MAX_AUDIO_B64
    if not isinstance(data, str) or len(data) > limit:
        return f"data_b64 must be a string of at most {limit} characters"
    if t == "audio_chunk" and msg.get("sample_rate") != 16000:
        return "sample_rate must be 16000"
    return None


class Session:
    def __init__(self, app, ws: WebSocket):
        self.app = app
        self.ws = ws
        self.tracker = vision.PresenceTracker()
        self.send_lock = asyncio.Lock()
        self.latest_frame: bytes | None = None
        self.frame_ready = asyncio.Event()
        self.frames_dropped = 0   # internal counter; not part of the WS contract
        self.last_telemetry = {"vision_latency_ms": None, "faces_detected": 0, "self_filtered": False}

    async def send(self, payload: dict) -> None:
        async with self.send_lock:
            await self.ws.send_json(payload)

    # ---- context_update -------------------------------------------------------------------
    def build_update(self) -> dict:
        conn = self.app.state.db
        people = []
        for pid in self.tracker.active:
            row = conn.execute("SELECT * FROM profiles WHERE id = ?", (pid,)).fetchone()
            if row is None:   # deleted mid-call
                continue
            people.append({
                "profile_id": pid,
                "name": row["name"],
                "relationship": row["relationship"],
                "initials": vision.initials(row["name"]),
                "last_spoken_human": vision.humanize_last_spoken(row["last_spoken"]),
                "conversation_starters": json.loads(row["conversation_starters"]),
                "face_box": self.tracker.face_box_for(pid),
                "highlighted_facts": [],   # filled by T-7
            })
        t = self.last_telemetry
        return {
            "type": "context_update",
            "active_people": people,
            "telemetry": {
                "vision_latency_ms": t["vision_latency_ms"],
                "asr_latency_ms": None,
                "processing_mode": PROCESSING_MODE,
                "faces_detected": t["faces_detected"],
                "self_filtered": t["self_filtered"],
            },
        }

    # ---- video path -----------------------------------------------------------------------
    def submit_frame(self, jpeg: bytes) -> None:
        """Keep only the newest frame; an unprocessed older one counts as dropped."""
        if self.latest_frame is not None:
            self.frames_dropped += 1
        self.latest_frame = jpeg
        self.frame_ready.set()

    def _infer(self, jpeg: bytes, index: vision.EmbeddingIndex):
        """Runs in a worker thread: detect + embed + match. No DB access, nothing stored."""
        started = time.perf_counter()
        embedder = self.app.state.embedder
        faces = (embedder.detect_faces(jpeg) if hasattr(embedder, "detect_faces")
                 else embedder.detect_embeddings(jpeg))
        result = vision.analyse_frame(faces, index)
        return result, int((time.perf_counter() - started) * 1000)

    async def video_worker(self) -> None:
        while True:
            await self.frame_ready.wait()
            self.frame_ready.clear()
            jpeg, self.latest_frame = self.latest_frame, None
            if jpeg is None:
                continue
            index = self.app.state.index   # read the reference once per frame
            try:
                result, latency = await asyncio.to_thread(self._infer, jpeg, index)
            except Exception:  # a bad frame must never kill the call
                result, latency = vision.FrameResult(0, set(), False), None
            self.tracker.update(result.matched_ids, time.monotonic(), result.face_boxes)
            self.last_telemetry = {"vision_latency_ms": latency,
                                   "faces_detected": result.faces_detected,
                                   "self_filtered": result.self_filtered}
            await self.send(self.build_update())

    # ---- main loop ------------------------------------------------------------------------
    async def run(self) -> None:
        await self.ws.accept()
        worker = asyncio.create_task(self.video_worker())
        try:
            while True:
                raw = await self.ws.receive_text()
                try:
                    msg = json.loads(raw)
                except ValueError:
                    await self.send(_error("Expected JSON object with a 'type' field"))
                    continue
                problem = validate(msg)
                if problem:
                    await self.send(_error(problem))
                    continue
                if msg["type"] == "end_session":
                    db.touch_last_spoken(self.app.state.db, self.tracker.ever_active)
                    await self.send({"type": "session_ended", "extraction_queued": False})
                elif msg["type"] == "video_frame":
                    try:
                        self.submit_frame(base64.b64decode(msg["data_b64"], validate=True))
                    except (binascii.Error, ValueError):
                        await self.send(_error("data_b64 is not valid base64"))
                else:  # audio_chunk: T-7 processes it; for now answer with a telemetry tick
                    await self.send(self.build_update())
        except WebSocketDisconnect:
            pass
        finally:
            worker.cancel()
