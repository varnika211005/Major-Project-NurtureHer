import multiprocessing
import os

# Render/Railway/Heroku tell the app which port to use through $PORT.
bind = os.getenv("GUNICORN_BIND") or f"0.0.0.0:{os.getenv('PORT', '8000')}"
# Each worker loads the full app (ML model, TF-IDF index), so small hosts (512 MB-1 GB) get 2 by
# default. Set GUNICORN_WORKERS for bigger machines (the old default was CPU*2+1).
workers = int(os.getenv("GUNICORN_WORKERS", str(min(2, multiprocessing.cpu_count() * 2 + 1))))
worker_class = "uvicorn.workers.UvicornWorker"
# Proxies whose X-Forwarded-For / X-Forwarded-Proto are trusted, so request.client is the real
# visitor IP (needed for per-IP rate limits). Use "*" only when the app is reachable solely
# through the host's proxy (Render, Railway); keep 127.0.0.1 when exposed directly.
forwarded_allow_ips = os.getenv("FORWARDED_ALLOW_IPS", "127.0.0.1")
worker_connections = int(os.getenv("GUNICORN_WORKER_CONNECTIONS", "1000"))
timeout = int(os.getenv("GUNICORN_TIMEOUT", "60"))
graceful_timeout = int(os.getenv("GUNICORN_GRACEFUL_TIMEOUT", "30"))
keepalive = int(os.getenv("GUNICORN_KEEPALIVE", "5"))
accesslog = "-"
errorlog = "-"
loglevel = os.getenv("LOG_LEVEL", "info").lower()
capture_output = True
preload_app = False

