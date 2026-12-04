"""Pre-translate every library article into the five non-English languages (E1).

Uses the same ArticleTranslationService as the API, so translations are stored exactly as a reader
would get them. Gemini calls are made one at a time, a few seconds apart, and an empty reply
(Gemini returns nothing on HTTP errors such as 429 rate limits) is retried with a longer wait.

    python scripts/ops/pretranslate_library.py            # translate everything still missing
    python scripts/ops/pretranslate_library.py --check    # list suspect translations only
    python scripts/ops/pretranslate_library.py --redo-suspect   # re-translate suspect ones once

A translation is "suspect" when its title has no native script (left in English) or when a Latin
letter sits inside a native-script word (e.g. a stray "i" in Kannada).
"""

from __future__ import annotations

import argparse
import asyncio
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from sqlalchemy import delete, select  # noqa: E402

import app.models  # noqa: E402,F401
from app.core.database import AsyncSessionLocal, Base, engine  # noqa: E402
from app.models.education import EducationalResource, EducationalResourceTranslation  # noqa: E402
from app.services.article_translation_service import (  # noqa: E402
    TRANSLATABLE_LANGUAGES,
    ArticleTranslationService,
    best_title,
    heading_title,
    structure,
)
from app.services.gemini_service import GeminiService  # noqa: E402

LANGUAGES = ["hi", "kn", "ta", "te", "ml"]
NATIVE = r"ऀ-ൿ"  # Devanagari through Malayalam
STRAY_LATIN = re.compile(rf"[{NATIVE}][A-Za-z]+[{NATIVE}]|[{NATIVE}][A-Za-z]\b|\b[A-Za-z][{NATIVE}]")


SCRIPT = {"hi": "\u0900-\u097F", "kn": "\u0C80-\u0CFF", "ta": "\u0B80-\u0BFF", "te": "\u0C00-\u0C7F", "ml": "\u0D00-\u0D7F"}


def in_script(text: str, language: str) -> bool:
    """True when the text is written in the target language's own script (not just any Indian script)."""
    return bool(re.search(f"[{SCRIPT[language]}]", text))


class ThrottledGemini:
    """One call at a time, `gap` seconds apart; empty replies are retried with backoff."""

    def __init__(self, gap: float = 4.0, retries: int = 4):
        self.inner = GeminiService()
        self.is_configured = self.inner.is_configured
        self.gap = gap
        self.retries = retries
        self.lock = asyncio.Lock()
        self.calls = 0

    async def translate_markdown(self, text: str, target_language: str) -> str | None:
        async with self.lock:
            for attempt in range(self.retries + 1):
                await asyncio.sleep(self.gap if attempt == 0 else 20 * attempt)
                self.calls += 1
                result = await self.inner.translate_markdown(text, target_language)
                if result and result.strip():
                    return result
                print(f"    empty reply ({target_language}), retry {attempt + 1}/{self.retries}", flush=True)
            return None


def problems(row: EducationalResourceTranslation) -> list[str]:
    found = []
    title = best_title(heading_title(row.article_content), row.title)
    if not in_script(title, row.language):
        found.append("title not in target script")
    stray = sorted({m.group(0) for m in STRAY_LATIN.finditer(row.article_content + "\n" + row.description)})
    if stray:
        found.append("stray Latin letters: " + ", ".join(stray[:5]))
    return found


async def articles(db) -> list[EducationalResource]:
    result = await db.execute(
        select(EducationalResource)
        .where(EducationalResource.content_type == "article", EducationalResource.language == "en")
        .where(EducationalResource.deleted_at.is_(None), EducationalResource.is_published.is_(True))
        .order_by(EducationalResource.title)
    )
    return list(result.scalars())


async def stored_rows(db) -> list[EducationalResourceTranslation]:
    return list((await db.execute(select(EducationalResourceTranslation))).scalars())


async def translate_missing(gemini: ThrottledGemini) -> None:
    async with AsyncSessionLocal() as db:
        resources = await articles(db)
        have = {(str(r.resource_id), r.language) for r in await stored_rows(db)}
        todo = [(res, lang) for res in resources for lang in LANGUAGES if (str(res.id), lang) not in have]
        print(f"{len(resources)} articles, {len(have)} stored, {len(todo)} to translate", flush=True)
        for n, (res, lang) in enumerate(todo, 1):
            result = await ArticleTranslationService(db, gemini).get(res, lang)
            status = "ok" if result["machine_translated"] else "FAILED (English kept, nothing stored)"
            print(f"[{n}/{len(todo)}] {lang} {res.title[:50]}: {status}", flush=True)


async def report() -> list[tuple[str, str, list[str]]]:
    async with AsyncSessionLocal() as db:
        titles = {str(r.id): r.title for r in await articles(db)}
        suspects = []
        for row in await stored_rows(db):
            issues = problems(row)
            if issues:
                suspects.append((str(row.resource_id), row.language, issues))
                print(f"SUSPECT {row.language} {titles.get(str(row.resource_id), row.resource_id)[:50]}: {'; '.join(issues)}")
        print(f"{len(suspects)} suspect translation(s)")
        return suspects


