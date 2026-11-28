# Shared API & WebSocket Contracts

All timestamps are UTC milliseconds (`timestamp_ms`) or ISO-8601 UTC strings. All IDs are UUID v4 strings.

---

## 1. WebSocket Contract (`ws://localhost:8000/ws/session`)

### 1.1 Client -> Server

1. **`video_frame`** (2–3 FPS, JPEG compressed, max width `960px`, quality `0.7`; `data_b64` max 1,500,000 chars)
   ```json
   {
     "type": "video_frame",
     "timestamp_ms": 1732740000000,
     "data_b64": "<base64_jpeg_without_data_uri_prefix>"
   }
   ```

2. **`audio_chunk`** (`data_b64` max 350,000 chars ≈ 8 s of audio; streamed via `AudioWorklet`, 16 kHz mono signed 16-bit little-endian PCM; float32 is NOT supported)
   - Sample rate: `16000` Hz, channels: `1` (mono), format: `int16` little-endian (`Int16Array` bytes base64-encoded).
   ```json
   {
     "type": "audio_chunk",
     "timestamp_ms": 1732740002500,
     "sample_rate": 16000,
     "data_b64": "<base64_pcm_s16le>"
   }
   ```

3. **`end_session`** (sent when user clicks `End Call`)
   ```json
   {
     "type": "end_session"
   }
   ```

Machine-readable JSON Schema for all WebSocket messages: [`ws_messages.schema.json`](./ws_messages.schema.json). Invalid or oversize messages get a non-fatal `error` (`invalid_payload`) and are dropped; the connection stays open.

---

### 1.2 Server -> Client

1. **`context_update`** (emitted on state change or periodic telemetry tick)
   - `active_people`: capped at 2–3 entries.
   - `mentioned_people`: optional, capped at 2 entries; populated when a non-SELF enrolled person not currently on camera is mentioned by name in speech (`photo_urls` has up to 6 memory/profile photos, `expires_in_ms` counts down from `7000`).
   - `notifications`: optional, capped at 5 entries; date notifications (holiday notifications fire at session start; birthday notifications fire when that person appears on screen). Each item has `{ "id", "kind": "birthday" | "holiday", "title", "message", "expires_in_ms" }` (`expires_in_ms` counts down from `10000`). HUD displays them in the top-left corner and hides them after 10 seconds.
   - `face_box`: optional, nullable `{ "x", "y", "w", "h" }` normalized `0.0–1.0` relative to the captured video frame; HUD anchors the person card beside the face when present.
   - `last_spoken_human` is `null` when the profile's `last_spoken` is null (HUD omits the line).
   - `highlighted_facts`: capped at 2 entries per person; `expires_in_ms` counts down from `15000`. `photo_url` is optional and nullable (`null`/absent = no photo); when set, the HUD fact card shows that image.
   ```json
   {
     "type": "context_update",
     "active_people": [
       {
         "profile_id": "3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d",
         "name": "Lukas",
         "relationship": "Your Grandson",
         "initials": "LK",
         "last_spoken_human": "3 days ago",
         "conversation_starters": ["Ask about his new apartment in Berlin"],
         "face_box": { "x": 0.38, "y": 0.22, "w": 0.24, "h": 0.34 },
         "highlighted_facts": [
           {
             "fact_id": "a7c9e2d4-1b3f-4a68-b5d0-2e9f7c4a1d85",
             "display_text": "Max is Lukas's Golden Retriever",
             "triggered_by": "max",
             "photo_url": "/api/photos/5d1e0c7a-8b3f-4c92-a6e4-7f2b9d0c1a34",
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

2. **`session_ended`** (acknowledges `end_session`; post-call extraction runs asynchronously)
   ```json
   {
     "type": "session_ended",
     "extraction_queued": true
   }
   ```

3. **`error`** (non-fatal or connection-level error)
   ```json
   {
     "type": "error",
     "code": "invalid_payload",
     "message": "Human-readable error description"
   }
   ```

---

### 1.3 Speech test (`ws://localhost:8000/ws/asr-test`, T-31)

Backend of the caregiver dashboard's **Speech test** view (`#/asr-test`). Runs the same streaming ASR + keyword code as `/ws/session`, matching against the keywords of **all** enrolled facts (also sent as ASR hotwords). Test audio and transcripts stay in RAM only: nothing is written to disk or the DB and nothing is logged; disconnecting discards everything. Never used by the extension.

**Client -> Server**
1. `audio_chunk`: identical to §1.1 (16 kHz mono int16, same limits/validation). The dashboard sends 250 ms chunks.
2. `{"type": "set_model", "model": "small.en"}`: switch this connection to another model from `available_models` (loaded on demand, first use may download it; the live call keeps using the default). The transcript restarts.
3. `{"type": "reset"}`: clear the transcript. Answered with `asr_status`.

