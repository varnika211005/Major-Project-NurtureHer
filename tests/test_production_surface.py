"""Production hides /docs, /openapi.json and /metrics; checked in a subprocess so the
production settings do not leak into the rest of the suite."""

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SCRIPT = """
from fastapi.testclient import TestClient
from app.production_main import app
c = TestClient(app)
print(c.get("/docs").status_code, c.get("/openapi.json").status_code, c.get("/redoc").status_code,
      c.get("/metrics").status_code, c.get("/metrics", headers={"Authorization": "Bearer wrong"}).status_code,
      c.get("/metrics", headers={"Authorization": "Bearer metrics-secret"}).status_code,
      c.get("/metrics/infra").status_code, c.get("/health").status_code)
"""


def test_production_hides_docs_and_protects_metrics(tmp_path):
    env = {
        **os.environ,
        "ENVIRONMENT": "production",
        "DATABASE_URL": f"sqlite+aiosqlite:///{(tmp_path / 'prod.db').as_posix()}",
        "REDIS_URL": "redis://127.0.0.1:6399/0",
        "METRICS_TOKEN": "metrics-secret",
        "PYTHONPATH": str(ROOT),
    }
    result = subprocess.run([sys.executable, "-c", SCRIPT], cwd=ROOT, env=env, capture_output=True, text=True, timeout=120)
    assert result.returncode == 0, result.stderr[-2000:]
    assert result.stdout.strip().splitlines()[-1] == "404 404 404 404 404 200 404 200"
