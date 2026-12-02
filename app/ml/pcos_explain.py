"""Exact per-prediction SHAP values for the PCOS Random Forest, in plain NumPy.

Path-dependent TreeSHAP (Lundberg et al., 2020) defines the value of a feature coalition S as
v(S) = E[f(x) | x_S], where features in S follow x's branch and the others are averaged by training
cover. For one leaf l of one tree this expectation factorises over features:

    v_l(S) = c_l * prod_{j in S} a_lj * prod_{j not in S} b_lj

where c_l is the leaf's positive-class probability (divided by the number of trees), a_lj is 1 if x
satisfies every split on feature j along the root-to-leaf path (else 0), and b_lj is the product of
cover ratios at those splits (a = b = 1 for features not on the path). For such a product game the
Shapley value has a closed form,

    phi_i = sum_l c_l (a_li - b_li) * sum_k w_k [t^k] prod_{j != i} (b_lj + a_lj t),
    w_k = k! (n - k - 1)! / n!,

so we precompute the leaf intervals and b once per model, and at request time evaluate the
polynomials for all ~35k leaves at once. Results equal shap.TreeExplainer(feature_perturbation=
"tree_path_dependent"); eval/exp_d_pcos.py and tests/test_pcos_explain.py check this.

Keeping this in NumPy avoids shipping `shap`/`numba` in the API image, and gives the doctor portal
the same numbers that appear in the paper.
"""

from __future__ import annotations

from dataclasses import dataclass
from math import factorial
from typing import Any

import numpy as np

from app.ml.preprocessing import FEATURE_ORDER

N_FEATURES = len(FEATURE_ORDER)
_SHAPLEY_WEIGHTS = np.array(
    [factorial(k) * factorial(N_FEATURES - k - 1) / factorial(N_FEATURES) for k in range(N_FEATURES)]
)
# Hankel matrix H[p, q] = w_{p+q} (zero once p + q exceeds the largest coalition size n - 1).
_HANKEL = np.array(
    [[_SHAPLEY_WEIGHTS[p + q] if p + q < N_FEATURES else 0.0 for q in range(N_FEATURES + 1)] for p in range(N_FEATURES + 1)]
)


@dataclass(frozen=True)
class FeatureContribution:
    feature: str
    value: float
    shap_value: float

    def to_dict(self) -> dict[str, Any]:
        return {"feature": self.feature, "value": self.value, "shap_value": round(self.shap_value, 4)}


@dataclass(frozen=True)
class _ForestLeaves:
    weight: np.ndarray  # (L,) leaf positive-class probability / n_trees
    lower: np.ndarray  # (L, n) x_j must be  > lower  (from right turns)
    upper: np.ndarray  # (L, n) x_j must be <= upper  (from left turns)
    cover: np.ndarray  # (L, n) product of cover ratios of splits on feature j


def _collect_leaves(model: Any) -> _ForestLeaves:
    weights, lowers, uppers, covers = [], [], [], []
    n_trees = len(model.estimators_)
    for est in model.estimators_:
        tree = est.tree_
        value = tree.value[:, 0, :]
        cover = tree.weighted_n_node_samples
        stack = [(0, np.full(N_FEATURES, -np.inf), np.full(N_FEATURES, np.inf), np.ones(N_FEATURES))]
        while stack:
            node, lo, hi, b = stack.pop()
            left, right = tree.children_left[node], tree.children_right[node]
            if left == -1:
                weights.append(value[node, 1] / value[node].sum() / n_trees)
                lowers.append(lo)
                uppers.append(hi)
                covers.append(b)
                continue
            j, t = tree.feature[node], tree.threshold[node]
            lo_l, hi_l, b_l = lo.copy(), hi.copy(), b.copy()
            hi_l[j] = min(hi_l[j], t)
            b_l[j] *= cover[left] / cover[node]
            lo_r, hi_r, b_r = lo.copy(), hi.copy(), b.copy()
            lo_r[j] = max(lo_r[j], t)
            b_r[j] *= cover[right] / cover[node]
            stack.append((left, lo_l, hi_l, b_l))
            stack.append((right, lo_r, hi_r, b_r))
    return _ForestLeaves(np.array(weights), np.array(lowers), np.array(uppers), np.array(covers))


_CACHE: dict[int, tuple[Any, _ForestLeaves]] = {}


def _forest_leaves(model: Any) -> _ForestLeaves:
    cached = _CACHE.get(id(model))
    if cached is None or cached[0] is not model:
        cached = (model, _collect_leaves(model))
        _CACHE.clear()
        _CACHE[id(model)] = cached
    return cached[1]


def explain_forest(model: Any, features: list[float]) -> tuple[float, np.ndarray]:
    """Return (base_value, shap_values) for the positive class of a fitted RandomForestClassifier."""
    # sklearn trees compare float32 inputs against thresholds; match that exactly.
    x = np.asarray(features, dtype=np.float32).astype(np.float64)
    if x.shape != (N_FEATURES,):
        raise ValueError(f"Expected {N_FEATURES} features, received {x.shape}")
    leaves = _forest_leaves(model)
    a = ((x > leaves.lower) & (x <= leaves.upper)).astype(np.float64)  # (L, n)
    b = leaves.cover
    base = float(np.sum(leaves.weight * np.prod(b, axis=1)))

    # prefix[j] = prod_{k<j} (b_k + a_k t), suffix[j] = prod_{k>=j} (b_k + a_k t), as coefficient arrays.
    n_leaves, width = a.shape[0], N_FEATURES + 1
    prefix = np.zeros((N_FEATURES + 1, n_leaves, width))
    suffix = np.zeros((N_FEATURES + 1, n_leaves, width))
    prefix[0, :, 0] = 1.0
    suffix[N_FEATURES, :, 0] = 1.0
    for j in range(N_FEATURES):
        prefix[j + 1] = b[:, j, None] * prefix[j]
        prefix[j + 1, :, 1:] += a[:, j, None] * prefix[j, :, :-1]
    for j in range(N_FEATURES - 1, -1, -1):
        suffix[j] = b[:, j, None] * suffix[j + 1]
        suffix[j, :, 1:] += a[:, j, None] * suffix[j + 1, :, :-1]

    # sum_k w_k [t^k](prefix_i * suffix_{i+1}) = prefix_i^T H suffix_{i+1}, with H[p, q] = w_{p+q}.
    phi = np.empty(N_FEATURES)
    for i in range(N_FEATURES):
        weighted = ((prefix[i] @ _HANKEL) * suffix[i + 1]).sum(axis=1)
        phi[i] = np.sum(leaves.weight * (a[:, i] - b[:, i]) * weighted)
    return base, phi


def top_contributions(model: Any, features: list[float], limit: int = 3) -> list[FeatureContribution] | None:
    """Largest absolute SHAP contributions for one screening, or None if the model is not a forest."""
    if not hasattr(model, "estimators_"):
        return None
    _, phi = explain_forest(model, features)
    order = np.argsort(-np.abs(phi))[:limit]
    return [FeatureContribution(FEATURE_ORDER[i], float(features[i]), float(phi[i])) for i in order]
