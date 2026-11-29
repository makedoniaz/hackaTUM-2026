import os
import threading
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path

from fastapi import FastAPI, WebSocket
from fastapi.staticfiles import StaticFiles

from . import api, asr, db, extraction, photos, vision
from .asr_test import AsrTest
from .session import PROCESSING_MODE, Session
from .embedder import Embedder, InsightFaceEmbedder

DASHBOARD_DIR = db.REPO_ROOT / "dashboard"


def _env_debug() -> bool:
    return os.environ.get("CME_DEBUG", "").strip().lower() in ("1", "true", "yes")


def _preload(transcriber) -> None:
    try:
        transcriber.load()
    except Exception:   # missing model/download failure: the first transcription retries and reports it
        pass


def create_app(db_path: Path | str | None = None, embedder: Embedder | None = None,
               transcriber: asr.Transcriber | None = None,
               extractor: extraction.OllamaExtractor | None = None,
               photos_dir: Path | str | None = None, preload_asr: bool = False,
               today_fn=None, debug: bool | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.db = db.init_db(db_path or db.default_db_path())
        ids = {r["id"] for r in app.state.db.execute("SELECT id FROM photos")}
        app.state.index = vision.build_index(app.state.db)
        if str(db_path) != ":memory:":  # never sweep the real folder from a throwaway DB
            photos.sweep_orphans(app.state.photos_dir, ids)
        if preload_asr:   # warm the ASR model now so the first sentence of a call is not delayed
            threading.Thread(target=_preload, args=(app.state.transcriber,), daemon=True).start()
        yield
        app.state.db.close()

    app = FastAPI(title="Cognitive Memory Engine", lifespan=lifespan)
    app.state.photos_dir = Path(photos_dir) if photos_dir else db.default_photos_dir()
    app.state.embedder = embedder or InsightFaceEmbedder()  # model loads lazily on first enrolment
    app.state.transcriber = transcriber or asr.make_transcriber()  # $CME_ASR_MODEL; lazy load
    app.state.transcriber_factory = asr.make_transcriber   # Speech test page: other models on demand
    app.state.asr_test_models = {}
    app.state.extraction = {"status": "idle", "error": None, "running": 0}  # in-memory only
    app.state.extractor = extractor or extraction.OllamaExtractor()
    app.state.tasks = set()  # live background extraction tasks
    app.state.today_fn = today_fn or date.today
    app.state.debug = _env_debug() if debug is None else bool(debug)
    app.include_router(api.router)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.get("/api/config")
    def config():
        return {"debug": app.state.debug}

    @app.websocket("/ws/session")
    async def ws_session(ws: WebSocket):
        await Session(app, ws).run()

    @app.websocket("/ws/asr-test")
    async def ws_asr_test(ws: WebSocket):
        await AsrTest(app, ws).run()

    # Team B's dashboard; mounted last so API routes win. Skipped until dashboard/ exists (T-9).
    if DASHBOARD_DIR.is_dir():
        app.mount("/caregiver", StaticFiles(directory=DASHBOARD_DIR, html=True), name="caregiver")
    return app


app = create_app(preload_asr=True)
