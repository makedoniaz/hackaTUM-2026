"""Live ASR and deterministic keyword matching. Audio and text stay in RAM only.

Streaming design (T-31): audio is cut into utterances by an energy endpointer. Every STEP_SECONDS the
whole open utterance is re-transcribed (a "partial" hypothesis); when the speaker pauses for
END_SILENCE_SECONDS, or the utterance reaches MAX_UTTERANCE_SECONDS, it is finalised and appended to the
transcript. Finished utterances never overlap, so no text-overlap merging is needed (the old 3 s sliding
window + word-overlap dedupe duplicated text whenever the window start drifted, and cut words at edges).
"""
from __future__ import annotations

import difflib
import glob
import os
import re
import sys
import threading
import time
from dataclasses import dataclass
from typing import Protocol

import numpy as np

SAMPLE_RATE = 16000
STEP_SECONDS = 1.0             # re-transcribe the open utterance every ~1 s of new audio
END_SILENCE_SECONDS = 0.6      # a pause this long ends an utterance
MAX_UTTERANCE_SECONDS = 10.0   # run-on speech is force-cut (at the quietest frame) after this long
LEAD_IN_SECONDS = 0.3          # silence kept around speech so the first/last syllable is not clipped
FRAME_SECONDS = 0.03           # endpointer frame length
MIN_RMS = 60.0                 # int16 frame RMS at or above this counts as speech
HIGHLIGHT_TTL_MS = 15000
MAX_FACTS_PER_PERSON = 2

DEFAULT_MODEL = "parakeet-tdt-0.6b-v2"
ENV_MODEL = "CME_ASR_MODEL"     # model name, see make_transcriber()
ENV_DEVICE = "CME_ASR_DEVICE"   # auto | cuda | cpu


class Transcriber(Protocol):
    model_name: str
    device: str     # "cuda" | "cpu" | "unloaded" (before the first transcription)

    def transcribe(self, pcm: np.ndarray, hotwords: str | None) -> str:
        """pcm: mono int16 at 16 kHz. hotwords: space-separated keywords to bias towards.
        Returns plain text ('' if nothing heard)."""


def _register_cuda_dlls() -> None:
    """Windows: make cuBLAS/cuDNN from the optional nvidia-* pip wheels findable by CTranslate2."""
    if sys.platform != "win32":
        return
    for base in list(sys.path):
        for d in glob.glob(os.path.join(base, "nvidia", "*", "bin")):
            if d not in os.environ.get("PATH", ""):
                os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
                try:
                    os.add_dll_directory(d)
                except OSError:
                    pass


class FasterWhisperTranscriber:
    """faster-whisper (CTranslate2). CUDA (int8_float16) when it works, else CPU int8. Loads lazily.
    Hotwords (the trigger keywords of the people in view) bias decoding via faster-whisper `hotwords`."""

    def __init__(self, model_name: str = DEFAULT_MODEL, device: str = "auto", beam_size: int = 1) -> None:
        self.model_name = model_name
        self.requested_device = device
        self.beam_size = beam_size
        self._model = None
        self.device = "unloaded"
        self._lock = threading.Lock()

    def _load(self):
        with self._lock:
            if self._model is None:
                import ctranslate2
                from faster_whisper import WhisperModel

                model = None
                if self.requested_device in ("auto", "cuda"):
                    _register_cuda_dlls()
                    try:  # a GPU can be listed while its CUDA libraries (cublas) are missing: prove it works
                        if ctranslate2.get_cuda_device_count() == 0:
                            raise RuntimeError("no CUDA device")
                        model = WhisperModel(self.model_name, device="cuda", compute_type="int8_float16")
                        list(model.transcribe(np.zeros(SAMPLE_RATE, dtype=np.float32), language="en")[0])
                        self.device = "cuda"
                    except Exception:
                        if self.requested_device == "cuda":
                            raise
                        model = None
                if model is None:
                    model = WhisperModel(self.model_name, device="cpu", compute_type="int8")
                    self.device = "cpu"
                self._model = model
        return self._model

    def load(self) -> None:
        self._load()

    def transcribe(self, pcm: np.ndarray, hotwords: str | None) -> str:
        audio = pcm.astype(np.float32) / 32768.0
        segments, _ = self._load().transcribe(
            audio, language="en", beam_size=self.beam_size, vad_filter=True,
            condition_on_previous_text=False, without_timestamps=True, hotwords=hotwords or None)
        return " ".join(s.text.strip() for s in segments).strip()


