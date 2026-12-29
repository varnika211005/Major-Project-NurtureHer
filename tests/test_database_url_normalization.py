import pytest

from app.core.config import Settings, to_async_database_url, to_sync_database_url


@pytest.mark.parametrize(
    ("raw", "async_url", "sync_url"),
    [
        ("postgres://u:p@host:5432/db", "postgresql+asyncpg://u:p@host:5432/db", "postgresql://u:p@host:5432/db"),
        ("postgresql://u:p@host/db", "postgresql+asyncpg://u:p@host/db", "postgresql://u:p@host/db"),
        ("postgresql+asyncpg://u:p@host/db", "postgresql+asyncpg://u:p@host/db", "postgresql://u:p@host/db"),
        ("postgres://u:p@host/db?sslmode=require", "postgresql+asyncpg://u:p@host/db?ssl=require", "postgresql://u:p@host/db?sslmode=require"),
    ],
)
def test_url_rewrites(raw, async_url, sync_url):
    assert to_async_database_url(raw) == async_url
    assert to_sync_database_url(raw) == sync_url
    assert to_sync_database_url(to_async_database_url(raw)) == sync_url


def test_sqlite_untouched():
    url = "sqlite+aiosqlite:///./nurtureher.db"
    assert to_async_database_url(url) == url and to_sync_database_url(url) == url


def test_sync_url_derived_from_single_database_url(monkeypatch):
    monkeypatch.delenv("SYNC_DATABASE_URL", raising=False)  # CI sets it
    settings = Settings(_env_file=None, database_url="postgres://u:p@render-host/db")
    assert settings.database_url == "postgresql+asyncpg://u:p@render-host/db"
    assert settings.sync_database_url == "postgresql://u:p@render-host/db"


def test_explicit_sync_url_kept():
    settings = Settings(_env_file=None, database_url="postgres://u:p@a/db", sync_database_url="postgres://u:p@b/db")
    assert settings.sync_database_url == "postgresql://u:p@b/db"
