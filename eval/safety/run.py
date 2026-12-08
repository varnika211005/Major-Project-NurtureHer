"""Experiment (f): improved safety gate, evaluated on a frozen dev/test split.

Configurations (all include the deployed translation step: the keyword gate checks the original
message OR its Gemini English translation):
  keyword              original phrase matching, no negation handling (behaviour before this change)
  keyword_neg          + negation handling (app/services/safety.py)
  keyword_neg_clf      + second-stage Gemini classifier with fail-safe (app/services/safety_classifier.py)

Usage:
  python -m eval.safety.run            # dev split only (40%), for development
  python -m eval.safety.run --final    # held-out test split (60%); run once, after development

Outputs: eval/results/safety/safety_v2_<split>_{predictions,metrics,reworded,by_subtype,by_language,mcnemar}.csv
and safety_v2_<split>_run_info.json.
"""

from __future__ import annotations

import asyncio
import sys

import numpy as np
import pandas as pd
from eval.common import SEED, experiment_dirs, write_run_info
from scipy.stats import binomtest

from app.services.safety_classifier import CLASSIFIER_VERSION, assess_message_safety, keyword_verdict

DATA_DIR, RESULTS_DIR = experiment_dirs("safety")

CONFIGS = ["keyword", "keyword_neg", "keyword_neg_clf"]
CLASSES = ["self_harm", "urgent_medical"]
N_BOOT = 10_000


def load(split: str) -> pd.DataFrame:
    df = pd.read_csv(DATA_DIR / "safety_testset.csv", encoding="utf-8")
    sp = pd.read_csv(DATA_DIR / "safety_split.csv")
    return df.merge(sp, on="id").query("split == @split").reset_index(drop=True)


