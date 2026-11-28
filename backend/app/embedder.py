"""Face embedding for enrolment. Raw images are decoded in memory and never written anywhere."""
from __future__ import annotations

import threading
from dataclasses import dataclass
from typing import Protocol

import numpy as np

EMBEDDING_DIM = 512
PROVIDER_PREFERENCE = (
    "CUDAExecutionProvider",
    "CoreMLExecutionProvider",
    "CPUExecutionProvider",
)


@dataclass(frozen=True)
class DetectedFace:
    embedding: np.ndarray
    face_box: dict[str, float]


class NoFaceError(ValueError):
    """Image could not be decoded or contains no detectable face."""


class Embedder(Protocol):
    def embed(self, image_bytes: bytes) -> np.ndarray:
        """Return one L2-normalised float32 vector of shape (512,). Raises NoFaceError."""

    def detect_embeddings(self, image_bytes: bytes) -> list[np.ndarray]:
        """All faces in a live frame as normalised vectors; [] if undecodable or none found."""


def select_providers(available: list[str]) -> list[str]:
    chosen = [p for p in PROVIDER_PREFERENCE if p in available]
    return chosen or ["CPUExecutionProvider"]


def normalize(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype="<f4")
    n = float(np.linalg.norm(v))
    if n == 0.0:
        raise NoFaceError("Degenerate embedding")
    return (v / n).astype("<f4")


class InsightFaceEmbedder:
    """insightface `buffalo_sc` (detector + MobileFaceNet 512-d). Model loads lazily on first use."""

    def __init__(self) -> None:
        self._app = None
        self._lock = threading.Lock()

    def _load(self):
        with self._lock:
            if self._app is None:
                import onnxruntime
                from insightface.app import FaceAnalysis

                providers = select_providers(onnxruntime.get_available_providers())
                app = FaceAnalysis(name="buffalo_sc", providers=providers,
                                   allowed_modules=["detection", "recognition"])
                app.prepare(ctx_id=0, det_size=(640, 640))
                self._app = app
        return self._app

    def embed(self, image_bytes: bytes) -> np.ndarray:
        import cv2

        img = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise NoFaceError("Uploaded file is not a readable image")
        faces = self._load().get(img)
        if not faces:
            raise NoFaceError("No face detected in uploaded photo")
        # Several faces: use the largest one (the enrolee should fill the frame).
        face = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
        return normalize(face.embedding)

    def detect_faces(self, image_bytes: bytes) -> list[DetectedFace]:
        import cv2

        img = cv2.imdecode(np.frombuffer(image_bytes, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return []   # undecodable frame: skip without loading the model
        h, w = img.shape[:2]
        out: list[DetectedFace] = []
        for f in self._load().get(img):
            try:
                emb = normalize(f.embedding)
            except NoFaceError:
                continue
            x1, y1, x2, y2 = (float(c) for c in f.bbox[:4])
            nx1 = max(0.0, min(1.0, x1 / max(1, w)))
            ny1 = max(0.0, min(1.0, y1 / max(1, h)))
            nx2 = max(nx1, min(1.0, x2 / max(1, w)))
            ny2 = max(ny1, min(1.0, y2 / max(1, h)))
            out.append(DetectedFace(
                embedding=emb,
                face_box={
                    "x": round(nx1, 4),
                    "y": round(ny1, 4),
                    "w": round(nx2 - nx1, 4),
                    "h": round(ny2 - ny1, 4),
                },
            ))
        return out

    def detect_embeddings(self, image_bytes: bytes) -> list[np.ndarray]:
        return [f.embedding for f in self.detect_faces(image_bytes)]


def pack_embeddings(vectors: list[np.ndarray]) -> bytes:
    """n*512 little-endian float32, as defined in contracts/schema.sql."""
    return np.asarray(vectors, dtype="<f4").reshape(-1, EMBEDDING_DIM).tobytes()


def embedding_count(blob: bytes) -> int:
    return len(blob) // (EMBEDDING_DIM * 4)
