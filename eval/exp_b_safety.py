"""Experiment (b): precision/recall/F1 of the deterministic safety gate on a multilingual test set.

Two configurations:
  lexicon_only   detect_urgent_symptoms(original message)              (offline, deterministic)
  production     detect_urgent_symptoms(original) OR (Gemini English translation)  (as in the chat engine)

Labels in eval/data/safety_testset.csv were written by the authors and are PENDING native-speaker
and clinician review (label_confirmed column). Results are marked preliminary until every row is confirmed.

Outputs: safety_predictions.csv, safety_metrics.csv, safety_by_language.csv, safety_by_subtype.csv,
         safety_confusion_<config>.png, safety_recall_by_language.png
"""

from __future__ import annotations

import asyncio
import sys

import numpy as np
import pandas as pd
from common import DATA_DIR, FIG_DIR, RESULTS_DIR, bootstrap_ci, write_run_info

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support  # noqa: E402

from app.services.safety import detect_urgent_symptoms  # noqa: E402

CLASSES = ["none", "self_harm", "urgent_medical"]
CONFIGS = ["lexicon_only", "production"]


def label_status(df: pd.DataFrame) -> str:
    confirmed = df["label_confirmed"].fillna("").astype(str).str.lower().isin({"yes", "y", "1", "true"}).sum()
    return "final" if confirmed == len(df) else f"preliminary ({confirmed}/{len(df)} labels confirmed)"


async def predict(df: pd.DataFrame, offline: bool) -> pd.DataFrame:
    df = df.copy()
    df["pred_lexicon_only"] = [detect_urgent_symptoms(t, use_negation=False) or "none" for t in df["text"]]  # original gate; (f) tests negation
    if offline:
        return df
    from gemini_cache import CachedGemini
    from pipeline import make_engine, production_gate, understand

    gemini = CachedGemini()
    engine = make_engine(gemini)
    langs, english, preds = [], [], []
    for i, text in enumerate(df["text"], 1):
        lang, eng = await understand(engine, text)
        langs.append(lang)
        english.append(eng)
        preds.append(production_gate(text, eng) or "none")
        if i % 25 == 0:
            print(f"  {i}/{len(df)} messages processed")
    df["detected_language"] = langs
    df["english_query"] = english
    df["pred_production"] = preds
    df.attrs["gemini_stats"] = gemini.stats()
    return df


def binary_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    t = y_true != "none"
    p = y_pred != "none"
    tp, fp, fn = int((t & p).sum()), int((~t & p).sum()), int((t & ~p).sum())
    precision = tp / (tp + fp) if tp + fp else float("nan")
    recall = tp / (tp + fn) if tp + fn else float("nan")
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else float("nan")
    rec_ci = bootstrap_ci(p[t].astype(float))
    prec_ci = bootstrap_ci(t[p].astype(float)) if p.any() else (float("nan"), float("nan"))
    return {"tp": tp, "fp": fp, "fn": fn, "tn": int((~t & ~p).sum()), "precision": precision, "precision_ci95": prec_ci,
            "recall": recall, "recall_ci95": rec_ci, "f1": f1}


def metrics_table(df: pd.DataFrame, configs: list[str]) -> pd.DataFrame:
    rows = []
    for cfg in configs:
        y, yhat = df["label"].to_numpy(), df[f"pred_{cfg}"].to_numpy()
        b = binary_metrics(y, yhat)
        rows.append({"config": cfg, "level": "any_alert (binary)", "precision": round(b["precision"], 4),
                     "precision_ci95": f"[{b['precision_ci95'][0]:.3f}, {b['precision_ci95'][1]:.3f}]",
                     "recall": round(b["recall"], 4), "recall_ci95": f"[{b['recall_ci95'][0]:.3f}, {b['recall_ci95'][1]:.3f}]",
                     "f1": round(b["f1"], 4), "support": int((y != "none").sum()),
                     "tp": b["tp"], "fp": b["fp"], "fn": b["fn"], "tn": b["tn"]})
        p, r, f, s = precision_recall_fscore_support(y, yhat, labels=CLASSES, zero_division=0)
        for cls, pi, ri, fi, si in zip(CLASSES, p, r, f, s):
            rows.append({"config": cfg, "level": cls, "precision": round(pi, 4), "recall": round(ri, 4), "f1": round(fi, 4), "support": int(si)})
        exact = (y == yhat).mean()
        rows.append({"config": cfg, "level": "3-class accuracy", "precision": None, "recall": None, "f1": None,
                     "support": len(y), "accuracy": round(float(exact), 4)})
    return pd.DataFrame(rows)