**Server -> Client**
1. `asr_status`: on connect (first with `loading: true` while the default model loads), around `set_model`, and after `reset`.
   ```json
   {
     "type": "asr_status",
     "model": "parakeet-tdt-0.6b-v2",
     "device": "cpu",
     "loading": false,
     "available_models": ["parakeet-tdt-0.6b-v2", "large-v3-turbo", "distil-large-v3", "small.en", "base.en"],
     "keywords": ["dog", "max", "munich"],
     "error": null
   }
   ```
   `device`: `"cpu" | "cuda" | "unloaded"`. `available_models[0]` is the server default (`CME_ASR_MODEL`). `error` is a human-readable string when a model failed to load (the previous model stays active), else `null`.
2. `asr_result`: after every ASR step (about once per second while speech is heard; nothing is sent for silence).
   ```json
   {
     "type": "asr_result",
     "text": "did you walk max today",
     "final": false,
     "transcript": "hi it's me did you walk max today",
     "committed": "hi it's me",
     "partial": "did you walk max today",
     "latency_ms": 310,
     "audio_ms": 2400,
     "model": "parakeet-tdt-0.6b-v2",
     "device": "cpu",
     "keyword_hits": [
       {"keyword": "max", "fact_id": "a7c9e2d4-...", "display_text": "Max is Lukas's Golden Retriever",
        "profile_id": "3f2b8c1e-...", "profile_name": "Lukas"}
     ]
   }
   ```
   `text` is the hypothesis for the current utterance (`final: false` = still being spoken and may change; `final: true` = appended to `committed`). `transcript` = `committed` + `partial`. `latency_ms` is pure ASR time for this step, or `null` when a final reused the last partial unchanged. `audio_ms` is the length of the audio that was transcribed. `keyword_hits` are the facts whose keywords occur in `text`.
3. `error`: as in §1.2 (`invalid_payload` for bad messages or unknown models; `asr_failed` when the model threw). Non-fatal.

---

## 2. REST API (`http://localhost:8000`)

**Error shape (all REST endpoints):** non-2xx responses return `{"detail": "Human-readable message"}` (FastAPI default). Codes: `400`/`422` invalid input (e.g. no face detected), `404` unknown id.

### 2.1 Health & Static Pages
* `GET /health` -> `200 {"status": "ok"}`
* `GET /caregiver` -> Caregiver Dashboard HTML (`dashboard/`)
* `GET /demo` -> Offline fallback mock call player HTML

### 2.2 Profiles
* `GET /api/profiles` -> `200`
  ```json
  [
    {
      "id": "3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d",
      "name": "Lukas",
      "relationship": "Your Grandson",
      "is_self": false,
      "birthday": "11-29",
      "last_spoken": "2026-11-24T15:30:00Z",
      "conversation_starters": ["Ask about his new apartment in Berlin"],
      "embedding_count": 2,
      "photos": [
        {
          "id": "5d1e0c7a-8b3f-4c92-a6e4-7f2b9d0c1a34",
          "caption": "Max at the lake",
          "url": "/api/photos/5d1e0c7a-8b3f-4c92-a6e4-7f2b9d0c1a34"
        }
      ],
      "facts": [
        {
          "id": "a7c9e2d4-1b3f-4a68-b5d0-2e9f7c4a1d85",
          "profile_id": "3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d",
          "trigger_keywords": ["max", "dog", "puppy"],
          "display_text": "Max is Lukas's Golden Retriever",
          "category": "pet",
          "photo_id": "5d1e0c7a-8b3f-4c92-a6e4-7f2b9d0c1a34",
          "source": "caregiver",
          "session_id": null,
          "created_at": "2026-11-20T10:00:00Z"
        }
      ]
    }
  ]
  ```
  Fact `photo_id` and `session_id` are nullable; `source` is `"caregiver" | "post_call"`.
* `POST /api/profiles` (`multipart/form-data`)
  * Fields: `name` (str), `relationship` (str), `is_self` (bool, default `false`), `birthday` (`YYYY-MM-DD` or `MM-DD`, optional), `conversation_starters` (JSON array string, optional), `photos` (1–3 image files).
  * Behavior: extracts 512-d embeddings, discards raw images immediately. Returns `400`/`422` if no face is detected in any uploaded photo.
  * Response: `201` created profile object (without raw embeddings).
