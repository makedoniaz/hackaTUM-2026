# Project Implementation Plan: Local Cognitive Memory Engine (hackaTUM — IMC IM-CHANGE)

## 1. Executive Summary & Positioning
We are building a **100% local, privacy-first Cognitive Memory Engine** designed to assist people living with Alzheimer's and dementia during live conversations. 

* **Core Architecture Philosophy:** We are *not* building a standalone video-call app or a tightly coupled browser plugin. We are building a **hardware-agnostic local inference backend** that ingests raw video/audio streams and emits structured, calm context events over a standardized WebSocket API.
* **Phase 1 Thin Client (Hackathon MVP):** A Chrome Extension (Manifest V3 Side Panel) that overlays existing browser-based video calls (Google Meet, Zoom Web, Jitsi) with zero learning curve for the patient.
* **Future Hardware Roadmap (Phase 2 & 3):** The exact same local backend architecture scales to a smartphone companion app (in-person visits) and smart glasses (e.g., Android XR, Meta Wearables SDK, Even Realities G2), where the glasses act as a thin sensor/display client and the patient's pocket smartphone or home hub runs the local compute.
* **IMC IM-CHANGE Alignment:**
  * **Technical Solution:** Low-latency, 100% on-device multimodal pipeline (local vision embeddings + local rolling ASR + deterministic entity matching) with strict client/server decoupling.
  * **Impact (Reach + Depth):** Zero specialized hardware required today; designed for free distribution through eligible non-profit partners (e.g., *Deutsche Alzheimer Gesellschaft e.V.*). Deep dementia-first UX plus caregiver-in-the-loop safety.
  * **Presentation:** Live real-time video call demo on stage with a collapsible "Under the Hood" latency/privacy telemetry panel for engineering judges.

---

## 2. System Architecture

```text
+-------------------------------------------------------------------+
|               THIN CLIENT (Chrome Extension MV3)                  |
|                                                                   |
|  [Video Call Tab] --(chrome.tabCapture)--> [Side Panel / Capture] |
|                                                |   |              |
|                  (AudioContext Loopback) <-----+   |              |
|                  (Keeps call audible)              |              |
|                                                    v              |
|                  [Calm Dementia-First UI] <--- WebSocket --->     |
|                  [Telemetry Debug Toggle]   ws://localhost:8000   |
+-------------------------------------------------------------------+
                                                     |
                     (100% Localhost — Zero Cloud)   |
                                                     v
+-------------------------------------------------------------------+
|           LOCAL COGNITIVE MEMORY ENGINE (Python / FastAPI)        |
|                                                                   |
|  +-----------------------+      +------------------------------+  |
|  | Vision Pipeline       |      | Audio Context Pipeline       |  |
|  | - Frame Decoder       |      | - Rolling 2-3s Audio Buffer  |  |
|  | - InsightFace (ONNX)  |      | - faster-whisper (Local ASR) |  |
|  | - SELF-Face Filter    |      | - Deterministic Keyword/NER  |  |
|  | - Temporal Smoothing  |      |   Matcher vs Active Profile  |  |
|  +-----------+-----------+      +---------------+--------------+  |
|              |                                  |                 |
|              +----------------+-----------------+                 |
|                               v                                   |
|                   [Context State Manager]                         |
|                   (Emits ContextEvent JSON)                       |
|                               |                                   |
|  +----------------------------+--------------------------------+  |
|  | Post-Call Pipeline & Local Storage (SQLite + JSON)          |  |
|  | - Stores Face Embeddings ONLY (no raw photos)               |  |
|  | - End-of-call Local LLM Summary -> Pending Caregiver Queue  |  |
|  | - Raw Transcript Immediately Discarded                      |  |
|  +-------------------------------------------------------------+  |
+-------------------------------------------------------------------+
                                ^
                                | (Local REST API: http://localhost:8000)
                                v
+-------------------------------------------------------------------+
|               CAREGIVER DASHBOARD (Local Web UI)                  |
|  - Enroll Family Members (Photos -> Embeddings, Facts, Prompts)   |
|  - Enroll Patient as "SELF" (Prevents self-view false triggers)   |
|  - Approve / Edit / Dismiss Post-Call Suggested Memory Updates    |
+-------------------------------------------------------------------+
```

---

## 3. Privacy & Safety Principles
1. **Zero-Cloud Biometrics:** All video frames and audio chunks stay strictly in RAM on the local machine and are discarded immediately after inference.
2. **Strict Embeddings Only:** During enrollment, uploaded photos are converted into mathematical vector embeddings (512-d float vectors) and raw images are immediately deleted. Zero photos or avatar thumbnails are stored anywhere; the UI renders calm text-only cards with an initials badge.
3. **Opt-In Family Circle Only:** Unrecognized faces are completely ignored—never logged, stored, or tracked.
4. **Caregiver-in-the-Loop (Anti-Hallucination):** No AI-generated fact is ever auto-written into a dementia patient's profile. Post-call extracted updates must be explicitly approved by a caregiver.