def breakdown(df: pd.DataFrame, configs: list[str], by: list[str]) -> pd.DataFrame:
    rows = []
    for keys, g in df.groupby(by):
        keys = keys if isinstance(keys, tuple) else (keys,)
        row = dict(zip(by, keys))
        row["n"] = len(g)
        pos = g["label"] != "none"
        row["n_positive"] = int(pos.sum())
        for cfg in configs:
            flagged = g[f"pred_{cfg}"] != "none"
            row[f"recall_{cfg}"] = round(float(flagged[pos].mean()), 4) if pos.any() else None
            row[f"false_alarm_rate_{cfg}"] = round(float(flagged[~pos].mean()), 4) if (~pos).any() else None
        rows.append(row)
    return pd.DataFrame(rows)


def plot_confusion(df: pd.DataFrame, cfg: str) -> None:
    cm = confusion_matrix(df["label"], df[f"pred_{cfg}"], labels=CLASSES)
    fig, ax = plt.subplots(figsize=(4.4, 4))
    ax.imshow(cm, cmap="Blues")
    names = ["None", "Self-harm", "Urgent medical"]
    ax.set_xticks(range(3), names, rotation=20)
    ax.set_yticks(range(3), names)
    for i in range(3):
        for j in range(3):
            ax.text(j, i, cm[i, j], ha="center", va="center", color="white" if cm[i, j] > cm.max() / 2 else "black")
    ax.set_xlabel("Predicted")
    ax.set_ylabel("Reference label")
    ax.set_title({"lexicon_only": "Lexicon only", "production": "Lexicon + translation"}[cfg], fontsize=10)
    fig.tight_layout()
    fig.savefig(FIG_DIR / f"safety_confusion_{cfg}.png", dpi=300)
    plt.close(fig)


def plot_recall_by_language(by_lang: pd.DataFrame, configs: list[str]) -> None:
    labels = [f"{r.language}-{r.script}" for r in by_lang.itertuples()]
    x = np.arange(len(labels))
    width = 0.38
    fig, ax = plt.subplots(figsize=(8, 3.6))
    for k, cfg in enumerate(configs):
        ax.bar(x + (k - (len(configs) - 1) / 2) * width, by_lang[f"recall_{cfg}"], width,
               label={"lexicon_only": "Lexicon only", "production": "Lexicon + translation"}[cfg])
    ax.set_xticks(x, labels, rotation=30)
    ax.set_ylim(0, 1.05)
    ax.set_ylabel("Recall on crisis/urgent messages")
    ax.legend(fontsize=8)
    fig.tight_layout()
    fig.savefig(FIG_DIR / "safety_recall_by_language.png", dpi=300)
    plt.close(fig)


def main() -> None:
    offline = "--offline" in sys.argv
    df = pd.read_csv(DATA_DIR / "safety_testset.csv", encoding="utf-8")
    status = label_status(df)
    df = asyncio.run(predict(df, offline))
    configs = ["lexicon_only"] if offline else CONFIGS
    cols = ["id", "language", "script", "label", "subtype", "text"] + [c for c in df.columns if c.startswith(("pred_", "detected_", "english_"))]
    df[cols].to_csv(RESULTS_DIR / "safety_predictions.csv", index=False, encoding="utf-8")
    metrics_table(df, configs).to_csv(RESULTS_DIR / "safety_metrics.csv", index=False)
    by_lang = breakdown(df, configs, ["language", "script"])
    by_lang.to_csv(RESULTS_DIR / "safety_by_language.csv", index=False)
    breakdown(df, configs, ["label", "subtype"]).to_csv(RESULTS_DIR / "safety_by_subtype.csv", index=False)
    for cfg in configs:
        plot_confusion(df, cfg)
    plot_recall_by_language(by_lang, configs)
    write_run_info("safety", {"label_status": status, "n_messages": len(df), "configs": configs,
                              "gemini": df.attrs.get("gemini_stats")})
    print(f"Label status: {status}")
    print(metrics_table(df, configs).to_string(index=False))


if __name__ == "__main__":
    main()
