"""Experiment (d): PCOS classifier comparison, leakage check, risk-band calibration and SHAP.

Outputs (eval/results/pcos/):
  pcos_cv_folds.csv           per-fold metrics for every model x CV scheme x repeat
  pcos_cv_summary.csv         mean and SD over 5 repeats x 5 folds
  pcos_significance.csv       RF vs each model, corrected resampled t-test on ROC-AUC
  pcos_risk_bands.csv         observed PCOS rate inside the app's LOW/MODERATE/HIGH bands
  pcos_shap_importance.csv    mean |SHAP| per feature (deployed model)
  pcos_shap_validation.csv    NumPy explainer vs shap.TreeExplainer agreement
  pcos_roc.png, pcos_calibration.png, pcos_shap_beeswarm.png, pcos_shap_bar.png
"""

from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
from eval.common import ROOT, SEED, experiment_dirs, pcos_dataset_path, write_run_info

warnings.filterwarnings("ignore", category=UserWarning)

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from scipy import stats  # noqa: E402
from sklearn.base import clone  # noqa: E402
from sklearn.ensemble import RandomForestClassifier  # noqa: E402
from sklearn.linear_model import LogisticRegression  # noqa: E402
from sklearn.metrics import accuracy_score, brier_score_loss, f1_score, precision_score, recall_score, roc_auc_score, roc_curve  # noqa: E402
from sklearn.model_selection import StratifiedGroupKFold, StratifiedKFold  # noqa: E402
from sklearn.pipeline import make_pipeline  # noqa: E402
from sklearn.preprocessing import StandardScaler  # noqa: E402
from sklearn.svm import SVC  # noqa: E402
from xgboost import XGBClassifier  # noqa: E402

from app.ml.pcos_explain import explain_forest  # noqa: E402
from app.ml.preprocessing import FEATURE_ORDER  # noqa: E402

_, RESULTS_DIR = experiment_dirs("pcos")

COLUMNS = [
    " Age (yrs)", "BMI", "Cycle(R/I)", "Cycle length(days)", "Weight gain(Y/N)",
    "hair growth(Y/N)", "Skin darkening (Y/N)", "Hair loss(Y/N)", "Pimples(Y/N)",
]
N_REPEATS = 5
N_FOLDS = 5
BANDS = [("LOW", 0.0, 0.35), ("MODERATE", 0.35, 0.65), ("HIGH", 0.65, 1.0001)]


def models() -> dict:
    return {
        "Random Forest": RandomForestClassifier(n_estimators=200, class_weight="balanced", random_state=SEED, n_jobs=-1),
        "Logistic Regression": make_pipeline(StandardScaler(), LogisticRegression(max_iter=5000, class_weight="balanced")),
        "SVM (RBF)": make_pipeline(StandardScaler(), SVC(kernel="rbf", probability=True, class_weight="balanced", random_state=SEED)),
        "XGBoost": XGBClassifier(
            n_estimators=300, max_depth=4, learning_rate=0.05, subsample=0.9, colsample_bytree=0.9,
            eval_metric="logloss", random_state=SEED, n_jobs=-1,
        ),
    }


def load() -> pd.DataFrame:
    df = pd.read_csv(pcos_dataset_path(), encoding="utf-8-sig")
    before = len(df)
    df = df[df["Cycle(R/I)"].isin([2, 4])].reset_index(drop=True)  # same exclusion as the deployed model (cycle code 5)
    print(f"Loaded {before} rows; kept {len(df)} after dropping cycle code 5; {df['Patient File No.'].nunique()} distinct patients")
    return df


def splitter(scheme: str, repeat: int):
    if scheme == "stratified":
        return StratifiedKFold(n_splits=N_FOLDS, shuffle=True, random_state=SEED + repeat)
    return StratifiedGroupKFold(n_splits=N_FOLDS, shuffle=True, random_state=SEED + repeat)


def corrected_t_test(diffs: np.ndarray, n_train: int, n_test: int) -> tuple[float, float]:
    """Nadeau & Bengio (2003) corrected resampled t-test for repeated k-fold CV."""
    k = diffs.size
    var = diffs.var(ddof=1)
    if var == 0:
        return float("nan"), 1.0
    t = diffs.mean() / np.sqrt((1 / k + n_test / n_train) * var)
    p = 2 * stats.t.sf(abs(t), df=k - 1)
    return float(t), float(p)


