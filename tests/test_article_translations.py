"""E1: library articles are translated once with Gemini, stored, reused, and fall back to English."""

from collections.abc import AsyncIterator
from uuid import uuid4

import app.models  # noqa: F401
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.database import Base, get_db
from app.main import app
from app.models.education import EducationalResource, EducationalResourceTranslation
from app.services.article_translation_service import ArticleTranslationService, source_hash, split_sections, structure

ARTICLE = """# Newborn Care

Keep the cord clean and dry.

## Feeding
- Feed on demand, 8-12 times a day.
- Watch for wet nappies.

## Warning signs
1. Fever above 38 C.
2. Poor feeding."""


class FakeGemini:
    def __init__(self, configured: bool = True, mode: str = "ok"):
        self.is_configured = configured
        self.mode = mode
        self.calls = 0

    async def translate_markdown(self, text: str, target_language: str) -> str | None:
        self.calls += 1
        if self.mode == "none":
            return None
        if self.mode == "error":
            raise RuntimeError("provider down")
        if self.mode == "broken" and text.startswith("## Feeding"):
            return "## ಆಹಾರ\nಎಲ್ಲವೂ ಒಂದೇ ಸಾಲಿನಲ್ಲಿ."  # lost the list items
        # Mark each line as translated but keep its Markdown marker.
        return "\n".join(f"{line} [{target_language}]" if line.strip() else line for line in text.splitlines())


async def make_article(db: AsyncSession, **overrides) -> EducationalResource:
    resource = EducationalResource(
        title="Newborn Care",
        description="Daily care for the first weeks.",
        content_type="article",
        language="en",
        category="Newborn Care",
        article_content=ARTICLE,
        is_verified=True,
        is_published=True,
        **overrides,
    )
    db.add(resource)
    await db.commit()
    await db.refresh(resource)
    return resource


async def stored_count(db: AsyncSession) -> int:
    return (await db.execute(select(func.count()).select_from(EducationalResourceTranslation))).scalar_one()


def test_sections_and_structure_helpers():
    sections = split_sections(ARTICLE)
    assert [s.splitlines()[0] for s in sections] == ["# Newborn Care", "## Feeding", "## Warning signs"]
    assert structure(ARTICLE) == (3, 2, 2)


async def test_translates_once_keeps_formatting_and_reuses_the_stored_copy(db_session):
    resource = await make_article(db_session)
    gemini = FakeGemini()
    first = await ArticleTranslationService(db_session, gemini).get(resource, "kn")
    assert first["machine_translated"] is True and first["language"] == "kn"
    assert first["title"] == "Newborn Care [kn]"  # from the translated top heading
    assert structure(first["article_content"]) == structure(ARTICLE)
    assert "- Feed on demand, 8-12 times a day. [kn]" in first["article_content"]
    calls = gemini.calls
    assert calls == 2 + len(split_sections(ARTICLE))
    assert await stored_count(db_session) == 1

    again = await ArticleTranslationService(db_session, gemini).get(resource, "kn")
    assert again["article_content"] == first["article_content"]
    assert gemini.calls == calls  # not translated again on later views


@pytest.mark.parametrize("gemini", [FakeGemini(configured=False), FakeGemini(mode="none"), FakeGemini(mode="error"), FakeGemini(mode="broken")])
async def test_falls_back_to_english_and_stores_nothing(db_session, gemini):
    resource = await make_article(db_session)
    result = await ArticleTranslationService(db_session, gemini).get(resource, "hi")
    assert result["machine_translated"] is False
    assert result["language"] == "en" and result["requested_language"] == "hi"
    assert result["article_content"] == ARTICLE and result["title"] == "Newborn Care"
    assert await stored_count(db_session) == 0


async def test_english_videos_and_unknown_languages_are_served_as_is(db_session):
    resource = await make_article(db_session)
    video = await make_article(db_session, video_url="https://example.com/v.mp4")
    video.content_type = "video"
    await db_session.commit()
    gemini = FakeGemini()
    service = ArticleTranslationService(db_session, gemini)
    assert (await service.get(resource, "en"))["machine_translated"] is False
    assert (await service.get(resource, "fr"))["machine_translated"] is False
    assert (await service.get(video, "kn"))["machine_translated"] is False
    assert gemini.calls == 0


async def test_an_edited_article_is_translated_again(db_session):
    resource = await make_article(db_session)
    gemini = FakeGemini()
    await ArticleTranslationService(db_session, gemini).get(resource, "ta")
    resource.article_content = ARTICLE + "\n\n## Sleep\n- Back to sleep."
    await db_session.commit()
    updated = await ArticleTranslationService(db_session, gemini).get(resource, "ta")
    assert "## Sleep [ta]" in updated["article_content"]
    assert await stored_count(db_session) == 1  # the stored row was replaced, not duplicated


@pytest.fixture
async def api() -> AsyncIterator[tuple[AsyncClient, async_sessionmaker[AsyncSession]]]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    async def override_db() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client, factory
    finally:
        app.dependency_overrides.pop(get_db, None)
        await engine.dispose()


async def test_translation_endpoint_serves_stored_copy_and_english_fallback(api, monkeypatch):
    client, factory = api
    monkeypatch.setattr("app.services.article_translation_service.GeminiService", lambda: FakeGemini(configured=False))
    async with factory() as db:
        resource = await make_article(db)
        db.add(EducationalResourceTranslation(
            resource_id=resource.id, language="ml", title="ശീർഷകം", description="വിവരണം",
            article_content="# ശീർഷകം", source_hash=source_hash(resource),
        ))
        await db.commit()

    stored = await client.get(f"/api/v1/education/articles/{resource.id}/translation", params={"language": "ml"})
    assert stored.status_code == 200
    assert stored.json()["machine_translated"] is True and stored.json()["title"] == "ശീർഷകം"

    fallback = await client.get(f"/api/v1/education/articles/{resource.id}/translation", params={"language": "te"})
    assert fallback.status_code == 200
    assert fallback.json()["machine_translated"] is False and fallback.json()["article_content"] == ARTICLE

    missing = await client.get(f"/api/v1/education/articles/{uuid4()}/translation", params={"language": "te"})
    assert missing.status_code == 404


async def test_title_comes_from_the_translated_heading_when_gemini_leaves_it_in_english(db_session):
    resource = await make_article(db_session)

    class TitleUntouched(FakeGemini):
        async def translate_markdown(self, text: str, target_language: str) -> str | None:
            if text == resource.title:
                return text  # left in English
            return await super().translate_markdown(text, target_language)

    result = await ArticleTranslationService(db_session, TitleUntouched()).get(resource, "te")
    assert result["title"] == "Newborn Care [te]"


def test_best_title_prefers_the_translated_one():
    from app.services.article_translation_service import best_title

    assert best_title("Newborn Care", "ನವಜಾತ ಆರೈಕೆ") == "ನವಜಾತ ಆರೈಕೆ"
    assert best_title("ನವಜಾತ ಆರೈಕೆ", "Newborn Care") == "ನವಜಾತ ಆರೈಕೆ"
    assert best_title(None, "Newborn Care") == "Newborn Care"