async def redo(suspects: list[tuple[str, str, list[str]]], gemini: ThrottledGemini) -> None:
    async with AsyncSessionLocal() as db:
        by_id = {str(r.id): r for r in await articles(db)}
        for resource_id, lang, _ in suspects:
            res = by_id[resource_id]
            await db.execute(
                delete(EducationalResourceTranslation).where(
                    EducationalResourceTranslation.resource_id == res.id, EducationalResourceTranslation.language == lang
                )
            )
            await db.commit()
            result = await ArticleTranslationService(db, gemini).get(res, lang)
            print(f"re-translated {lang} {res.title[:50]}: {'ok' if result['machine_translated'] else 'FAILED (English kept)'}", flush=True)


LANGUAGE_NAMES = {"hi": "Hindi", "kn": "Kannada", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam"}


async def fix_titles(gemini: ThrottledGemini) -> None:
    """Translate only the titles still in English, with a short title-only Gemini call each."""
    async with AsyncSessionLocal() as db:
        titles = {str(r.id): r.title for r in await articles(db)}
        for row in await stored_rows(db):
            current = best_title(heading_title(row.article_content), row.title)
            if in_script(current, row.language):
                continue
            english = titles.get(str(row.resource_id), row.title)
            prompt = (
                f"Translate this maternal health article title from English into {LANGUAGE_NAMES[row.language]}. "
                f"Write it in {LANGUAGE_NAMES[row.language]} script. You may keep a common medical abbreviation in Latin letters. "
                "Reply with only the translated title, on one line, without quotes.\n\n"
                f"Title: {english}"
            )
            translated = None
            async with gemini.lock:
                for attempt in range(3):
                    await asyncio.sleep(gemini.gap if attempt == 0 else 15 * attempt)
                    gemini.calls += 1
                    reply = await gemini.inner._post_generate_content(
                        prompt, temperature=0.0, max_output_tokens=256, timeout=30.0, log_label=f"Gemini title translation (->{row.language})"
                    )
                    reply = (reply or "").strip().strip('"').splitlines()[0].strip() if reply and reply.strip() else ""
                    if in_script(reply, row.language):
                        translated = reply.lstrip("# ").strip()
                        break
            if translated:
                row.title = translated[:500]
                await db.commit()
            print(f"title {row.language} {english[:50]}: {translated or 'STILL ENGLISH'}", flush=True)


def blocks(markdown: str) -> list[str]:
    """Paragraphs and lists: the pieces separated by blank lines."""
    return [b for b in re.split(r"\n\s*\n", markdown.strip()) if b.strip()]


async def fix_stray(gemini: ThrottledGemini) -> None:
    """Re-translate only the block (paragraph or list) that contains a stray Latin letter."""
    async with AsyncSessionLocal() as db:
        by_id = {str(r.id): r for r in await articles(db)}
        for row in await stored_rows(db):
            res = by_id.get(str(row.resource_id))
            translated = blocks(row.article_content)
            bad = [i for i, block in enumerate(translated) if STRAY_LATIN.search(block)]
            if not bad or res is None:
                continue
            english = blocks(res.article_content or "")
            if len(english) != len(translated):
                print(f"stray {row.language} {res.title[:50]}: SKIPPED (block counts differ: {len(english)} vs {len(translated)})", flush=True)
                continue
            for i in bad:
                new = await gemini.translate_markdown(english[i], row.language)
                new = (new or "").strip()
                if new and structure(new) == structure(english[i]) and not STRAY_LATIN.search(new):
                    translated[i] = new
                    status = "fixed"
                else:
                    status = "NOT fixed (reply still had a stray letter or different formatting)"
                print(f"stray {row.language} {res.title[:50]} block {i + 1}/{len(translated)}: {status}", flush=True)
            row.article_content = "\n\n".join(translated)
            await db.commit()


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="only list suspect translations")
    parser.add_argument("--fix-stray", action="store_true", help="re-translate only blocks with stray Latin letters")
    parser.add_argument("--fix-titles", action="store_true", help="translate titles still in English (title-only calls)")
    parser.add_argument("--redo-suspect", action="store_true", help="re-translate suspect translations once")
    parser.add_argument("--gap", type=float, default=4.0, help="seconds between Gemini calls")
    args = parser.parse_args()
    assert set(LANGUAGES) == TRANSLATABLE_LANGUAGES

    async with engine.begin() as conn:  # the table exists after migration 0016 / app startup; harmless if so
        await conn.run_sync(Base.metadata.create_all, tables=[EducationalResourceTranslation.__table__])

    gemini = ThrottledGemini(gap=args.gap)
    if not args.check and not gemini.is_configured:
        print("Gemini is not configured; nothing translated.")
        return
    if args.fix_stray:
        await fix_stray(gemini)
    elif args.fix_titles:
        await fix_titles(gemini)
    elif args.redo_suspect:
        await redo(await report(), gemini)
    elif not args.check:
        await translate_missing(gemini)
    await report()
    print(f"Gemini calls: {gemini.calls}")
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
