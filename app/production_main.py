from fastapi import Request
from fastapi.middleware.gzip import GZipMiddleware

from app.infra.health import router as health_router
from app.infra.metrics import collect_infrastructure_metrics
from app.infra.response_cache import ResponseCacheMiddleware
from app.infra.security_headers import SecurityHeadersMiddleware
from app.main import app, require_metrics_access
from app.monitoring.metrics import metrics_response

STREAM_PATH_SUFFIXES = ("/care-alerts/stream",)


class StreamSafeGZipMiddleware(GZipMiddleware):
    """GZip everything except Server-Sent Event streams, which gzip would buffer and delay."""

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http" and scope.get("path", "").endswith(STREAM_PATH_SUFFIXES):
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)


if app.middleware_stack is None:
    app.add_middleware(StreamSafeGZipMiddleware, minimum_size=1024)
    app.add_middleware(ResponseCacheMiddleware, ttl_seconds=60)
    app.add_middleware(SecurityHeadersMiddleware)

existing_paths = {getattr(route, "path", "") for route in app.routes}
if "/ready" not in existing_paths:
    app.include_router(health_router)


@app.get("/metrics/infra", include_in_schema=False)
async def infrastructure_metrics(request: Request):
    require_metrics_access(request)
    await collect_infrastructure_metrics()
    return await metrics_response()
