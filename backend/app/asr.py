"""Live ASR (faster-whisper) and deterministic keyword matching. Audio and text stay in RAM only."""
from __future__ import annotations

import re
import threading
from dataclasses import dataclass, field
from typing import Protocol

import numpy as np

SAMPLE_RATE = 16000
WINDOW_SECONDS = 3.0      # transcribe the last ~3 s ...
STEP_SECONDS = 1.0        # ... every ~1 s of new audio
MIN_RMS = 60.0            # int16 RMS below this is treated as silence (skip, avoids hallucinations)
HIGHLIGHT_TTL_MS = 15000
MAX_FACTS_PER_PERSON = 2
MODEL_NAME = "base.en"


class Transcriber(Protocol):
    def transcribe(self, pcm: np.ndarray, hotwords: str | None) -> str:
        """pcm: mono int16 at 16 kHz. Returns plain text ('' if nothing heard)."""


class FasterWhisperTranscriber:
    """faster-whisper, English-only, int8. Uses CUDA when available, else CPU. Loads lazily."""

    def __init__(self, model_name: str = MODEL_NAME) -> None:
        self.model_name = model_name
        self._model = None
        self.device = "unloaded"
        self._lock = threading.Lock()

    def _load(self):
        with self._lock:
            if self._model is None:
                import ctranslate2
                from faster_whisper import WhisperModel

                model = None
                if ctranslate2.get_cuda_device_count() > 0:
                    try:  # a GPU can be listed while its CUDA libraries (cublas) are missing: prove it works
                        model = WhisperModel(self.model_name, device="cuda", compute_type="int8_float16")
                        list(model.transcribe(np.zeros(SAMPLE_RATE, dtype=np.float32), language="en")[0])
                        self.device = "cuda"
                    except Exception:
                        model = None
                if model is None:
                    model = WhisperModel(self.model_name, device="cpu", compute_type="int8")
                    self.device = "cpu"
                self._model = model
        return self._model

    def transcribe(self, pcm: np.ndarray, hotwords: str | None) -> str:
        audio = pcm.astype(np.float32) / 32768.0
        segments, _ = self._load().transcribe(
            audio, language="en", beam_size=1, vad_filter=True, condition_on_previous_text=False,
            hotwords=hotwords or None)
        return " ".join(s.text.strip() for s in segments).strip()


# ------------------------------------------------------------------- audio window

@dataclass
class AudioWindow:
    """Rolling PCM buffer. `ready()` is true once ~STEP_SECONDS of new audio arrived."""
    window_samples: int = int(WINDOW_SECONDS * SAMPLE_RATE)
    step_samples: int = int(STEP_SECONDS * SAMPLE_RATE)
    _buf: np.ndarray = field(default_factory=lambda: np.zeros(0, dtype=np.int16))
    _new: int = 0

    def append(self, pcm: np.ndarray) -> None:
        self._buf = np.concatenate([self._buf, pcm])[-self.window_samples:]
        self._new += len(pcm)

    def ready(self) -> bool:
        return self._new >= self.step_samples

    def take(self) -> np.ndarray:
        self._new = 0
        return self._buf.copy()


def is_silent(pcm: np.ndarray) -> bool:
    if len(pcm) == 0:
        return True
    return float(np.sqrt(np.mean(pcm.astype(np.float64) ** 2))) < MIN_RMS


# ------------------------------------------------------------- transcript (RAM only)

