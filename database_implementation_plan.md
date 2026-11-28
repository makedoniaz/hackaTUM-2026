# Database Implementation Plan: SQLite Memory Store + RAM Embedding Index

> Status: **Proposed for review** (before implementation). Revised 2026-11-28.
> Replaces the earlier "Markdown vault as source of truth" proposal (see §9 for why).
> Builds on `contracts/schema.sql`. Every schema/API change listed here is a **proposal**. It needs its own `contracts` ticket before code depends on it (AGENTS.md).

---

## 1. Core Decisions

1. **SQLite is the single source of truth.** Profiles, facts, photo metadata and pending updates live in one SQLite file (`data/memory.db`, gitignored). We get transactions, `ON DELETE CASCADE` and safe concurrent writes (live session + caregiver API) without writing them ourselves.
2. **Embeddings are persisted in SQLite and cached in RAM.** On startup the backend loads every face embedding into one numpy matrix. The live vision loop only touches that matrix and never queries the DB per frame (§4).
3. **Caregiver memory photos are stored on-device.** Photos that the caregiver attaches to a fact or a profile (e.g. "Max the dog") are part of the product: a spoken keyword shows the fact card *with its photo*. They are files in `data/photos/` with metadata in SQLite (§3).
4. **Face enrolment photos are still discarded.** Photos uploaded only to enrol a face become 512-d embeddings and are deleted right after extraction. The engine keeps no face-reference images.
5. **Nothing from the call is persisted.** Live video frames, audio and transcripts stay RAM-only and are discarded (unchanged from the main plan §3).
6. **Markdown is a generated view, not storage.** The backend renders Markdown from the DB when needed: as LLM context, and as an optional one-way export for an Obsidian-style demo (§6). Markdown is never read back.
7. **"Second brain" visuals are a dashboard concern.** Fact cards, "learned after the call" cards and the graph view are built by the dashboard from JSON API responses (§7).

---

## 2. Proposed Schema Changes (delta to `contracts/schema.sql`)

### 2.1 New table `photos`
```sql
CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,                  -- UUID v4; file is data/photos/<id>.jpg
    profile_id TEXT NOT NULL,
    caption TEXT,                         -- optional, e.g. "Max at the lake"
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_photos_profile_id ON photos(profile_id);
```
The file name comes from the UUID, never from user input. That removes path-traversal risk by construction.

### 2.2 `facts`: new columns
```sql
photo_id   TEXT REFERENCES photos(id) ON DELETE SET NULL,  -- photo shown on the fact card
source     TEXT NOT NULL DEFAULT 'caregiver'
           CHECK (source IN ('caregiver', 'post_call')),    -- 'post_call' = approved AI suggestion
session_id TEXT                                             -- UUID of the call it was learned in (nullable)
```
This allows "learned in the call on Nov 24" cards: `source = 'post_call'` + `created_at` / `session_id`.

### 2.3 `pending_updates`: new columns
```sql
session_id  TEXT,          -- groups suggestions by call for the post-call review cards
resolved_at TEXT           -- set when approved / dismissed
```
Approving a pending update inserts a `facts` row with `source = 'post_call'` and the same `session_id`, all in one transaction.

### 2.4 Stretch: table `links` (graph edges between profiles)
```sql
CREATE TABLE IF NOT EXISTS links (
    id TEXT PRIMARY KEY,
    from_profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    to_profile_id   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    label TEXT NOT NULL,                  -- e.g. "son of", "married to"
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
```
Only add this if the graph view needs person↔person edges. Profile→fact edges already exist through `facts.profile_id`.

### 2.5 Open: embedding encoding
`contracts/schema.sql` stores `profiles.embeddings` as JSON text, while the main plan §5.1 says BLOB. **Proposal:** BLOB of little-endian `float32`, shape `(n, 512)`, L2-normalised (`np.asarray(v, '<f4').tobytes()`, about 2 KB per vector vs ~10 KB as JSON). Both work, because embeddings are read once at startup. Decide in the contracts ticket.

