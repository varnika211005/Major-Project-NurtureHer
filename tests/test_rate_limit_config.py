from app.api.routes import auth as auth_routes
from app.core import rate_limit


def test_development_keeps_flat_default_limits():
    assert not rate_limit.IS_PRODUCTION
    assert rate_limit.LOGIN_LIMIT == rate_limit.FORGOT_PASSWORD_LIMIT == rate_limit.RESET_PASSWORD_LIMIT == rate_limit.DEFAULT_LIMIT


def test_auth_routes_are_rate_limited():
    limited = set(rate_limit.limiter._route_limits)
    for fn in (auth_routes.login, auth_routes.admin_login, auth_routes.forgot_password, auth_routes.reset_password):
        assert f"{fn.__module__}.{fn.__name__}" in limited
