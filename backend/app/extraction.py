"""Post-call fact extraction (T-8): local Ollama turns a call transcript into <=3 pending suggestions.

Privacy: the raw transcript only ever lives in RAM, is sent to localhost Ollama only, is never logged and
is never put into error messages. Extracted facts go to `pending_updates` for caregiver approval; this
module never writes to `facts`.
"""
from __future__ import annotations

import json
import logging
import os
import re
import uuid

import httpx

logger = logging.getLogger(__name__)

MAX_UPDATES = 3
MAX_RAW_UPDATES = 6
MAX_KEYWORDS = 5
OLLAMA_URL = os.environ.get("CME_OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("CME_OLLAMA_MODEL", "gemma4")
OLLAMA_TIMEOUT_S = float(os.environ.get("CME_OLLAMA_TIMEOUT_S", "60"))

SCHEMA = {
    "type": "object",
    "properties": {
        "updates": {
            "type": "array",
            "maxItems": MAX_RAW_UPDATES,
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
    "You help a caregiver of a person with memory loss. Scan the BEGINNING, MIDDLE, and END of the call "
    f"transcript and extract ALL distinct NEW personal facts (up to {MAX_RAW_UPDATES}): purchases, sales, "
    "plans, trips, events, pets, jobs, moves, or health updates about the listed participants. "
    "Note: the transcript contains only the remote side of the call, so first-person statements ('I', 'my', "
    "'I'm') belong to the listed participant (if multiple are listed and the speaker is unnamed, attribute "
    "'I'/'my' to the first listed participant). "
    "Do not skip earlier sentences or stop after one fact. Rules: only facts stated in the transcript, "
    "never invent; NEVER repeat or rephrase anything already in Known facts; 'person' must be exactly one "
    "of the participant names; 'fact' MUST be one short third-person sentence starting with the person's "
    "name (e.g. 'Jafar recently bought a new car'); 'keywords' are 2-5 lowercase single words spoken when "
    "the fact is relevant. Return {\"updates\": []} only if there are truly no new facts."
)


class ExtractionError(Exception):
    """Ollama unreachable, timed out or answered garbage. The message is safe to show to the caregiver."""


_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "been", "by", "for", "from", "had", "has", "have",
    "he", "her", "him", "his", "in", "is", "it", "its", "of", "on", "or", "s", "she", "that", "the",
    "their", "them", "they", "this", "to", "was", "were", "with",
})


def _norm(text: str) -> str:
    return re.sub(r"\W+", " ", text.lower()).strip()


def _content_words(text: str, ignore: set[str]) -> set[str]:
    return {w for w in _norm(text).split() if len(w) > 1 and w not in _STOPWORDS and w not in ignore}


def _is_duplicate_fact(fact: str, existing: list[str], person_name: str = "") -> bool:
    """True if `fact` is identical to or a close paraphrase of any string in `existing`."""
    norm_fact = _norm(fact)
    ignore = set(_norm(person_name).split())
    new_words = _content_words(fact, ignore)
    for other in existing:
        if norm_fact == _norm(other):
            return True
        old_words = _content_words(other, ignore)
        if not new_words or not old_words:
            continue
        if new_words <= old_words or old_words <= new_words:
            return True
        overlap = len(new_words & old_words)
        if overlap >= 2 and overlap / min(len(new_words), len(old_words)) >= 0.7:
            return True
    return False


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
        user = (
            f"Participants: {names}\n\nKnown facts:\n{known}\n\nTranscript:\n{transcript}\n\n"
            'Respond ONLY with raw JSON: {"updates": [{"person": "...", "fact": "...", "keywords": ["..."]}]}'
        )
        body = {"model": self.model, "stream": False, "format": SCHEMA, "options": {"temperature": 0},
                "messages": [{"role": "system", "content": SYSTEM_PROMPT},
                             {"role": "user", "content": user}]}
        try:
            async with httpx.AsyncClient(base_url=self.base_url, timeout=self.timeout,
                                         transport=self.transport) as client:
                resp = await client.post("/api/chat", json=body)
                if resp.status_code == 501:  # e.g. gemma4 when structured output is unavailable in Ollama
                    body_no_format = {k: v for k, v in body.items() if k != "format"}
                    resp = await client.post("/api/chat", json=body_no_format)
                resp.raise_for_status()
            content = resp.json()["message"]["content"].strip()
            if content.startswith("```"):
                content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content)
            raw = json.loads(content)["updates"]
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
    def _match_person(raw_name: str, participants: dict[str, dict]) -> str | None:
        """Match model-returned person string to a single participant id (tolerant of suffixes/first names)."""
        norm_person = _norm(raw_name)
        if not norm_person:
            return None
        by_name = {_norm(p["name"]): pid for pid, p in participants.items()}
        if norm_person in by_name:
            return by_name[norm_person]
        person_words = norm_person.split()
        matches = []
        for pid, p in participants.items():
            name_words = _norm(p["name"]).split()
            if not name_words:
                continue
            # e.g. "Lukas (Your Grandson)" contains "Lukas", or "Lukas" is prefix of "Lukas Mueller"
            if (len(person_words) >= len(name_words) and person_words[:len(name_words)] == name_words) or (
                len(person_words) < len(name_words) and name_words[:len(person_words)] == person_words
            ):
                matches.append(pid)
        return matches[0] if len(matches) == 1 else None

    @classmethod
    def _clean(cls, raw, participants: dict[str, dict]) -> list[dict]:
        known_by_pid = {pid: list(p["facts"]) for pid, p in participants.items()}
        out = []
        items = raw if isinstance(raw, list) else []
        for item in items:
            if not isinstance(item, dict):
                continue
            pid = cls._match_person(str(item.get("person", "")), participants)
            fact = str(item.get("fact", "")).strip()
            if pid is None or not fact:
                continue   # unknown person (hallucination) or empty
            if _is_duplicate_fact(fact, known_by_pid[pid], participants[pid]["name"]):
                continue   # already known (exact or paraphrase) or repeated
            known_by_pid[pid].append(fact)
            kws = item.get("keywords")
            keywords = list(dict.fromkeys(
                k.strip().lower() for k in (kws if isinstance(kws, list) else [])
                if isinstance(k, str) and k.strip()))[:MAX_KEYWORDS]
            out.append({"profile_id": pid, "fact": fact, "keywords": keywords})
            if len(out) == MAX_UPDATES:
                break
        if items and len(out) < len(items):
            logger.info("Extraction cleaning kept %d/%d item(s)", len(out), len(items))
        return out