---

## 4. Tech Stack

### Backend (Local Server)
* **Framework:** Python 3.11+, FastAPI, Uvicorn (async WebSockets + REST).
* **Hardware Target:** Single-machine 100% local execution (Apple Silicon Mac or NVIDIA RTX 5070 laptop), auto-selecting `onnxruntime` / `ctranslate2` execution providers (`CUDA` when available, otherwise `CoreML` / `CPU`).
* **Face Detection & Recognition:** `insightface` (`buffalo_sc` via `onnxruntime`).
* **Live Speech-to-Text:** `faster-whisper` (`tiny.en` or `base.en`, English-only, int8 quantized, fed directly from in-memory 16 kHz PCM).
* **Post-Call Fact Extraction:** Local LLM via Ollama (`qwen2.5:3b` or `llama3.2:3b`) invoked asynchronously post-call with strict JSON schema output.
* **Database:** SQLite (`sqlite3`) + `numpy` for cosine similarity matching over local embeddings.

### Frontend Thin Client (Chrome Extension)
* **Standard:** Chrome Manifest V3 (`manifest.json`).
* **UI:** Zero-build Vanilla HTML/CSS/JS (zero bundler friction, strict MV3 CSP compliant):
  * **In-Call HUD:** Lightweight **Content Script + Shadow DOM** overlay injected directly over the video call tab (Google Meet / `/demo`), rendering peripheral Dark Smoked Apple Liquid Glass cards without obstructing the caller's face.
  * **Capture & Telemetry Host:** Chrome **Side Panel API** (`chrome.sidePanel`) hosting `tabCapture` media streams, `AudioContext` loopback, and the collapsible "Under the Hood" telemetry panel.
* **Media Capture:** `chrome.tabCapture.getMediaStreamId()` triggered from the background service worker (capturing remote tab audio only), consumed via `navigator.mediaDevices.getUserMedia()` inside the Side Panel, with `AudioWorklet` streaming 16 kHz mono PCM.

### Caregiver Dashboard
* **UI:** Zero-build Vanilla HTML/CSS/JS page served directly by FastAPI at `http://localhost:8000/caregiver`.

---

## 5. Data Models & API Contracts

### 5.1 Local Database Schema (SQLite)
* **`profiles`**
  * `id` (UUID, PK)
  * `name` (TEXT, e.g., "Lukas")
  * `relationship` (TEXT, e.g., "Your Grandson")
  * `is_self` (BOOLEAN — `True` for the patient so self-view is ignored)
  * `last_spoken` (TIMESTAMP)
  * `conversation_starters` (JSON array of strings)
  * `embeddings` (BLOB / JSON array of normalized 512-d vectors)
* **`facts`**
  * `id` (UUID, PK)
  * `profile_id` (UUID, FK -> `profiles.id`)
  * `trigger_keywords` (JSON array of lowercase strings, e.g., `["max", "dog", "puppy"]`)
  * `display_text` (TEXT, e.g., "Max is Lukas's Golden Retriever")
  * `category` (TEXT, e.g., "pet", "work", "family", "location")
* **`pending_updates`**
  * `id` (UUID, PK)
  * `profile_id` (UUID, FK -> `profiles.id`)
  * `suggested_fact` (TEXT)
  * `suggested_keywords` (JSON array)
  * `status` (ENUM: `pending`, `approved`, `dismissed`)
  * `created_at` (TIMESTAMP)

### 5.2 WebSocket Contract (`ws://localhost:8000/ws/session`)

#### Client -> Server Messages
1. **Video Frame (sent at 2–3 FPS, JPEG compressed, max width 960px):**
   ```json
   {
     "type": "video_frame",
     "timestamp_ms": 1732740000000,
     "data_b64": "<base64_jpeg>"
   }
   ```
2. **Audio Chunk (streamed via `AudioWorklet`, 16 kHz mono PCM):**
   ```json
   {
     "type": "audio_chunk",
     "timestamp_ms": 1732740002500,
     "data_b64": "<base64_pcm_16khz_mono>"
   }
   ```
3. **Session Control:**
   ```json
   {
     "type": "end_session"
   }
   ```

