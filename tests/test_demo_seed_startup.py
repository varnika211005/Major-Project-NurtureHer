import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.main as main_module
import scripts.seed as seed
from app.core.config import Settings
from app.core.database import Base
from app.core.security import verify_password
from app.models.user import User


@pytest.fixture
async def seed_db(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    dev_settings = Settings(_env_file=None, environment="development")
    monkeypatch.setattr(seed, "engine", engine)
    monkeypatch.setattr(seed, "AsyncSessionLocal", factory)
    monkeypatch.setattr(seed, "settings", dev_settings)
    monkeypatch.setattr(main_module, "settings", dev_settings)
    monkeypatch.delenv("NURTUREHER_DEMO_PASSWORD", raising=False)
    monkeypatch.delenv("NURTUREHER_ADMIN_PASSWORD", raising=False)
    yield factory
    await engine.dispose()


async def test_startup_creates_demo_users_once_and_keeps_edits(seed_db):
    await main_module.seed_demo_users()
    async with seed_db() as db:
        users = {u.email: u for u in await db.scalars(select(User))}
        assert set(users) == set(seed.DEMO_EMAILS)
        mother = users["mother@nurtureher.com"]
        assert verify_password(seed.DEV_FALLBACK_PASSWORD, mother.password_hash)
        mother.age = 35
        await db.commit()

    await main_module.seed_demo_users()
    async with seed_db() as db:
        assert await db.scalar(select(func.count()).select_from(User)) == len(seed.DEMO_EMAILS)
        assert await db.scalar(select(User.age).where(User.email == "mother@nurtureher.com")) == 35


@pytest.mark.parametrize("environment", ["production", "staging", None])
async def test_startup_does_not_seed_outside_explicit_development(seed_db, monkeypatch, environment):
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    overrides = {} if environment is None else {"environment": environment}
    monkeypatch.setattr(main_module, "settings", Settings(_env_file=None, **overrides))
    await main_module.seed_demo_users()
    async with seed_db() as db:
        assert await db.scalar(select(func.count()).select_from(User)) == 0


async def test_seed_failure_does_not_stop_startup(seed_db, monkeypatch):
    async def boom():
        raise RuntimeError("seed broke")

    monkeypatch.setattr(seed, "seed_demo_if_missing", boom)
    await main_module.seed_demo_users()
