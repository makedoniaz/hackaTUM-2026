# hackaTUM-2026

Run/test commands: see `AGENTS.md` → Project commands.

## Speech recognition (live ASR)

100% local. Default model: **NVIDIA Parakeet-TDT 0.6B v2** (English) via `onnx-asr`, int8 on the CPU
(no GPU needed, so the GPU stays free for face recognition). Chosen in T-31 by benchmark (see issue #31).

**One-time download** (about 650 MB, then fully offline; models live in the Hugging Face cache):

```
cd backend
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python -m app.asr download                  # the default model
.venv/Scripts/python -m app.asr download large-v3-turbo   # optional extra models for the Speech test page
```

Set `HF_HUB_OFFLINE=1` to guarantee no network access at all after the download.

**Configuration** (environment variables, read at backend start):

| Variable | Default | Meaning |
|---|---|---|
| `CME_ASR_MODEL` | `parakeet-tdt-0.6b-v2` | `parakeet-tdt-0.6b-v2`, or any faster-whisper model: `large-v3-turbo`, `distil-large-v3`, `small.en`, `base.en` |
| `CME_ASR_DEVICE` | `auto` | faster-whisper only: `auto` (CUDA if it works, else CPU), `cuda`, `cpu`. Parakeet always runs on the CPU. |

**Optional GPU for faster-whisper models** (Windows): CTranslate2 needs cuBLAS 12 and cuDNN 9, e.g.
`pip install nvidia-cublas-cu12==12.9.2.10 nvidia-cudnn-cu12==9.28.1.4` (≈1.5 GB, not in requirements.txt).
The backend finds the DLLs automatically. Without them, faster-whisper models fall back to the CPU.

**Streaming pipeline** (`backend/app/asr.py`, shared by the live call and the Speech test page): an
energy endpointer splits audio into utterances. Every `STEP_SECONDS` = 1.0 s the whole open utterance is
re-transcribed (partial hypothesis, used for live keyword highlights); a pause of `END_SILENCE_SECONDS` =
0.6 s or `MAX_UTTERANCE_SECONDS` = 10 s (cut at the quietest frame) finalises it into the transcript.
Frames (30 ms) with int16 RMS below `MIN_RMS` = 60 count as silence and are never sent to the model.
Hotwords (the keywords of the people on screen) bias faster-whisper natively; for Parakeet, near-miss
spellings of keywords of 5+ letters are snapped to the keyword (e.g. "Lucas" → "Lukas").

**Speech test page**: caregiver dashboard → *Speech test* (`http://localhost:8000/caregiver/#/asr-test`).
Talk into the microphone or play an audio file and watch the transcript, per-chunk latency, model/device
and keyword hits; switch models at runtime to compare. Nothing is recorded or saved.

**Benchmark**: `scripts/asr_benchmark.py` streams 16 kHz mono WAV files (with a `.txt` reference next
to each) through the same pipeline and prints WER and per-step latency.
