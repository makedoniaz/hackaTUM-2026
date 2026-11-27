# Shared API & WebSocket Contracts

All timestamps are UTC milliseconds (`timestamp_ms`) or ISO-8601 UTC strings. All IDs are UUID v4 strings.

---

## 1. WebSocket Contract (`ws://localhost:8000/ws/session`)

### 1.1 Client -> Server

1. **`video_frame`** (2–3 FPS, JPEG compressed, max width `960px`, quality `0.7`)
   ```json
   {
     "type": "video_frame",
     "timestamp_ms": 1732740000000,
     "data_b64": "<base64_jpeg_without_data_uri_prefix>"
   }
   ```

2. **`audio_chunk`** (streamed via `AudioWorklet`, 16 kHz mono signed 16-bit little-endian PCM or float32 — **use `int16` LE**)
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

---

### 1.2 Server -> Client

1. **`context_update`** (emitted on state change or periodic telemetry tick)
   - `active_people`: capped at 2–3 entries.
   - `highlighted_facts`: capped at 2 entries per person; `expires_in_ms` counts down from `15000`.
   ```json
   {
     "type": "context_update",
     "active_people": [
       {
         "profile_id": "uuid-1",
         "name": "Lukas",
         "relationship": "Your Grandson",
         "initials": "LK",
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

### 2.1 Health & Static Pages
* `GET /health` -> `200 {"status": "ok"}`
* `GET /caregiver` -> Caregiver Dashboard HTML (`dashboard/`)
* `GET /demo` -> Offline fallback mock call player HTML

### 2.2 Profiles
* `GET /api/profiles` -> `200`
  ```json
  [
    {
      "id": "uuid-1",
      "name": "Lukas",
      "relationship": "Your Grandson",
      "is_self": false,
      "last_spoken": "2026-11-24T15:30:00Z",
      "conversation_starters": ["Ask about his new apartment in Berlin"],
      "embedding_count": 2,
      "facts": [
        {
          "id": "fact-42",
          "profile_id": "uuid-1",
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
* `GET /api/pending-updates` -> `200`
  ```json
  {
    "status": "idle",
    "error": null,
    "updates": [
      {
        "id": "upd-1",
        "profile_id": "uuid-1",
        "profile_name": "Lukas",
        "suggested_fact": "Lukas is moving to Munich next month",
        "suggested_keywords": ["munich", "moving", "apartment"],
        "status": "pending",
        "created_at": "2026-11-27T22:45:00Z"
      }
    ]
  }
  ```
  * `status`: `"idle" | "extracting" | "error"` (surfaces Ollama failures visibly).
* `POST /api/pending-updates/{id}/approve` (`application/json`, optional overrides)
  ```json
  {
    "display_text": "Lukas is moving to Munich next month",
    "trigger_keywords": ["munich", "moving"],
    "category": "location"
  }
  ```
  * Promotes to `facts` and marks update `approved`. Response: `200` created fact object.
* `POST /api/pending-updates/{id}/dismiss` -> `204 No Content` (marks `dismissed` or deletes).