#### Server -> Client Messages (`ContextEvent`)
```json
{
  "type": "context_update",
  "active_people": [
    {
      "profile_id": "uuid-1",
      "name": "Lukas",
      "relationship": "Your Grandson",
      "last_spoken_human": "3 days ago",
      "conversation_starters": ["Ask about his new apartment in Berlin"],
      "highlighted_facts": [
        {
          "fact_id": "fact-42",
          "display_text": "Max is Lukas's Golden Retriever",
          "triggered_by": "max",
          "expires_in_ms": 15000
        }
      ]
    }
  ],
  "telemetry": {
    "vision_latency_ms": 34,
    "asr_latency_ms": 180,
    "processing_mode": "100% LOCAL (ON-DEVICE)",
    "faces_detected": 2,
    "self_filtered": true
  }
}
```

### 5.3 Caregiver REST & Demo Endpoints
* `GET /api/profiles` — List all enrolled family members + facts.
* `POST /api/profiles` — Create profile + upload 1–3 photos (extract embeddings, discard raw photos).
* `DELETE /api/profiles/{id}` — Delete a profile and its facts (for fast demo resets).
* `POST /api/profiles/{id}/facts` — Add a fact + trigger keywords.
* `DELETE /api/facts/{id}` — Delete a specific fact.
* `GET /api/pending-updates` — List post-call candidate facts awaiting review.
* `POST /api/pending-updates/{id}/approve` — Promote candidate fact to `facts` table (with optional caregiver text edits).
* `POST /api/pending-updates/{id}/dismiss` — Delete candidate fact.
* `GET /demo` — Serve offline fallback video player over `localhost` (avoids Chrome `file://` `tabCapture` permission restrictions).

---

## 6. Key Engineering Implementation Details

### 6.1 Chrome MV3 Session Lifecycle, Audio Loopback & Capture
* **User-Gesture Ordering (Critical MV3 Gotcha):** Clicking the extension icon (`chrome.action.onClicked`) opens the Side Panel and auto-starts capture/WebSocket streaming immediately, with a single calm **"End Call"** button in the Side Panel to trigger `end_session` and release capture. In `background.js`, `chrome.sidePanel.open()` MUST be called synchronously before awaiting `chrome.tabCapture.getMediaStreamId()` so Chrome preserves the user gesture.
* **Audio Loopback Gotcha:** Calling `chrome.tabCapture` mutes the target tab's audio playback by default. Immediately route the captured audio track back to the speakers inside the Side Panel:
  ```javascript
  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(stream);
  source.connect(audioCtx.destination);
  ```
* **Audio Streaming (`AudioWorklet`):** Downsample/stream remote tab audio as **16 kHz mono PCM** via `AudioWorklet` directly into the WebSocket—eliminating `MediaRecorder` WebM header issues and FFmpeg subprocess overhead.
* **Frame Extraction:** Attach the captured `MediaStream` to a hidden `<video>` element, draw onto an offscreen `<canvas>` (scaled to **960px width** so corner `SELF` tiles and split-screen faces remain sharp) every 350–500ms, encode as `image/jpeg` (quality `0.7`), and send over WebSocket.

### 6.2 Vision Pipeline & Temporal Smoothing
* Run InsightFace (`buffalo_sc`) detection + embedding extraction on each frame.
* Compute cosine similarity against all stored embeddings in RAM (threshold `~0.45–0.50`, tune during testing).
* **Self-View Filtering:** Any match against a profile where `is_self == True` is silently dropped.
* **Anti-Flicker State Machine:**
  * **Entry Hysteresis:** Require **2–3 consecutive matching frames** (~1 second) before adding a person to `active_people`.
  * **Exit Grace Period:** Keep a recognized person in `active_people` for **8–10 seconds** after they leave the frame or turn their head so the UI remains calm and steady.
* **Calm Multi-Person Cap:** Support up to **2–3 calm text-only person cards** (with initials badge, zero photos) simultaneously.

### 6.3 Live Audio Context Matching
* Maintain a rolling overlapping 16 kHz PCM buffer for `faster-whisper` (`tiny.en` / `base.en`, English-only) so words are not clipped at chunk boundaries.
* Deduplicate overlapping phrases when appending to the temporary RAM-only session transcript buffer.
* As each chunk is transcribed:
  * Normalize text (lowercase, strip punctuation).
  * Run **case-insensitive word-boundary matching** (supporting multi-word phrases and `'s`/plurals) against `trigger_keywords` of all currently `active_people`.
  * Cap `highlighted_facts` at **2 cards per person**, smoothly refreshing the 15-second timer on repeat mentions without re-animating.

### 6.4 Post-Call Fact Extraction
* Triggered **asynchronously** on `end_session` (or WebSocket disconnect after a session >15 seconds).
* Pass the deduplicated temporary session transcript + existing known facts for the detected participants to the local Ollama model (`qwen2.5:3b` or `llama3.2:3b` with strict JSON schema):
  * *"Extract up to 3 concrete, new personal life updates mentioned in this conversation that are NOT already in the known facts list. Return JSON array of `{profile_id, suggested_fact, suggested_keywords}`. If none, return `[]`."*
