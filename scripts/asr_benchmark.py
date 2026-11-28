"""ASR benchmark: WER + per-step latency of the live streaming pipeline (T-31).

Streams each 16 kHz mono WAV through the SAME `asr.LiveTranscript` the live session uses, on a virtual
clock: audio arrives in 250 ms chunks in real time and a step that takes longer than real time delays the
next one (exactly like the session's audio worker). WER is computed against `<file>.txt` next to the WAV.

    cd backend
    .venv/Scripts/python ../scripts/asr_benchmark.py --model large-v3-turbo --device cuda ../data/asr-bench/*.wav
    .venv/Scripts/python ../scripts/asr_benchmark.py --model parakeet-tdt-0.6b-v2 ...   # needs onnx-asr

Nothing is written anywhere; transcripts stay in RAM (use --show to print them).
"""
from __future__ import annotations

import argparse
import re
import sys
import time
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app import asr  # noqa: E402

_ABBREV = {"mr": "mister", "mrs": "missus", "dr": "doctor", "st": "saint", "ok": "okay"}


def norm_words(text: str) -> list[str]:
    text = text.lower().replace("-", " ").replace("’", "'")
    text = re.sub(r"[^a-z0-9' ]+", " ", text)
    return [_ABBREV.get(w, w) for w in text.split()]


def wer(ref: str, hyp: str) -> float:
    r, h = norm_words(ref), norm_words(hyp)
    d = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(h) + 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (r[i - 1] != h[j - 1]))
    return d[len(h)] / max(1, len(r))


class ParakeetTranscriber:
    """Benchmark-only adapter for NVIDIA Parakeet-TDT via onnx-asr (no hotword support)."""

    def __init__(self, name: str, device: str):
        import onnx_asr
        import onnxruntime as rt
        self.model_name = name
        want_gpu = device in ("auto", "cuda") and "CUDAExecutionProvider" in rt.get_available_providers()
        if want_gpu:
            asr._register_cuda_dlls()
        providers = ["CUDAExecutionProvider", "CPUExecutionProvider"] if want_gpu else ["CPUExecutionProvider"]
        self._m = onnx_asr.load_model("nemo-" + name, quantization=None if want_gpu else "int8",
                                      providers=providers)
        self.device = "cuda" if want_gpu else "cpu"

    def transcribe(self, pcm, hotwords):
        return self._m.recognize(pcm.astype(np.float32) / 32768.0, sample_rate=16000).strip()


def build(model: str, device: str, beam: int):
    if model.startswith("parakeet"):
        return ParakeetTranscriber(model, device)
    t = asr.FasterWhisperTranscriber(model, device=device, beam_size=beam)
    t.load()
    return t


def stream(tr, pcm: np.ndarray, hotwords: str | None) -> tuple[str, list[int], int]:
    live, lats, busy_until, chunk = asr.LiveTranscript(), [], 0.0, 4000
    pcm = np.concatenate([pcm, np.zeros(2 * asr.SAMPLE_RATE, np.int16)])   # trailing pause flushes
    for pos in range(0, len(pcm), chunk):
        live.append(pcm[pos: pos + chunk])
        now = (pos + chunk) / asr.SAMPLE_RATE
        if now < busy_until or not live.ready():
            continue
        started = time.perf_counter()
        res = live.step(tr, hotwords)
        busy_until = now + (time.perf_counter() - started)
        if res and res.latency_ms is not None:
            lats.append(res.latency_ms)
    return live.text(), lats, len(lats)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", action="append", required=True, help="repeatable")
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    ap.add_argument("--beam", type=int, default=1)
    ap.add_argument("--hotwords", default=None)
    ap.add_argument("--show", action="store_true", help="print the hypothesis")
    ap.add_argument("--set", action="append", default=[], metavar="NAME=VALUE",
                    help="override a pipeline constant for tuning, e.g. --set END_SILENCE_SECONDS=0.8")
    ap.add_argument("files", nargs="+")
    a = ap.parse_args()
    for kv in a.set:
        name, _, value = kv.partition("=")
        assert hasattr(asr, name), name
        setattr(asr, name, float(value))
    data = []
    for f in a.files:
        with wave.open(f) as w:
            assert w.getframerate() == 16000 and w.getnchannels() == 1 and w.getsampwidth() == 2, f
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2")
        data.append((Path(f).stem, pcm, Path(f).with_suffix(".txt").read_text(encoding="utf-8")))

    print(f"{'file':14s} {'model':24s} {'dev':4s} {'WER':>6s} {'p50 ms':>7s} {'p95 ms':>7s} {'steps':>5s}")
    for model in a.model:
        started = time.perf_counter()
        tr = build(model, a.device, a.beam)
        load_s = time.perf_counter() - started
        tr.transcribe(np.full(asr.SAMPLE_RATE, 500, np.int16), None)   # warm-up
        for name, pcm, ref in data:
            hyp, lats, steps = stream(tr, pcm, a.hotwords)
            print(f"{name:14s} {model:24s} {tr.device:4s} {wer(ref, hyp):6.3f} "
                  f"{int(np.median(lats)) if lats else 0:7d} {int(np.percentile(lats, 95)) if lats else 0:7d}"
                  f" {steps:5d}", flush=True)
            if a.show:
                print("   ", hyp)
        print(f"{'':14s} ({model}: load {load_s:.1f}s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
