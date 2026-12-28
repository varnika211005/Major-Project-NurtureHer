"""Experiment (c): message-language identification vs off-the-shelf baselines.

Systems
  nurtureher_rules       TranslationService.detect_message_language without Gemini (script ranges,
                         native keywords, romanized tokens, English fast path; falls back to "en")
  nurtureher_production  AIChatEngine.detect_reply_language with the Gemini fallback, as deployed
  langdetect             langdetect 1.0.9 (supports all six languages), seed 0
  lingua                 lingua-language-detector, all 75 languages (has no Kannada or Malayalam model)

Test items: every message in safety_testset.csv plus langid_short_messages.csv (greetings, one-word
messages). Labels are pending native-speaker review, as for experiment (b).
Outputs: langid_predictions.csv, langid_summary.csv, langid_by_group.csv, langid_confusion_<system>.png
"""

from __future__ import annotations

import asyncio
import sys

import numpy as np
import pandas as pd
from eval.common import SAFETY_TESTSET, bootstrap_ci, experiment_dirs, write_run_info

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from scipy.stats import binomtest  # noqa: E402
from sklearn.metrics import confusion_matrix, f1_score  # noqa: E402

from app.services.translation_service import TranslationService  # noqa: E402

DATA_DIR, RESULTS_DIR = experiment_dirs("langid")

LANGS = ["en", "hi", "kn", "ta", "te", "ml"]
LABELS = LANGS + ["other"]


def load() -> pd.DataFrame:
    a = pd.read_csv(SAFETY_TESTSET, encoding="utf-8")
    b = pd.read_csv(DATA_DIR / "langid_short_messages.csv", encoding="utf-8")
    df = pd.concat([a[["id", "language", "script", "subtype", "text", "label_confirmed"]],
                    b[["id", "language", "script", "subtype", "text", "label_confirmed"]]], ignore_index=True)
    df["group"] = np.where(df["language"].eq("en"), "English",
                           np.where(df["script"].eq("Latn"), "Romanized Indic", "Native-script Indic"))
    df.loc[df["subtype"].eq("short"), "group"] = df["group"] + " (short)"
    return df


def run_langdetect(texts: list[str], raw_out: list | None = None) -> list[str]:
    from langdetect import DetectorFactory, detect
    from langdetect.lang_detect_exception import LangDetectException

    DetectorFactory.seed = 0
    out = []
    for t in texts:
        try:
            code = detect(t)
        except LangDetectException:
            code = "other"
        if raw_out is not None:
            raw_out.append(code)
        out.append(code if code in LANGS else "other")
    return out


def run_lingua(texts: list[str], raw_out: list | None = None) -> list[str]:
    from lingua import LanguageDetectorBuilder

    detector = LanguageDetectorBuilder.from_all_languages().build()
    out = []
    for t in texts:
        lang = detector.detect_language_of(t)
        code = lang.iso_code_639_1.name.lower() if lang else "other"
        if raw_out is not None:
            raw_out.append(lang.name.title() if lang else "none")
        out.append(code if code in LANGS else "other")
    return out


async def run_nurtureher(texts: list[str], offline: bool) -> dict[str, list[str]]:
    svc = TranslationService()
    rules = [await svc.detect_message_language(t, fallback="en", gemini=None) for t in texts]
    if offline:
        return {"nurtureher_rules": rules}
    from eval.gemini_cache import CachedGemini
    from eval.pipeline import make_engine

    gemini = CachedGemini()
    engine = make_engine(gemini)
    production = [await engine.detect_reply_language(t, ui_language="en") for t in texts]
    run_nurtureher.stats = gemini.stats()
    return {"nurtureher_rules": rules, "nurtureher_production": production}