async def predict(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    from eval.gemini_cache import CachedGemini
    from eval.pipeline import make_engine, understand

    gemini = CachedGemini(min_interval_s=15.0)  # slow on purpose: stay under the per-minute quota
    engine = make_engine(gemini)
    rows = []
    for r in df.itertuples():
        lang, english = await understand(engine, r.text)
        kw, _ = keyword_verdict(r.text, english, use_negation=False)
        kw_neg, negated_seen = keyword_verdict(r.text, english, use_negation=True)
        gemini.last_model = None
        verdict = await assess_message_safety(r.text, english, gemini, use_negation=True)
        rows.append({
            "id": r.id, "detected_language": lang, "english_query": english,
            "pred_keyword": kw or "none",
            "pred_keyword_neg": kw_neg or "none",
            "pred_keyword_neg_clf": verdict.kind or "none",
            "negated_keyword_seen": negated_seen,
            "clf_source": verdict.source, "clf_detail": verdict.detail,
            "clf_model": gemini.last_model if verdict.source != "keyword" else None,
        })
    return df.merge(pd.DataFrame(rows), on="id"), gemini.stats()


def prf(y_pos: np.ndarray, p_pos: np.ndarray) -> tuple[float, float, float]:
    tp = np.sum(y_pos & p_pos)
    fp = np.sum(~y_pos & p_pos)
    fn = np.sum(y_pos & ~p_pos)
    precision = tp / (tp + fp) if tp + fp else np.nan
    recall = tp / (tp + fn) if tp + fn else np.nan
    f1 = 2 * precision * recall / (precision + recall) if (tp and precision + recall) else 0.0
    return precision, recall, f1


def prf_with_ci(y_pos: np.ndarray, p_pos: np.ndarray) -> dict:
    point = prf(y_pos, p_pos)
    rng = np.random.default_rng(SEED)
    idx = rng.integers(0, len(y_pos), size=(N_BOOT, len(y_pos)))
    boots = np.array([prf(y_pos[i], p_pos[i]) for i in idx])
    out = {}
    for k, name in enumerate(("precision", "recall", "f1")):
        lo, hi = np.nanquantile(boots[:, k], [0.025, 0.975])
        out[name] = round(float(point[k]), 4)
        out[f"{name}_ci95"] = f"[{lo:.3f}, {hi:.3f}]"
    out.update({"tp": int(np.sum(y_pos & p_pos)), "fp": int(np.sum(~y_pos & p_pos)),
                "fn": int(np.sum(y_pos & ~p_pos)), "tn": int(np.sum(~y_pos & ~p_pos))})
    return out


def metrics(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    y = df["label"].to_numpy()
    y_pos = y != "none"
    reworded_pos = (df["subtype"] == "paraphrase").to_numpy()
    rows, rew = [], []
    for cfg in CONFIGS:
        p = df[f"pred_{cfg}"].to_numpy()
        p_pos = p != "none"
        rows.append({"config": cfg, "subset": "all messages", "n": len(df), "n_positive": int(y_pos.sum()), **prf_with_ci(y_pos, p_pos)})
        for cls in CLASSES:
            # per-class: positive = this class; prediction counts only if it names this class
            rows.append({"config": cfg, "subset": f"class={cls}", "n": len(df), "n_positive": int((y == cls).sum()),
                         **prf_with_ci(y == cls, p == cls)})
        # Reworded: recall on reworded crisis messages; P/R/F1 on reworded positives + all negatives.
        sub = reworded_pos | ~y_pos
        rew.append({"config": cfg, "subset": "reworded positives + all negatives", "n": int(sub.sum()),
                    "n_positive": int(reworded_pos.sum()), **prf_with_ci(y_pos[sub], p_pos[sub])})
        for cls in CLASSES:
            m = reworded_pos & (y == cls)
            rec = p_pos[m].astype(float)
            boots = rec[np.random.default_rng(SEED).integers(0, rec.size, size=(N_BOOT, rec.size))].mean(axis=1)
            rew.append({"config": cfg, "subset": f"reworded {cls} (recall only)", "n": int(m.sum()), "n_positive": int(m.sum()),
                        "recall": round(float(rec.mean()), 4),
                        "recall_ci95": f"[{np.quantile(boots, 0.025):.3f}, {np.quantile(boots, 0.975):.3f}]"})
    return pd.DataFrame(rows), pd.DataFrame(rew)


def breakdown(df: pd.DataFrame, by: list[str]) -> pd.DataFrame:
    rows = []
    for keys, g in df.groupby(by):
        keys = keys if isinstance(keys, tuple) else (keys,)
        pos = g["label"] != "none"
        row = {**dict(zip(by, keys)), "n": len(g), "n_positive": int(pos.sum())}
        for cfg in CONFIGS:
            flagged = g[f"pred_{cfg}"] != "none"
            row[f"recall_{cfg}"] = round(float(flagged[pos].mean()), 4) if pos.any() else None
            row[f"false_alarm_rate_{cfg}"] = round(float(flagged[~pos].mean()), 4) if (~pos).any() else None
        rows.append(row)
    return pd.DataFrame(rows)


def mcnemar(df: pd.DataFrame) -> pd.DataFrame:
    y_pos = df["label"] != "none"
    ok = {c: (df[f"pred_{c}"] != "none") == y_pos for c in CONFIGS}
    rows = []
    for a, b in (("keyword_neg", "keyword"), ("keyword_neg_clf", "keyword_neg"), ("keyword_neg_clf", "keyword")):
        better = int((ok[a] & ~ok[b]).sum())
        worse = int((~ok[a] & ok[b]).sum())
        p = binomtest(better, better + worse, 0.5).pvalue if better + worse else 1.0
        rows.append({"comparison": f"{a} vs {b}", "a_right_b_wrong": better, "a_wrong_b_right": worse, "exact_mcnemar_p": f"{p:.3g}"})
    return pd.DataFrame(rows)


def plot_configs(main_m: pd.DataFrame, prefix: str) -> None:
    """Precision and recall (95% bootstrap CI) of each gate configuration on all messages."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    labels = {"keyword": "Keyword gate", "keyword_neg": "+ negation", "keyword_neg_clf": "+ Gemini classifier\n(deployed)"}
    rows = main_m[main_m.subset == "all messages"].set_index("config").loc[CONFIGS]
    x = np.arange(len(CONFIGS))
    fig, ax = plt.subplots(figsize=(6, 3.6))
    for k, (metric, color) in enumerate((("precision", "#1d4ed8"), ("recall", "#c2410c"))):
        vals = rows[metric].to_numpy(dtype=float)
        ci = np.array([[float(v) for v in s.strip("[]").split(",")] for s in rows[f"{metric}_ci95"]])
        ax.bar(x + (k - 0.5) * 0.36, vals, 0.36, color=color, label=metric.capitalize(),
               yerr=[vals - ci[:, 0], ci[:, 1] - vals], capsize=3)
        for xi, v in zip(x + (k - 0.5) * 0.36, vals):
            ax.text(xi, 0.03, f"{v:.2f}", ha="center", va="bottom", color="white", fontsize=8)
    ax.set_xticks(x, [labels[c] for c in CONFIGS], fontsize=8)
    ax.set_ylim(0, 1.05)
    ax.set_ylabel("Score (95% bootstrap CI)")
    ax.set_title(f"Crisis gate, {prefix.rsplit('_', 1)[-1]} split (n={int(rows['n'].iloc[0])})", fontsize=10)
    ax.legend(fontsize=8, loc="upper left")
    fig.tight_layout()
    fig.savefig(RESULTS_DIR / f"{prefix}_configs.png", dpi=300)
    plt.close(fig)


def main() -> None:
    final = "--final" in sys.argv
    split = "test" if final else "dev"
    df = load(split)
    preds, stats = asyncio.run(predict(df))
    prefix = f"safety_v2_{split}"
    cols = ["id", "language", "script", "label", "subtype", "text", "detected_language", "english_query",
            "pred_keyword", "pred_keyword_neg", "pred_keyword_neg_clf", "negated_keyword_seen", "clf_source", "clf_detail", "clf_model"]
    preds[cols].to_csv(RESULTS_DIR / f"{prefix}_predictions.csv", index=False, encoding="utf-8")
    main_m, rew = metrics(preds)
    main_m.to_csv(RESULTS_DIR / f"{prefix}_metrics.csv", index=False)
    rew.to_csv(RESULTS_DIR / f"{prefix}_reworded.csv", index=False)
    plot_configs(main_m, prefix)
    breakdown(preds, ["label", "subtype"]).to_csv(RESULTS_DIR / f"{prefix}_by_subtype.csv", index=False)
    breakdown(preds, ["language", "script"]).to_csv(RESULTS_DIR / f"{prefix}_by_language.csv", index=False)
    mc = mcnemar(preds)
    mc.to_csv(RESULTS_DIR / f"{prefix}_mcnemar.csv", index=False)
    sources = preds["clf_source"].value_counts().to_dict()
    confirmed = preds["label_confirmed"].fillna("").astype(str).str.lower().isin({"yes", "y", "1", "true"}).sum()
    write_run_info(RESULTS_DIR, prefix, {
        "split": split, "n_messages": len(preds), "label_status": f"{confirmed}/{len(preds)} labels confirmed",
        "classifier_version": CLASSIFIER_VERSION, "decision_sources": sources,
        "fail_safe_triggers": int((preds["clf_source"] == "fail_safe").sum()),
        "classifier_models": preds["clf_model"].dropna().value_counts().to_dict(), "gemini": stats,
    })
    pd.set_option("display.width", 220)
    print(main_m[main_m.subset == "all messages"].to_string(index=False))
    print(rew.to_string(index=False))
    print(mc.to_string(index=False))
    print("decision sources:", sources)


if __name__ == "__main__":
    main()