def normalize_text(text: str) -> str:
    text = text.lower().replace("’", "'").replace("‘", "'")
    text = re.sub(r"[^\w' ]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def dedupe_append(transcript: str, new_text: str, max_overlap_words: int = 15) -> str:
    """Append `new_text`, skipping words that repeat the end of `transcript` (overlapping windows)."""
    new_words = new_text.split()
    old_words = transcript.split()
    if not new_words:
        return transcript
    for k in range(min(max_overlap_words, len(old_words), len(new_words)), 0, -1):
        if [normalize_text(w) for w in old_words[-k:]] == [normalize_text(w) for w in new_words[:k]]:
            new_words = new_words[k:]
            break
    return " ".join(old_words + new_words)


# ------------------------------------------------------------------ keyword matching

def keyword_pattern(keyword: str) -> re.Pattern | None:
    """Case-insensitive word-boundary pattern; multi-word phrases; allows plural and 's."""
    words = normalize_text(keyword).split()
    if not words:
        return None
    body = r"\s+".join(re.escape(w) for w in words)
    return re.compile(rf"(?<![\w'])" + body + r"(?:'s|s|es)?(?![\w'])")


def find_keyword(text_normalized: str, keywords: list[str]) -> str | None:
    """First keyword (in list order) found in already-normalised text, else None."""
    for kw in keywords:
        pat = keyword_pattern(kw)
        if pat and pat.search(text_normalized):
            return kw
    return None


# --------------------------------------------------------------- highlighted facts

@dataclass
class _Card:
    fact_id: str
    display_text: str
    triggered_by: str
    photo_id: str | None
    expires_at_ms: int
    triggered_at_ms: int


class HighlightTracker:
    """Per-person fact cards. A repeat mention refreshes the same card's timer (no re-animation);
    at most MAX_FACTS_PER_PERSON cards, the least recently triggered one is evicted."""

    def __init__(self) -> None:
        self._cards: dict[str, dict[str, _Card]] = {}

    def trigger(self, profile_id: str, fact_id: str, display_text: str, triggered_by: str,
                photo_id: str | None, now_ms: int) -> None:
        cards = self._cards.setdefault(profile_id, {})
        card = cards.get(fact_id)
        if card:
            card.expires_at_ms = now_ms + HIGHLIGHT_TTL_MS
            card.triggered_at_ms = now_ms
            card.triggered_by = triggered_by
            return
        if len(cards) >= MAX_FACTS_PER_PERSON:
            oldest = min(cards.values(), key=lambda c: c.triggered_at_ms)
            del cards[oldest.fact_id]
        cards[fact_id] = _Card(fact_id, display_text, triggered_by, photo_id,
                               now_ms + HIGHLIGHT_TTL_MS, now_ms)

    def snapshot(self, profile_id: str, now_ms: int) -> list[dict]:
        cards = self._cards.get(profile_id, {})
        for fid in [f for f, c in cards.items() if c.expires_at_ms <= now_ms]:
            del cards[fid]
        ordered = list(cards.values())  # insertion order: a refresh never reshuffles the cards
        return [{
            "fact_id": c.fact_id,
            "display_text": c.display_text,
            "triggered_by": c.triggered_by,
            "photo_url": f"/api/photos/{c.photo_id}" if c.photo_id else None,
            "expires_in_ms": min(HIGHLIGHT_TTL_MS, c.expires_at_ms - now_ms),
        } for c in ordered]

    def retain_only(self, active_ids) -> None:
        for pid in [p for p in self._cards if p not in set(active_ids)]:
            del self._cards[pid]


MAX_MENTIONED_PEOPLE = 2
MENTION_TTL_MS = 7000


class MentionTracker:
    """Tracks non-active people mentioned by name in speech (7 s TTL, max 2)."""

    def __init__(self) -> None:
        self._mentions: dict[str, tuple[int, int]] = {}  # pid -> (expires_at_ms, triggered_at_ms)

    def trigger(self, profile_id: str, now_ms: int) -> None:
        if profile_id in self._mentions:
            self._mentions[profile_id] = (now_ms + MENTION_TTL_MS, now_ms)
            return
        if len(self._mentions) >= MAX_MENTIONED_PEOPLE:
            oldest = min(self._mentions, key=lambda pid: self._mentions[pid][1])
            del self._mentions[oldest]
        self._mentions[profile_id] = (now_ms + MENTION_TTL_MS, now_ms)

    def snapshot(self, now_ms: int, exclude_ids) -> list[tuple[str, int]]:
        excluded = set(exclude_ids)
        for pid in [p for p, (exp, _) in self._mentions.items() if exp <= now_ms or p in excluded]:
            del self._mentions[pid]
        return [(pid, min(MENTION_TTL_MS, exp - now_ms)) for pid, (exp, _) in self._mentions.items()]
