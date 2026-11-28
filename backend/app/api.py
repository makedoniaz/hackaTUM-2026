"""Caregiver REST API (contracts/api_and_ws.md section 2)."""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Body, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import calendar_events
from . import photos as photostore
from . import vision
from .embedder import NoFaceError, embedding_count, pack_embeddings

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
router = APIRouter(prefix="/api")


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _conn(request: Request):
    return request.app.state.db


def _fact_dict(row) -> dict:
    return {
        "id": row["id"],
        "profile_id": row["profile_id"],
        "trigger_keywords": json.loads(row["trigger_keywords"]),
        "display_text": row["display_text"],
        "category": row["category"],
        "photo_id": row["photo_id"],
        "source": row["source"],
        "session_id": row["session_id"],
        "created_at": row["created_at"],
    }


def _profile_dict(conn, row) -> dict:
    facts = conn.execute(
        "SELECT * FROM facts WHERE profile_id = ? ORDER BY created_at, id", (row["id"],)).fetchall()
    photos = conn.execute(
        "SELECT id, caption FROM photos WHERE profile_id = ? ORDER BY created_at, id",
        (row["id"],)).fetchall()
    return {
        "id": row["id"],
        "name": row["name"],
        "relationship": row["relationship"],
        "is_self": bool(row["is_self"]),
        "birthday": row["birthday"],
        "last_spoken": row["last_spoken"],
        "conversation_starters": json.loads(row["conversation_starters"]),
        "embedding_count": embedding_count(row["embeddings"]),
        "photos": [{"id": p["id"], "caption": p["caption"], "url": f"/api/photos/{p['id']}"}
                   for p in photos],
        "facts": [_fact_dict(f) for f in facts],
    }


def _clean_keywords(words: list[str]) -> list[str]:
    return [w.strip().lower() for w in words if w.strip()]


# ---------------------------------------------------------------- profiles

@router.get("/profiles")
async def list_profiles(request: Request):
    conn = _conn(request)
    rows = conn.execute("SELECT * FROM profiles ORDER BY created_at, id").fetchall()
    return [_profile_dict(conn, r) for r in rows]


@router.post("/profiles", status_code=201)
async def create_profile(
    request: Request,
    name: str = Form(...),
    relationship: str = Form(...),
    is_self: bool = Form(False),
    birthday: str | None = Form(None),
    conversation_starters: str = Form("[]"),
    photos: list[UploadFile] = File(...),
):
    if not name.strip() or not relationship.strip():
        raise HTTPException(422, "name and relationship must not be empty")
    try:
        clean_birthday = calendar_events.normalize_birthday(birthday)
    except ValueError as e:
        raise HTTPException(422, str(e))
    try:
        starters = json.loads(conversation_starters)
        if not isinstance(starters, list) or not all(isinstance(s, str) for s in starters):
            raise ValueError
    except ValueError:
        raise HTTPException(422, "conversation_starters must be a JSON array of strings")
    if not 1 <= len(photos) <= 3:
        raise HTTPException(422, "Upload 1 to 3 photos")

    embedder = request.app.state.embedder
    vectors = []
    for i, up in enumerate(photos, 1):
        data = await up.read(MAX_UPLOAD_BYTES + 1)
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(422, f"Photo {i} is larger than 10 MB")
        try:
            vectors.append(await run_in_threadpool(embedder.embed, data))  # `data` is dropped after this loop
        except NoFaceError as e:
            raise HTTPException(422, f"Photo {i}: {e}")
        finally:
            del data

    pid = str(uuid.uuid4())
    conn = _conn(request)
    with conn:
        conn.execute(
            "INSERT INTO profiles (id, name, relationship, is_self, birthday, conversation_starters, embeddings)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (pid, name.strip(), relationship.strip(), int(is_self), clean_birthday,
             json.dumps(starters), pack_embeddings(vectors)))
    request.app.state.index = vision.build_index(conn)  # atomic swap of the RAM index
    row = conn.execute("SELECT * FROM profiles WHERE id = ?", (pid,)).fetchone()
    return _profile_dict(conn, row)


class ProfilePatch(BaseModel):
    birthday: str | None = None


@router.patch("/profiles/{profile_id}")
async def update_profile(profile_id: str, body: ProfilePatch, request: Request):
    try:
        clean_birthday = calendar_events.normalize_birthday(body.birthday)
    except ValueError as e:
        raise HTTPException(422, str(e))
    conn = _conn(request)
    with conn:
        cur = conn.execute("UPDATE profiles SET birthday = ? WHERE id = ?", (clean_birthday, profile_id))
    if cur.rowcount == 0:
        raise HTTPException(404, "Profile not found")
    row = conn.execute("SELECT * FROM profiles WHERE id = ?", (profile_id,)).fetchone()
    return _profile_dict(conn, row)


