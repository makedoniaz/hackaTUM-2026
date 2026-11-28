# Database Implementation Plan: Local Obsidian-Compatible Cognitive Vault

> Status: **Proposed for review** (before implementation).
> Context: Supersedes the SQLite schema in `contracts/schema.sql` for `backend/`, while keeping full API backward compatibility with `contracts/api_and_ws.md`.

---

## 1. Core Architecture Decisions

1. **Single Source of Truth — Local Vault (No SQLite):**
   - Drop SQLite. Store all persistent knowledge in a local vault directory (`data/vault/`, gitignored) made of human-readable Markdown files, resized photos, and binary embedding sidecars.
   - The backend loads the vault into an in-memory index on startup and refreshes changed files lazily via `mtime` checks (plus an explicit `reload()`).
   - Eliminates DB-vs-Markdown sync drift: editing a note in Obsidian or via the Caregiver API modifies the exact same file.

2. **Knowledge Classification: `persons` & `spaces`:**
   - **Persons (`persons/*.md`):** Compatible with the existing `profiles` contract (`id`, `name`, `relationship`, `is_self`, `last_spoken`, `conversation_starters`, `facts`, `photos`, `"face"` embeddings).
   - **Spaces (`spaces/*.md`):** Context + future-ready visual places (`id`, `name`, `category` / `description`, `facts`, `photos`, `[[wikilinks]]` to persons/other spaces, and an optional `"scene"` embeddings slot).

3. **Typed Vector Sidecars (`.meta/embeddings/`):**
   - Embeddings are stored outside `.md` bodies in `.meta/embeddings/<entity-uuid>.npz` as L2-normalized `float32` matrices keyed by embedding kind:
     - `"face"` — 512-d InsightFace vectors (persons)
     - `"scene"` — optional visual scene vectors (spaces, future camera recognition)
     - `"text"` — optional semantic text vectors (future)
   - Loaded into RAM and queried via `numpy` dot-product (cosine similarity).

4. **Caregiver Photos vs. Live Call Privacy:**
   - **Caregiver-added photos** (enrolment / memory photos for persons and spaces) are stored locally in `assets/photos/<entity-uuid>/<photo-uuid>.jpg` and embedded in `.md` via Obsidian `![[...]]` syntax.
   - All uploaded photos are validated with Pillow, **EXIF metadata is stripped**, and images are **resized** (max dimension `1024px`, JPEG/WebP).
   - **Live call video frames & audio** remain **strictly RAM-only** and are never written to disk (preserving the zero-cloud, no-raw-stream-persistence rule).
   - Note: `alzheimer_s_cognitive_memory_engine_implementation_plan.md` §3.2 ("delete enrolment photos immediately") will be updated to reflect that caregiver-uploaded reference photos are stored locally in the vault while live call frames are never persisted.

5. **Post-Call `pending_updates` Queue:**
   - Stored in `.meta/pending_updates.json` inside the vault.
   - Keeps unapproved/dismissed AI suggestions out of Obsidian's Graph View while keeping all local state inside one portable vault folder.

6. **Responsibility Boundary:**
   - **Database layer (`backend/app/vault/`):** CRUD, atomic writes (`tmp` + `os.replace`), path-traversal protection, photo validation/EXIF-stripping/resizing, `[[wikilink]]` graph extraction, raw top-k cosine similarity search, lazy `mtime` reload.
   - **Vision / ASR / API layers:** Never-guess threshold & margin logic, `SELF` filtering, anti-flicker state machine, keyword matching, and FastAPI HTTP/WebSocket handlers.

---

## 2. Vault Directory Layout

```text
data/vault/
├── persons/
│   ├── Lukas.md
│   ├── Anna.md
│   └── Self.md
├── spaces/
│   ├── Berlin Apartment.md
│   └── Kitchen.md
├── assets/
│   └── photos/
│       └── <entity-uuid>/
│           └── <photo-uuid>.jpg
└── .meta/                            # Dot-folder: hidden from Obsidian Graph View
    ├── embeddings/
    │   └── <entity-uuid>.npz         # Keys: "face", "scene", etc. (float32, L2-normalized)
    └── pending_updates.json          # Array of pending / approved / dismissed records
```

