"""Shared paths, seeds and statistics helpers for the NurtureHer evaluation."""

from __future__ import annotations

import json
import os
import platform
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

EVAL_DIR = ROOT / "eval"
RESULTS_ROOT = EVAL_DIR / "results"

SEED = 42

# Shared test sets (the language-ID and latency experiments reuse the safety messages).
SAFETY_TESTSET = EVAL_DIR / "safety" / "data" / "safety_testset.csv"
SAFETY_SPLIT = EVAL_DIR / "safety" / "data" / "safety_split.csv"
RAG_QUESTIONS = EVAL_DIR / "retrieval" / "data" / "rag_questions.json"


def experiment_dirs(name: str) -> tuple[Path, Path]:
    """Return (data_dir, results_dir) for one experiment; results_dir holds tables and figures."""
    data_dir = EVAL_DIR / name / "data"
    results_dir = RESULTS_ROOT / name
    results_dir.mkdir(parents=True, exist_ok=True)
    return data_dir, results_dir


def bootstrap_ci(values: np.ndarray, n_boot: int = 10_000, alpha: float = 0.05, seed: int = SEED) -> tuple[float, float]:
    """Percentile bootstrap CI for the mean of per-item scores."""
    values = np.asarray(values, dtype=float)
    if values.size == 0:
        return (float("nan"), float("nan"))
    rng = np.random.default_rng(seed)
    means = values[rng.integers(0, values.size, size=(n_boot, values.size))].mean(axis=1)
    return float(np.quantile(means, alpha / 2)), float(np.quantile(means, 1 - alpha / 2))


def paired_permutation_p(a: np.ndarray, b: np.ndarray, n_perm: int = 10_000, seed: int = SEED) -> float:
    """Two-sided paired sign-flip permutation test on per-item differences."""
    diff = np.asarray(a, dtype=float) - np.asarray(b, dtype=float)
    observed = abs(diff.mean())
    if observed == 0:
        return 1.0
    rng = np.random.default_rng(seed)
    signs = rng.choice([-1.0, 1.0], size=(n_perm, diff.size))
    null = np.abs((signs * diff).mean(axis=1))
    return float((np.sum(null >= observed) + 1) / (n_perm + 1))


def write_run_info(results_dir: Path, name: str, extra: dict | None = None) -> None:
    """Record when and with what software an experiment ran (no secrets)."""
    import importlib.metadata as md

    pkgs = {}
    for pkg in ("numpy", "scipy", "scikit-learn", "pandas", "xgboost", "shap", "rank-bm25", "langdetect", "lingua-language-detector"):
        try:
            pkgs[pkg] = md.version(pkg)
        except md.PackageNotFoundError:
            pass
    info = {
        "experiment": name,
        "utc_time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "python": platform.python_version(),
        "platform": platform.platform(),
        "seed": SEED,
        "packages": pkgs,
        **(extra or {}),
    }
    (results_dir / f"{name}_run_info.json").write_text(json.dumps(info, indent=2), encoding="utf-8")


def markdown_table(df, floatfmt: str = "{:.4g}") -> str:
    """Render a DataFrame as a GitHub markdown table (no tabulate dependency)."""

    def cell(v) -> str:
        if isinstance(v, float):
            return "" if np.isnan(v) else floatfmt.format(v)
        return str(v).replace("|", "\\|").replace("\n", " ")

    header = "| " + " | ".join(map(str, df.columns)) + " |"
    sep = "|" + "|".join("---" for _ in df.columns) + "|"
    rows = ["| " + " | ".join(cell(v) for v in row) + " |" for row in df.itertuples(index=False)]
    return "\n".join([header, sep, *rows]) + "\n"


PCOS_DEFAULT = EVAL_DIR / "pcos" / "data" / "PCOS_extended_dataset.csv"


def pcos_dataset_path() -> Path:
    """PCOS CSV location: $PCOS_DATASET, else eval/pcos/data/ (filled by eval/pcos/download_data.py)."""
    configured = os.environ.get("PCOS_DATASET")
    return Path(configured) if configured else PCOS_DEFAULT