@router.get("/calendar")
async def get_calendar(request: Request):
    today = request.app.state.today_fn()
    return calendar_events.calendar_payload(_conn(request), today)


@router.delete("/profiles/{profile_id}", status_code=204)
async def delete_profile(profile_id: str, request: Request):
    conn = _conn(request)
    photo_ids = [r["id"] for r in conn.execute(
        "SELECT id FROM photos WHERE profile_id = ?", (profile_id,))]
    with conn:
        cur = conn.execute("DELETE FROM profiles WHERE id = ?", (profile_id,))
    if cur.rowcount == 0:
        raise HTTPException(404, "Profile not found")
    request.app.state.index = vision.build_index(conn)
    photostore.remove_photo_files(request.app.state.photos_dir, photo_ids)
    return Response(status_code=204)


# ------------------------------------------------------------------ photos

def _photo_dict(row) -> dict:
    return {"id": row["id"], "caption": row["caption"], "url": f"/api/photos/{row['id']}",
            "width": row["width"], "height": row["height"]}


@router.post("/profiles/{profile_id}/photos", status_code=201)
async def upload_photo(request: Request, profile_id: str, photo: UploadFile = File(...),
                       caption: str | None = Form(None)):
    conn = _conn(request)
    if conn.execute("SELECT 1 FROM profiles WHERE id = ?", (profile_id,)).fetchone() is None:
        raise HTTPException(404, "Profile not found")
    data = await photo.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(422, "Photo is larger than 10 MB")
    try:
        jpeg, w, h = await run_in_threadpool(photostore.sanitize, data)
    except photostore.InvalidImageError as e:
        raise HTTPException(422, str(e))
    pid = str(uuid.uuid4())
    photos_dir = request.app.state.photos_dir
    photostore.write_photo(photos_dir, pid, jpeg)
    try:
        with conn:
            conn.execute("INSERT INTO photos (id, profile_id, caption, width, height)"
                         " VALUES (?, ?, ?, ?, ?)",
                         (pid, profile_id, (caption or "").strip() or None, w, h))
    except Exception:
        photostore.remove_photo_files(photos_dir, [pid])
        raise
    return _photo_dict(conn.execute("SELECT * FROM photos WHERE id = ?", (pid,)).fetchone())


@router.get("/photos/{photo_id}")
async def get_photo(photo_id: str, request: Request):
    if _conn(request).execute("SELECT 1 FROM photos WHERE id = ?", (photo_id,)).fetchone() is None:
        raise HTTPException(404, "Photo not found")
    path = photostore.photo_path(request.app.state.photos_dir, photo_id)
    if not path.is_file():
        raise HTTPException(404, "Photo not found")
    return FileResponse(path, media_type="image/jpeg")


@router.delete("/photos/{photo_id}", status_code=204)
async def delete_photo(photo_id: str, request: Request):
    conn = _conn(request)
    with conn:
        cur = conn.execute("DELETE FROM photos WHERE id = ?", (photo_id,))
    if cur.rowcount == 0:
        raise HTTPException(404, "Photo not found")
    photostore.remove_photo_files(request.app.state.photos_dir, [photo_id])
    return Response(status_code=204)


# ------------------------------------------------------------------- facts