def run_cv(df: pd.DataFrame):
    X = df[COLUMNS].to_numpy(dtype=float)
    y = df["PCOS (Y/N)"].to_numpy(dtype=int)
    groups = df["Patient File No."].astype(str).to_numpy()
    rows = []
    oof = {}  # (scheme, model) -> out-of-fold probabilities from repeat 0
    for scheme in ("stratified", "grouped"):
        for repeat in range(N_REPEATS):
            folds = list(splitter(scheme, repeat).split(X, y, groups))
            if scheme == "grouped":
                for tr, te in folds:
                    assert not set(groups[tr]) & set(groups[te]), "patient leaked across grouped folds"
            for name, base in models().items():
                proba_all = np.zeros(len(y))
                for fold, (tr, te) in enumerate(folds):
                    model = clone(base)
                    model.fit(X[tr], y[tr])
                    proba = model.predict_proba(X[te])[:, 1]
                    pred = (proba >= 0.5).astype(int)
                    proba_all[te] = proba
                    rows.append({
                        "scheme": scheme, "repeat": repeat, "fold": fold, "model": name,
                        "n_train": len(tr), "n_test": len(te),
                        "accuracy": accuracy_score(y[te], pred),
                        "precision": precision_score(y[te], pred, zero_division=0),
                        "recall": recall_score(y[te], pred),
                        "f1": f1_score(y[te], pred),
                        "roc_auc": roc_auc_score(y[te], proba),
                        "brier": brier_score_loss(y[te], proba),
                    })
                if repeat == 0:
                    oof[(scheme, name)] = proba_all
            print(f"  {scheme} repeat {repeat + 1}/{N_REPEATS} done")
    return pd.DataFrame(rows), oof, y


def summarise(folds: pd.DataFrame) -> pd.DataFrame:
    metrics = ["accuracy", "precision", "recall", "f1", "roc_auc", "brier"]
    agg = folds.groupby(["scheme", "model"])[metrics].agg(["mean", "std"])
    agg.columns = [f"{m}_{s}" for m, s in agg.columns]
    return agg.reset_index().round(4)


def significance(folds: pd.DataFrame) -> pd.DataFrame:
    out = []
    for scheme in ("stratified", "grouped"):
        sub = folds[folds.scheme == scheme]
        rf = sub[sub.model == "Random Forest"].sort_values(["repeat", "fold"])
        for name in ("Logistic Regression", "SVM (RBF)", "XGBoost"):
            other = sub[sub.model == name].sort_values(["repeat", "fold"])
            diffs = rf["roc_auc"].to_numpy() - other["roc_auc"].to_numpy()
            t, p = corrected_t_test(diffs, int(rf["n_train"].mean()), int(rf["n_test"].mean()))
            out.append({"scheme": scheme, "comparison": f"Random Forest vs {name}", "mean_auc_diff": round(diffs.mean(), 4),
                        "t": round(t, 3), "p_value": round(p, 4), "k_folds": diffs.size})
    return pd.DataFrame(out)


def risk_bands(proba: np.ndarray, y: np.ndarray) -> pd.DataFrame:
    rows = []
    for band, lo, hi in BANDS:
        mask = (proba >= lo) & (proba < hi)
        n = int(mask.sum())
        rows.append({"band": band, "range": f"[{lo:.2f}, {min(hi, 1):.2f}{']' if hi > 1 else ')'}", "n": n,
                     "share_of_records": round(n / len(y), 4),
                     "observed_pcos_rate": round(float(y[mask].mean()), 4) if n else float("nan"),
                     "mean_predicted": round(float(proba[mask].mean()), 4) if n else float("nan")})
    return pd.DataFrame(rows)


def plot_roc(oof: dict, y: np.ndarray, summary: pd.DataFrame) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(10, 4.4), sharey=True)
    for ax, scheme, title in zip(axes, ("stratified", "grouped"), ("Stratified 5-fold (records)", "Grouped 5-fold (patients)")):
        for name in models():
            fpr, tpr, _ = roc_curve(y, oof[(scheme, name)])
            auc = summary[(summary.scheme == scheme) & (summary.model == name)]["roc_auc_mean"].iloc[0]
            ax.plot(fpr, tpr, label=f"{name} (AUC {auc:.3f})", linewidth=1.6)
        ax.plot([0, 1], [0, 1], linestyle="--", color="grey", linewidth=0.8)
        ax.set_title(title)
        ax.set_xlabel("False positive rate")
        ax.legend(loc="lower right", fontsize=8)
    axes[0].set_ylabel("True positive rate")
    fig.tight_layout()
    fig.savefig(RESULTS_DIR / "pcos_roc.png", dpi=300)
    plt.close(fig)


def _calibration_curve(y: np.ndarray, proba: np.ndarray, n_bins: int) -> tuple[np.ndarray, np.ndarray]:
    """sklearn.calibration.calibration_curve(strategy="quantile"), with a NumPy copy of the same binning.

    The copy is used only where Windows Smart App Control blocks the compiled sklearn.isotonic module
    that sklearn.calibration imports; the figure is identical either way.
    """
    try:
        from sklearn.calibration import calibration_curve

        return calibration_curve(y, proba, n_bins=n_bins, strategy="quantile")
    except ImportError:
        bins = np.percentile(proba, np.linspace(0, 100, n_bins + 1))
        binids = np.searchsorted(bins[1:-1], proba)
        sums = np.bincount(binids, weights=proba, minlength=len(bins))
        trues = np.bincount(binids, weights=y, minlength=len(bins))
        totals = np.bincount(binids, minlength=len(bins))
        nz = totals != 0
        return trues[nz] / totals[nz], sums[nz] / totals[nz]


