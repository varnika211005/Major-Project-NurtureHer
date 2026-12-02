"""Reproduce the front of AIChatEngine.send_mother_message without a database.

Mirrors app/services/ai_chat_engine.py: reply-language detection, translation of the
message to English, then the deterministic safety gate on both texts.
"""

from __future__ import annotations

from app.services.ai_chat_engine import AIChatEngine
from app.services.knowledge_retriever import get_knowledge_retriever
from app.services.safety import detect_urgent_symptoms
from app.services.translation_service import TranslationService


def make_engine(gemini) -> AIChatEngine:
    engine = AIChatEngine.__new__(AIChatEngine)  # skip __init__: no DB session needed here
    engine.db = None
    engine.gemini = gemini
    engine.translator = TranslationService()
    engine.retriever = get_knowledge_retriever()
    return engine


async def understand(engine: AIChatEngine, text: str) -> tuple[str, str]:
    """Return (reply_language, english_query) exactly as the mother chat flow computes them."""
    language = await engine.detect_reply_language(text, ui_language="en")
    if language == "en":
        return language, text
    translated = await engine.gemini.translate_to_english(text, language)
    return language, translated or text


def production_gate(text: str, english_query: str) -> str | None:
    # Experiments (b) and (e) measured the gate before negation handling; keep them reproducible.
    return detect_urgent_symptoms(text, use_negation=False) or detect_urgent_symptoms(english_query, use_negation=False)
