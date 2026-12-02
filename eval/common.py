"""Shared paths and statistics helpers for the NurtureHer evaluation scripts."""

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
DATA_DIR = EVAL_DIR / "data"
RESULTS_DIR = EVAL_DIR / "results"
FIG_DIR = EVAL_DIR / "figures"
for _d in (DATA_DIR, RESULTS_DIR, FIG_DIR):
    _d.mkdir(parents=True, exist_ok=True)

SEED = 42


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


def write_run_info(name: str, extra: dict | None = None) -> None:
    """Record when and with what software an experiment ran (no secrets)."""
    import importlib.metadata as md

    pkgs = {}
    for pkg in ("numpy", "scikit-learn", "pandas", "xgboost", "shap", "rank-bm25", "langdetect", "lingua-language-detector"):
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
    (RESULTS_DIR / f"{name}_run_info.json").write_text(json.dumps(info, indent=2), encoding="utf-8")


def pcos_dataset_path() -> Path:
    configured = os.environ.get("PCOS_DATASET")
    if configured:
        return Path(configured)
    return Path.home() / "Desktop" / "projects" / "nutureherdocs" / "dataset" / "archive" / "PCOS_extended_dataset.csv"
