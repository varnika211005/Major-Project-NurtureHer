import pytest

from scripts.seed import DEV_FALLBACK_PASSWORD, SeedConfigError, is_strong_password, resolve_seed_passwords

STRONG_DEMO = "Demo-Strong-Pass-2026"
STRONG_ADMIN = "Admin-Other-Pass-2026"


def test_development_keeps_fallback_for_all_accounts():
    assert resolve_seed_passwords("development", {}) == (DEV_FALLBACK_PASSWORD, DEV_FALLBACK_PASSWORD)


def test_development_admin_follows_demo_password_when_unset():
    assert resolve_seed_passwords("development", {"NURTUREHER_DEMO_PASSWORD": "LocalPass1!"}) == ("LocalPass1!", "LocalPass1!")


def test_production_requires_demo_password():
    with pytest.raises(SeedConfigError, match="NURTUREHER_DEMO_PASSWORD"):
        resolve_seed_passwords("production", {"NURTUREHER_ADMIN_PASSWORD": STRONG_ADMIN})


def test_production_rejects_fallback_password():
    env = {"NURTUREHER_DEMO_PASSWORD": DEV_FALLBACK_PASSWORD, "NURTUREHER_ADMIN_PASSWORD": STRONG_ADMIN}
    with pytest.raises(SeedConfigError):
        resolve_seed_passwords("production", env)


def test_production_requires_separate_admin_password():
    with pytest.raises(SeedConfigError, match="NURTUREHER_ADMIN_PASSWORD"):
        resolve_seed_passwords("production", {"NURTUREHER_DEMO_PASSWORD": STRONG_DEMO})
    with pytest.raises(SeedConfigError, match="differ"):
        resolve_seed_passwords("production", {"NURTUREHER_DEMO_PASSWORD": STRONG_DEMO, "NURTUREHER_ADMIN_PASSWORD": STRONG_DEMO})


def test_production_accepts_strong_distinct_passwords():
    env = {"NURTUREHER_DEMO_PASSWORD": STRONG_DEMO, "NURTUREHER_ADMIN_PASSWORD": STRONG_ADMIN}
    assert resolve_seed_passwords("Production", env) == (STRONG_DEMO, STRONG_ADMIN)


@pytest.mark.parametrize("value", ["short1!A", "alllowercase-123", "NoDigitsHere!!", "NoSymbols12345", "password123!"])
def test_weak_passwords_rejected(value):
    assert not is_strong_password(value)