### Filename & Identity Rules
- **Primary Key:** UUID v4 (`id` in YAML frontmatter), used by all REST/WebSocket APIs, `assets/photos/<id>/`, and `.meta/embeddings/<id>.npz`.
- **Obsidian Filename:** Sanitized entity `name` (e.g. `Lukas.md`, `Berlin Apartment.md`). Collisions auto-disambiguate (`Anna (2).md`). Renaming a file in Obsidian does not break `id`-based links; updating `name` via API optionally renames the file safely.
- **Path Safety:** All file paths resolved against the vault root with strict containment checks (`Path.resolve().is_relative_to(vault_root)`) to prevent path traversal.

---

## 3. Markdown File Format

### `persons/Lukas.md`
```markdown
---
id: 3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d
type: person
name: Lukas
relationship: Your Grandson
is_self: false
last_spoken: "2026-11-24T15:30:00Z"
conversation_starters:
  - Ask about his new apartment in Berlin
photos:
  - assets/photos/3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d/a1b2c3d4.jpg
facts:
  - id: a7c9e2d4-1b3f-4a68-b5d0-2e9f7c4a1d85
    display_text: Max is Lukas's Golden Retriever
    trigger_keywords: [max, dog, puppy]
    category: pet
    created_at: "2026-11-24T15:30:00Z"
created_at: "2026-11-20T10:00:00Z"
---

# Lukas

![[assets/photos/3f2b8c1e-5a4d-4e7b-9c21-8d6f0a1b2c3d/a1b2c3d4.jpg]]

## Facts
- **pet:** Max is Lukas's Golden Retriever (`max`, `dog`, `puppy`)

## Notes
Lives in [[Berlin Apartment]]. Visits every Sunday with [[Anna]].
```

### `spaces/Berlin Apartment.md`
```markdown
---
id: 9b4e1d2a-7c3f-4a11-8e92-1f0d3c5a7b8e
type: space
name: Berlin Apartment
category: home
description: Lukas's new third-floor apartment near the park
photos:
  - assets/photos/9b4e1d2a-7c3f-4a11-8e92-1f0d3c5a7b8e/c9d8e7f6.jpg
facts:
  - id: 5e8a2c1f-9d4b-4c7a-a123-7b6e5d4c3f2a
    display_text: Has a sunny balcony overlooking the courtyard
    trigger_keywords: [balcony, courtyard, berlin]
    category: detail
    created_at: "2026-11-24T16:00:00Z"
created_at: "2026-11-24T16:00:00Z"
---

# Berlin Apartment

![[assets/photos/9b4e1d2a-7c3f-4a11-8e92-1f0d3c5a7b8e/c9d8e7f6.jpg]]

## Facts
- **detail:** Has a sunny balcony overlooking the courtyard (`balcony`, `courtyard`, `berlin`)

## Notes
[[Lukas]] moved here in November. [[Max]] loves the park across the street.
```

### Obsidian Edit Preservation
- Structured data lives in **YAML frontmatter**.
- The auto-rendered sections (`# <Name>`, `![[...]]` photo embeds, `## Facts`) are regenerated on programmatic writes.
- Everything under `## Notes` is **preserved verbatim** on API updates so manual notes and `[[wikilinks]]` written in Obsidian are never overwritten.
- **Lazy `mtime` reload:** Before reads/searches, the store checks `(path, mtime_ns)` of `.md` files in `persons/` and `spaces/` and reloads only modified/added/removed files (zero background watcher dependency).

---

## 4. Python Module Design (`backend/app/vault/`)

### Dependencies (`backend/requirements.txt` or `pyproject.toml`)
- `pyyaml` — safe YAML frontmatter parsing/dumping (`yaml.safe_load` / `yaml.safe_dump`)
- `pillow` — image validation, EXIF stripping, aspect-preserving resize
- `numpy` — `float32` L2 normalization & cosine similarity matrix ops
- `pytest` — unit & integration tests