class ParakeetTranscriber:
    """NVIDIA Parakeet-TDT 0.6B (English, non-Whisper) via onnx-asr, int8 on CPU. Loads lazily.
    The model has no native hotword support, so near-miss spellings of hotwords are snapped to the
    keyword afterwards (`snap_hotwords`, e.g. "Lucas" -> "Lukas")."""

    def __init__(self, model_name: str = "parakeet-tdt-0.6b-v2", threads: int = 8) -> None:
        self.model_name = model_name
        self.threads = threads
        self._model = None
        self.device = "unloaded"
        self._lock = threading.Lock()

    def _load(self):
        with self._lock:
            if self._model is None:
                import onnx_asr
                import onnxruntime as rt

                opts = rt.SessionOptions()
                opts.intra_op_num_threads = self.threads   # leave cores for face recognition
                self._model = onnx_asr.load_model(f"nemo-{self.model_name}", quantization="int8",
                                                  providers=["CPUExecutionProvider"], sess_options=opts)
                self.device = "cpu"
        return self._model

    def load(self) -> None:
        self._load()

    def transcribe(self, pcm: np.ndarray, hotwords: str | None) -> str:
        text = self._load().recognize(pcm.astype(np.float32) / 32768.0, sample_rate=SAMPLE_RATE)
        return snap_hotwords(text.strip(), hotwords)


def make_transcriber(model: str | None = None, device: str | None = None) -> Transcriber:
    """Build the transcriber named by `model` (default: $CME_ASR_MODEL, else DEFAULT_MODEL).
    `parakeet-tdt-0.6b-v2` (CPU only) or any faster-whisper model name / local CTranslate2 directory,
    e.g. `large-v3-turbo`, `distil-large-v3`, `small.en`, `base.en`.
    `device` (default $CME_ASR_DEVICE): auto | cuda | cpu (faster-whisper only)."""
    model = model or os.environ.get(ENV_MODEL) or DEFAULT_MODEL
    device = device or os.environ.get(ENV_DEVICE) or "auto"
    if device not in ("auto", "cuda", "cpu"):
        raise ValueError(f"{ENV_DEVICE} must be auto, cuda or cpu, not {device!r}")
    if model.startswith("parakeet"):
        return ParakeetTranscriber(model)
    return FasterWhisperTranscriber(model, device=device)


def snap_hotwords(text: str, hotwords: str | None, min_len: int = 5, min_ratio: float = 0.8) -> str:
    """Text-level keyword biasing for engines without native hotwords: a word of at least `min_len`
    letters that is a near-miss spelling of a hotword (difflib ratio >= min_ratio, same first letter)
    is replaced by the hotword. Short words are never touched (dog/dot, max/mix stay as heard)."""
    if not text or not hotwords:
        return text
    targets = {w for w in normalize_text(hotwords).split() if len(w) >= min_len}
    if not targets:
        return text

    def fix(m: re.Match) -> str:
        word = m.group(0)
        low = word.lower()
        if len(low) < min_len or low in targets:
            return word
        best = max(targets, key=lambda t: difflib.SequenceMatcher(None, low, t).ratio())
        if best[0] != low[0] or difflib.SequenceMatcher(None, low, best).ratio() < min_ratio:
            return word
        return best.capitalize() if word[0].isupper() else best

    return re.sub(r"[A-Za-z]+", fix, text)


# ------------------------------------------------------------------ live transcript

def frame_rms(pcm: np.ndarray, frame: int = int(FRAME_SECONDS * SAMPLE_RATE)) -> np.ndarray:
    n = len(pcm) // frame
    if n == 0:
        return np.zeros(0)
    x = pcm[: n * frame].astype(np.float64).reshape(n, frame)
    return np.sqrt(np.mean(x * x, axis=1))


@dataclass
class Plan:
    kind: str     # "silence" (nothing to transcribe) | "partial" | "final"
    end: int      # transcribe buf[:end]
    cut: int      # afterwards drop buf[:cut] (silence/final only)
    speech_end: int = 0


