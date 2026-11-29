# Anchor — Local Cognitive Memory Engine

**100% local, privacy-first memory companion for live video calls** — built at **hackaTUM 2026** for people living with early-stage Alzheimer's or dementia and their caregivers.

> *Assistive communication tool, not a medical device. All recognition, speech transcription, and memory extraction run strictly on-device with zero cloud APIs.*

![Anchor live video call HUD](showcase/assets/call-demo.jpg)

---

## What Anchor Does

- **Face-anchored identity cues:** Recognises enrolled family members and carers during any browser video call (Google Meet, Zoom web, etc.) and displays a calm Liquid Glass identity pill anchored beside their face.
- **Live speech-triggered reminders:** Listens locally in real time and surfaces relevant caregiver-approved facts when topics come up, plus `"Do you remember …?"` photo cards when another family member is mentioned by name.
- **Special-day notifications:** Surfaces upcoming and same-day birthdays and holidays automatically when a call starts.
- **Caregiver-approved memory updates:** After a call ends, a local LLM (`gemma4` via Ollama) proposes concise new facts for the caregiver to approve or dismiss — nothing is ever written automatically.
- **Second-brain Memory Graph:** Visualises people, facts, and relationships in an interactive caregiver dashboard.

---

## Caregiver Dashboard

### People Directory
![Caregiver Dashboard — People Directory](showcase/screens/dashboard-people.png)

### Interactive Memory Graph ("Second Brain")
| Full Memory Graph | Focused Person & Connections |
|---|---|
| ![Memory Graph overview](showcase/screens/dashboard-graph.png) | ![Memory Graph focused view](showcase/screens/dashboard-graph-focus.png) |

### Birthday & Holiday Calendar
![Caregiver Dashboard — Calendar](showcase/screens/dashboard-calendar.png)

---

## Privacy & Architecture

| Component | Implementation | Privacy Guarantee |
|---|---|---|
| **Chrome Extension (MV3)** | `extension/` (`tabCapture` + Shadow DOM Liquid Glass HUD + `offscreen` capture) | Streams call tab video/audio only to `127.0.0.1:8000`; clean mode captures invisibly with no side panel |
| **Face Recognition** | InsightFace (`buffalo_l`) + in-RAM cosine index (`backend/app/vision.py`) | Face enrolment photos are converted to 512-d embeddings and immediately discarded; unknown faces are never logged; self-view faces are silently filtered |
| **Live Speech Recognition** | NVIDIA Parakeet-TDT 0.6B v2 int8 on CPU via `onnx-asr` (`backend/app/asr.py`) | Audio and transcripts live in RAM only and are wiped on call end |
| **Post-Call Extraction** | Local Ollama (`gemma4`, `backend/app/extraction.py`) | Runs offline; outputs land in `pending_updates` for human caregiver approval |
| **Storage** | SQLite + local memory photos in gitignored `data/` (`contracts/schema.sql`) | Zero external network calls; zero telemetry |

---

## Quick Start

### 1. Backend setup (Python 3.11)

```bash
cd backend
python3.11 -m venv .venv

# macOS / Linux
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m app.asr download          # one-time ~650 MB Parakeet model download

# Windows
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python -m app.asr download
```

*(Optional for post-call fact extraction)* Install [Ollama](https://ollama.com/) and pull the default model:
```bash
ollama pull gemma4
```

### 2. Run the backend

```bash
cd backend

# Clean mode (default — extension captures invisibly with no side panel)
.venv/bin/python -m app

# Debug mode (opens the right-hand Chrome extension debug side panel)
.venv/bin/python -m app --debug
```

*(On Windows, replace `.venv/bin/python` with `.venv/Scripts/python`.)*

- **Caregiver Dashboard:** `http://127.0.0.1:8000/caregiver/`
- **Speech Test Page:** `http://127.0.0.1:8000/caregiver/#/asr-test`
- **Health Check:** `http://127.0.0.1:8000/health`

### 3. Load the Chrome Extension

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder (no build step).
3. Join any browser video call and click the **Anchor** toolbar icon to start (click **End Call** in the HUD or click the toolbar icon again to stop).

### 4. Run the test suite

```bash
cd backend
.venv/bin/python -m pytest
```

---

## Repository Structure

```text
├── backend/          # FastAPI WebSocket + REST server, InsightFace vision, Parakeet ASR, Ollama extraction, pytest suite
├── extension/        # Chrome MV3 extension (Liquid Glass Shadow DOM HUD, offscreen capture, debug side panel)
├── dashboard/        # Zero-build Caregiver Dashboard (People, Memory Graph, Add Person, Pending Updates, Calendar, Speech Test)
├── contracts/        # Single source of truth: SQLite schema (schema.sql), WebSocket JSON schema, REST/WS contract
├── showcase/         # Static showcase site (index.html), interactive mock Memory Graph (graph.html), pitch deck (pitch.html)
├── pitch/            # Pitch script (pitch.md) and dementia research notes (research.md)
└── scripts/          # Replay and ASR benchmark scripts
```

---

## Speech Recognition Configuration

Set `HF_HUB_OFFLINE=1` after the one-time download to guarantee fully offline operation.

| Variable | Default | Meaning |
|---|---|---|
| `CME_ASR_MODEL` | `parakeet-tdt-0.6b-v2` | `parakeet-tdt-0.6b-v2`, or any `faster-whisper` model (`large-v3-turbo`, `distil-large-v3`, `small.en`, `base.en`) |
| `CME_ASR_DEVICE` | `auto` | `faster-whisper` only (`auto`, `cuda`, `cpu`). Parakeet always runs int8 on CPU. |
| `CME_OLLAMA_MODEL` | `gemma4` | Local Ollama model used for post-call fact extraction |
| `CME_DEBUG` | `0` | Set to `1` (or pass `--debug` to `python -m app`) to open the extension's debug side panel |

**Streaming pipeline** (`backend/app/asr.py`): an energy endpointer splits audio into utterances (`MIN_RMS = 60`, 30 ms frames). Every `1.0 s` the open utterance is re-transcribed for low-latency live keyword & name matching; a `0.6 s` pause (or `10 s` cap) finalises it into the in-RAM transcript. Benchmark locally with `scripts/asr_benchmark.py`.

---

## Team

Built at **hackaTUM 2026** by **Jafar** & **Timur** (Technical University of Munich).