### Module Breakdown
- `backend/app/vault/models.py` — Dataclasses: `Person`, `Space`, `Fact`, `PhotoRef`, `PendingUpdate`, `SearchHit`, `GraphData`.
- `backend/app/vault/markdown.py` — Frontmatter + body parser/serializer, `## Notes` preservation, `[[wikilink]]` extractor, safe filename slugging.
- `backend/app/vault/media.py` — Pillow photo validation, EXIF strip, resize (`max_size=1024`), atomic file write/delete under `assets/photos/<entity_id>/`.
- `backend/app/vault/embeddings.py` — `.npz` read/write per entity, L2 normalization, in-RAM matrix cache, top-k cosine similarity search.
- `backend/app/vault/store.py` — `VaultStore` facade:
  - **Persons (maps 1:1 to `profiles` contract):** `list_persons()`, `get_person(id)`, `create_person(...)`, `update_person(...)`, `delete_person(id)`
  - **Spaces:** `list_spaces()`, `get_space(id)`, `create_space(...)`, `update_space(...)`, `delete_space(id)`
  - **Facts (persons & spaces):** `add_fact(entity_id, display_text, trigger_keywords, category)`, `delete_fact(fact_id)`
  - **Photos:** `add_photo(entity_id, raw_bytes)`, `delete_photo(entity_id, photo_id)`, `get_photo_path(entity_id, photo_id)`
  - **Embeddings:** `add_embeddings(entity_id, kind, vectors)`, `get_embeddings(entity_id, kind)`, `search_embeddings(kind, query_vector, entity_type=None, top_k=5)`
  - **Pending Updates:** `list_pending_updates(status="pending")`, `create_pending_update(...)`, `approve_pending_update(id, overrides=None)`, `dismiss_pending_update(id)`
  - **Graph & Lifecycle:** `get_graph()`, `reload()`, `sync_if_changed()`

---

## 5. Contract Compatibility & Proposed Additions

### Backward Compatible (Zero Breaking Changes for Extension / Existing Contracts)
- `GET /api/profiles`, `POST /api/profiles`, `DELETE /api/profiles/{id}` -> backed by `VaultStore` `persons` (`embedding_count`, `facts`, `conversation_starters`, `is_self`, `last_spoken` unchanged).
- `POST /api/profiles/{id}/facts`, `DELETE /api/facts/{id}` -> backed by `VaultStore` facts.
- `GET /api/pending-updates`, `POST /api/pending-updates/{id}/approve`, `POST /api/pending-updates/{id}/dismiss` -> backed by `.meta/pending_updates.json`.
- `ws://localhost:8000/ws/session` -> completely unchanged.

### Additive Endpoints (for Caregiver Dashboard & Obsidian-like Graph UI)
- `GET /api/spaces`, `POST /api/spaces`, `DELETE /api/spaces/{id}`
- `POST /api/spaces/{id}/facts`
- `POST /api/{persons|spaces}/{id}/photos`, `GET /api/photos/{entity_id}/{photo_id}`, `DELETE /api/photos/{entity_id}/{photo_id}`
- `GET /api/graph` -> returns `{ "nodes": [...], "edges": [...] }` built from `persons/`, `spaces/`, and `[[wikilinks]]`.

---

## 6. Verification Plan

1. **Unit & Integration Tests (`backend/tests/test_vault.py`):**
   - Person & Space CRUD + cascade delete (removes `.md`, `assets/photos/<id>/`, `.meta/embeddings/<id>.npz`, and related `pending_updates`).
   - Atomic writes & path-traversal rejection.
   - Obsidian interoperability: manual edits to `## Notes` and `[[wikilinks]]` survive subsequent API updates; lazy `mtime` reload picks up external `.md` edits automatically.
   - Photo pipeline: rejects invalid bytes, strips EXIF, resizes large images to `<= 1024px`.
   - Embeddings: L2 normalization, multi-kind storage (`face` + `scene`), cosine similarity ranking.
   - Pending updates: `pending -> approved` (promotes to fact) and `pending -> dismissed` (retained in `.meta/pending_updates.json`).
   - Graph parser: extracts `[[wikilinks]]` into nodes & edges.
2. **Seed Script (`scripts/seed_vault.py`):**
   - Populates a demo vault (`Lukas`, `Anna`, `Self`, `Berlin Apartment`, `Kitchen`) with sample facts, `[[wikilinks]]`, and synthetic embeddings so the vault can be opened directly in Obsidian and tested immediately.