---

## 3. Photo Pipeline (`backend/app/db/photos.py`)

1. **Upload:** `POST /api/profiles/{id}/photos` (multipart: image + optional caption).
2. **Validate:** open with Pillow, `verify()`, reject non-images and files > 10 MB.
3. **Sanitise:** apply EXIF orientation, then **drop all metadata** (EXIF/GPS) by re-encoding the pixels only.
4. **Resize:** longest side ≤ 1024 px, re-encode as JPEG quality 85.
5. **Store:** write to `data/photos/<uuid>.jpg.tmp`, then `os.replace` to `data/photos/<uuid>.jpg`. Insert the `photos` row afterwards. If the insert fails, delete the file.
6. **Delete:** deleting a photo or its profile removes the files. SQLite cascades the rows; the repository deletes the matching files after the commit. A startup sweep removes orphan files that have no row.
7. **Serve:** `GET /api/photos/{id}` streams the file. It uses the same `Origin` allow-list as the rest of the API and is bound to `127.0.0.1`.

Face-enrolment photos (`POST /api/profiles`) never reach this pipeline. They are decoded in memory, embedded, and dropped.

`data/` must be in `.gitignore`. Photos and the DB are personal data and are never committed.

---

## 4. RAM Embedding Index (`backend/app/db/embedding_index.py`)

The live loop: **frame → detect face → compute embedding (slow, ~tens of ms) → compare with known embeddings (fast)**. The comparison is a single matrix-vector product, so it needs the known embeddings already in memory.

```python
@dataclass(frozen=True)
class EmbeddingIndex:
    matrix: np.ndarray        # (N, 512) float32, L2-normalised
    profile_ids: list[str]    # length N, row -> profile id (a profile has 1-3 rows)
    is_self: np.ndarray       # (N,) bool

    def scores(self, query: np.ndarray) -> np.ndarray:
        return self.matrix @ query        # cosine similarity, query is normalised
```