def summarise(df: pd.DataFrame, systems: list[str]) -> tuple[pd.DataFrame, pd.DataFrame]:
    rows, group_rows = [], []
    y = df["language"].to_numpy()
    for s in systems:
        correct = (df[f"pred_{s}"].to_numpy() == y).astype(float)
        lo, hi = bootstrap_ci(correct)
        rows.append({"system": s, "accuracy": round(correct.mean(), 4), "accuracy_ci95": f"[{lo:.3f}, {hi:.3f}]",
                     "macro_f1": round(f1_score(y, df[f"pred_{s}"], labels=LANGS, average="macro", zero_division=0), 4),
                     "n": len(df)})
        for g, sub in df.groupby("group"):
            group_rows.append({"system": s, "group": g, "n": len(sub),
                               "accuracy": round(float((sub[f"pred_{s}"] == sub["language"]).mean()), 4)})
    summary = pd.DataFrame(rows)
    # Exact McNemar test of the deployed detector vs each baseline.
    ref = "nurtureher_production" if "nurtureher_production" in systems else "nurtureher_rules"
    ref_ok = df[f"pred_{ref}"] == df["language"]
    pvals = []
    for s in systems:
        other_ok = df[f"pred_{s}"] == df["language"]
        b = int((ref_ok & ~other_ok).sum())
        c = int((~ref_ok & other_ok).sum())
        pvals.append(binomtest(b, b + c, 0.5).pvalue if b + c else 1.0)
    summary[f"mcnemar_p_vs_{ref}"] = [f"{p:.2e}" for p in pvals]
    by_group = pd.DataFrame(group_rows).pivot(index="group", columns="system", values="accuracy").reset_index()
    counts = df.groupby("group").size().rename("n").reset_index()
    return summary, counts.merge(by_group, on="group")


def plot_confusion(df: pd.DataFrame, system: str, title: str) -> None:
    cm = confusion_matrix(df["language"], df[f"pred_{system}"], labels=LABELS)[: len(LANGS)]
    fig, ax = plt.subplots(figsize=(5.2, 4.2))
    ax.imshow(cm, cmap="Blues")
    ax.set_xticks(range(len(LABELS)), LABELS)
    ax.set_yticks(range(len(LANGS)), LANGS)
    for i in range(cm.shape[0]):
        for j in range(cm.shape[1]):
            if cm[i, j]:
                ax.text(j, i, cm[i, j], ha="center", va="center", fontsize=8, color="white" if cm[i, j] > cm.max() / 2 else "black")
    ax.set_xlabel("Predicted")
    ax.set_ylabel("Reference")
    ax.set_title(title, fontsize=10)
    fig.tight_layout()
    fig.savefig(RESULTS_DIR / f"langid_confusion_{system}.png", dpi=300)
    plt.close(fig)


def main() -> None:
    offline = "--offline" in sys.argv
    df = load()
    texts = df["text"].tolist()
    preds = asyncio.run(run_nurtureher(texts, offline))
    raw_ld, raw_li = [], []
    preds["langdetect"] = run_langdetect(texts, raw_ld)
    preds["lingua"] = run_lingua(texts, raw_li)
    df["raw_langdetect"], df["raw_lingua"] = raw_ld, raw_li
    for name, values in preds.items():
        df[f"pred_{name}"] = values
    systems = list(preds)
    df.drop(columns=["label_confirmed"]).to_csv(RESULTS_DIR / "langid_predictions.csv", index=False, encoding="utf-8")
    summary, by_group = summarise(df, systems)
    rom = df[(df.script == "Latn") & (df.language != "en")]
    pd.concat([rom.raw_langdetect.value_counts().rename_axis("predicted").reset_index(name="n").assign(system="langdetect"),
               rom.raw_lingua.value_counts().rename_axis("predicted").reset_index(name="n").assign(system="lingua")])[["system", "predicted", "n"]] \
        .to_csv(RESULTS_DIR / "langid_romanized_baseline_outputs.csv", index=False)
    summary.to_csv(RESULTS_DIR / "langid_summary.csv", index=False)
    by_group.to_csv(RESULTS_DIR / "langid_by_group.csv", index=False)
    titles = {"nurtureher_rules": "NurtureHer (rules only)", "nurtureher_production": "NurtureHer (rules + Gemini)",
              "langdetect": "langdetect", "lingua": "Lingua"}
    for s in systems:
        plot_confusion(df, s, titles[s])
    confirmed = df["label_confirmed"].fillna("").astype(str).str.lower().isin({"yes", "y", "1", "true"}).sum()
    write_run_info(RESULTS_DIR, "langid", {"n_messages": len(df), "label_status": f"{confirmed}/{len(df)} labels confirmed",
                              "gemini": getattr(run_nurtureher, "stats", None)})
    print(summary.to_string(index=False))
    print(by_group.to_string(index=False))


if __name__ == "__main__":
    main()
