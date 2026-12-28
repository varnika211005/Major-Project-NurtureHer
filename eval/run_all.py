"""Run every NurtureHer evaluation that needs no API key, then write markdown reports.

    python -m eval.run_all                 # all offline experiments + reports (about 5-10 min on a laptop)
    python -m eval.run_all --only pcos     # a subset: safety, langid, retrieval, pcos, latency, provenance, grounding
    python -m eval.run_all --report-only   # rebuild the markdown from the CSVs already in eval/results

Gemini-dependent steps (the safety classifier, production language ID, translation of non-English
queries, retrieval relevance labels) replay the responses saved in eval/cache/gemini.jsonl: no key and
no network are needed, and a missing response stops the run. Answer grounding (generation + judging)
is re-run only when GEMINI_API_KEY is set; otherwise its saved outputs in eval/results/grounding are
reported as they are.

Outputs: eval/results/<experiment>/ (CSV tables, PNG figures, README.md) and eval/results/SUMMARY.md.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

import pandas as pd

from eval.common import RESULTS_ROOT, ROOT, markdown_table

PY = sys.executable

# (experiment, module, args, uses Gemini replay)
STEPS = [
    ("pcos", "eval.pcos.download_data", [], False),
    ("safety", "eval.safety.run", [], True),             # dev split (99 messages)
    ("safety", "eval.safety.run", ["--final"], True),    # held-out test split (149 messages)
    ("safety", "eval.safety.exact_ci", [], False),
    ("langid", "eval.langid.run", [], True),
    ("retrieval", "eval.retrieval.run", [], True),
    ("pcos", "eval.pcos.run", [], False),
    ("latency", "eval.latency.run", [], False),
    ("provenance", "eval.provenance.run", [], False),
]
EXPERIMENTS = ["safety", "langid", "retrieval", "grounding", "pcos", "latency", "provenance"]


def gemini_key_set() -> bool:
    from app.core.config import settings

    key = (settings.gemini_api_key or "").strip("'\" \t\r\n")
    return bool(key) and key != "change-me"


def run_step(module: str, args: list[str], replay: bool) -> float:
    env = {**os.environ, "PYTHONHASHSEED": "0", "MPLBACKEND": "Agg", "PYTHONIOENCODING": "utf-8"}
    if replay:
        env["NURTUREHER_EVAL_REPLAY"] = "1"
    print(f"\n=== python -m {module} {' '.join(args)}".rstrip(), flush=True)
    t0 = time.perf_counter()
    subprocess.run([PY, "-m", module, *args], cwd=ROOT, env=env, check=True)
    return time.perf_counter() - t0


# ----------------------------------------------------------------------------------------------
# Reports
# ----------------------------------------------------------------------------------------------

def _csv(exp: str, name: str) -> pd.DataFrame:
    return pd.read_csv(RESULTS_ROOT / exp / name, encoding="utf-8")


REPORT_TABLES = {
    "safety": [
        ("Held-out test split (149 messages): any alert", "safety_v2_test_metrics.csv", None),
        ("Held-out test split: exact (Clopper-Pearson) 95% CIs", "safety_v2_test_exact_ci.csv", None),
        ("Held-out test split: recall and false-alarm rate by language", "safety_v2_test_by_language.csv", None),
        ("Held-out test split: exact McNemar tests", "safety_v2_test_mcnemar.csv", None),
        ("Development split (99 messages)", "safety_v2_dev_metrics.csv", None),
        ("Classifier latency (live calls, dev split; not re-run offline)", "safety_classifier_latency.csv", None),
    ],
    "langid": [
        ("Accuracy on 278 messages", "langid_summary.csv", None),
        ("Accuracy by message group", "langid_by_group.csv", None),
    ],
    "retrieval": [
        ("Retrieval quality (questions with at least one relevant passage)", "retrieval_summary.csv",
         ["label", "n_queries", "hit@4", "recall@4", "precision@4", "mrr@10", "ndcg@4"]),
        ("Paired permutation tests", "retrieval_significance.csv", None),
    ],
    "grounding": [
        ("Claim support with and without retrieval", "grounding_summary.csv",
         ["condition", "answers_judged", "claims", "support_rate", "support_rate_ci95", "support_or_partial_rate",
          "fully_grounded", "has_unsupported", "p_rag_vs_no_rag_support_rate"]),
        ("Models that generated and judged answers", "grounding_models.csv", None),
    ],
    "pcos": [
        ("5 x 5-fold CV: record-level (stratified) vs patient-grouped", "pcos_cv_summary.csv",
         ["scheme", "model", "accuracy_mean", "accuracy_std", "f1_mean", "roc_auc_mean", "roc_auc_std", "brier_mean"]),
        ("Random forest vs other models (corrected resampled t-test, ROC-AUC)", "pcos_significance.csv", None),
        ("Risk bands (random forest, grouped out-of-fold)", "pcos_risk_bands.csv", None),
        ("Mean |SHAP| per feature (deployed model)", "pcos_shap_importance.csv", None),
        ("In-app SHAP explainer vs shap.TreeExplainer", "pcos_shap_validation.csv", None),
    ],
    "latency": [("Per-call latency of on-server components (CPU, machine-dependent)", "latency.csv", None)],
    "provenance": [("Numbers taken from code, corpus, dataset or model", "provenance_numbers.csv", None)],
}

SCRIPTS = {
    "safety": "eval/safety/run.py", "langid": "eval/langid/run.py", "retrieval": "eval/retrieval/run.py",
    "grounding": "eval/grounding/run.py", "pcos": "eval/pcos/run.py", "latency": "eval/latency/run.py",
    "provenance": "eval/provenance/run.py",
}


def write_experiment_report(exp: str, note: str) -> None:
    out_dir = RESULTS_ROOT / exp
    parts = [f"# {exp}\n", f"Script: [`{SCRIPTS[exp]}`](../../{exp}/{Path(SCRIPTS[exp]).name}). {note}\n"]
    for title, name, cols in REPORT_TABLES[exp]:
        if not (out_dir / name).exists():
            continue
        df = _csv(exp, name)
        parts.append(f"## {title}\n\n`{name}`\n\n{markdown_table(df[cols] if cols else df)}")
    figs = sorted(p.name for p in out_dir.glob("*.png"))
    if figs:
        parts.append("## Figures\n\n" + "\n".join(f"![{f}]({f})" for f in figs) + "\n")
    (out_dir / "README.md").write_text("\n".join(parts), encoding="utf-8")


def half_up(value: float, decimals: int) -> float:
    from decimal import ROUND_HALF_UP, Decimal

    return float(Decimal(repr(float(value))).quantize(Decimal(1).scaleb(-decimals), rounding=ROUND_HALF_UP))


def headline_rows() -> list[dict]:
    """Each headline number: paper value, value recomputed from the CSVs, and where it comes from."""
    rows = []

    def add(claim, paper, value, fmt, source, decimals, informational=False):
        # Round the unrounded value once, half-up, exactly as a reader would; never compare re-rounded CSV values.
        shown = half_up(value, decimals)
        if informational:  # timings depend on the machine and its load, so they are reported, not pass/fail
            status = "informational"
        else:
            status = "matches" if shown == half_up(paper, decimals) else "DIFFERS"
        rows.append({"Result": claim, "Paper": fmt.format(paper), "This run": fmt.format(shown), "Status": status,
                     "Unrounded": f"{value:.6g}", "Source": source})

    s = _csv("safety", "safety_v2_test_metrics.csv").query("config == 'keyword_neg_clf' and subset == 'all messages'").iloc[0]
    add("Crisis gate recall (149 held-out msgs, 6 languages)", 0.99, s.recall, "{:.2f}", "results/safety/safety_v2_test_metrics.csv", 2)
    add("Crisis gate precision", 0.94, s.precision, "{:.2f}", "results/safety/safety_v2_test_metrics.csv", 2)

    lid = _csv("langid", "langid_summary.csv").set_index("system")
    add("Language ID accuracy, NurtureHer (278 msgs)", 96.4, 100 * lid.loc["nurtureher_production", "accuracy"], "{:.1f}%",
        "results/langid/langid_summary.csv", 1)
    add("Language ID accuracy, langdetect", 74.5, 100 * lid.loc["langdetect", "accuracy"], "{:.1f}%", "results/langid/langid_summary.csv", 1)

    g = _csv("grounding", "grounding_per_answer.csv").groupby("condition").support_rate.mean()  # unrounded mean
    add("Supported-claim rate per answer, no retrieval", 0.247, g["no_rag"], "{:.3f}", "results/grounding/grounding_summary.csv", 3)
    add("Supported-claim rate per answer, with retrieval", 0.576, g["rag"], "{:.3f}", "results/grounding/grounding_summary.csv", 3)

    lat = _csv("latency", "latency.csv")
    ms = lat[lat.component.str.startswith("TF-IDF retrieval")].median_ms.iloc[0]
    add("TF-IDF retrieval latency, median ms/query (machine-dependent)", 2.963, ms, "{:.2f} ms", "results/latency/latency.csv", 2,
        informational=True)

    folds = _csv("pcos", "pcos_cv_folds.csv")
    pc = folds[folds.model == "Random Forest"].groupby("scheme")[["accuracy", "roc_auc"]].mean()  # mean of 25 folds
    add("PCOS random forest accuracy, record-level CV", 97.6, 100 * pc.loc["stratified", "accuracy"], "{:.1f}%", "results/pcos/pcos_cv_summary.csv", 1)
    add("PCOS random forest accuracy, patient-grouped CV", 83.1, 100 * pc.loc["grouped", "accuracy"], "{:.1f}%", "results/pcos/pcos_cv_summary.csv", 1)
    add("PCOS random forest ROC-AUC, patient-grouped CV", 0.872, pc.loc["grouped", "roc_auc"], "{:.3f}", "results/pcos/pcos_cv_summary.csv", 3)
    return rows


def retrieval_parity() -> pd.DataFrame:
    summ = _csv("retrieval", "retrieval_summary.csv").set_index("system")
    sig = _csv("retrieval", "retrieval_significance.csv")
    rows = []
    for m in ("recall@4", "mrr@10", "ndcg@4"):
        p = sig[(sig.comparison == "tfidf_syn vs bm25_syn") & (sig.metric == m)].p_value.iloc[0]
        rows.append({"metric": m, "TF-IDF + synonyms (deployed)": summ.loc["tfidf_syn", m], "BM25 + synonyms": summ.loc["bm25_syn", m],
                     "TF-IDF, no synonyms": summ.loc["tfidf_nosyn", m], "BM25, no synonyms": summ.loc["bm25_nosyn", m],
                     "p (deployed vs BM25+syn)": p})
    return pd.DataFrame(rows)


def write_summary(notes: dict[str, str]) -> list[dict]:
    rows = headline_rows()
    text = [
        "# Evaluation summary\n",
        "Generated by `python -m eval.run_all`. \"Paper\" is the value reported in the manuscript; \"This run\" is read "
        "from the CSVs in this folder.\n",
        markdown_table(pd.DataFrame(rows)),
        "\n## Retrieval: TF-IDF vs BM25, with and without synonym expansion\n",
        "73 questions with at least one relevant passage; relevance graded by Gemini (saved responses).\n",
        markdown_table(retrieval_parity()),
        "\n## How each result was produced in this run\n",
        *(f"- **{exp}**: {note}" for exp, note in notes.items()),
        "",
    ]
    (RESULTS_ROOT / "SUMMARY.md").write_text("\n".join(text), encoding="utf-8")
    return rows


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma-separated experiments to run (reports are always rebuilt)")
    ap.add_argument("--report-only", action="store_true", help="skip running; rebuild markdown from existing CSVs")
    opts = ap.parse_args()
    only = set(opts.only.split(",")) if opts.only else set(EXPERIMENTS)
    unknown = only - set(EXPERIMENTS)
    if unknown:
        ap.error(f"unknown experiment(s): {', '.join(sorted(unknown))}")

    key = gemini_key_set()
    replay_note = "Recomputed; Gemini calls replayed from `eval/cache/gemini.jsonl`."
    notes = {
        "safety": replay_note, "langid": replay_note, "retrieval": replay_note,
        "pcos": "Recomputed from the downloaded dataset (no Gemini).",
        "latency": "Recomputed on this machine (timings vary by hardware).",
        "provenance": "Recomputed from code, corpus, dataset and model.",
        "grounding": "Recomputed with GEMINI_API_KEY (cached responses reused)." if key else
                     "Saved outputs, not recomputed: generation and judging need GEMINI_API_KEY.",
    }
    timings = {}
    if not opts.report_only:
        for exp, module, args, replay in STEPS:
            if exp in only and not (exp == "pcos" and module.endswith("download_data") and os.environ.get("PCOS_DATASET")):
                timings[f"{module} {' '.join(args)}".strip()] = run_step(module, args, replay)
        if "grounding" in only and key:
            timings["eval.grounding.run"] = run_step("eval.grounding.run", [], replay=False)
        elif "grounding" in only:
            print("\n=== grounding: GEMINI_API_KEY not set; keeping saved outputs in eval/results/grounding")
        for exp in EXPERIMENTS:
            if exp not in only:
                notes[exp] = "Not re-run in this invocation (`--only`); CSVs from the previous run."
    else:
        notes = {exp: "Report rebuilt from existing CSVs (`--report-only`)." for exp in EXPERIMENTS}

    for exp in EXPERIMENTS:
        write_experiment_report(exp, notes[exp])
    rows = write_summary(notes)

    print("\n" + markdown_table(pd.DataFrame(rows)[["Result", "Paper", "This run", "Status"]]))
    for step, secs in timings.items():
        print(f"  {secs:7.1f} s  {step}")
    print(f"\nReports: {RESULTS_ROOT / 'SUMMARY.md'} and eval/results/<experiment>/README.md")
    if any(r["Status"] == "DIFFERS" for r in rows):
        print("Some numbers differ from the paper; see SUMMARY.md.")


if __name__ == "__main__":
    main()