- **Size:** 20 profiles × 3 vectors × 512 × 4 B ≈ 120 KB. Brute force is fine; no FAISS or vector DB.
- **Build:** at startup, from the `profiles` table.
- **Refresh:** after every enrol or delete, rebuild the whole index from the DB (it's tiny) and **swap the reference atomically** (`self._index = new_index`). The vision thread reads the current reference once per frame and never sees a half-updated matrix.
- **Scope of this module:** only top-k raw scores per profile. Threshold, margin, SELF filtering and anti-flicker stay in the vision layer (main plan §6.2).
- **Facts cache (same pattern):** keyword → fact lookup for the active person is cached in RAM and rebuilt when facts change, so the ASR loop doesn't query SQLite every second either.

---

## 5. Repository Layer (`backend/app/db/`)

| Module | Responsibility |
|---|---|
| `connection.py` | Opens SQLite with `PRAGMA foreign_keys=ON`, `journal_mode=WAL`, `busy_timeout`. Applies `contracts/schema.sql` on startup. One short-lived connection per request / per write. |
| `repo.py` | CRUD for profiles, facts, photos, pending updates. Approve = insert fact + mark update, in one transaction. Updates `last_spoken` at session end. |
| `photos.py` | Photo pipeline from §3. |
| `embedding_index.py` | RAM index from §4. |
| `markdown_view.py` | Renders Markdown from the DB (§6). |
| `graph.py` | Builds `{nodes, edges}` for the dashboard (§7). |

Dependencies: `numpy` (already planned), **`pillow` (new, needs a ticket)**. No `pyyaml`.

---

## 6. Markdown as a Generated View (`backend/app/db/markdown_view.py`)

- **`render_profile_markdown(profile_id) -> str`**: name, relationship, last spoken, conversation starters, facts (with keywords). Used as **LLM context** in the post-call pass (main plan §6.4) instead of hand-built strings.
- **The LLM never writes Markdown or the DB directly.** It returns structured JSON suggestions → `pending_updates` → caregiver approves. Caregiver-in-the-loop (main plan §3.5) stays enforced in code.
- **Optional demo export: `scripts/export_vault.py`** writes `data/vault_export/<Name>.md` with `[[wikilinks]]` (profile ↔ profile via `links`, photos via `![[...]]`) so the team can open it in Obsidian and show a graph. One-way and regenerated from scratch each run. Never read back.

---

## 7. API Additions (proposed, need contracts ticket)

Existing endpoints in `contracts/api_and_ws.md` stay backward compatible.

- **Photos:** `POST /api/profiles/{id}/photos`, `GET /api/photos/{id}`, `DELETE /api/photos/{id}`.
- **Facts:** `POST /api/profiles/{id}/facts` accepts optional `photo_id`. `GET /api/profiles` returns `photo_id`, `source`, `session_id` per fact and a `photos` list per profile.
- **Post-call cards:** `GET /api/pending-updates?session_id=...` and `GET /api/facts?source=post_call&since=...` (the "new after the call" cards).
- **Graph (stretch):** `GET /api/graph` → `{ "nodes": [{id, type: "profile"|"fact", label}], "edges": [{from, to, label}] }`.
- **LLM/debug (optional):** `GET /api/profiles/{id}/markdown` returns the rendered Markdown view.
- **WebSocket:** `highlighted_facts[]` gains nullable **`photo_url`** (e.g. `"/api/photos/<id>"`). The HUD fact card shows the photo when present. The identity pill keeps the initials badge.

---

## 8. Verification Plan (`backend/tests/test_db.py`)

1. Profile CRUD; deleting a profile cascades facts, photos (rows **and** files) and pending updates.
2. Photo pipeline: rejects non-images, strips EXIF/GPS, resizes to ≤ 1024 px, leaves no file behind when the DB insert fails, startup sweep removes orphans.
3. Face enrolment: uploaded face photos are not written anywhere on disk.
4. Embedding index: normalisation, row→profile mapping, rebuild after enrol/delete, atomic swap (a reader holding the old index keeps working).
5. Pending updates: approve creates a `post_call` fact with the same `session_id` in one transaction; dismiss keeps the row with `resolved_at`.
6. Markdown view renders the expected sections for a seeded profile; graph builder returns the expected nodes/edges.
7. Seed: `scripts/seed.py` (main plan §5.3) also creates one memory photo + fact (e.g. Max) from a team-owned or synthetic image, so the photo card can be demoed and replay-tested.

---

## 9. Why Not Markdown Files as the Source of Truth

We considered a Markdown vault (one `.md` per person + `.npz` embedding sidecars + `pending_updates.json`) and rejected it for the hackathon:

- **The visual benefits don't need it.** Cards, the graph and LLM-readable text are all produced from the DB (§6, §7). Obsidian is only a visualisation concept; the user never edits files.
- **It moves sync drift instead of removing it.** `.md` + `.npz` + JSON per entity are three files without a shared transaction. SQLite gives atomic multi-row writes and cascades.
- **Concurrency.** The live session (`last_spoken`), the caregiver API and the post-call pass write concurrently. Atomic file replace prevents torn files but not lost updates.
- **Cost.** Frontmatter parsing, preserving hand edits, filename collisions/renames, `mtime` reload and path checks are plumbing that competes with the vision/ASR demo for ~15 h of team time.
- **Safety.** A malformed YAML edit (or an LLM writing files) could silently drop a profile or bypass caregiver approval.

Kept from that proposal: on-device memory photos with EXIF stripping/resizing, post-call cards, the graph endpoint, Markdown for LLM context, and an Obsidian export for the demo.

---

## 10. Open Decisions

- Embedding encoding: BLOB vs JSON (§2.5).
- Whether `links` (§2.4) and the graph view are built at all, or stay pitch material.
- **Places** ("Berlin apartment", "kitchen") as their own entity type: future. If needed, add a `kind` column to `profiles` (`person` | `place`), with face recognition restricted to `person`.
