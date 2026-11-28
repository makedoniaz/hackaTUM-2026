"""Post-call fact extraction (T-8): local Ollama turns a call transcript into <=3 pending suggestions.

Privacy: the raw transcript only ever lives in RAM, is sent to localhost Ollama only, is never logged and
is never put into error messages. Extracted facts go to `pending_updates` for caregiver approval; this
module never writes to `facts`.
"""
from __future__ import annotations

import json
import os
import re
import uuid

import httpx

MAX_UPDATES = 3
MAX_KEYWORDS = 5
OLLAMA_URL = os.environ.get("CME_OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("CME_OLLAMA_MODEL", "qwen2.5:3b")
OLLAMA_TIMEOUT_S = float(os.environ.get("CME_OLLAMA_TIMEOUT_S", "60"))

SCHEMA = {
    "type": "object",
    "properties": {
        "updates": {
            "type": "array",
            "maxItems": MAX_UPDATES,
            "items": {
                "type": "object",
                "properties": {
                    "person": {"type": "string"},
                    "fact": {"type": "string"},
                    "keywords": {"type": "array", "items": {"type": "string"}, "maxItems": MAX_KEYWORDS},
                },
                "required": ["person", "fact", "keywords"],
            },
        },
    },
    "required": ["updates"],
}

SYSTEM_PROMPT = (
    "You help a caregiver of a person with memory loss. From the call transcript, extract at most "
    f"{MAX_UPDATES} NEW personal life updates (events, plans, moves, pets, jobs, health news) about the "
    "listed participants. Rules: only facts stated in the transcript, never invent; skip anything already "
    "in the known facts; 'person' must be exactly one of the participant names; 'fact' is one short "
    "sentence; 'keywords' are 2-5 lowercase single words that would be spoken when the fact is relevant. "
    'Return {"updates": []} if there is nothing new.'
)


class ExtractionError(Exception):
    """Ollama unreachable, timed out or answered garbage. The message is safe to show to the caregiver."""


def _norm(text: str) -> str:
    return re.sub(r"\W+", " ", text.lower()).strip()


class OllamaExtractor:
    def __init__(self, base_url: str = OLLAMA_URL, model: str = OLLAMA_MODEL,
                 timeout: float = OLLAMA_TIMEOUT_S, transport: httpx.AsyncBaseTransport | None = None):
        self.base_url, self.model, self.timeout, self.transport = base_url, model, timeout, transport

    async def extract(self, transcript: str, participants: dict[str, dict]) -> list[dict]:
        """participants: profile_id -> {"name": str, "facts": [display_text, ...]}.

        Returns [{"profile_id", "fact", "keywords"}], at most MAX_UPDATES, deduplicated against known facts.
        """
        known = "\n".join(f"- {p['name']}: {t}" for p in participants.values() for t in p["facts"]) or "(none)"
        names = ", ".join(p["name"] for p in participants.values())
        user = f"Participants: {names}\n\nKnown facts:\n{known}\n\nTranscript:\n{transcript}"
        body = {"model": self.model, "stream": False, "format": SCHEMA, "options": {"temperature": 0},
                "messages": [{"role": "system", "content": SYSTEM_PROMPT},
                             {"role": "user", "content": user}]}
        try:
            async with httpx.AsyncClient(base_url=self.base_url, timeout=self.timeout,
                                         transport=self.transport) as client:
                resp = await client.post("/api/chat", json=body)
                resp.raise_for_status()
            raw = json.loads(resp.json()["message"]["content"])["updates"]
        except httpx.TimeoutException:
            raise ExtractionError(f"Ollama timed out after {self.timeout:g}s") from None
        except httpx.HTTPStatusError as e:
            raise ExtractionError(f"Ollama returned HTTP {e.response.status_code} "
                                  f"(is model '{self.model}' pulled?)") from None
        except httpx.HTTPError:
            raise ExtractionError(f"Ollama is not reachable at {self.base_url}") from None
        except (ValueError, KeyError, TypeError):
            raise ExtractionError("Ollama returned an invalid response") from None
        return self._clean(raw, participants)

    @staticmethod
    def _clean(raw, participants: dict[str, dict]) -> list[dict]:
        by_name = {_norm(p["name"]): pid for pid, p in participants.items()}
        seen = {_norm(t) for p in participants.values() for t in p["facts"]}
        out = []
        for item in raw if isinstance(raw, list) else []:
            if not isinstance(item, dict):
                continue
            pid = by_name.get(_norm(str(item.get("person", ""))))
            fact = str(item.get("fact", "")).strip()
            if pid is None or not fact or _norm(fact) in seen:
                continue   # unknown person (hallucination), empty, or already known / repeated
            seen.add(_norm(fact))
            kws = item.get("keywords")
            keywords = list(dict.fromkeys(
                k.strip().lower() for k in (kws if isinstance(kws, list) else [])
                if isinstance(k, str) and k.strip()))[:MAX_KEYWORDS]
            out.append({"profile_id": pid, "fact": fact, "keywords": keywords})
            if len(out) == MAX_UPDATES:
                break
        return out


def load_participants(conn, profile_ids) -> dict[str, dict]:
    """Known facts of the people seen in the call (SELF is never a subject)."""
    out = {}
    for pid in profile_ids:
        row = conn.execute("SELECT name FROM profiles WHERE id = ? AND is_self = 0", (pid,)).fetchone()
        if row is None:
            continue
        facts = [r["display_text"] for r in conn.execute(
            "SELECT display_text FROM facts WHERE profile_id = ?", (pid,))]
        out[pid] = {"name": row["name"], "facts": facts}
    return out


def save_pending(conn, updates: list[dict], session_id: str) -> int:
    """Queue suggestions for caregiver approval. Profiles deleted mid-extraction are skipped."""
    saved = 0
    with conn:
        for u in updates:
            if conn.execute("SELECT 1 FROM profiles WHERE id = ?", (u["profile_id"],)).fetchone() is None:
                continue
            conn.execute(
                "INSERT INTO pending_updates (id, profile_id, suggested_fact, suggested_keywords, session_id)"
                " VALUES (?, ?, ?, ?, ?)",
                (str(uuid.uuid4()), u["profile_id"], u["fact"], json.dumps(u["keywords"]), session_id))
            saved += 1
    return saved


async def run_extraction(app, transcript: str, profile_ids, session_id: str) -> None:
    """Background job. Updates app.state.extraction so the dashboard can show progress or the error."""
    state = app.state.extraction
    state["running"] = state.get("running", 0) + 1
    state.update(status="extracting", error=None)
    try:
        participants = load_participants(app.state.db, profile_ids)
        if participants and transcript.strip():
            updates = await app.state.extractor.extract(transcript, participants)
            save_pending(app.state.db, updates, session_id)
        state["status"] = "error" if state["error"] else "idle"
    except ExtractionError as e:
        state.update(status="error", error=str(e))
    except Exception:   # never leak details (the transcript could be in a traceback locals/message)
        state.update(status="error", error="Fact extraction failed unexpectedly")
    finally:
        transcript = ""   # drop our reference; the session already wiped its copy
        state["running"] -= 1
        if state["running"] == 0 and state["status"] == "extracting":
            state["status"] = "idle"
