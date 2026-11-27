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
   - `last_spoken_human` is `null` when the profile's `last_spoken` is null (HUD omits the line).
   - `highlighted_facts`: capped at 2 entries per person; `expires_in_ms` counts down from `15000`.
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
         "highlighted_facts": [
           {
             "fact_id": "a7c9e2d4-1b3f-4a68-b5d0-2e9f7c4a1d85",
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
      "last_spoken": "2026-11-24T15:30:00Z",
      "conversation_starters": ["Ask about his new apartment in Berlin"],
      "embedding_count": 2,
      "facts": [
        {
          "id": "a7c9e2d4-1b3f-4a68-b5d0-2e9f7c4a1d85",
          "profile_id": "3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d",
          "trigger_keywords": ["max", "dog", "puppy"],
          "display_text": "Max is Lukas's Golden Retriever",
          "category": "pet"
        }
      ]
    }
  ]
  ```
* `POST /api/profiles` (`multipart/form-data`)
  * Fields: `name` (str), `relationship` (str), `is_self` (bool, default `false`), `conversation_starters` (JSON array string, optional), `photos` (1–3 image files).
  * Behavior: extracts 512-d embeddings, discards raw images immediately. Returns `400`/`422` if no face is detected in any uploaded photo.
  * Response: `201` created profile object (without raw embeddings).
* `DELETE /api/profiles/{id}` -> `204 No Content` (cascades to `facts` and `pending_updates`).

### 2.3 Facts
* `POST /api/profiles/{id}/facts` (`application/json`)
  ```json
  {
    "display_text": "Max is Lukas's Golden Retriever",
    "trigger_keywords": ["max", "dog", "puppy"],
    "category": "pet"
  }
  ```
  * Response: `201` created fact object.
* `DELETE /api/facts/{id}` -> `204 No Content`.

### 2.4 Pending Updates (Post-Call Caregiver Queue)
* `GET /api/pending-updates` -> `200`. Returns **only** updates with `status="pending"`; approved/dismissed rows are never returned.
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
  * Promotes to `facts` and marks the update `approved` (row kept). Response: `200` created fact object. `404` if the id is unknown or not `pending`.
* `POST /api/pending-updates/{id}/dismiss` -> `204 No Content`. Marks the update `dismissed` (row kept, never deleted). `404` if the id is unknown or not `pending`.
