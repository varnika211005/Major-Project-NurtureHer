"""Disk-cached, rate-limited wrapper around the app's GeminiService for evaluation runs.

- Uses the production GeminiService (same prompts, same model fallback chain), so the
  evaluation measures what the app actually does.
- Every response is cached in eval/cache/gemini.jsonl with the model that produced it.
  The API key is never written or printed.
- Replay mode (no GEMINI_API_KEY, or NURTUREHER_EVAL_REPLAY=1): answers come only from the cache,
  no network call is made, and a cache miss stops the run instead of silently changing a result.
- httpx request logging is silenced because it would include the key in the URL.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import time
from collections import Counter
from pathlib import Path
from typing import Any

from eval.common import EVAL_DIR

for noisy in ("httpx", "httpcore"):
    logging.getLogger(noisy).setLevel(logging.WARNING)

from app.services.gemini_service import GeminiService  # noqa: E402

CACHE_PATH = EVAL_DIR / "cache" / "gemini.jsonl"
# Non-secret placeholder so app code that checks `gemini.api_key` takes the same branch it took
# when the cached responses were recorded. It is never sent anywhere in replay mode.
REPLAY_KEY = "replay-from-eval-cache"


class CacheMiss(SystemExit):
    pass


def replay_requested() -> bool:
    return os.environ.get("NURTUREHER_EVAL_REPLAY", "") == "1"


class CachedGemini:
    def __init__(self, min_interval_s: float = 4.5, cache_path: Path = CACHE_PATH) -> None:
        self._svc = GeminiService()
        self.replay = replay_requested() or not self._svc.is_configured
        # TranslationService and the safety classifier check `gemini.api_key`; keep it in memory only.
        self.api_key = REPLAY_KEY if self.replay else self._svc.api_key
        self.min_interval_s = min_interval_s
        self.cache_path = cache_path
        self.cache_path.parent.mkdir(parents=True, exist_ok=True)
        self._cache: dict[str, dict[str, Any]] = {}
        if self.cache_path.exists():
            for line in self.cache_path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    row = json.loads(line)
                    self._cache[row["key"]] = row
        self._last_call = 0.0
        self._lock = asyncio.Lock()
        self.models_used: Counter[str] = Counter()
        self.live_calls = 0
        self.cache_hits = 0
        self.failures = 0
        self.last_model: str | None = None  # model that produced the most recent output (None on failure)
        print(f"Gemini: {'replaying saved responses from ' + cache_path.name if self.replay else 'live API with cache'}"
              f" ({len(self._cache)} cached responses)")

    @staticmethod
    def _key(method: str, args: tuple, kwargs: dict) -> str:
        blob = json.dumps([method, list(args), kwargs], ensure_ascii=False, sort_keys=True)
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()

    async def _call(self, method: str, *args: Any, **kwargs: Any) -> Any:
        key = self._key(method, args, kwargs)
        if key in self._cache:
            self.cache_hits += 1
            row = self._cache[key]
            self.models_used[row.get("model") or "unknown"] += 1
            self.last_model = row.get("model")
            return row["output"]
        if self.replay:
            raise CacheMiss(
                f"Replay mode: no saved Gemini response for {method} (key {key[:12]}). "
                "Set GEMINI_API_KEY and unset NURTUREHER_EVAL_REPLAY to fetch it live."
            )
        async with self._lock:
            wait = self.min_interval_s - (time.monotonic() - self._last_call)
            if wait > 0:
                await asyncio.sleep(wait)
            output = None
            for attempt in range(3):
                try:
                    output = await getattr(self._svc, method)(*args, **kwargs)
                except (RuntimeError, ValueError):
                    output = None
                self._last_call = time.monotonic()
                if output:
                    break
                await asyncio.sleep(20 * (attempt + 1))  # back off on quota errors
            self.live_calls += 1
        if not output:
            self.failures += 1
            self.last_model = None
            return None
        model = GeminiService._cached_working_model
        row = {"key": key, "method": method, "model": model, "output": output}
        self._cache[key] = row
        self.models_used[model or "unknown"] += 1
        self.last_model = model
        with self.cache_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
        return output

    async def detect_language_code(self, text: str) -> str | None:
        return await self._call("detect_language_code", text)

    async def translate_to_english(self, text: str, source_language: str) -> str | None:
        return await self._call("translate_to_english", text, source_language)

    async def translate_text(self, text: str, target_language: str, source_language: str = "en") -> str | None:
        return await self._call("translate_text", text, target_language, source_language)

    async def generate_strict(self, prompt: str, *, temperature: float = 0.25, max_output_tokens: int = 2048) -> str | None:
        return await self._call("generate_strict", prompt, temperature=temperature, max_output_tokens=max_output_tokens)

    def stats(self) -> dict[str, Any]:
        return {
            "mode": "replay" if self.replay else "live+cache",
            "live_calls": self.live_calls,
            "cache_hits": self.cache_hits,
            "failures": self.failures,
            "models_used": dict(self.models_used),
        }