@router.get("/facts")
async def list_facts(request: Request, source: str | None = None, since: str | None = None):
    if source is not None and source not in ("caregiver", "post_call"):
        raise HTTPException(422, "source must be 'caregiver' or 'post_call'")
    sql = ("SELECT f.*, p.name AS profile_name FROM facts f"
           " JOIN profiles p ON p.id = f.profile_id WHERE 1=1")
    args: list = []
    if source is not None:
        sql += " AND f.source = ?"
        args.append(source)
    if since is not None:
        try:
            datetime.fromisoformat(since.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(422, "since must be an ISO-8601 UTC timestamp")
        sql += " AND f.created_at >= ?"
        args.append(since)
    rows = _conn(request).execute(sql + " ORDER BY f.created_at, f.id", args).fetchall()
    return [{**_fact_dict(r), "profile_name": r["profile_name"]} for r in rows]


class FactIn(BaseModel):
    display_text: str = Field(min_length=1)
    trigger_keywords: list[str] = []
    category: str = "general"
    photo_id: str | None = None


@router.post("/profiles/{profile_id}/facts", status_code=201)
async def create_fact(profile_id: str, body: FactIn, request: Request):
    conn = _conn(request)
    if conn.execute("SELECT 1 FROM profiles WHERE id = ?", (profile_id,)).fetchone() is None:
        raise HTTPException(404, "Profile not found")
    if body.photo_id is not None and conn.execute(
            "SELECT 1 FROM photos WHERE id = ? AND profile_id = ?",
            (body.photo_id, profile_id)).fetchone() is None:
        raise HTTPException(422, "photo_id does not belong to this profile")
    fid = str(uuid.uuid4())
    with conn:
        conn.execute(
            "INSERT INTO facts (id, profile_id, trigger_keywords, display_text, category, photo_id)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (fid, profile_id, json.dumps(_clean_keywords(body.trigger_keywords)),
             body.display_text.strip(), body.category, body.photo_id))
    return _fact_dict(conn.execute("SELECT * FROM facts WHERE id = ?", (fid,)).fetchone())


@router.delete("/facts/{fact_id}", status_code=204)
async def delete_fact(fact_id: str, request: Request):
    conn = _conn(request)
    with conn:
        cur = conn.execute("DELETE FROM facts WHERE id = ?", (fact_id,))
    if cur.rowcount == 0:
        raise HTTPException(404, "Fact not found")
    return Response(status_code=204)


# --------------------------------------------------------- pending updates

class ApproveIn(BaseModel):
    display_text: str | None = Field(default=None, min_length=1)
    trigger_keywords: list[str] | None = None
    category: str | None = None


@router.get("/pending-updates")
async def list_pending_updates(request: Request, session_id: str | None = None):
    sql = ("SELECT u.*, p.name AS profile_name FROM pending_updates u"
           " JOIN profiles p ON p.id = u.profile_id WHERE u.status = 'pending'")
    args: list = []
    if session_id is not None:
        sql += " AND u.session_id = ?"
        args.append(session_id)
    rows = _conn(request).execute(sql + " ORDER BY u.created_at, u.id", args).fetchall()
    # In-memory state only (T-8 updates it while Ollama runs); never persisted.
    extraction = getattr(request.app.state, "extraction", {"status": "idle", "error": None})
    return {
        "status": extraction["status"],
        "error": extraction["error"],
        "updates": [{
            "id": r["id"],
            "profile_id": r["profile_id"],
            "profile_name": r["profile_name"],
            "suggested_fact": r["suggested_fact"],
            "suggested_keywords": json.loads(r["suggested_keywords"]),
            "status": r["status"],
            "session_id": r["session_id"],
            "created_at": r["created_at"],
        } for r in rows],
    }


def _get_pending(conn, update_id: str):
    row = conn.execute("SELECT * FROM pending_updates WHERE id = ? AND status = 'pending'",
                       (update_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Pending update not found")
    return row


@router.post("/pending-updates/{update_id}/approve")
async def approve_update(update_id: str, request: Request, body: ApproveIn | None = Body(default=None)):
    body = body or ApproveIn()
    conn = _conn(request)
    fid = str(uuid.uuid4())
    with conn:  # one transaction: insert fact + mark update
        upd = _get_pending(conn, update_id)
        keywords = (body.trigger_keywords if body.trigger_keywords is not None
                    else json.loads(upd["suggested_keywords"]))
        conn.execute(
            "INSERT INTO facts (id, profile_id, trigger_keywords, display_text, category,"
            " source, session_id) VALUES (?, ?, ?, ?, ?, 'post_call', ?)",
            (fid, upd["profile_id"], json.dumps(_clean_keywords(keywords)),
             (body.display_text or upd["suggested_fact"]).strip(),
             body.category or "general", upd["session_id"]))
        conn.execute("UPDATE pending_updates SET status = 'approved', resolved_at = ? WHERE id = ?",
                     (_now(), update_id))
    return _fact_dict(conn.execute("SELECT * FROM facts WHERE id = ?", (fid,)).fetchone())


@router.post("/pending-updates/{update_id}/dismiss", status_code=204)
async def dismiss_update(update_id: str, request: Request):
    conn = _conn(request)
    with conn:
        _get_pending(conn, update_id)
        conn.execute("UPDATE pending_updates SET status = 'dismissed', resolved_at = ? WHERE id = ?",
                     (_now(), update_id))
    return Response(status_code=204)
