"""Unified 3-role AI Chat Engine (Mother, Caregiver, Doctor) with sessions & 6-language detection.

Features:
- Session-isolated conversations (ChatSession) so opening the chatbot starts a fresh
  chat while previous sessions remain browsable and resumable in History.
- Automatic per-message language detection across English, Kannada, Hindi, Tamil,
  Telugu, and Malayalam (script + Romanized transliteration + voice audio STT).
- Pure-NumPy medical corpus retrieval (zero PyTorch/C-extension dependencies).
- Role-based clinical & privacy boundaries:
  * Mother: medical, general health/wellness (e.g. fatigue, nutrition, sleep, cycle,
    PCOS, PPD), personal logs, urgent safety/crisis triage + escalation.
  * Caregiver: general medical/maternal/newborn guidance + questions about connected
    mother strictly gated on approved CareCircle connection & permission flags.
  * Doctor: clinical OB/GYN, maternal & gynecology guidance + patient status queries
    strictly scoped to active DoctorPatient or approved CareCircleAccess links.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import delete, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import UserRole
from app.models.alert import HighRiskCase
from app.models.carecircle import CareCircleAccess
from app.models.caregiver_chat import CaregiverChatMessage
from app.models.chat import ChatMessage, ChatSession
from app.models.doctor import DoctorNote, DoctorPatient
from app.models.doctor_chat import DoctorChatMessage
from app.models.enums import CaseStatus
from app.models.pcos import PCOSPrediction
from app.models.ppd import PPDAssessment
from app.models.user import MotherProfile, User
from app.models.wellness import Cycle, Mood, Symptom
from app.services.care_alerts import raise_alert_safely
from app.services.escalation import escalate_from_chat
from app.services.gemini_service import GeminiService
from app.services.knowledge_retriever import RetrievedChunk, get_knowledge_retriever
from app.services.safety import urgent_response
from app.services.safety_classifier import assess_message_safety
from app.services.translation_service import TranslationService
from app.services.triage import TriageLevel, triage_message

logger = logging.getLogger(__name__)

LANGUAGE_NAMES: dict[str, str] = {
    "en": "English",
    "kn": "Kannada (ಕನ್ನಡ)",
    "hi": "Hindi (हिन्दी)",
    "ta": "Tamil (தமிழ்)",
    "te": "Telugu (తెలుగు)",
    "ml": "Malayalam (മലയാളം)",
}

CLINICAL_DISCLAIMER = (
    "Educational and supportive guidance only; not a substitute for an in-person clinical evaluation."
)

NON_MEDICAL_KEYWORDS = (
    "cricket score", "ipl match", "world cup", "movie review", "box office",
    "bitcoin price", "stock market", "crypto", "python code", "javascript code",
    "html css", "write code", "solve integral", "algebra homework",
    "video game", "netflix", "celebrity gossip", "football match",
)

HEALTH_ALLOW_HINTS = (
    "tired", "fatigue", "sleep", "pain", "ache", "headache", "fever", "bleed",
    "period", "cycle", "pcos", "ppd", "pppd", "depress", "anxious", "anxiety",
    "sad", "stress", "mood", "baby", "milk", "breastfeed", "feed", "pregnan",
    "postpartum", "maternal", "mother", "delivery", "cesarean", "c-section",
    "diet", "food", "eat", "water", "iron", "vitamin", "medicine", "tablet",
    "health", "doctor", "hospital", "clinic", "symptom", "nausea", "vomit",
    "dizzy", "swelling", "bp", "pressure", "sugar", "thyroid", "weight",
    "hair", "acne", "cramp", "back", "wound", "stitches", "care", "well",
    "how is", "she doing", "patient", "risk", "score", "epds", "hi", "hello",
    "hey", "namaste", "thank", "help", "support",
)

MOTHER_QUERY_CUES = (
    "mother", "mom", "mum", "wife", "daughter", "sister", "patient", "her ",
    "she ", "she's", "is she", "how is she", "her mood", "her risk",
    "her score", "her health", "her symptom", "her ppd", "her pcos",
    "linked mother", "connected mother",
)


class ChatSourceItem(BaseModel):
    id: str
    title: str
    kind: str = "medical_corpus"
    page: str | None = None
    section: str | None = None
    publisher: str | None = None
    publication_date: str | None = None
    source: str | None = None


class ChatSessionSummary(BaseModel):
    id: UUID
    role: str
    title: str
    patient_id: UUID | None = None
    created_at: datetime
    last_message_at: datetime | None = None
    message_count: int = 0
    preview: str = ""


class UnifiedChatReply(BaseModel):
    id: UUID
    session_id: UUID
    message: str
    response: str
    language: str
    sources: list[ChatSourceItem] = Field(default_factory=list)
    created_at: datetime
    # Caregiver-specific metadata
    clinical_disclaimer: str = CLINICAL_DISCLAIMER
    has_maternal_data: bool = False
    maternal_consent_status: str = "Not linked"
    # Doctor-specific metadata
    patient_id: UUID | None = None
    patient_name: str | None = None
    patient_scope_applied: bool = False


def _make_session_title(message: str) -> str:
    cleaned = " ".join(message.strip().split())
    if not cleaned:
        return "New Chat"
    return cleaned[:58] + ("..." if len(cleaned) > 58 else "")


def _is_clearly_non_medical(english_text: str | None) -> bool:
    if not english_text:
        return False
    lowered = english_text.lower()
    if any(cue in lowered for cue in HEALTH_ALLOW_HINTS):
        return False
    return any(topic in lowered for topic in NON_MEDICAL_KEYWORDS)


_GREETING_RE = re.compile(
    r"^\s*(hi+|hello+|hey+|namaste|namaskara|vanakkam|good\s+(morning|afternoon|evening)|thanks?|thank\s+you)\b[!.,?\s]*$",
    re.IGNORECASE,
)


def _is_greeting_only(text: str | None) -> bool:
    return bool(text and _GREETING_RE.match(text.strip()))


def _format_chunks_for_prompt(chunks: list[RetrievedChunk]) -> str:
    if not chunks:
        return "No matching document excerpt retrieved; rely on established clinical and public-health maternal guidelines."
    parts: list[str] = []
    for i, ch in enumerate(chunks, 1):
        loc = f"Page {ch.page}" if ch.page else (ch.section or "Clinical reference")
        parts.append(f"[Excerpt {i}] {ch.title} ({ch.publisher}, {loc}):\n{ch.text[:900]}")
    return "\n\n".join(parts)


MOTHER_ROLE_INSTRUCTION = (
    "You are NurtureHer's compassionate Women's & Maternal Health Companion for a mother.\n"
    "Rules:\n"
    "- Answer medical, women's health, maternal/postpartum recovery, PCOS, PPD/mental health, nutrition, "
    "and everyday health/wellness questions (such as 'Why am I tired today?', sleep, hydration, pain, stress).\n"
    "- Use the mother's personal health snapshot naturally if relevant (or if she asks about her own logs).\n"
    "- Politely decline purely unrelated non-health topics (like coding, sports scores, entertainment).\n"
    "- Never diagnose definitively; use supportive, practical language and advise consulting a clinician for persistent/worsening symptoms.\n"
    "- Do NOT output raw chunk IDs like '[curated-ppd-01]' in prose."
)


def mother_context_block(personal_snapshot: str, chunks: list[RetrievedChunk]) -> str:
    return (
        f"Mother's personal health records:\n{personal_snapshot}\n\n"
        f"Medical knowledge excerpts:\n{_format_chunks_for_prompt(chunks)}"
    )


class AIChatEngine:
    """Unified async service driving Mother, Caregiver, and Doctor chat APIs."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.gemini = GeminiService()
        self.translator = TranslationService()
        self.retriever = get_knowledge_retriever()

    async def detect_reply_language(
        self,
        text: str,
        *,
        ui_language: str = "en",
        forced_audio_lang: str | None = None,
    ) -> str:
        """Auto-detect message language, prioritizing explicit spoken/written language over UI settings."""
        if forced_audio_lang:
            norm = self.translator.normalize_language(forced_audio_lang)
            if norm in LANGUAGE_NAMES and norm != "en":
                return norm
        # Inspect actual text first; only fall back to normalized UI hint if ambiguous
        detected = await self.translator.detect_message_language(
            text,
            fallback="en",
            gemini=self.gemini,
        )
        if detected != "en":
            return detected
        if forced_audio_lang:
            return self.translator.normalize_language(forced_audio_lang)
        if re.search(r"[A-Za-z]{2,}", text or ""):
            return "en"
        return self.translator.normalize_language(ui_language)

    async def _resolve_or_create_session(
        self,
        *,
        user: User,
        role: str,
        first_message: str,
        session_id: UUID | None = None,
        patient_id: UUID | None = None,
    ) -> ChatSession:
        if session_id is not None:
            existing = await self.db.scalar(
                select(ChatSession).where(
                    ChatSession.id == session_id,
                    ChatSession.user_id == user.id,
                    ChatSession.role == role,
                )
            )
            if existing is not None:
                if patient_id is not None and existing.patient_id is None:
                    existing.patient_id = patient_id
                    await self.db.flush()
                return existing
        session = ChatSession(
            user_id=user.id,
            role=role,
            title=_make_session_title(first_message),
            patient_id=patient_id,
        )
        self.db.add(session)
        await self.db.flush()
        return session

    async def _recent_session_turns(
        self,
        *,
        role: str,
        user_id: UUID,
        session_id: UUID,
        limit: int = 6,
    ) -> list[tuple[str, str]]:
        model = self._message_model_for_role(role)
        owner_col = self._owner_col_for_role(role)
        rows = (
            await self.db.execute(
                select(model)
                .where(owner_col == user_id, model.session_id == session_id)
                .order_by(desc(model.created_at))
                .limit(limit)
            )
        ).scalars().all()
        return [(r.message, r.response) for r in reversed(rows)]

    @staticmethod
    def _message_model_for_role(role: str):
        if role == "caregiver":
            return CaregiverChatMessage
        if role == "doctor":
            return DoctorChatMessage
        return ChatMessage

    @staticmethod
    def _owner_col_for_role(role: str):
        if role == "caregiver":
            return CaregiverChatMessage.caregiver_id
        if role == "doctor":
            return DoctorChatMessage.doctor_id
        return ChatMessage.user_id

    # ------------------------------------------------------------------
    # Session & History APIs
    # ------------------------------------------------------------------

    async def list_sessions(self, *, user: User, role: str) -> list[ChatSessionSummary]:
        sessions = (
            await self.db.execute(
                select(ChatSession)
                .where(ChatSession.user_id == user.id, ChatSession.role == role)
                .order_by(desc(ChatSession.created_at))
                .limit(50)
            )
        ).scalars().all()
        msg_model = self._message_model_for_role(role)
        summaries: list[ChatSessionSummary] = []
        for sess in sessions:
            cnt = int(
                (
                    await self.db.scalar(
                        select(func.count()).select_from(msg_model).where(msg_model.session_id == sess.id)
                    )
                )
                or 0
            )
            last_row = await self.db.scalar(
                select(msg_model)
                .where(msg_model.session_id == sess.id)
                .order_by(desc(msg_model.created_at))
                .limit(1)
            )
            preview = (last_row.response[:95] + "...") if last_row and len(last_row.response) > 95 else (last_row.response if last_row else "")
            summaries.append(
                ChatSessionSummary(
                    id=sess.id,
                    role=sess.role,
                    title=sess.title,
                    patient_id=sess.patient_id,
                    created_at=sess.created_at,
                    last_message_at=last_row.created_at if last_row else sess.created_at,
                    message_count=cnt,
                    preview=preview,
                )
            )
        summaries.sort(key=lambda s: s.last_message_at or s.created_at, reverse=True)
        return summaries

    async def get_session_messages(
        self,
        *,
        user: User,
        role: str,
        session_id: UUID,
    ) -> list[UnifiedChatReply]:
        sess = await self.db.scalar(
            select(ChatSession).where(
                ChatSession.id == session_id,
                ChatSession.user_id == user.id,
                ChatSession.role == role,
            )
        )
        if sess is None:
            return []
        msg_model = self._message_model_for_role(role)
        owner_col = self._owner_col_for_role(role)
        rows = (
            await self.db.execute(
                select(msg_model)
                .where(msg_model.session_id == session_id, owner_col == user.id)
                .order_by(msg_model.created_at)
            )
        ).scalars().all()
        return [self._row_to_reply(row, role=role, fallback_session_id=session_id) for row in rows]

    async def delete_session(self, *, user: User, role: str, session_id: UUID) -> int:
        sess = await self.db.scalar(
            select(ChatSession).where(
                ChatSession.id == session_id,
                ChatSession.user_id == user.id,
                ChatSession.role == role,
            )
        )
        if sess is None:
            return 0
        msg_model = self._message_model_for_role(role)
        owner_col = self._owner_col_for_role(role)
        res = await self.db.execute(
            delete(msg_model).where(msg_model.session_id == session_id, owner_col == user.id)
        )
        await self.db.delete(sess)
        await self.db.commit()
        return int(res.rowcount or 0)

    async def list_recent_messages(
        self,
        *,
        user: User,
        role: str,
        limit: int = 50,
        offset: int = 0,
    ) -> list[UnifiedChatReply]:
        msg_model = self._message_model_for_role(role)
        owner_col = self._owner_col_for_role(role)
        rows = (
            await self.db.execute(
                select(msg_model)
                .where(owner_col == user.id)
                .order_by(desc(msg_model.created_at))
                .limit(limit)
                .offset(offset)
            )
        ).scalars().all()
        return [self._row_to_reply(row, role=role, fallback_session_id=row.session_id or user.id) for row in rows]

    async def clear_all_messages(self, *, user: User, role: str) -> int:
        msg_model = self._message_model_for_role(role)
        owner_col = self._owner_col_for_role(role)
        res = await self.db.execute(delete(msg_model).where(owner_col == user.id))
        await self.db.execute(
            delete(ChatSession).where(ChatSession.user_id == user.id, ChatSession.role == role)
        )
        await self.db.commit()
        return int(res.rowcount or 0)

    @staticmethod
    def _row_to_reply(row: Any, *, role: str, fallback_session_id: UUID) -> UnifiedChatReply:
        raw_sources = getattr(row, "sources", None)
        parsed_sources: list[Any] = []
        if isinstance(raw_sources, str) and raw_sources.strip():
            try:
                parsed_sources = json.loads(raw_sources)
            except Exception:
                parsed_sources = []
        elif isinstance(raw_sources, list):
            parsed_sources = raw_sources
        sources = [ChatSourceItem(**s) if isinstance(s, dict) else s for s in parsed_sources]
        patient_id = getattr(row, "patient_id", None)
        mother_id = getattr(row, "mother_id", None)
        has_maternal = role == "caregiver" and mother_id is not None
        return UnifiedChatReply(
            id=row.id,
            session_id=getattr(row, "session_id", None) or fallback_session_id,
            message=row.message,
            response=row.response,
            language=row.language,
            sources=sources,
            created_at=row.created_at,
            has_maternal_data=has_maternal,
            maternal_consent_status="Verified" if has_maternal else "General guidance",
            patient_id=patient_id,
            patient_scope_applied=bool(patient_id),
        )

    # ------------------------------------------------------------------
    # Patient & Mother Context Builders
    # ------------------------------------------------------------------

    async def _build_person_health_snapshot(
        self,
        person: User,
        *,
        include_mood_symptom: bool = True,
        include_mood_note: bool = False,
        include_screenings: bool = True,
        include_cycle: bool = True,
        include_profile: bool = True,
        include_notes_from_doctor: UUID | None = None,
    ) -> str:
        lines: list[str] = [f"Name: {person.name}"]
        if include_profile:
            prof = await self.db.scalar(select(MotherProfile).where(MotherProfile.user_id == person.id))
            if prof:
                lines.append(
                    f"Age: {prof.age or 'unknown'}, Blood group: {prof.blood_group or 'not recorded'}, "
                    f"Pregnancy status: {prof.pregnancy_status or 'N/A'}"
                    + (f", Delivery date: {prof.delivery_date}" if prof.delivery_date else "")
                )
        if include_screenings:
            pcos = await self.db.scalar(
                select(PCOSPrediction).where(PCOSPrediction.user_id == person.id).order_by(desc(PCOSPrediction.created_at)).limit(1)
            )
            ppd = await self.db.scalar(
                select(PPDAssessment).where(PPDAssessment.user_id == person.id).order_by(desc(PPDAssessment.created_at)).limit(1)
            )
            if pcos:
                lines.append(f"Latest PCOS screening: risk={pcos.risk_level.value}, probability={round(pcos.probability * 100)}%")
            if ppd:
                lines.append(f"Latest PPD (EPDS) screening: score={ppd.epds_score}/30, risk={ppd.risk_level.value}, sentiment={ppd.sentiment}")
        if include_mood_symptom:
            mood = (
                await self.db.execute(
                    select(Mood.mood).where(Mood.user_id == person.id).order_by(desc(Mood.created_at)).limit(1)
                )
            ).first()
            # Older mood notes hold copied journal text, even if that entry was edited or deleted since.
            # The note is only read for the mother herself, never for a doctor or caregiver.
            note = (
                await self.db.scalar(select(Mood.note).where(Mood.user_id == person.id).order_by(desc(Mood.created_at)).limit(1))
                if include_mood_note
                else None
            )
            symptom = await self.db.scalar(
                select(Symptom).where(Symptom.user_id == person.id).order_by(desc(Symptom.created_at)).limit(1)
            )
            if mood:
                note_part = f" (note: {note})" if note else ""
                lines.append(f"Latest mood check-in: {mood.mood.value}{note_part}")
            if symptom:
                active = [
                    name for name, flag in (
                        ("fatigue", symptom.fatigue),
                        ("headache", symptom.headache),
                        ("sleep issue", symptom.sleep_issue),
                        ("anxiety", symptom.anxiety),
                        ("cramps", symptom.cramps),
                    )
                    if flag
                ]
                lines.append(f"Recent symptom log: {', '.join(active) if active else 'none reported'}")
        if include_cycle:
            cycle = await self.db.scalar(
                select(Cycle).where(Cycle.user_id == person.id).order_by(desc(Cycle.created_at)).limit(1)
            )
            if cycle:
                lines.append(
                    f"Latest menstrual cycle log: last period {cycle.last_period_date}, "
                    f"cycle length {cycle.cycle_length}d, predicted next {cycle.next_period_prediction}"
                )
        if include_notes_from_doctor is not None:
            note = await self.db.scalar(
                select(DoctorNote)
                .where(DoctorNote.patient_id == person.id, DoctorNote.doctor_id == include_notes_from_doctor)
                .order_by(desc(DoctorNote.created_at))
                .limit(1)
            )
            if note:
                lines.append(f"Latest clinician note: {note.clinical_observations[:300]}")
            open_case = await self.db.scalar(
                select(HighRiskCase)
                .where(HighRiskCase.user_id == person.id, HighRiskCase.status == CaseStatus.OPEN)
                .order_by(desc(HighRiskCase.created_at))
                .limit(1)
            )
            if open_case:
                lines.append(f"Active escalation alert: type={open_case.risk_type}, level={open_case.risk_level.value}")
        return "\n".join(lines)

    async def _connected_mothers_for_caregiver(self, caregiver_id: UUID) -> list[tuple[CareCircleAccess, User]]:
        rows = (
            await self.db.execute(
                select(CareCircleAccess, User)
                .join(User, User.id == CareCircleAccess.user_id)
                .where(
                    CareCircleAccess.requester_id == caregiver_id,
                    CareCircleAccess.status == "approved",
                    CareCircleAccess.revoked_at.is_(None),
                    User.role == UserRole.MOTHER,
                    User.is_active.is_(True),
                )
                .order_by(desc(CareCircleAccess.responded_at))
            )
        ).all()
        return [(access, mother) for access, mother in rows]

    async def _authorized_patients_for_doctor(self, doctor: User) -> list[User]:
        seen: dict[UUID, User] = {}
        assigned = (
            await self.db.execute(
                select(User)
                .join(DoctorPatient, DoctorPatient.patient_id == User.id)
                .where(
                    DoctorPatient.doctor_id == doctor.id,
                    DoctorPatient.status == "active",
                    DoctorPatient.deleted_at.is_(None),
                    User.role == UserRole.MOTHER,
                    User.is_active.is_(True),
                )
            )
        ).scalars().all()
        for p in assigned:
            seen[p.id] = p

        consented = (
            await self.db.execute(
                select(User)
                .join(CareCircleAccess, CareCircleAccess.user_id == User.id)
                .where(
                    CareCircleAccess.requester_id == doctor.id,
                    CareCircleAccess.status == "approved",
                    CareCircleAccess.revoked_at.is_(None),
                    User.role == UserRole.MOTHER,
                    User.is_active.is_(True),
                )
            )
        ).scalars().all()
        for p in consented:
            seen[p.id] = p
        return list(seen.values())

    @staticmethod
    def _match_user_in_query(query: str, candidates: list[User]) -> User | None:
        if not candidates:
            return None
        lowered = f" {query.lower()} "
        for person in candidates:
            name_parts = [part.strip().lower() for part in person.name.split() if len(part.strip()) >= 2]
            if person.name.lower() in lowered or any(f" {part} " in lowered for part in name_parts):
                return person
            if person.custom_id and person.custom_id.lower() in lowered:
                return person
        return None

    # ------------------------------------------------------------------
    # Core Execution per Role
    # ------------------------------------------------------------------

    async def send_mother_message(
        self,
        *,
        user: User,
        message: str,
        language: str = "en",
        session_id: UUID | None = None,
        forced_audio_lang: str | None = None,
    ) -> UnifiedChatReply:
        target_lang = await self.detect_reply_language(
            message, ui_language=language, forced_audio_lang=forced_audio_lang
        )
        english_query = (
            message
            if target_lang == "en"
            else (await self.gemini.translate_to_english(message, target_lang)) or message
        )

        sess = await self._resolve_or_create_session(
            user=user, role="mother", first_message=message, session_id=session_id
        )

        # 1. Safety: deterministic keyword gate first (decides alone when it matches), then the
        #    second-stage classifier, which fails safe to urgent if it is configured but unavailable.
        verdict = await assess_message_safety(message, english_query, self.gemini)
        urgent_kind = verdict.kind
        if verdict.source != "keyword":
            logger.info("Safety decision source=%s detail=%s urgent=%s", verdict.source, verdict.detail, verdict.is_urgent)
        triage = triage_message(english_query)

        if urgent_kind is not None:
            reply_text = urgent_response(urgent_kind, target_lang)

            row = ChatMessage(
                user_id=user.id,
                session_id=sess.id,
                message=message,
                response=reply_text,
                language=target_lang,
                sources="[]",
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            reply_id = row.id  # kept separately: a failed escalation may expire the ORM row
            try:
                await escalate_from_chat(
                    self.db,
                    user=user,
                    level=TriageLevel.URGENT,
                    kind=urgent_kind,
                    trigger_message=message,
                )
            except Exception as exc:
                logger.warning("Chat urgent escalation failed for user=%s: %s", user.id, exc)
            reply = self._row_to_reply(row, role="mother", fallback_session_id=sess.id)
            # Live care-team pop-up (E4); reuses the gate's verdict and never blocks the reply.
            await raise_alert_safely(
                self.db, mother=user, alert_type=urgent_kind, source="chat", chat_message_id=reply_id
            )
            return reply

        # 2. Scope guard & conversational greeting handling
        if _is_greeting_only(english_query):
            greeting_fallback = (
                f"Hello {user.name.split()[0]}! I'm your NurtureHer Women's & Maternal Health Companion. "
                "How are you feeling today? You can ask me about everyday wellness (like fatigue, sleep, or nutrition), "
                "postpartum recovery, PCOS, mental health, or type/speak in 6 languages."
            )
            reply_text = await self._generate_grounded_reply(
                role_instruction=(
                    "You are NurtureHer's warm Women's & Maternal Health Companion. "
                    "The user just greeted you. Reply naturally, briefly, and warmly by first name, and invite them to ask any health or wellness question."
                ),
                context_block=f"User first name: {user.name.split()[0]}",
                history_turns=[],
                user_message=message,
                target_lang=target_lang,
                fallback_summary=greeting_fallback,
            )
            row = ChatMessage(
                user_id=user.id, session_id=sess.id, message=message, response=reply_text, language=target_lang, sources="[]"
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            return self._row_to_reply(row, role="mother", fallback_session_id=sess.id)

        if _is_clearly_non_medical(english_query):
            refusal_en = (
                "I'm your NurtureHer Women's Health & Maternal Companion, so I only help with medical, "
                "wellness, mental health, nutrition, cycle, pregnancy, and postpartum questions. "
                "Feel free to ask me things like why you feel tired today, sleep tips, PCOS, PPD, or recovery!"
            )
            reply_text = refusal_en if target_lang == "en" else ((await self.gemini.translate_text(refusal_en, target_lang)) or refusal_en)
            row = ChatMessage(
                user_id=user.id, session_id=sess.id, message=message, response=reply_text, language=target_lang, sources="[]"
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            return self._row_to_reply(row, role="mother", fallback_session_id=sess.id)

        # 3. Retrieve corpus + mother's personal wellness logs + current session memory
        chunks = self.retriever.retrieve(english_query, audience="all", top_k=4)
        personal_snapshot = await self._build_person_health_snapshot(user, include_mood_note=True)
        history_turns = await self._recent_session_turns(role="mother", user_id=user.id, session_id=sess.id)

        reply_text = await self._generate_grounded_reply(
            role_instruction=MOTHER_ROLE_INSTRUCTION,
            context_block=mother_context_block(personal_snapshot, chunks),
            history_turns=history_turns,
            user_message=message,
            target_lang=target_lang,
            fallback_summary=(
                f"Based on {chunks[0].title}: {' '.join(chunks[0].text.split())[:380]}"
                if chunks
                else "I'm here to help with your maternal health, symptoms, cycle, PCOS, PPD, and daily wellness questions."
            ),
        )

        source_dicts = [c.to_source_dict() for c in chunks]
        row = ChatMessage(
            user_id=user.id,
            session_id=sess.id,
            message=message,
            response=reply_text,
            language=target_lang,
            sources=json.dumps(source_dicts),
        )
        self.db.add(row)
        await self.db.commit()
        await self.db.refresh(row)

        if triage.level == TriageLevel.NEEDS_ATTENTION:
            try:
                await escalate_from_chat(
                    self.db,
                    user=user,
                    level=TriageLevel.NEEDS_ATTENTION,
                    kind=triage.matched or "distress_signal",
                    trigger_message=message,
                )
            except Exception as exc:
                logger.warning("Chat needs-attention escalation failed user=%s: %s", user.id, exc)

        return self._row_to_reply(row, role="mother", fallback_session_id=sess.id)

    async def send_caregiver_message(
        self,
        *,
        caregiver: User,
        message: str,
        language: str = "en",
        session_id: UUID | None = None,
        forced_audio_lang: str | None = None,
    ) -> UnifiedChatReply:
        target_lang = await self.detect_reply_language(
            message, ui_language=language, forced_audio_lang=forced_audio_lang
        )
        english_query = (
            message
            if target_lang == "en"
            else (await self.gemini.translate_to_english(message, target_lang)) or message
        )
        sess = await self._resolve_or_create_session(
            user=caregiver, role="caregiver", first_message=message, session_id=session_id
        )

        if _is_greeting_only(english_query):
            greeting_fallback = (
                f"Hello {caregiver.name.split()[0]}! I'm Care Companion AI, your NurtureHer assistant. "
                "Ask me any medical, maternal recovery, or newborn care question, or ask how your connected mother is doing."
            )
            reply_text = await self._generate_grounded_reply(
                role_instruction=(
                    "You are Care Companion AI, NurtureHer's supportive assistant for caregivers. "
                    "The caregiver just greeted you. Reply briefly and warmly, and invite them to ask maternal/newborn care or connected-mother questions."
                ),
                context_block=f"Caregiver first name: {caregiver.name.split()[0]}",
                history_turns=[],
                user_message=message,
                target_lang=target_lang,
                fallback_summary=greeting_fallback,
            )
            row = CaregiverChatMessage(
                caregiver_id=caregiver.id,
                session_id=sess.id,
                mother_id=None,
                message=message,
                response=reply_text,
                language=target_lang,
                sources="[]",
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            return UnifiedChatReply(
                id=row.id,
                session_id=sess.id,
                message=message,
                response=reply_text,
                language=target_lang,
                sources=[],
                created_at=row.created_at,
                has_maternal_data=False,
                maternal_consent_status="General guidance",
            )

        if _is_clearly_non_medical(english_query):
            refusal_en = (
                "I'm Care Companion AI from NurtureHer. I can answer medical, maternal/postpartum care, "
                "and newborn-support questions, as well as permitted updates about your connected mother."
            )
            reply_text = refusal_en if target_lang == "en" else ((await self.gemini.translate_text(refusal_en, target_lang)) or refusal_en)
            row = CaregiverChatMessage(
                caregiver_id=caregiver.id,
                session_id=sess.id,
                mother_id=None,
                message=message,
                response=reply_text,
                language=target_lang,
                sources="[]",
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            return UnifiedChatReply(
                id=row.id,
                session_id=sess.id,
                message=message,
                response=reply_text,
                language=target_lang,
                sources=[],
                created_at=row.created_at,
                has_maternal_data=False,
                maternal_consent_status="General guidance",
            )

        connections = await self._connected_mothers_for_caregiver(caregiver.id)
        lowered_en = english_query.lower()
        connected_users = [m for _, m in connections]
        matched_mother = self._match_user_in_query(english_query, connected_users) or self._match_user_in_query(message, connected_users)
        asks_about_mother = matched_mother is not None or any(cue in lowered_en for cue in MOTHER_QUERY_CUES)

        # Consent gate when caregiver asks specifically about a mother
        if asks_about_mother and not connections:
            denied_en = (
                "You don't have an active, mother-approved CareCircle connection yet, so I cannot share personal "
                "health details about a mother. Once she approves your CareCircle invite in her app, I'll be able "
                "to share the updates she permits. Meanwhile, feel free to ask any general maternal or newborn care question!"
            )
            reply_text = denied_en if target_lang == "en" else ((await self.gemini.translate_text(denied_en, target_lang)) or denied_en)
            row = CaregiverChatMessage(
                caregiver_id=caregiver.id,
                session_id=sess.id,
                mother_id=None,
                message=message,
                response=reply_text,
                language=target_lang,
                sources="[]",
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            return UnifiedChatReply(
                id=row.id,
                session_id=sess.id,
                message=message,
                response=reply_text,
                language=target_lang,
                sources=[],
                created_at=row.created_at,
                has_maternal_data=False,
                maternal_consent_status="Not connected",
            )

        selected_access: CareCircleAccess | None = None
        selected_mother: User | None = None
        if connections:
            if matched_mother is not None:
                for acc, mom in connections:
                    if mom.id == matched_mother.id:
                        selected_access, selected_mother = acc, mom
                        break
            else:
                selected_access, selected_mother = connections[0]

        mother_context = "No connected mother data used."
        used_mother_data = False
        consent_status = "General guidance"

        if selected_access is not None and selected_mother is not None and (asks_about_mother or len(connections) == 1):
            consent_status = "Verified"
            permitted_snapshot = await self._build_person_health_snapshot(
                selected_mother,
                include_mood_symptom=bool(selected_access.share_wellness_summary),
                include_screenings=bool(selected_access.share_risk_category),
                include_cycle=bool(selected_access.share_wellness_summary),
                include_profile=bool(selected_access.share_emergency or selected_access.share_wellness_summary),
            )
            hidden_scopes = [
                label for label, flag in (
                    ("wellness/mood/symptoms", selected_access.share_wellness_summary),
                    ("risk screenings (PCOS/PPD)", selected_access.share_risk_category),
                    ("emergency info", selected_access.share_emergency),
                )
                if not flag
            ]
            hidden_note = (
                f"\nPermissions disabled by mother (DO NOT invent or share these): {', '.join(hidden_scopes)}"
                if hidden_scopes
                else ""
            )
            if asks_about_mother:
                used_mother_data = True
                mother_context = (
                    f"Connected mother ({selected_access.relationship_label}) permitted snapshot:\n"
                    f"{permitted_snapshot}{hidden_note}"
                )
            else:
                mother_context = (
                    f"Connected mother available ({selected_mother.name}, {selected_access.relationship_label}). "
                    f"Reference only if relevant.{hidden_note}"
                )

        chunks = self.retriever.retrieve(english_query, audience="all", top_k=4)
        history_turns = await self._recent_session_turns(role="caregiver", user_id=caregiver.id, session_id=sess.id)

        reply_text = await self._generate_grounded_reply(
            role_instruction=(
                "You are Care Companion AI, NurtureHer's assistant for a mother's family member or caregiver.\n"
                "Rules:\n"
                "- Answer medical, maternal/postpartum care, red-flag warning signs, emotional support, and newborn questions accurately.\n"
                "- If a connected mother's permitted snapshot is included and the user asks about her, summarize ONLY what her CareCircle permissions allow.\n"
                "- If a requested scope is disabled in CareCircle permissions, politely state that she has not enabled sharing that section.\n"
                "- Do NOT output raw chunk IDs inline."
            ),
            context_block=(
                f"{mother_context}\n\n"
                f"Medical knowledge excerpts:\n{_format_chunks_for_prompt(chunks)}"
            ),
            history_turns=history_turns,
            user_message=message,
            target_lang=target_lang,
            fallback_summary=(
                f"{mother_context}\n{chunks[0].text[:280] if chunks else ''}".strip()
                if used_mother_data
                else (chunks[0].text[:420] if chunks else "")
            ),
        )

        source_dicts = [c.to_source_dict() for c in chunks]
        row = CaregiverChatMessage(
            caregiver_id=caregiver.id,
            session_id=sess.id,
            mother_id=selected_mother.id if used_mother_data and selected_mother is not None else None,
            message=message,
            response=reply_text,
            language=target_lang,
            sources=json.dumps(source_dicts),
        )
        self.db.add(row)
        await self.db.commit()
        await self.db.refresh(row)
        return UnifiedChatReply(
            id=row.id,
            session_id=sess.id,
            message=message,
            response=reply_text,
            language=target_lang,
            sources=[ChatSourceItem(**s) for s in source_dicts],
            created_at=row.created_at,
            has_maternal_data=used_mother_data,
            maternal_consent_status=consent_status,
        )

    async def send_doctor_message(
        self,
        *,
        doctor: User,
        message: str,
        language: str = "en",
        patient_id: UUID | None = None,
        session_id: UUID | None = None,
        forced_audio_lang: str | None = None,
    ) -> UnifiedChatReply:
        target_lang = await self.detect_reply_language(
            message, ui_language=language, forced_audio_lang=forced_audio_lang
        )
        english_query = (
            message
            if target_lang == "en"
            else (await self.gemini.translate_to_english(message, target_lang)) or message
        )
        sess = await self._resolve_or_create_session(
            user=doctor, role="doctor", first_message=message, session_id=session_id, patient_id=patient_id
        )

        if _is_greeting_only(english_query):
            greeting_fallback = (
                f"Hello {doctor.name}! I'm your NurtureHer OB/GYN & Maternal Clinical Assistant. "
                "Ask any obstetrics, gynecology, or maternal care question, or ask for an update on one of your assigned patients."
            )
            reply_text = await self._generate_grounded_reply(
                role_instruction=(
                    "You are NurtureHer's Clinical AI Assistant for obstetricians and gynecologists. "
                    "The doctor just greeted you. Reply concisely and professionally, offering OB/GYN clinical guidance and assigned-patient summaries."
                ),
                context_block=f"Doctor name: {doctor.name}",
                history_turns=[],
                user_message=message,
                target_lang=target_lang,
                fallback_summary=greeting_fallback,
            )
            row = DoctorChatMessage(
                doctor_id=doctor.id,
                session_id=sess.id,
                patient_id=None,
                message=message,
                response=reply_text,
                language=target_lang,
                sources="[]",
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            return UnifiedChatReply(
                id=row.id,
                session_id=sess.id,
                message=message,
                response=reply_text,
                language=target_lang,
                sources=[],
                created_at=row.created_at,
                patient_id=None,
                patient_name=None,
                patient_scope_applied=False,
            )

        authorized_patients = await self._authorized_patients_for_doctor(doctor)
        by_id = {p.id: p for p in authorized_patients}

        resolved_patient: User | None = None
        unauthorized_patient_request = False

        if patient_id is not None:
            resolved_patient = by_id.get(patient_id)
            if resolved_patient is None:
                unauthorized_patient_request = True
        else:
            resolved_patient = self._match_user_in_query(english_query, authorized_patients) or self._match_user_in_query(message, authorized_patients)
            if resolved_patient is None and sess.patient_id is not None:
                resolved_patient = by_id.get(sess.patient_id)
            elif resolved_patient is None and len(authorized_patients) == 1 and any(cue in english_query.lower() for cue in MOTHER_QUERY_CUES):
                resolved_patient = authorized_patients[0]
            elif (
                resolved_patient is None
                and not authorized_patients
                and re.search(r"\b(how is she|how's she|how is my patient|status of my patient|check on my patient)\b", english_query.lower())
            ):
                unauthorized_patient_request = True

        if unauthorized_patient_request:
            denied_en = (
                "I cannot access records for that patient because she is not currently in your active assigned "
                "roster or CareCircle-approved list. Select an assigned patient or ask a general obstetrics, "
                "gynecology, or maternal clinical question."
            )
            reply_text = denied_en if target_lang == "en" else ((await self.gemini.translate_text(denied_en, target_lang)) or denied_en)
            row = DoctorChatMessage(
                doctor_id=doctor.id,
                session_id=sess.id,
                patient_id=None,
                message=message,
                response=reply_text,
                language=target_lang,
                sources="[]",
            )
            self.db.add(row)
            await self.db.commit()
            await self.db.refresh(row)
            return UnifiedChatReply(
                id=row.id,
                session_id=sess.id,
                message=message,
                response=reply_text,
                language=target_lang,
                sources=[],
                created_at=row.created_at,
                patient_id=None,
                patient_name=None,
                patient_scope_applied=False,
            )

        patient_context = "No specific patient selected; provide general OB/GYN & maternal clinical reference."
        if resolved_patient is not None:
            patient_snapshot = await self._build_person_health_snapshot(
                resolved_patient,
                include_mood_symptom=True,
                include_screenings=True,
                include_cycle=True,
                include_profile=True,
                include_notes_from_doctor=doctor.id,
            )
            patient_context = f"Authorized Patient Clinical Summary ({resolved_patient.name}):\n{patient_snapshot}"

        chunks = self.retriever.retrieve(english_query, audience="doctor", top_k=5)
        history_turns = await self._recent_session_turns(role="doctor", user_id=doctor.id, session_id=sess.id)

        reply_text = await self._generate_grounded_reply(
            role_instruction=(
                "You are NurtureHer's Clinical AI Assistant for obstetricians, gynecologists, and maternal-care doctors.\n"
                "Rules:\n"
                "- Answer obstetrics, gynecology, maternal-fetal medicine, PCOS, perinatal mental health, postpartum care, "
                "and evidence-based clinical management questions concisely and accurately.\n"
                "- When an Authorized Patient Clinical Summary is provided, answer the clinician's question about that patient "
                "directly from her recorded screenings (EPDS/PPD, PCOS), symptoms, moods, cycles, notes, and active alerts.\n"
                "- Never fabricate lab values or unrecorded findings. Clearly flag clinical red flags where relevant.\n"
                "- Do NOT output raw chunk IDs inline."
            ),
            context_block=(
                f"{patient_context}\n\n"
                f"Clinical guideline excerpts (WHO / MoHFW STG OB-GYN):\n{_format_chunks_for_prompt(chunks)}"
            ),
            history_turns=history_turns,
            user_message=message,
            target_lang=target_lang,
            fallback_summary=(patient_context if resolved_patient else (chunks[0].text[:460] if chunks else "")),
        )

        source_dicts = [c.to_source_dict() for c in chunks]
        row = DoctorChatMessage(
            doctor_id=doctor.id,
            session_id=sess.id,
            patient_id=resolved_patient.id if resolved_patient else None,
            message=message,
            response=reply_text,
            language=target_lang,
            sources=json.dumps(source_dicts),
        )
        self.db.add(row)
        await self.db.commit()
        await self.db.refresh(row)
        return UnifiedChatReply(
            id=row.id,
            session_id=sess.id,
            message=message,
            response=reply_text,
            language=target_lang,
            sources=[ChatSourceItem(**s) for s in source_dicts],
            created_at=row.created_at,
            patient_id=resolved_patient.id if resolved_patient else None,
            patient_name=resolved_patient.name if resolved_patient else None,
            patient_scope_applied=resolved_patient is not None,
        )

    # ------------------------------------------------------------------
    # LLM Synthesis + Safe Offline Fallback
    # ------------------------------------------------------------------

    async def _generate_grounded_reply(
        self,
        *,
        role_instruction: str,
        context_block: str,
        history_turns: list[tuple[str, str]],
        user_message: str,
        target_lang: str,
        fallback_summary: str,
    ) -> str:
        lang_label = LANGUAGE_NAMES.get(target_lang, "English")
        history_text = ""
        if history_turns:
            formatted = [f"User: {u}\nAssistant: {a}" for u, a in history_turns[-4:]]
            history_text = "\n\nRecent turns in this chat session:\n" + "\n---\n".join(formatted)

        prompt = (
            f"{role_instruction}\n\n"
            f"IMPORTANT LANGUAGE RULE: Write your entire response strictly in {lang_label} "
            f"(code: {target_lang}). Match the user's language cleanly and naturally.\n\n"
            f"Context:\n{context_block}"
            f"{history_text}\n\n"
            f"Current User Message:\n{user_message}"
        )

        if self.gemini.api_key:
            try:
                generated = await self.gemini.generate_strict(prompt)
                if generated and generated.strip():
                    return generated.strip()
            except Exception as exc:
                logger.warning("Gemini generate_strict failed, using grounded fallback: %s", exc)

        # Deterministic offline/no-key fallback (keeps API usable in offline test environments)
        base_en = (
            fallback_summary
            if fallback_summary
            else "I'm your NurtureHer health companion. Please share your symptoms or question, and consult a healthcare professional for urgent concerns."
        )
        if target_lang != "en" and self.gemini.api_key:
            try:
                return (await self.gemini.translate_text(base_en, target_lang)) or base_en
            except Exception:
                return base_en
        return base_en
