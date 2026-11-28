# Project Implementation Plan: Local Cognitive Memory Engine (hackaTUM 2026 — IMC track)

> Revised 2026-11-27 after a design review. Decisions locked in that review are marked **[D]**.
> Revised 2026-11-28: caregiver memory photos are stored on-device and shown on fact cards (§3, §5, §7). Storage details: `database_implementation_plan.md`.
> Constraints: **2 people, ~15–16 working hours.**

## 1. Executive Summary & Positioning
We are building a **100% local, privacy-first Cognitive Memory Engine** that helps people living with early-stage Alzheimer's / dementia during conversations, by quietly showing *who* they are talking to and *relevant facts* when a topic comes up.

* **The product is the engine, not the extension. [D]** A local inference backend ingests video/audio and emits calm `ContextEvent`s over a WebSocket API. Any client can consume it.
* **The Chrome extension is a demo client / proof of concept. [D]** It overlays a real Google Meet call to show the engine working live. It is not presented as the patient's long-term interface.
* **Relatives (caregivers) do the setup. [D]** They enrol family faces, add facts and keywords, and approve suggestions. The patient does nothing beyond the call.
* **Phone-class compute on purpose. [D]** Everything runs live on an ordinary laptop **CPU**, no graphics card, using phone-sized models. This is what makes the roadmap credible.
* **Roadmap (phone, then smart glasses):** a phone app running the *same models and the same WebSocket contract*, with glasses as camera + display. Note: the Python backend itself does not run on a phone; a phone port re-implements the runtime with mobile tooling (ONNX Runtime Mobile, whisper.cpp). Pitch it as "same models, same API", never "same code".
* **Challenge:** IMC's official track title is *"Use technology to create positive social impact"*. No judging criteria are published online — **attend IMC's presentation (20:15 / 20:45, room 00.13.009A) or ask at the booth and update this section.**

---

## 2. System Architecture

```text
+-------------------------------------------------------------------+
|        DEMO CLIENT (Chrome Extension MV3, Google Meet only)       |
|                                                                   |
|  [Meet tab] --(chrome.tabCapture: tab video + tab audio)-->       |
|             [Side Panel: capture + calm UI]                       |
|               - AudioContext loopback (keeps call audible)        |
|               - frames 2-3 FPS JPEG, audio 16 kHz PCM             |
|               <--- WebSocket ws://127.0.0.1:8000/ws/session --->  |
|  (fallback if side panel cannot consume the stream:               |
|   capture moves to an offscreen document, panel shows UI only)    |
+-------------------------------------------------------------------+
                                  |
                  (localhost only — zero cloud)
                                  v
+-------------------------------------------------------------------+
|        LOCAL COGNITIVE MEMORY ENGINE (Python 3.11 / FastAPI)      |
|        CPU only, bound to 127.0.0.1                               |
|                                                                   |
|  Vision: InsightFace buffalo_sc (onnxruntime CPU)                 |
|          -> SELF filter -> never-guess match -> anti-flicker      |
|  Audio:  sliding ~3 s windows -> faster-whisper base.en int8      |
|          (hotwords = active person's keywords, vad_filter)        |
|          -> keyword matcher (idempotent, no transcript stitching) |
|          + session PCM kept in RAM until end of call              |
|                   \                     /                         |
|                    [Context State Manager] -> ContextEvent JSON   |
|                                                                   |
|  SQLite: profiles (+ face embeddings), facts, photos,             |
|          pending_updates  (embeddings cached in RAM)              |
|  data/photos/: caregiver memory photos (EXIF-stripped, resized)   |
|  Post-call (STRETCH): one clean transcription of session PCM      |
|     -> Ollama llama3.2:3b (JSON schema) -> pending_updates        |
|     -> PCM + transcript discarded                                 |
+-------------------------------------------------------------------+
                                  ^
                                  | REST http://127.0.0.1:8000
                                  v
+-------------------------------------------------------------------+
|        CAREGIVER DASHBOARD (served by FastAPI at /caregiver)      |
|  - Enrol family members (face photos -> embeddings, facts,        |
|    keywords, memory photos for fact cards)                        |
|  - Enrol patient as SELF (ignores the Meet self-view tile)        |
|  - (stretch) approve / dismiss post-call suggestions              |
+-------------------------------------------------------------------+
```

