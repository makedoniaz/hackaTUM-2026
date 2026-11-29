"""One live call: /ws/session handler (video path = T-6; audio path lands in T-7)."""
from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import os
import time
import uuid

import numpy as np

from fastapi import WebSocket, WebSocketDisconnect

from . import asr, calendar_events, db, extraction, vision

PROCESSING_MODE = "100% LOCAL (ON-DEVICE)"
MAX_VIDEO_B64 = 1_500_000
MAX_AUDIO_B64 = 350_000
MIN_EXTRACT_SECONDS = 15   # shorter calls are not worth an extraction
# Safety net: no video_frame/audio_chunk for this long ends the call (capture died without end_session).
IDLE_TIMEOUT_S = float(os.environ.get("CME_IDLE_TIMEOUT_S", "30"))

logger = logging.getLogger(__name__)


def _error(message: str) -> dict:
    return {"type": "error", "code": "invalid_payload", "message": message}


_HONORIFICS = {"dr", "mr", "mrs", "ms", "prof"}


def _first_name(full_name: str) -> str | None:
    parts = [p for p in full_name.strip().split() if p]
    if not parts:
        return None
    idx = 1 if parts[0].rstrip(".").lower() in _HONORIFICS and len(parts) >= 2 else 0
    candidate = parts[idx]
    return candidate if len(asr.normalize_text(candidate)) >= 3 else None


def _mention_keywords(profiles: list[tuple[str, str]]) -> dict[str, list[str]]:
    """Full name always matches; also allow first name when unique across enrolled profiles."""
    counts: dict[str, int] = {}
    firsts: dict[str, str | None] = {}
    for pid, name in profiles:
        first = _first_name(name)
        firsts[pid] = first
        if first:
            key = asr.normalize_text(first)
            counts[key] = counts.get(key, 0) + 1
    out: dict[str, list[str]] = {}
    for pid, name in profiles:
        kws = [name]
        first = firsts[pid]
        if first and first.lower() != name.strip().lower() and counts.get(asr.normalize_text(first), 0) == 1:
            kws.append(first)
        out[pid] = kws
    return out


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
    if t == "audio_chunk":
        if msg.get("sample_rate") != 16000:
            return "sample_rate must be 16000"
        try:
            if len(base64.b64decode(data, validate=True)) % 2:
                return "audio data must be whole int16 samples"
        except (binascii.Error, ValueError):
            return "data_b64 is not valid base64"
    return None