def plot_calibration(proba: np.ndarray, y: np.ndarray) -> None:
    frac_pos, mean_pred = _calibration_curve(y, proba, n_bins=10)
    fig, ax = plt.subplots(figsize=(4.6, 4.4))
    ax.plot([0, 1], [0, 1], linestyle="--", color="grey", linewidth=0.8, label="Perfect calibration")
    ax.plot(mean_pred, frac_pos, marker="o", label="Random Forest (grouped CV)")
    for _, lo, _hi in BANDS[1:]:
        ax.axvline(lo, color="#c2410c", linestyle=":", linewidth=1)
    ax.set_xlabel("Mean predicted probability")
    ax.set_ylabel("Observed PCOS fraction")
    ax.legend(loc="upper left", fontsize=8)
    fig.tight_layout()
    fig.savefig(RESULTS_DIR / "pcos_calibration.png", dpi=300)
    plt.close(fig)


def _import_shap():
    """Import shap on machines where Windows Smart App Control blocks sklearn.cluster's DLL.

    shap imports sklearn.cluster.KMeans only for its optional `shap.kmeans` background
    summariser, which TreeExplainer never uses. If that import is blocked we register a
    placeholder module so the rest of shap loads; results are unaffected.
    """
    import sys
    import types

    try:
        import sklearn.cluster  # noqa: F401
    except ImportError:
        placeholder = types.ModuleType("sklearn.cluster")
        placeholder.KMeans = None
        sys.modules["sklearn.cluster"] = placeholder
    import shap

    return shap


def run_shap(df: pd.DataFrame) -> None:
    import joblib

    shap = _import_shap()

    from app.core.config import settings

    model = joblib.load(ROOT / settings.pcos_model_path)
    X = df[COLUMNS].to_numpy(dtype=float)
    explainer = shap.TreeExplainer(model, feature_perturbation="tree_path_dependent")
    raw = explainer.shap_values(X, check_additivity=False)
    sv = raw[:, :, 1] if np.ndim(raw) == 3 else raw[1]
    names = list(FEATURE_ORDER)

    importance = pd.DataFrame({"feature": names, "mean_abs_shap": np.abs(sv).mean(axis=0)})
    importance = importance.sort_values("mean_abs_shap", ascending=False).round(5)
    importance.to_csv(RESULTS_DIR / "pcos_shap_importance.csv", index=False)

    # Check the in-app NumPy explainer against the reference implementation.
    rng = np.random.default_rng(SEED)
    idx = rng.choice(len(X), size=100, replace=False)
    diffs, additivity = [], []
    for i in idx:
        base, phi = explain_forest(model, X[i].tolist())
        diffs.append(np.abs(phi - sv[i]).max())
        additivity.append(abs(base + phi.sum() - model.predict_proba(X[i : i + 1])[0, 1]))
    pd.DataFrame([{
        "samples_checked": len(idx),
        "max_abs_diff_vs_shap": float(np.max(diffs)),
        "mean_abs_diff_vs_shap": float(np.mean(diffs)),
        "max_additivity_error": float(np.max(additivity)),
    }]).to_csv(RESULTS_DIR / "pcos_shap_validation.csv", index=False)

    explanation = shap.Explanation(values=sv, data=X, feature_names=names)
    np.random.seed(SEED)  # the beeswarm jitters points with NumPy's global RNG
    plt.figure()
    shap.plots.beeswarm(explanation, max_display=9, show=False)
    plt.tight_layout()
    plt.savefig(RESULTS_DIR / "pcos_shap_beeswarm.png", dpi=300)
    plt.close("all")
    plt.figure()
    shap.plots.bar(explanation, max_display=9, show=False)
    plt.tight_layout()
    plt.savefig(RESULTS_DIR / "pcos_shap_bar.png", dpi=300)
    plt.close("all")


def main() -> None:
    df = load()
    folds, oof, y = run_cv(df)
    folds.round(5).to_csv(RESULTS_DIR / "pcos_cv_folds.csv", index=False)
    summary = summarise(folds)
    summary.to_csv(RESULTS_DIR / "pcos_cv_summary.csv", index=False)
    significance(folds).to_csv(RESULTS_DIR / "pcos_significance.csv", index=False)
    rf_grouped = oof[("grouped", "Random Forest")]
    risk_bands(rf_grouped, y).to_csv(RESULTS_DIR / "pcos_risk_bands.csv", index=False)
    plot_roc(oof, y, summary)
    plot_calibration(rf_grouped, y)
    run_shap(df)
    write_run_info(RESULTS_DIR, "pcos", {
        "dataset_file": pcos_dataset_path().name,
        "records": int(len(df)),
        "patients": int(df["Patient File No."].nunique()),
        "positives": int(y.sum()),
        "cv": f"{N_REPEATS} repeats x {N_FOLDS} folds; stratified and patient-grouped",
    })
    print(summary.to_string(index=False))


if __name__ == "__main__":
    main()
