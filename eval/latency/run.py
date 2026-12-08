"""Latency of the deterministic, on-server components (no network calls).

Measures, on the evaluation machine: safety gate per message, TF-IDF retrieval per query,
retriever index build, and exact SHAP explanation per PCOS screening.
Output: eval/results/latency/latency.csv
"""

from __future__ import annotations

import json
import time
import warnings

import numpy as np
import pandas as pd
from eval.common import RAG_QUESTIONS, ROOT, SAFETY_TESTSET, experiment_dirs, write_run_info

warnings.filterwarnings("ignore")

import joblib  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.ml.pcos_explain import explain_forest  # noqa: E402
from app.services.knowledge_retriever import KnowledgeRetriever  # noqa: E402
from app.services.safety import detect_urgent_symptoms  # noqa: E402

_, RESULTS_DIR = experiment_dirs("latency")


def timed(fn, items, repeats=5) -> np.ndarray:
    out = []
    for _ in range(repeats):
        for it in items:
            t0 = time.perf_counter()
            fn(it)
            out.append((time.perf_counter() - t0) * 1000)
    return np.array(out)


def row(name: str, ms: np.ndarray) -> dict:
    return {"component": name, "n_calls": ms.size, "median_ms": round(float(np.median(ms)), 3),
            "p95_ms": round(float(np.percentile(ms, 95)), 3), "max_ms": round(float(ms.max()), 3)}


def main() -> None:
    rows = []
    texts = pd.read_csv(SAFETY_TESTSET, encoding="utf-8")["text"].tolist()
    rows.append(row("Safety gate (detect_urgent_symptoms), per message", timed(detect_urgent_symptoms, texts, repeats=20)))

    builds = []
    for _ in range(5):
        t0 = time.perf_counter()
        retriever = KnowledgeRetriever()
        builds.append((time.perf_counter() - t0) * 1000)
    rows.append(row("Retriever index build (1,376 passages)", np.array(builds)))

    questions = [q["question"] for q in json.loads((RAG_QUESTIONS).read_text(encoding="utf-8"))["questions"]
                 if q["language"] == "en"]
    rows.append(row("TF-IDF retrieval (top-4), per English query", timed(lambda q: retriever.retrieve(q, top_k=4), questions)))

    model = joblib.load(ROOT / settings.pcos_model_path)
    rng = np.random.default_rng(0)
    samples = [[float(rng.integers(18, 45)), float(rng.uniform(17, 40)), float(rng.choice([2, 4])), float(rng.integers(2, 9)),
                *[float(v) for v in rng.integers(0, 2, size=5)]] for _ in range(20)]
    t0 = time.perf_counter()
    explain_forest(model, samples[0])  # first call extracts and caches the forest's leaf table
    rows.append(row("SHAP leaf-table build (one-off per process)", np.array([(time.perf_counter() - t0) * 1000])))
    rows.append(row("Exact SHAP explanation (closed form over 35,361 leaves), per screening",
                    timed(lambda x: explain_forest(model, x), samples, repeats=3)))
    rows.append(row("Random Forest predict_proba, per screening", timed(lambda x: model.predict_proba([x]), samples, repeats=1)))

    df = pd.DataFrame(rows)
    df.to_csv(RESULTS_DIR / "latency.csv", index=False)
    write_run_info(RESULTS_DIR, "latency", {"note": "single-process, CPU only, measured on the development laptop"})
    print(df.to_string(index=False))


if __name__ == "__main__":
    main()