def plan_step(buf: np.ndarray) -> Plan:
    """Pure endpointing decision for the open-utterance buffer."""
    frame = int(FRAME_SECONDS * SAMPLE_RATE)
    lead = int(LEAD_IN_SECONDS * SAMPLE_RATE)
    rms = frame_rms(buf, frame)
    speech = np.flatnonzero(rms >= MIN_RMS)
    if len(speech) == 0:
        return Plan("silence", 0, max(0, len(buf) - lead))
    speech_end = int(speech[-1] + 1) * frame
    if len(buf) - speech_end >= END_SILENCE_SECONDS * SAMPLE_RATE:
        end = min(len(buf), speech_end + lead)
        return Plan("final", end, max(end, len(buf) - lead), speech_end)
    if len(buf) >= MAX_UTTERANCE_SECONDS * SAMPLE_RATE:
        # cut at the quietest frame of the last 4 s (but not in the newest 0.5 s): rarely mid-word
        lo = max(1, (len(buf) - 4 * SAMPLE_RATE) // frame)
        hi = max(lo + 1, (len(buf) - SAMPLE_RATE // 2) // frame)
        cut = (lo + int(np.argmin(rms[lo:hi]))) * frame + frame // 2
        return Plan("final", cut, cut, speech_end)
    return Plan("partial", len(buf), 0, speech_end)


@dataclass
class StepResult:
    text: str          # hypothesis for the utterance just transcribed (partial or final)
    final: bool
    latency_ms: int | None   # pure ASR time; None when a final reused the previous partial unchanged
    audio_ms: int      # length of the audio that was transcribed


class LiveTranscript:
    """Utterance-based streaming transcript, shared by /ws/session and /ws/asr-test.

    `append()` runs on the event loop; `step()` runs in a worker thread (it calls the blocking
    transcriber). Only `step()` removes audio from the front of the buffer, so its indices stay valid
    while `append()` adds to the back. Text lives in RAM only."""

    def __init__(self) -> None:
        self._buf = np.zeros(0, dtype=np.int16)
        self._new = 0
        self._lock = threading.Lock()
        self.committed = ""
        self.partial = ""
        self._partial_end = -1   # buffer length the current partial hypothesis covered
        self._gen = 0            # bumped by clear(): a step that was running then is discarded

    def append(self, pcm: np.ndarray) -> None:
        with self._lock:
            self._buf = np.concatenate([self._buf, pcm])
            self._new += len(pcm)

    def ready(self) -> bool:
        return self._new >= STEP_SECONDS * SAMPLE_RATE

    def text(self) -> str:
        """Committed utterances plus the open partial one."""
        return " ".join(t for t in (self.committed, self.partial) if t)

    def step(self, transcriber: Transcriber, hotwords: str | None) -> StepResult | None:
        """Transcribe the open utterance. None if there was only silence (nothing transcribed)."""
        with self._lock:
            buf, self._new, gen = self._buf, 0, self._gen
        plan = plan_step(buf)
        if plan.kind == "silence":
            with self._lock:
                if gen == self._gen:
                    self._buf = self._buf[plan.cut:]
            return None
        latency = None
        frame = int(FRAME_SECONDS * SAMPLE_RATE)
        if plan.kind == "final" and plan.end >= plan.speech_end and plan.speech_end <= self._partial_end + frame:
            text = self.partial      # no new speech since the last partial: it already is the final text
        else:
            started = time.perf_counter()
            text = transcriber.transcribe(buf[:plan.end], hotwords)
            latency = int((time.perf_counter() - started) * 1000)
        with self._lock:
            if gen != self._gen:     # cleared meanwhile (call ended / model switched): drop the result
                return None
            if plan.kind == "final":
                self._buf = self._buf[plan.cut:]
                if text:
                    self.committed = f"{self.committed} {text}".strip()
                self.partial, self._partial_end = "", -1
            else:
                self.partial, self._partial_end = text, plan.end
        return StepResult(text, plan.kind == "final", latency, int(plan.end * 1000 / SAMPLE_RATE))

    def clear(self) -> None:
        with self._lock:
            self._buf = np.zeros(0, dtype=np.int16)
            self._new = 0
            self.committed = self.partial = ""
            self._partial_end = -1
            self._gen += 1


def normalize_text(text: str) -> str:
    text = text.lower().replace("’", "'").replace("‘", "'")
    text = re.sub(r"[^\w' ]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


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


# A fact as the audio path sees it: (fact_id, display_text, trigger_keywords, photo_id); keyed by profile id.
Facts = dict[str, list[tuple[str, str, list[str], str | None]]]


def hotwords_for(facts: Facts) -> str | None:
    """All trigger keywords of these facts, de-duplicated, space-separated (None if there are none)."""
    return " ".join(dict.fromkeys(k for fs in facts.values() for f in fs for k in f[2])) or None


def match_facts(text: str, facts: Facts) -> list[tuple[str, tuple, str]]:
    """(profile_id, fact, keyword heard) for every fact one of whose keywords occurs in `text`."""
    norm = normalize_text(text)
    hits = []
    for pid, fs in facts.items():
        for f in fs:
            kw = find_keyword(norm, f[2])
            if kw:
                hits.append((pid, f, kw))
    return hits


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


if __name__ == "__main__":   # one-time model download:  python -m app.asr download [model ...]
    args = sys.argv[1:]
    if not args or args[0] != "download":
        raise SystemExit("usage: python -m app.asr download [model ...]   (default: $CME_ASR_MODEL or "
                         f"{DEFAULT_MODEL})")
    for name in args[1:] or [None]:
        t = make_transcriber(name)
        t.load()
        print(f"ready: {t.model_name} on {t.device}")
