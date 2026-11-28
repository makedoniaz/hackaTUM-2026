"""Live vision: RAM embedding index, never-guess matching, anti-flicker presence tracking."""
from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field
from datetime import datetime, timezone

import numpy as np

from .embedder import EMBEDDING_DIM

MATCH_THRESHOLD = 0.45   # min cosine similarity to accept a profile (tune on the test clip)
MATCH_MARGIN = 0.08      # min gap to the best *other* profile
ENTER_FRAMES = 2         # consecutive matching frames before a person becomes active
EXIT_GRACE_S = 1.5       # keep a person briefly after they vanish (anti-flicker)
MAX_ACTIVE = 3


@dataclass(frozen=True)
class EmbeddingIndex:
    """All known face embeddings. Rebuilt from the DB and swapped atomically (never mutated)."""
    matrix: np.ndarray            # (N, 512) float32, L2-normalised rows
    row_profile: tuple[str, ...]  # row -> profile id (a profile has 1-3 rows)
    is_self: dict                 # profile id -> bool

    @property
    def profile_ids(self) -> list[str]:
        return list(dict.fromkeys(self.row_profile))

    def profile_scores(self, query: np.ndarray) -> dict[str, float]:
        """Best cosine similarity per profile for one normalised query vector."""
        if len(self.row_profile) == 0:
            return {}
        sims = self.matrix @ query
        best: dict[str, float] = {}
        for pid, s in zip(self.row_profile, sims):
            if s > best.get(pid, -2.0):
                best[pid] = float(s)
        return best


EMPTY_INDEX = EmbeddingIndex(np.zeros((0, EMBEDDING_DIM), dtype="<f4"), (), {})


def build_index(conn: sqlite3.Connection) -> EmbeddingIndex:
    rows, owners, is_self = [], [], {}
    for r in conn.execute("SELECT id, is_self, embeddings FROM profiles"):
        blob = r["embeddings"]
        if not blob:
            continue
        m = np.frombuffer(blob, dtype="<f4").reshape(-1, EMBEDDING_DIM)
        rows.append(m)
        owners.extend([r["id"]] * len(m))
        is_self[r["id"]] = bool(r["is_self"])
    if not rows:
        return EMPTY_INDEX
    return EmbeddingIndex(np.concatenate(rows).astype("<f4", copy=False), tuple(owners), is_self)


@dataclass(frozen=True)
class FaceMatch:
    profile_id: str
    is_self: bool
    score: float


def match_face(query: np.ndarray, index: EmbeddingIndex,
               threshold: float = MATCH_THRESHOLD, margin: float = MATCH_MARGIN) -> FaceMatch | None:
    """Never-guess rule: top profile must clear the threshold AND beat the runner-up by `margin`.
    Unrecognised faces return None and are not kept anywhere."""
    scores = index.profile_scores(query)
    if not scores:
        return None
    ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
    top_id, top = ranked[0]
    if top < threshold:
        return None
    if len(ranked) > 1 and top - ranked[1][1] < margin:
        return None
    return FaceMatch(top_id, index.is_self.get(top_id, False), top)


@dataclass
class FrameResult:
    faces_detected: int
    matched_ids: set[str]   # non-SELF profiles recognised in this frame
    self_filtered: bool     # a SELF match was silently dropped in this frame
    face_boxes: dict[str, dict[str, float]] = field(default_factory=dict)


def analyse_frame(face_embeddings: list, index: EmbeddingIndex) -> FrameResult:
    matched: set[str] = set()
    face_boxes: dict[str, dict[str, float]] = {}
    self_seen = False
    for item in face_embeddings:
        emb = item.embedding if hasattr(item, "embedding") else item
        bbox = getattr(item, "face_box", None)
        m = match_face(emb, index)
        if m is None:
            continue
        if m.is_self:
            self_seen = True      # dropped silently
        else:
            matched.add(m.profile_id)
            if bbox is not None:
                face_boxes[m.profile_id] = bbox
    return FrameResult(len(face_embeddings), matched, self_seen, face_boxes)


@dataclass
class PresenceTracker:
    """Anti-flicker: enter after `enter_frames` consecutive matching frames, leave `exit_grace_s`
    after the last sighting. Active people are ordered by entry time and capped at `max_active`."""
    enter_frames: int = ENTER_FRAMES
    exit_grace_s: float = EXIT_GRACE_S
    max_active: int = MAX_ACTIVE
    _streak: dict = field(default_factory=dict)      # candidate id -> consecutive frames
    _last_seen: dict = field(default_factory=dict)   # active id -> last sighting time
    _order: list = field(default_factory=list)       # active ids by entry time
    _face_boxes: dict = field(default_factory=dict)  # profile id -> latest normalized bbox
    ever_active: set = field(default_factory=set)

    def update(self, matched_ids: set[str], now: float,
               face_boxes: dict[str, dict[str, float]] | None = None) -> list[str]:
        if face_boxes:
            for pid, box in face_boxes.items():
                self._face_boxes[pid] = box
        for pid in matched_ids:
            if pid in self._last_seen:
                self._last_seen[pid] = now
            else:
                self._streak[pid] = self._streak.get(pid, 0) + 1
                if self._streak[pid] >= self.enter_frames and len(self._order) < self.max_active:
                    self._last_seen[pid] = now
                    self._order.append(pid)
                    self.ever_active.add(pid)
                    del self._streak[pid]
        for pid in list(self._streak):
            if pid not in matched_ids:
                del self._streak[pid]       # streak must be consecutive
                self._face_boxes.pop(pid, None)
        for pid in list(self._order):
            if pid not in matched_ids and now - self._last_seen[pid] > self.exit_grace_s:
                self._order.remove(pid)
                del self._last_seen[pid]
                self._face_boxes.pop(pid, None)
        return list(self._order)

    def face_box_for(self, pid: str) -> dict[str, float] | None:
        return self._face_boxes.get(pid)

    @property
    def active(self) -> list[str]:
        return list(self._order)


def initials(name: str) -> str:
    parts = [p for p in name.split() if p]
    if not parts:
        return "?"
    if len(parts) == 1:
        return parts[0][:2].upper()
    return (parts[0][0] + parts[-1][0]).upper()


def humanize_last_spoken(ts: str | None, now: datetime | None = None) -> str | None:
    if not ts:
        return None
    try:
        then = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None
    days = ((now or datetime.now(timezone.utc)).date() - then.astimezone(timezone.utc).date()).days
    if days < 1:
        return "today"
    if days == 1:
        return "yesterday"
    if days < 14:
        return f"{days} days ago"
    if days < 60:
        return f"{days // 7} weeks ago"
    return f"{days // 30} months ago"
