"""Shared slowapi limiter.

Development keeps the original behaviour: in-memory counters and a flat 100/minute for every route,
auth routes included. In production the counters live in Redis (shared by all workers and instances,
falling back to memory if Redis is briefly unreachable) and the auth routes get strict per-IP limits.
The client IP comes from ``request.client``, which Gunicorn/Uvicorn rewrites from X-Forwarded-For
only for proxies listed in FORWARDED_ALLOW_IPS.
"""

from slowapi import Limiter
from slowapi.util import get_remote_address

from app.core.config import settings

IS_PRODUCTION = settings.environment.lower() == "production"
DEFAULT_LIMIT = "100/minute"

LOGIN_LIMIT = settings.rate_limit_login if IS_PRODUCTION else DEFAULT_LIMIT
FORGOT_PASSWORD_LIMIT = settings.rate_limit_forgot_password if IS_PRODUCTION else DEFAULT_LIMIT
RESET_PASSWORD_LIMIT = settings.rate_limit_reset_password if IS_PRODUCTION else DEFAULT_LIMIT

limiter = Limiter(
    key_func=get_remote_address,
    default_limits=[DEFAULT_LIMIT],
    storage_uri=settings.redis_url if IS_PRODUCTION else "memory://",
    in_memory_fallback_enabled=IS_PRODUCTION,
    key_prefix="nurtureher-ratelimit",
)