**What the extension captures:** the Meet *tab* as rendered (participant tiles, including the patient's own self-view tile) — not the monitor, not other windows. Tab audio is what the tab plays, i.e. the **remote participants only**; the patient's own microphone is not in it. Consequences: keyword triggers fire on what relatives say (that is the intended use), and the post-call transcript contains only the remote side.

---

## 3. Privacy & Safety Principles
1. **Zero-cloud:** all frames and audio stay in RAM on the local machine. Frames are discarded right after inference. **[D]** Session audio is kept in RAM *until the end of the call* (≈58 MB per 30 min) for the post-call pass, then discarded. Nothing from the call (frames, audio, transcripts) is ever written to disk.
2. **Faces as embeddings only; memory photos stay on-device.**
   * *Face enrolment photos* become 512-d embeddings and are deleted immediately. The engine keeps no face-reference images.
   * *Memory photos* are photos the caregiver deliberately attaches to a fact or profile (e.g. Max the dog). They are stored locally in `data/photos/` (gitignored), EXIF/GPS-stripped, resized to ≤ 1024 px, never leave the machine, and are deleted with their profile. A fact card shows its memory photo when a keyword triggers it.
   * The identity pill shows an initials badge, not a photo.
3. **Opt-in family circle only:** unrecognised faces are ignored — never logged, stored or tracked.
4. **Never guess a name. [D]** A wrong name is the worst failure for this user. Show a person only if the top match clears the threshold *and* beats the runner-up profile by a margin; otherwise show nothing.
5. **Caregiver-in-the-loop:** no AI-generated fact is auto-written to a profile; suggestions need explicit caregiver approval.
6. **Localhost hardening. [D]** Bind to `127.0.0.1`. No CORS middleware at all (the extension uses `host_permissions`, the dashboard is same-origin). Check the `Origin` header on the WebSocket handshake and on mutating REST calls against an allow-list (the extension's `chrome-extension://<id>` and `http://127.0.0.1:8000`). Chrome now prompts before public sites reach localhost, but a prompt is not a block.
7. **Licences:** the InsightFace model packs (and Qwen 3B) are **non-commercial research only**. The prototype says so; the engine is model-agnostic, and non-profit distribution requires licensed or retrained models (roadmap item).

---

## 4. Tech Stack

### Backend (runs only on the team's Windows RTX 5070 laptop **[D]**)
* **Python 3.11 venv** (the machine default is 3.14; ML wheels lag there — always use the venv).
* **FastAPI + Uvicorn**, bound to `127.0.0.1:8000`.
* **CPU only [D]:** plain `onnxruntime` (not `onnxruntime-gpu`) and CPU `ctranslate2`. This sidesteps two verified GPU problems: `onnxruntime-gpu` targets CUDA 13 while ctranslate2 needs CUDA 12.8 + cuDNN 9 (DLL conflicts in one process), and `int8` fails on RTX 50-series. A GPU switch stays a single config value if accuracy/latency demand it.
* **Faces:** `insightface>=2.1` (pure-Python wheel, no compiler needed — **do not pin 0.7.3**, which needs MSVC) with `buffalo_sc`. Upgrading to `buffalo_l` is an open decision, revisited only if `buffalo_sc` accuracy is too weak (§10).
* **Speech:** `faster-whisper`, `base.en`, `compute_type="int8"`, `vad_filter=True`, `hotwords` = keywords of currently active people. Model name is one config value.
* **Post-call LLM (stretch):** Ollama `llama3.2:3b` with JSON-schema `format`, temperature 0.
* **Storage:** SQLite (`sqlite3`) as source of truth + `numpy` cosine similarity over an in-RAM embedding index. Memory photos as files in `data/photos/` (Pillow for validation/EXIF strip/resize; new dependency, needs a ticket). Markdown is only generated from the DB (LLM context, optional Obsidian export). See `database_implementation_plan.md`.
* Adding/pinning these dependencies is done by ticket #1 (AGENTS.md: no deps without a ticket).

### Frontend Thin Client (Chrome Extension)
* **Standard:** Chrome Manifest V3 (`manifest.json`).
* **UI:** Zero-build Vanilla HTML/CSS/JS (zero bundler friction, strict MV3 CSP compliant):
  * **In-Call HUD:** Lightweight **Content Script + Shadow DOM** overlay injected directly over the video call tab (Google Meet / `/demo`), rendering peripheral Dark Smoked Apple Liquid Glass cards without obstructing the caller's face.
  * **Capture & Telemetry Host:** Chrome **Side Panel API** (`chrome.sidePanel`) hosting `tabCapture` media streams, `AudioContext` loopback, and the collapsible "Under the Hood" telemetry panel.
* **Media Capture:** `chrome.tabCapture.getMediaStreamId()` triggered from the background service worker (capturing remote tab audio only), consumed via `navigator.mediaDevices.getUserMedia()` inside the Side Panel, with `AudioWorklet` streaming 16 kHz mono PCM.
* `host_permissions`: `http://localhost:8000/*`, `http://127.0.0.1:8000/*` (extension pages are exempt from Chrome's Local Network Access prompt only with host permissions).
* Google Meet only. Zoom / Jitsi are cut.

### Caregiver dashboard
* Zero-build vanilla HTML/CSS/JS in `dashboard/`, served by FastAPI at `/caregiver`.

---

## 5. Data Models & API Contracts
The authoritative versions live in `contracts/` (JSON Schemas + a mock WebSocket server, ticket #1). This section is the summary.

### 5.1 SQLite schema
* **`profiles`**: `id` (UUID PK), `name`, `relationship` (e.g. "Your grandson"), `is_self` (bool), `last_spoken` (timestamp), `conversation_starters` (JSON array), `embeddings` (BLOB, normalised 512-d float32 vectors, 1–3 per profile).
* **`facts`**: `id`, `profile_id` (FK), `trigger_keywords` (JSON array, lowercase, may be multi-word), `display_text`, `category`. *Proposed:* `photo_id` (FK → `photos`, nullable), `source` (`caregiver` / `post_call`), `session_id`.
* **`photos`** *(proposed)*: `id` (UUID PK, file `data/photos/<id>.jpg`), `profile_id` (FK, cascade), `caption`, `width`, `height`, `created_at`. Memory photos only, never face-enrolment photos.
* **`pending_updates`** (stretch): `id`, `profile_id`, `suggested_fact`, `suggested_keywords`, `status` (`pending` / `approved` / `dismissed`), `created_at`. *Proposed:* `session_id`, `resolved_at`.
* *Proposed* items need a `contracts` ticket (`contracts/schema.sql` currently forbids stored photos and stores embeddings as JSON text; BLOB is proposed). Details: `database_implementation_plan.md` §2.

### 5.2 WebSocket `ws://127.0.0.1:8000/ws/session`

**Client → server**
```json
{ "type": "video_frame", "timestamp_ms": 1732740000000, "data_b64": "<jpeg, max width 960px>" }
{ "type": "audio_chunk", "timestamp_ms": 1732740002500, "data_b64": "<16 kHz mono PCM int16 LE>" }
{ "type": "end_session" }
```

**Server → client (`ContextEvent`)**
```json
{
  "type": "context_update",
  "active_people": [
    {
      "profile_id": "uuid-1",
      "name": "Lukas",
      "relationship": "Your grandson",
      "last_spoken_human": "3 days ago",
      "conversation_starters": ["Ask about his new apartment in Berlin"],
      "highlighted_facts": [
        { "fact_id": "fact-42", "display_text": "Max is Lukas's golden retriever",
          "triggered_by": "max", "expires_in_ms": 15000 }
      ]
    }
  ],
  "telemetry": {
    "vision_latency_ms": 34,
    "asr_latency_ms": 180,
    "processing_device": "CPU",
    "processing_mode": "100% LOCAL (ON-DEVICE)",
    "faces_detected": 2,
    "self_filtered": true,
    "frames_dropped": 0
  }
}
```
MVP shows **one remote person** (plus SELF filtered); the array shape stays so multi-person can come back later.
*Proposed (contracts ticket):* each `highlighted_facts[]` item gains a nullable `photo_url` (e.g. `"/api/photos/<id>"`).

### 5.3 REST
* `GET /api/profiles`, `POST /api/profiles` (multipart: fields + 1–3 face photos → embeddings, face photos discarded), `DELETE /api/profiles/{id}`
* `POST /api/profiles/{id}/facts` (*proposed:* optional `photo_id`), `DELETE /api/facts/{id}`
* *Proposed:* memory photos via `POST /api/profiles/{id}/photos`, `GET /api/photos/{id}`, `DELETE /api/photos/{id}`. Stretch: `GET /api/graph`.
* Stretch: `GET /api/pending-updates`, `POST /api/pending-updates/{id}/approve`, `POST /api/pending-updates/{id}/dismiss` (approve-with-edit is cut)
* `GET /caregiver` (dashboard), `GET /demo` (serves the test clip over localhost so it can be tab-captured if ever needed as a pitch fallback)
* `scripts/seed.py` creates demo profiles/facts before the enrolment UI exists.

---

## 6. Key Engineering Details

### 6.1 Chrome MV3 capture (verified against Chrome docs/source, Chrome 158)
* **Click flow:** in `chrome.action.onClicked`, call `chrome.sidePanel.open()` **first, with no `await` before it** (it needs the user gesture).
* **Never** set `setPanelBehavior({ openPanelOnActionClick: true })` and never add `default_popup` — both stop `action.onClicked` from firing and capture loses its tab permission. Set `openPanelOnActionClick: false` explicitly (the setting persists).
* **Ready handshake:** the stream ID from `chrome.tabCapture.getMediaStreamId({ targetTabId })` is single-use and expires within seconds. The service worker waits for a `"panel_ready"` message from the side panel, *then* mints the ID and sends it over. Do **not** set `consumerTabId` (the side panel has no tab).
* The side panel calls `getUserMedia` with `chromeMediaSource: "tab"` and the same ID for both `audio` and `video`.
* **Undocumented point → test first (hour 1.5):** Chrome's docs only name the offscreen document as the consumer; Chromium source and one third-party project indicate the side panel works. **Fallback [D]:** move capture + streaming into an offscreen document; the side panel keeps only the UI.
* **Audio loopback (documented):** tab capture mutes the tab; route it back:
  ```javascript
  const audioCtx = new AudioContext();
  audioCtx.createMediaStreamSource(stream).connect(audioCtx.destination);
  ```
* **Audio streaming:** `AudioWorklet` downsamples to 16 kHz mono int16 PCM, sent every ~250 ms.
* **Frames:** hidden `<video>` → `<canvas>` scaled to 960 px width every 350–500 ms → JPEG quality 0.7.

### 6.2 Vision pipeline
* `buffalo_sc` detection + embedding per frame, cosine similarity vs all embeddings in RAM.
* **Never-guess rule:** accept the top profile only if `score ≥ threshold` (start ~0.45, tune on the test clip) **and** `score − best_other_profile_score ≥ margin` (start ~0.08).
* SELF matches are dropped silently.
* **Anti-flicker:** enter after 2–3 consecutive matching frames; keep for 8–10 s after the person disappears.
* **Backpressure:** process only the latest frame; if inference is busy, drop older frames (count them in `frames_dropped`). The UI must never drift behind the call.

### 6.3 Live audio → fact cards
* Every ~1 s, transcribe the **last ~3 s** of audio (sliding, overlapping windows) with `hotwords` set to the active person's keywords.
* Normalise (lowercase, strip punctuation) and run word-boundary matching (multi-word phrases, `'s`, plurals) against the active person's `trigger_keywords`.
* **No transcript stitching / dedup. [D]** Overlapping windows will hear the same word several times; that only refreshes the same card's 15 s timer (idempotent). Cap 2 fact cards per person; refresh without re-animating.
* Target: card appears 1–3 s after the word is spoken.

### 6.4 Post-call suggestions (STRETCH — go/no-go at hour 10)
* On `end_session` (or disconnect after > 15 s): run **one clean full-pass transcription** of the session PCM held in RAM, then delete the PCM.
* **Speaker attribution is done by the backend, not the LLM:** with one remote person in the MVP, every suggestion is attached to the single recognised non-SELF profile of the session. The LLM never sees or returns UUIDs.
* Prompt `llama3.2:3b` (JSON schema, temperature 0) with the transcript + that person's known facts: *"Extract up to 3 concrete new personal life updates about the speaker not already in the known facts. Return `[{suggested_fact, suggested_keywords}]` or `[]`."*
* Save to `pending_updates`, update `last_spoken`, discard the transcript. If Ollama is unreachable, show a visible error in the dashboard (no silent fake fallback).
* The prompt must note the transcript contains only the remote participant's side.

---

## 7. Dementia-First UX Design Guidelines (Dark Smoked Liquid Glass HUD)
* **Peripheral Spatial Layout (Never Cover the Face):**
  * **Top-Left:** Floating identity pill (`LK` initials badge, `32px` name, relationship + `last_spoken_human`).
  * **Bottom-Left:** Floating contextual fact card (`20px+` body text) with a subtle warm amber indicator dot when triggered. If the fact has a memory photo, it appears as a rounded thumbnail on the card.
  * **Bottom-Right:** Low-contrast `End Call` pill + subtle gear icon for the "Under the Hood" telemetry toggle (also accessible in the Side Panel).
* **Translucent Dark Smoked Apple Liquid Glass Recipe (Pure CSS):**
  * More translucent smoked slate tint (`rgba(15, 18, 24, 0.54)`) layered with `linear-gradient(135deg, rgba(255,255,255,0.16), rgba(255,255,255,0.04))` and `backdrop-filter: blur(28px) saturate(180%)`.
  * Specular rim: `1px solid rgba(255, 255, 255, 0.24)` + `box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.32), 0 20px 50px rgba(0, 0, 0, 0.35)`.
  * High-contrast white typography with subtle `text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45)` so text stays crisp over moving video backgrounds.
* **Zero Tech Clutter:** Never show bounding boxes, confidence scores, or scrolling live transcripts in the default patient view.
* **Gentle Transitions:** Smooth `500ms cubic-bezier(0.22, 1, 0.36, 1)` fade/rise when a person or triggered fact card appears.
* **Judge Telemetry Toggle:** A subtle, low-contrast gear/terminal icon that expands an **"Under the Hood"** panel displaying live `vision_latency_ms`, `asr_latency_ms`, `processing_device: CPU`, frames dropped, active WebSocket status, and the `100% LOCAL — NO CLOUD` badge.
* **Privacy note:** the in-page HUD is visible only to the local user (unless that tab is screen-shared). Keep cards pinned to the corners so they never cover faces in our own captured frames.

---

## 8. Scope & Build Order **[D]**

**Must-have chain, in order:**
1. Face → person card (seed script provides profiles).
2. Spoken keyword → fact card.
3. Minimal enrolment page (name, relationship, face photos, facts + keywords + optional memory photo, SELF flag).
4. *Stretch:* post-call LLM suggestions + approve/dismiss — only if 1–3 work end to end by hour 10.

**Cut:** multi-person cards (1 remote person + SELF), Zoom and Jitsi, Mac/GPU backend support, approve-with-edit, conversation-starter editing UI (seed them).

---

## 9. Schedule (2 people, ~15.5 h) **[D]**

**Roles:** **Person A — backend** (`backend/`, on the RTX 5070 laptop). **Person B — extension + dashboard** (`extension/`, `dashboard/`, any OS). `contracts/` is written together first.

| Hours | Person A (backend) | Person B (extension + dashboard) |
|---|---|---|
| 0–0.5 | Together: ticket #1 — `contracts/` schemas + mock WebSocket server replaying canned `ContextEvent`s | ← same |
| 0.5–1.5 | Python 3.11 venv, install deps, load `buffalo_sc` + `base.en` on CPU, measure latency. **Record the ~60 s test clip** (teammate on camera saying "Max", "Munich", etc.) | Extension skeleton, side panel, click flow + ready handshake, `tabCapture` on a real Meet call, audio loopback, WS to mock server |
| **1.5** | **Checkpoint:** capture works on a real Meet tab (else switch to offscreen document now) *and* models run on CPU at acceptable latency (else adjust models now) | |
| 1.5–6 | Enrolment endpoint + `scripts/seed.py`, vision pipeline, never-guess + anti-flicker, replay test harness | Frame + audio streaming to the real backend, person card UI against the mock server |
| **6** | **Checkpoint:** a face on the Meet call produces a person card end to end | |
| 6–10 | Sliding-window ASR, hotwords, keyword matcher, fact cards in events, `Origin` checks | Enrolment page (`/caregiver`), telemetry panel, calm UX polish |
| **10** | **Checkpoint:** a spoken keyword produces a fact card. **Go/no-go on the post-call LLM step.** | |
| 10–12 | Go: session PCM + post-call pass + Ollama. No-go: hardening, threshold tuning | Go: approve/dismiss UI. No-go: UX polish |
| **12** | **Feature freeze.** Only fixes from here. | |
| 12–15.5 | Bug fixes, pitch numbers (CPU latency) | Optional in-page Meet cards, rehearsal; decide whether a recorded-clip pitch fallback is needed |

### Pitch (3 min)
1. Human story (15 s).
2. Live Google Meet demo: person card, spoken keyword → fact card, "under the hood" toggle showing CPU-only latency (90 s).
3. Caregiver loop: enrolment, plus approval if the stretch was built; otherwise mention it as the next step (20 s).
4. Architecture: the engine is the product; the same models and API on a phone, then glasses; research-licensed models now, licensed models for non-profit distribution (45 s).

---

## 10. Testing
* **Replay test (the `Test` command):** `backend/tests/test_replay.py` pushes the recorded clip's frames and PCM through `/ws/session` and asserts: the enrolled person appears within N frames, SELF never appears, an unknown face never produces a card, and the keyword "max" yields the expected fact card.
* Unit tests for the keyword matcher (word boundaries, multi-word, `'s`, plurals) and the never-guess / anti-flicker state machine.
* The test clip and its seed profile live in `backend/tests/fixtures/` (team-member consent; no third-party faces). No photos (face enrolment or memory photos) are ever committed; `data/` is gitignored.

## 11. Open decisions (revisit, don't assume)
* `buffalo_sc` vs `buffalo_l`, and whether to enable the GPU switch — decide at the hour-1.5 / hour-6 checkpoints from measured accuracy and latency.
* Whether the pitch needs a recorded-clip fallback — decide during hours 12–15.5.
* IMC judging criteria — fill in §1 after the IMC presentation.
