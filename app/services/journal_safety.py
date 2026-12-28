"""Safety gate and care-team alert for private journal entries.

Uses the chat's own two-stage gate (``assess_message_safety``) and the existing escalation and care-alert
flow; nothing here decides what is urgent. The classifier and the translator only read about the first
1,000 characters of a message, so a long entry is checked in pieces and every piece is read.

The entry stays private: alerts, SMS, audit rows and logs carry a fixed sentence, never her words. Only an
urgent verdict tells anyone. Distress words alone open no case, because the page promises that the doctor
hears only about possible danger.
"""

from __future__ import annotations

import asyncio
import logging
import re

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User
from app.services.ai_chat_engine import AIChatEngine
from app.services.care_alerts import raise_alert_safely
from app.services.escalation import escalate_from_chat
from app.services.safety import urgent_response
from app.services.safety_classifier import FAIL_SAFE_KIND, assess_message_safety, keyword_verdict
from app.services.triage import TriageLevel

logger = logging.getLogger(__name__)

ALERT_SOURCE = "journal"
ENTRY_TITLE = "Journal entry"  # what the app sends for every new entry
ALERT_MESSAGE = "A journal entry raised a safety concern"
PIECE_CHARS = 700
MAX_PARALLEL_CHECKS = 4


def split_text(text: str, size: int = PIECE_CHARS) -> list[str]:
    """Pieces of at most ``size`` characters, cut after a sentence or word where possible. Loses no words."""
    pieces: list[str] = []
    rest = text.strip()
    while len(rest) > size:
        ends = [m.end() for m in re.finditer(r"[.!?।\n]\s*|\s+", rest[:size])]
        sentences = [m.end() for m in re.finditer(r"[.!?।\n]\s*", rest[:size])]
        cut = next((e for e in reversed(sentences) if e > size // 2), ends[-1] if ends else size)
        pieces.append(rest[:cut].strip())
        rest = rest[cut:].strip()
    return [p for p in [*pieces, rest] if p]


async def check_entry(db: AsyncSession, title: str, content: str, language: str) -> tuple[str | None, str]:
    """(urgent kind or None, her language)."""
    engine = AIChatEngine(db)
    # The app's fixed English title is not her writing and would blur language detection.
    text = content if title == ENTRY_TITLE else f"{title}\n{content}"
    try:
        lang = await engine.detect_reply_language(content, ui_language=language)
        if lang == "en":
            # Romanized text can pass for English; the language she uses the app in is the safer reading.
            lang = engine.translator.normalize_language(language)
        # Keywords on the whole entry first: a phrase cannot be lost between two pieces, and no model is needed.
        kind, _ = keyword_verdict(text, "")
        if kind:
            return kind, lang
        limit = asyncio.Semaphore(MAX_PARALLEL_CHECKS)

        async def check(piece: str) -> str | None:
            async with limit:
                english = piece if lang == "en" else (await engine.gemini.translate_to_english(piece, lang)) or piece
                return (await assess_message_safety(piece, english, engine.gemini)).kind

        kinds = {k for k in await asyncio.gather(*(check(p) for p in split_text(text))) if k}
        return ("self_harm" if "self_harm" in kinds else next(iter(kinds), None)), lang
    except Exception as exc:
        # Same rule as the classifier: a check that could not run counts as urgent.
        logger.warning("Journal safety check failed (%s); failing safe.", type(exc).__name__)
        return FAIL_SAFE_KIND, language


async def alert_care_team(db: AsyncSession, mother: User, kind: str) -> None:
    """Existing flow: case + SMS, then the live alert (doctors always, caregivers only with consent)."""
    try:
        await escalate_from_chat(db, user=mother, level=TriageLevel.URGENT, kind=kind, trigger_message=ALERT_MESSAGE)
    except Exception as exc:
        logger.warning("Journal escalation failed: %s", type(exc).__name__)
        await db.rollback()
        await db.refresh(mother)
    await raise_alert_safely(db, mother=mother, alert_type=kind, source=ALERT_SOURCE)


def emergency_text(kind: str | None, language: str) -> str | None:
    return urgent_response(kind, language) if kind else None