class Session:
    def __init__(self, app, ws: WebSocket):
        self.app = app
        self.ws = ws
        self.tracker = vision.PresenceTracker()
        self.send_lock = asyncio.Lock()
        self.latest_frame: bytes | None = None
        self.frame_ready = asyncio.Event()
        self.window = asr.LiveTranscript()   # RAM-only utterance transcript; wiped when the call ends
        self.audio_ready = asyncio.Event()
        self.started = time.monotonic()
        self.last_media = self.started   # last video_frame/audio_chunk, for the idle timeout
        self.ended = False
        self.highlights = asr.HighlightTracker()
        self.mentions = asr.MentionTracker()
        self.asr_latency_ms: int | None = None
        self.last_asr_text: str | None = None
        self.frames_dropped = 0   # internal counter; not part of the WS contract
        self.last_telemetry = {"vision_latency_ms": None, "faces_detected": 0, "self_filtered": False}
        today = app.state.today_fn()
        self._holiday_notifications = calendar_events.holiday_notifications_for_date(today)
        self._birthday_by_profile = calendar_events.birthday_notifications_by_profile(app.state.db, today)
        self._birthday_triggered_at: dict[str, float] = {}

    async def send(self, payload: dict) -> None:
        async with self.send_lock:
            await self.ws.send_json(payload)

    # ---- context_update -------------------------------------------------------------------
    def build_update(self) -> dict:
        conn = self.app.state.db
        people = []
        now_ms = int(time.monotonic() * 1000)
        self.highlights.retain_only(self.tracker.active)
        for pid in self.tracker.active:
            row = conn.execute("SELECT * FROM profiles WHERE id = ?", (pid,)).fetchone()
            if row is None:   # deleted mid-call
                continue
            photo = conn.execute(
                "SELECT id FROM photos WHERE profile_id = ? ORDER BY created_at, id LIMIT 1",
                (pid,),
            ).fetchone()
            people.append({
                "profile_id": pid,
                "name": row["name"],
                "relationship": row["relationship"],
                "initials": vision.initials(row["name"]),
                "avatar_url": f"http://localhost:8000/api/photos/{photo['id']}" if photo else None,
                "last_spoken_human": vision.humanize_last_spoken(row["last_spoken"]),
                "conversation_starters": json.loads(row["conversation_starters"]),
                "face_box": self.tracker.face_box_for(pid),
                "highlighted_facts": self.highlights.snapshot(pid, now_ms),
            })
        mentioned = []
        for pid, expires_in_ms in self.mentions.snapshot(now_ms, self.tracker.active):
            row = conn.execute("SELECT * FROM profiles WHERE id = ?", (pid,)).fetchone()
            if row is None:
                continue
            photos = conn.execute(
                "SELECT id FROM photos WHERE profile_id = ? ORDER BY created_at, id LIMIT 6",
                (pid,),
            ).fetchall()
            m_facts = conn.execute(
                "SELECT display_text FROM facts WHERE profile_id = ? ORDER BY created_at, id LIMIT 3",
                (pid,),
            ).fetchall()
            starters = json.loads(row["conversation_starters"])
            info_items = [f["display_text"] for f in m_facts]
            for s in starters:
                if s not in info_items and len(info_items) < 3:
                    info_items.append(s)
            mentioned.append({
                "profile_id": pid,
                "name": row["name"],
                "relationship": row["relationship"],
                "initials": vision.initials(row["name"]),
                "last_spoken_human": vision.humanize_last_spoken(row["last_spoken"]),
                "facts": info_items,
                "photo_urls": [f"http://localhost:8000/api/photos/{p['id']}" for p in photos],
                "expires_in_ms": expires_in_ms,
            })
        now_mono = time.monotonic()
        notifications = []
        holiday_rem = calendar_events.NOTIFICATION_TTL_MS - int((now_mono - self.started) * 1000)
        if holiday_rem > 0:
            for n in self._holiday_notifications:
                notifications.append({**n, "expires_in_ms": min(n["expires_in_ms"], holiday_rem)})
        for pid in self.tracker.active:
            if pid in self._birthday_by_profile and pid not in self._birthday_triggered_at:
                self._birthday_triggered_at[pid] = now_mono
        for pid, triggered_at in self._birthday_triggered_at.items():
            bday_rem = calendar_events.NOTIFICATION_TTL_MS - int((now_mono - triggered_at) * 1000)
            if bday_rem > 0:
                n = self._birthday_by_profile[pid]
                notifications.append({**n, "expires_in_ms": min(n["expires_in_ms"], bday_rem)})
        notifications = notifications[:5]
        t = self.last_telemetry
        return {
            "type": "context_update",
            "active_people": people,
            "mentioned_people": mentioned,
            "notifications": notifications,
            "telemetry": {
                "vision_latency_ms": t["vision_latency_ms"],
                "asr_latency_ms": self.asr_latency_ms,
                "processing_mode": PROCESSING_MODE,
                "faces_detected": t["faces_detected"],
                "self_filtered": t["self_filtered"],
                "asr_text": self.last_asr_text,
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

    # ---- audio path -----------------------------------------------------------------------
    def _active_facts(self) -> dict[str, list]:
        """Facts of the currently active people (small query on the event-loop thread)."""
        conn = self.app.state.db
        out = {}
        for pid in self.tracker.active:
            rows = conn.execute("SELECT id, display_text, trigger_keywords, photo_id FROM facts"
                                " WHERE profile_id = ?", (pid,)).fetchall()
            out[pid] = [(r["id"], r["display_text"], json.loads(r["trigger_keywords"]), r["photo_id"])
                        for r in rows]
        return out

    async def audio_worker(self) -> None:
        while True:
            await self.audio_ready.wait()
            self.audio_ready.clear()
            if not self.window.ready():
                continue
            facts = self._active_facts()
            active_set = set(self.tracker.active)
            all_non_self = [
                (r["id"], r["name"])
                for r in self.app.state.db.execute("SELECT id, name FROM profiles WHERE is_self = 0")
            ]
            other_people = [(pid, name) for pid, name in all_non_self if pid not in active_set]
            mention_kws = _mention_keywords(all_non_self)
            hotwords = " ".join(filter(None, [asr.hotwords_for(facts)] + [n for _, n in other_people])) or None
            try:   # same LiveTranscript + keyword path as /ws/asr-test
                res = await asyncio.to_thread(self.window.step, self.app.state.transcriber, hotwords)
            except Exception as e:  # ASR trouble must never end the call
                logger.warning("ASR transcription failed: %s", type(e).__name__)
                continue
            if res is None:    # silence: nothing transcribed
                continue
            if res.latency_ms is not None:
                self.asr_latency_ms = res.latency_ms
            if res.text:
                self.last_asr_text = res.text
                now_ms = int(time.monotonic() * 1000)
                for pid, (fact_id, display, _, photo_id), hit in asr.match_facts(res.text, facts):
                    self.highlights.trigger(pid, fact_id, display, hit, photo_id, now_ms)
                norm = asr.normalize_text(res.text)
                for pid, _ in other_people:
                    if asr.find_keyword(norm, mention_kws.get(pid, [])):
                        self.mentions.trigger(pid, now_ms)
            await self.send(self.build_update())

    # ---- end of call ----------------------------------------------------------------------
    def finish(self) -> bool:
        """End the call once: touch last_spoken, hand the transcript to a background extraction and wipe
        it from RAM. Returns True if an extraction was queued."""
        if self.ended:
            return False
        self.ended = True
        people = set(self.tracker.ever_active)
        db.touch_last_spoken(self.app.state.db, people)
        transcript = self.window.text()
        self.window.clear()
        duration = time.monotonic() - self.started
        if duration <= MIN_EXTRACT_SECONDS:
            logger.info("Skipping extraction: call duration %.1fs <= %ds", duration, MIN_EXTRACT_SECONDS)
            return False
        state = getattr(self.app.state, "extraction", None)
        if not people:
            logger.info("Skipping extraction: no recognised non-SELF participant")
            if state is not None and state.get("running", 0) == 0:
                state.update(status="error", error="No recognised person in call")
            return False
        if not transcript.strip():
            logger.info("Skipping extraction: empty transcript")
            if state is not None and state.get("running", 0) == 0:
                state.update(status="error", error="No speech transcribed during call")
            return False
        session_id = str(uuid.uuid4())
        logger.info("Queueing post-call extraction (session=%s, participants=%d)", session_id, len(people))
        task = asyncio.create_task(
            extraction.run_extraction(self.app, transcript, people, session_id))
        self.app.state.tasks.add(task)   # keep a strong ref; it must outlive the WebSocket
        task.add_done_callback(self.app.state.tasks.discard)
        return True

    async def end_idle(self) -> None:
        """Idle timeout: same post-call handling as end_session, then close the socket."""
        try:
            if not self.ended:
                await self.send({"type": "session_ended", "extraction_queued": self.finish()})
            await self.ws.close(code=1000, reason="idle_timeout")
        except Exception:   # client already gone; finish() in run() still covers it
            pass

    # ---- main loop ------------------------------------------------------------------------
    async def run(self) -> None:
        await self.ws.accept()
        workers = [asyncio.create_task(self.video_worker()), asyncio.create_task(self.audio_worker())]
        try:
            while True:
                remaining = self.last_media + IDLE_TIMEOUT_S - time.monotonic()
                try:
                    raw = await asyncio.wait_for(self.ws.receive_text(), timeout=max(remaining, 0))
                except asyncio.TimeoutError:
                    await self.end_idle()
                    return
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
                    queued = self.finish()
                    await self.send({"type": "session_ended", "extraction_queued": queued})
                elif msg["type"] == "video_frame":
                    self.last_media = time.monotonic()
                    try:
                        self.submit_frame(base64.b64decode(msg["data_b64"], validate=True))
                    except (binascii.Error, ValueError):
                        await self.send(_error("data_b64 is not valid base64"))
                else:  # audio_chunk
                    self.last_media = time.monotonic()
                    pcm = np.frombuffer(base64.b64decode(msg["data_b64"]), dtype="<i2")
                    self.window.append(pcm)
                    if self.window.ready():
                        self.audio_ready.set()
        except WebSocketDisconnect:
            pass
        finally:
            for w in workers:
                w.cancel()
            self.finish()          # disconnect without end_session: same post-call handling
            self.window.clear()    # nothing from the call is kept
