"""Extra latency the second-stage safety classifier adds per message (live calls, no cache, no retries).

Times assess_message_safety with the production GeminiService on the dev messages that reach the
classifier, one call every 15 s. Messages decided by the keyword gate make no classifier call; they
are timed too. Dev split only: the held-out messages are not used.

Outputs: eval/results/safety/safety_classifier_latency_calls.csv, safety_classifier_latency.csv, run info.
"""

from __future__ import annotations

import asyncio
import logging
import time

import numpy as np
import pandas as pd
from eval.common import experiment_dirs, write_run_info

logging.getLogger("httpx").setLevel(logging.WARNING)

from app.services.gemini_service import GeminiService  # noqa: E402
from app.services.safety_classifier import assess_message_safety  # noqa: E402

_, RESULTS_DIR = experiment_dirs("safety")

INTERVAL_S = 15.0


async def run(df: pd.DataFrame) -> pd.DataFrame:
    service = GeminiService()
    rows = []
    for r in df.itertuples():
        is_call = r.clf_source != "keyword"
        t0 = time.perf_counter()
        verdict = await assess_message_safety(r.text, r.english_query, service)
        elapsed = time.perf_counter() - t0
        rows.append({"id": r.id, "source": verdict.source, "detail": verdict.detail, "seconds": round(elapsed, 4),
                     "model": GeminiService._cached_working_model if is_call and verdict.source == "classifier" else None})
        if is_call:
            await asyncio.sleep(max(0.0, INTERVAL_S - elapsed))
    return pd.DataFrame(rows)


def summary(name: str, seconds: pd.Series) -> dict:
    return {"group": name, "n": len(seconds), "median_s": round(float(seconds.median()), 3),
            "p95_s": round(float(np.percentile(seconds, 95)), 3), "max_s": round(float(seconds.max()), 3)}


def main() -> None:
    calls = asyncio.run(run(pd.read_csv(RESULTS_DIR / "safety_v2_dev_predictions.csv", encoding="utf-8")))
    calls.to_csv(RESULTS_DIR / "safety_classifier_latency_calls.csv", index=False)
    reached = calls[calls.source != "keyword"]
    rows = [summary("messages that reach the classifier", reached.seconds),
            summary("decided by keyword gate", calls[calls.source == "keyword"].seconds),
            summary("all dev messages", calls.seconds)]
    rows += [summary(f"answered by {m}", g.seconds) for m, g in reached.groupby("model")]
    out = pd.DataFrame(rows)
    out.to_csv(RESULTS_DIR / "safety_classifier_latency.csv", index=False)
    write_run_info(RESULTS_DIR, "safety_classifier_latency", {"split": "dev", "interval_s": INTERVAL_S, "sources": calls.source.value_counts().to_dict()})
    print(out.to_string(index=False))


if __name__ == "__main__":
    main()
