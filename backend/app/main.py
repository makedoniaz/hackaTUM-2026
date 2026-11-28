import json
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles

from . import api, db, photos
from .embedder import Embedder, InsightFaceEmbedder

DASHBOARD_DIR = db.REPO_ROOT / "dashboard"
PROCESSING_MODE = "100% LOCAL (ON-DEVICE)"


def create_app(db_path: Path | str | None = None, embedder: Embedder | None = None,
               photos_dir: Path | str | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.db = db.init_db(db_path or db.default_db_path())
        ids = {r["id"] for r in app.state.db.execute("SELECT id FROM photos")}
        if str(db_path) != ":memory:":  # never sweep the real folder from a throwaway DB
            photos.sweep_orphans(app.state.photos_dir, ids)
        yield
        app.state.db.close()

    app = FastAPI(title="Cognitive Memory Engine", lifespan=lifespan)
    app.state.photos_dir = Path(photos_dir) if photos_dir else db.default_photos_dir()
    app.state.embedder = embedder or InsightFaceEmbedder()  # model loads lazily on first enrolment
    app.state.extraction = {"status": "idle", "error": None}  # in-memory only; T-8 updates it
    app.include_router(api.router)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.websocket("/ws/session")
    async def ws_session(ws: WebSocket):
        # Stub: real vision/ASR pipelines land in T-6/T-7/T-8.
        await ws.accept()
        seen_profile_ids: set[str] = set()  # T-6 adds ids of recognised people here
        try:
            while True:
                raw = await ws.receive_text()
                try:
                    msg = json.loads(raw)
                    mtype = msg["type"]
                except (ValueError, KeyError, TypeError):
                    await ws.send_json({"type": "error", "code": "invalid_payload",
                                        "message": "Expected JSON object with a 'type' field"})
                    continue
                if mtype == "end_session":
                    db.touch_last_spoken(app.state.db, seen_profile_ids)
                    await ws.send_json({"type": "session_ended", "extraction_queued": False})
                elif mtype in ("video_frame", "audio_chunk"):
                    await ws.send_json({
                        "type": "context_update",
                        "active_people": [],
                        "telemetry": {"vision_latency_ms": 0, "asr_latency_ms": 0,
                                      "processing_mode": PROCESSING_MODE,
                                      "faces_detected": 0, "self_filtered": False},
                    })
                else:
                    await ws.send_json({"type": "error", "code": "invalid_payload",
                                        "message": f"Unknown message type: {mtype!r}"})
        except WebSocketDisconnect:
            pass

    # Team B's dashboard; mounted last so API routes win. Skipped until dashboard/ exists (T-9).
    if DASHBOARD_DIR.is_dir():
        app.mount("/caregiver", StaticFiles(directory=DASHBOARD_DIR, html=True), name="caregiver")
    return app


app = create_app()
