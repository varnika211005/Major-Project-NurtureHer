"""Tests for per-screening PCOS SHAP explanations and the period-duration input contract."""

import itertools
import json
from math import factorial

import numpy as np
import pytest
from pydantic import ValidationError
from sklearn.ensemble import RandomForestClassifier

from app.core.config import settings
from app.core.security import UserRole
from app.ml.model_loader import RuleBasedPCOSFallback, load_pcos_model
from app.ml.pcos_explain import explain_forest, top_contributions
from app.ml.prediction_service import PCOSPredictionService
from app.ml.preprocessing import FEATURE_ORDER, preprocess_pcos_features
from app.models.pcos import PCOSPrediction
from app.models.user import User
from app.schemas.health import PCOSPredictionRead, PCOSPredictRequest
from app.services.health import PCOSService


def payload(**overrides) -> PCOSPredictRequest:
    values = dict(age=29, bmi=31.0, cycle=4, cycle_length=6, weight_gain=True, hair_growth=True,
                  skin_darkening=False, hair_loss=False, pimples=True)
    values.update(overrides)
    return PCOSPredictRequest(**values)


def _reference_shapley(model, x: np.ndarray) -> np.ndarray:
    """Independent brute-force Shapley values of the path-dependent tree expectation."""

    def expectation(tree, node: int, subset: set[int]) -> float:
        if tree.children_left[node] == -1:
            value = tree.value[node, 0]
            return value[1] / value.sum()
        feat, left, right = tree.feature[node], tree.children_left[node], tree.children_right[node]
        if feat in subset:
            child = left if np.float32(x[feat]) <= tree.threshold[node] else right
            return expectation(tree, child, subset)
        cover = tree.weighted_n_node_samples
        return (cover[left] * expectation(tree, left, subset) + cover[right] * expectation(tree, right, subset)) / cover[node]

    n = len(x)

    def v(subset: set[int]) -> float:
        return float(np.mean([expectation(est.tree_, 0, subset) for est in model.estimators_]))

    phi = np.zeros(n)
    for j in range(n):
        others = [k for k in range(n) if k != j]
        for size in range(n):
            weight = factorial(size) * factorial(n - size - 1) / factorial(n)
            for subset in itertools.combinations(others, size):
                s = set(subset)
                phi[j] += weight * (v(s | {j}) - v(s))
    return phi


def test_period_duration_rejects_cycle_gap_values():
    assert payload(cycle_length=1).cycle_length == 1
    assert payload(cycle_length=15).cycle_length == 15
    for invalid in (0, 16, 28, 45):
        with pytest.raises(ValidationError):
            payload(cycle_length=invalid)


def test_explainer_matches_brute_force_shapley_on_small_forest():
    rng = np.random.default_rng(0)
    X = rng.normal(size=(120, 9))
    y = (X[:, 0] + 0.5 * X[:, 3] - X[:, 7] > 0).astype(int)
    model = RandomForestClassifier(n_estimators=3, max_depth=3, random_state=0).fit(X, y)
    x = X[5]
    base, phi = explain_forest(model, x.tolist())
    np.testing.assert_allclose(phi, _reference_shapley(model, x), atol=1e-9)
    assert base + phi.sum() == pytest.approx(model.predict_proba(x.reshape(1, -1))[0, 1], abs=1e-9)


def test_explanation_is_additive_for_deployed_model():
    model = load_pcos_model()
    for p in (payload(), payload(cycle=2, bmi=21.0, hair_growth=False, pimples=False, weight_gain=False)):
        features = preprocess_pcos_features(p)
        base, phi = explain_forest(model, features)
        assert base + phi.sum() == pytest.approx(model.predict_proba([features])[0][1], abs=1e-9)


def test_top_contributions_are_sorted_and_named():
    features = preprocess_pcos_features(payload())
    factors = top_contributions(load_pcos_model(), features, limit=3)
    assert factors is not None and len(factors) == 3
    magnitudes = [abs(f.shap_value) for f in factors]
    assert magnitudes == sorted(magnitudes, reverse=True)
    for f in factors:
        assert f.feature in FEATURE_ORDER
        assert f.value == features[FEATURE_ORDER.index(f.feature)]


def test_no_explanation_when_rule_based_fallback_is_active(monkeypatch, tmp_path):
    assert top_contributions(RuleBasedPCOSFallback(), preprocess_pcos_features(payload())) is None
    monkeypatch.setattr(settings, "pcos_model_path", str(tmp_path / "missing.pkl"))
    load_pcos_model.cache_clear()
    try:
        assert PCOSPredictionService().explain(payload()) is None
    finally:
        load_pcos_model.cache_clear()


def test_prediction_read_parses_stored_factors():
    stored = json.dumps([{"feature": "BMI", "value": 31.0, "shap_value": 0.12}])
    row = PCOSPredictionRead.model_validate({
        "id": "00000000-0000-0000-0000-000000000001", "risk_level": "high", "probability": 0.8,
        "recommendations": "r", "top_factors": stored, "created_at": "2026-12-02T00:00:00Z",
    })
    assert row.top_factors[0].feature == "BMI"
    legacy = PCOSPredictionRead.model_validate({
        "id": "00000000-0000-0000-0000-000000000002", "risk_level": "low", "probability": 0.1,
        "recommendations": "r", "top_factors": None, "created_at": "2026-12-02T00:00:00Z",
    })
    assert legacy.top_factors is None


async def test_pcos_service_stores_top_factors(db_session):
    user = User(email="pcos@example.com", name="Pcos User", password_hash="x", role=UserRole.MOTHER,
                preferred_language="en", is_active=True, is_verified=True)
    db_session.add(user)
    await db_session.commit()
    prediction = await PCOSService(db_session).predict(user, payload())
    stored = await db_session.get(PCOSPrediction, prediction.id)
    factors = json.loads(stored.top_factors)
    assert len(factors) == 3
    assert {"feature", "value", "shap_value"} <= set(factors[0])
    assert PCOSPredictionRead.model_validate(stored).top_factors[0].feature == factors[0]["feature"]


async def test_pcos_service_still_saves_when_explanation_fails(db_session, monkeypatch):
    user = User(email="pcos2@example.com", name="Pcos Two", password_hash="x", role=UserRole.MOTHER,
                preferred_language="en", is_active=True, is_verified=True)
    db_session.add(user)
    await db_session.commit()

    def boom(self, _payload):
        raise RuntimeError("explainer unavailable")

    monkeypatch.setattr(PCOSPredictionService, "explain", boom)
    prediction = await PCOSService(db_session).predict(user, payload())
    assert prediction.top_factors is None
    assert prediction.risk_level is not None
