"""Library article translations (E1).

Each English article is translated into a language once with Gemini, stored in
educational_resource_translations and reused on every later view. If Gemini is not configured,
fails, or returns text whose Markdown structure does not match the original, the English article
is served instead and nothing is stored, so a later view can try again.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.education import EducationalResource, EducationalResourceTranslation
from app.services.gemini_service import GeminiService

logger = logging.getLogger(__name__)

TRANSLATABLE_LANGUAGES = {"kn", "hi", "ta", "te", "ml"}
_locks: dict[tuple[str, str], asyncio.Lock] = {}


def source_hash(resource: EducationalResource) -> str:
    raw = "\x00".join([resource.title or "", resource.description or "", resource.article_content or ""])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def split_sections(markdown: str) -> list[str]:
    """Split before each level-2+ heading so each Gemini request stays small."""
    parts = re.split(r"\n(?=#{2,6} )", markdown.strip())
    return [part.strip() for part in parts if part.strip()]


def structure(markdown: str) -> tuple[int, int, int]:
    """(headings, bullet items, numbered items): what a faithful translation must keep."""
    lines = [line.strip() for line in markdown.splitlines()]
    headings = sum(1 for line in lines if re.match(r"#{1,6} ", line))
    bullets = sum(1 for line in lines if re.match(r"[-*] ", line))
    numbered = sum(1 for line in lines if re.match(r"\d+[.)] ", line))
    return headings, bullets, numbered


def heading_title(markdown: str) -> str | None:
    """The article's own top heading. Gemini sometimes leaves a bare title in English, so the
    translated '# ' heading at the top of the article is the better title when there is one."""
    first = next((line.strip() for line in markdown.splitlines() if line.strip()), "")
    return first[2:].strip() or None if first.startswith("# ") else None


def best_title(heading: str | None, stored: str) -> str:
    """Prefer whichever title Gemini actually translated (contains non-Latin script)."""
    for candidate in (heading, stored):
        if candidate and re.search(r"[^\x00-\x7F]", candidate):
            return candidate
    return heading or stored


def _strip_fences(text: str) -> str:
    text = text.strip()
    fenced = re.fullmatch(r"```(?:markdown|md)?\s*\n(.*)\n```", text, re.DOTALL)
    return fenced.group(1).strip() if fenced else text


class ArticleTranslationService:
    def __init__(self, db: AsyncSession, gemini: GeminiService | None = None):
        self.db = db
        self.gemini = gemini or GeminiService()

    @staticmethod
    def _payload(resource: EducationalResource, language: str, *, title: str, description: str, content: str | None, translated: bool) -> dict:
        return {
            "resource_id": resource.id,
            "requested_language": language,
            "language": language if translated else (resource.language or "en"),
            "title": title,
            "description": description,
            "article_content": content,
            "machine_translated": translated,
            "source_language": resource.language or "en",
        }

    def _original(self, resource: EducationalResource, language: str) -> dict:
        return self._payload(
            resource, language, title=resource.title, description=resource.description, content=resource.article_content, translated=False
        )

    async def get(self, resource: EducationalResource, language: str | None) -> dict:
        lang = (language or "en").strip().lower()
        if (
            lang not in TRANSLATABLE_LANGUAGES
            or resource.content_type != "article"
            or (resource.language or "en") != "en"
            or not resource.article_content
        ):
            return self._original(resource, lang)

        digest = source_hash(resource)
        stored = await self._stored(resource, lang)
        if stored is not None and stored.source_hash == digest:
            return self._from_row(resource, lang, stored)
        if not self.gemini.is_configured:
            return self._original(resource, lang)

        lock = _locks.setdefault((str(resource.id), lang), asyncio.Lock())
        async with lock:
            stored = await self._stored(resource, lang)  # another request may have finished meanwhile
            if stored is not None and stored.source_hash == digest:
                return self._from_row(resource, lang, stored)
            translated = await self._translate(resource, lang)
            if translated is None:
                return self._original(resource, lang)
            title, description, content = translated
            row = await self._save(resource, lang, digest, title, description, content, stored)
            return self._from_row(resource, lang, row) if row is not None else self._original(resource, lang)

    def _from_row(self, resource: EducationalResource, language: str, row: EducationalResourceTranslation) -> dict:
        title = best_title(heading_title(row.article_content), row.title)
        return self._payload(resource, language, title=title, description=row.description, content=row.article_content, translated=True)

    async def _stored(self, resource: EducationalResource, language: str) -> EducationalResourceTranslation | None:
        result = await self.db.execute(
            select(EducationalResourceTranslation).where(
                EducationalResourceTranslation.resource_id == resource.id,
                EducationalResourceTranslation.language == language,
            )
        )
        return result.scalar_one_or_none()

    async def _translate(self, resource: EducationalResource, language: str) -> tuple[str, str, str] | None:
        sections = split_sections(resource.article_content or "")
        try:
            results = await asyncio.gather(
                self.gemini.translate_markdown(resource.title, language),
                self.gemini.translate_markdown(resource.description, language),
                *(self.gemini.translate_markdown(section, language) for section in sections),
            )
        except Exception as exc:  # network or provider failure: serve English
            logger.warning("Article translation failed for %s (%s): %s", resource.id, language, type(exc).__name__)
            return None
        if any(not (r or "").strip() for r in results):
            logger.warning("Article translation incomplete for %s (%s); serving English", resource.id, language)
            return None
        title, description, *parts = (_strip_fences(r) for r in results)
        for original, translated in zip(sections, parts, strict=True):
            if structure(original) != structure(translated):
                logger.warning("Article translation changed the formatting for %s (%s); serving English", resource.id, language)
                return None
        title = title.lstrip("# ").strip()
        return title, description, "\n\n".join(parts)

    async def _save(
        self,
        resource: EducationalResource,
        language: str,
        digest: str,
        title: str,
        description: str,
        content: str,
        stale: EducationalResourceTranslation | None,
    ) -> EducationalResourceTranslation | None:
        row = stale or EducationalResourceTranslation(resource_id=resource.id, language=language)
        row.title = title[:500]
        row.description = description
        row.article_content = content
        row.source_hash = digest
        row.translated_by = "gemini"
        if stale is None:
            self.db.add(row)
        try:
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            return await self._stored(resource, language)
        await self.db.refresh(row)
        return row