* Save results into `pending_updates`, update `last_spoken` timestamps, and immediately clear the raw transcript from RAM.
* The Caregiver Dashboard auto-refreshes `pending_updates`; if Ollama is unreachable or errors, surface a visible error state (no silent fake fallback).

---

## 7. Dementia-First UX Design Guidelines (Dark Smoked Liquid Glass HUD)
* **Peripheral Spatial Layout (Never Cover the Face):**
  * **Top-Left:** Floating identity pill (`LK` initials badge, `32px` name, relationship + `last_spoken_human`).
  * **Bottom-Left:** Floating contextual fact card (`20px+` body text) with a subtle warm amber indicator dot when triggered.
  * **Bottom-Right:** Low-contrast `End Call` pill + subtle gear icon for the "Under the Hood" telemetry toggle (also accessible in the Side Panel).
* **Translucent Dark Smoked Apple Liquid Glass Recipe (Pure CSS):**
  * More translucent smoked slate tint (`rgba(15, 18, 24, 0.54)`) layered with `linear-gradient(135deg, rgba(255,255,255,0.16), rgba(255,255,255,0.04))` and `backdrop-filter: blur(28px) saturate(180%)`.
  * Specular rim: `1px solid rgba(255, 255, 255, 0.24)` + `box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.32), 0 20px 50px rgba(0, 0, 0, 0.35)`.
  * High-contrast white typography with subtle `text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45)` so text stays crisp over moving video backgrounds.
* **Zero Tech Clutter:** Never show bounding boxes, confidence scores, or scrolling live transcripts in the default patient view.
* **Gentle Transitions:** Smooth `500ms cubic-bezier(0.22, 1, 0.36, 1)` fade/rise when a person or triggered fact card appears.
* **Judge Telemetry Toggle:** A subtle, low-contrast gear/terminal icon that expands an **"Under the Hood"** panel displaying live `vision_latency_ms`, `asr_latency_ms`, active WebSocket status, and the `100% LOCAL — NO CLOUD` badge.

---

## 8. Hackathon Sprint Roadmap (36 Hours)

### Phase 1: Skeleton & Contracts (Hours 0–6)
* Initialize FastAPI repo + SQLite schema + Caregiver REST endpoints.
* Initialize Chrome MV3 extension boilerplate (`manifest.json`, `background.js`, Side Panel UI).
* Verify `chrome.tabCapture` + `AudioContext` loopback works on a live Google Meet tab.
* Verify WebSocket echo between Side Panel and FastAPI.

### Phase 2: Vision & Identity Core (Hours 6–14)
* Integrate `insightface` + `onnxruntime` in backend.
* Build enrollment endpoint (image -> 512-d embedding -> SQLite).
* Implement cosine matching, `SELF` filtering, and temporal smoothing state machine.
* Connect Side Panel video frame capture to backend and render live person cards.

### Phase 3: Live Audio Context & Post-Call Loop (Hours 14–22)
* Stream audio chunks from Side Panel to backend and run `faster-whisper`.
* Implement deterministic keyword matching against active person's facts.
* Wire up `end_session` -> local LLM extraction -> `pending_updates` table.
* Build the Caregiver Dashboard UI (enroll family + approve/edit/dismiss pending updates).

### Phase 4: UX Polish, Telemetry & Demo Hardening (Hours 22–30)
* Polish Side Panel into a calm, dementia-friendly interface.
* Add the collapsible "Under the Hood" latency/privacy panel for IMC judges.
* **Create Offline Demo Fallback:** Record a 60-second mock video call (with a teammate speaking clear trigger words like *"Max"* and mentioning a new update like *"I'm moving to Munich next month"*) and serve it via `http://localhost:8000/demo` so the extension captures it seamlessly with Wi-Fi turned off.

### Phase 5: Pitch & Rehearsal (Hours 30–36)
* Rehearse the 3-minute pitch:
  1. Human story (15s)
  2. Live video-call demo + triggered fact card + telemetry toggle (90s)
  3. Caregiver approval loop (20s)
  4. Architecture & Smart Glasses roadmap + Non-profit impact (45s)

---

## 9. Suggested Next Steps for Claude Refinement
When sending this plan to Claude, ask it to:
1. Generate the exact `manifest.json`, `background.js`, and Side Panel media capture + `AudioContext` loopback code for Chrome MV3.
2. Scaffold the FastAPI project structure with async WebSocket handling so `insightface` and `faster-whisper` run in non-blocking thread pools (`asyncio.to_thread`).
3. Verify the exact audio encoding format from `MediaRecorder` / `AudioWorklet` to feed cleanly into `faster-whisper` without FFmpeg subprocess overhead.