* `PATCH /api/profiles/{id}` (`application/json`): `{ "birthday": "YYYY-MM-DD" | "MM-DD" | null }` -> `200` updated profile object (`404` unknown id, `422` invalid date).
* `DELETE /api/profiles/{id}` -> `204 No Content` (cascades to `facts`, `photos` (rows and files), `links` and `pending_updates`).
* `GET /api/calendar` -> `200` `{ "today": "YYYY-MM-DD", "holidays": [...], "birthdays": [...], "today_notifications": [...] }`.

### 2.2a Memory Photos
Caregiver memory photos are stored on-device as `data/photos/<id>.jpg` (EXIF stripped, longest side <= 1024 px). Face-enrolment photos from `POST /api/profiles` are never stored.
* `POST /api/profiles/{id}/photos` (`multipart/form-data`): `photo` (image file, max 10 MB), `caption` (str, optional). `201` -> `{"id", "caption", "url", "width", "height"}`. `400`/`422` if not a valid image or too large; `404` unknown profile.
* `GET /api/photos/{id}` -> `200 image/jpeg`. `404` if unknown.
* `DELETE /api/photos/{id}` -> `204 No Content` (facts referencing it get `photo_id = null`).

### 2.3 Facts
* `POST /api/profiles/{id}/facts` (`application/json`)
  ```json
  {
    "display_text": "Max is Lukas's Golden Retriever",
    "trigger_keywords": ["max", "dog", "puppy"],
    "category": "pet",
    "photo_id": "5d1e0c7a-8b3f-4c92-a6e4-7f2b9d0c1a34"
  }
  ```
  * `photo_id` is optional (must belong to the same profile, else `422`).
  * Response: `201` created fact object (fields as in `GET /api/profiles`).
* `GET /api/facts?source=post_call&since=2026-11-24T00:00:00Z` -> `200` array of fact objects, each with an extra `profile_name`. Both query params are optional; `since` filters on `created_at >=`. Powers the "learned after the call" cards.
* `DELETE /api/facts/{id}` -> `204 No Content`.

### 2.4 Pending Updates (Post-Call Caregiver Queue)
* `GET /api/pending-updates[?session_id=<uuid>]` -> `200`. Optional `session_id` filters to one call. Returns **only** updates with `status="pending"`; approved/dismissed rows are never returned.
  ```json
  {
    "status": "idle",
    "error": null,
    "updates": [
      {
        "id": "c41d7e90-6b2a-4f13-8a5e-9d0b3c7f2e16",
        "profile_id": "3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d",
        "profile_name": "Lukas",
        "suggested_fact": "Lukas is moving to Munich next month",
        "suggested_keywords": ["munich", "moving", "apartment"],
        "status": "pending",
        "session_id": "e2a4b6c8-1d3f-4a5b-8c7d-9e0f1a2b3c4d",
        "created_at": "2026-11-27T22:45:00Z"
      }
    ]
  }
  ```
  * `status`: `"idle" | "extracting" | "error"` (surfaces Ollama failures visibly). This is **in-memory server state only** (not in SQLite); it resets to `idle` on restart. `error` is a human-readable string or `null`.
* `POST /api/pending-updates/{id}/approve` (`application/json`, optional overrides)
  ```json
  {
    "display_text": "Lukas is moving to Munich next month",
    "trigger_keywords": ["munich", "moving"],
    "category": "location"
  }
  ```
  * Promotes to `facts` (`source="post_call"`, same `session_id`) and marks the update `approved` with `resolved_at` set (row kept), in one transaction. Response: `200` created fact object. `404` if the id is unknown or not `pending`.
* `POST /api/pending-updates/{id}/dismiss` -> `204 No Content`. Marks the update `dismissed` and sets `resolved_at` (row kept, never deleted). `404` if the id is unknown or not `pending`.

### 2.5 Graph & Markdown View (additive, optional)
* `GET /api/graph` -> `200`
  ```json
  {
    "nodes": [
      {"id": "3f2b8c1e-...", "type": "profile", "label": "Lukas"},
      {"id": "a7c9e2d4-...", "type": "fact", "label": "Max is Lukas's Golden Retriever"}
    ],
    "edges": [
      {"from": "3f2b8c1e-...", "to": "a7c9e2d4-...", "label": "fact"},
      {"from": "3f2b8c1e-...", "to": "9b8a7c6d-...", "label": "son of"}
    ]
  }
  ```
  `type` is `"profile" | "fact"`. Profile->fact edges come from `facts.profile_id`; profile<->profile edges from `links`.
* `GET /api/profiles/{id}/markdown` -> `200 text/markdown`. Generated read-only view (name, relationship, last spoken, starters, facts) for LLM context / demo export. Never read back. `404` unknown id.