def load_participants(conn, profile_ids) -> dict[str, dict]:
    """Known facts (approved, pending, and starters) of people seen in the call (SELF is skipped)."""
    out = {}
    for pid in profile_ids:
        row = conn.execute(
            "SELECT name, conversation_starters FROM profiles WHERE id = ? AND is_self = 0", (pid,)
        ).fetchone()
        if row is None:
            continue
        facts = [r["display_text"] for r in conn.execute(
            "SELECT display_text FROM facts WHERE profile_id = ?", (pid,))]
        pending = [r["suggested_fact"] for r in conn.execute(
            "SELECT suggested_fact FROM pending_updates WHERE profile_id = ? AND status = 'pending'", (pid,))]
        starters = json.loads(row["conversation_starters"] or "[]")
        out[pid] = {"name": row["name"], "facts": list(dict.fromkeys(facts + pending + starters))}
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
        if not participants:
            logger.info("Skipping extraction: no non-SELF participant profiles found (session=%s)", session_id)
            if state["running"] == 1:
                state.update(status="error", error="No non-SELF participant profiles found")
        elif not transcript.strip():
            logger.info("Skipping extraction: empty transcript (session=%s)", session_id)
            if state["running"] == 1:
                state.update(status="error", error="No speech transcribed during call")
        else:
            updates = await app.state.extractor.extract(transcript, participants)
            saved = save_pending(app.state.db, updates, session_id)
            logger.info("Extraction finished: saved %d pending update(s) (session=%s)", saved, session_id)
            state["status"] = "error" if state["error"] else "idle"
    except ExtractionError as e:
        logger.warning("Extraction failed (session=%s): %s", session_id, e)
        state.update(status="error", error=str(e))
    except Exception as e:   # never leak details (the transcript could be in a traceback locals/message)
        logger.warning("Extraction failed unexpectedly (session=%s): %s", session_id, type(e).__name__)
        state.update(status="error", error="Fact extraction failed unexpectedly")
    finally:
        transcript = ""   # drop our reference; the session already wiped its copy
        state["running"] -= 1
        if state["running"] == 0 and state["status"] == "extracting":
            state["status"] = "idle"
