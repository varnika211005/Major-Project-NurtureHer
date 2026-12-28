"""Record every number the paper takes from code, corpus, dataset or model (not from an experiment).

Output: eval/results/provenance/provenance_numbers.csv with columns quantity, value, source.
"""

from __future__ import annotations

import json
import warnings
from collections import Counter

import joblib
import pandas as pd
from eval.common import ROOT, experiment_dirs, pcos_dataset_path

warnings.filterwarnings("ignore")

from app.core.config import settings  # noqa: E402
from app.services import knowledge_retriever as kr  # noqa: E402
from app.services import safety  # noqa: E402

_, RESULTS_DIR = experiment_dirs("provenance")


def main() -> None:
    rows: list[dict] = []

    def add(quantity: str, value, source: str) -> None:
        rows.append({"quantity": quantity, "value": value, "source": source})

    # Corpus
    chunks = json.loads((ROOT / "data" / "knowledge_corpus" / "chunks.json").read_text(encoding="utf-8"))
    aud = Counter(c.get("audience") or "all" for c in chunks)
    docs = Counter(c.get("doc_id") for c in chunks)
    add("corpus passages", len(chunks), "data/knowledge_corpus/chunks.json")
    add("corpus passages, doctor-only", aud.get("doctor", 0), "chunks.json audience field")
    add("corpus passages, all audiences", aud.get("all", 0), "chunks.json audience field")
    add("corpus sources (doc_id)", len(docs), "chunks.json doc_id field")
    add("corpus curated summaries", sum(1 for d in docs if d.startswith("nurtureher-")), "doc_id prefix nurtureher-")
    for d, n in sorted(docs.items()):
        add(f"passages in {d}", n, "chunks.json doc_id field")
    add("synonym expansion entries", len(kr.SYNONYM_EXPANSIONS), "app/services/knowledge_retriever.py")
    add("retrieval top_k (default)", 4, "KnowledgeRetriever.retrieve signature")
    add("retrieval min_score (default)", 0.06, "KnowledgeRetriever.retrieve signature")

    # Safety lexicon
    add("self-harm phrases", len(safety.SELF_HARM_PHRASES), "app/services/safety.py")
    add("urgent-medical phrases", len(safety.URGENT_MEDICAL_PHRASES), "app/services/safety.py")
    add("response templates", len(safety.SELF_HARM_TEMPLATES) + len(safety.URGENT_MEDICAL_TEMPLATES), "app/services/safety.py")
    review = pd.read_csv(ROOT / "eval" / "safety" / "data" / "lexicon_review.csv", encoding="utf-8-sig")
    for (lang, cat), n in review.groupby(["language", "category"]).size().items():
        add(f"lexicon phrases {lang} {cat}", int(n), "eval/safety/data/lexicon_review.csv (parsed from safety.py)")

    # PCOS model
    model = joblib.load(ROOT / settings.pcos_model_path)
    add("random forest trees", len(model.estimators_), settings.pcos_model_path)
    add("random forest leaves (total)", int(sum(e.tree_.n_leaves for e in model.estimators_)), settings.pcos_model_path)
    add("random forest nodes (total)", int(sum(e.tree_.node_count for e in model.estimators_)), settings.pcos_model_path)
    add("random forest max depth", int(max(e.tree_.max_depth for e in model.estimators_)), settings.pcos_model_path)
    meta = json.loads((ROOT / "app" / "ml" / "artifacts" / "pcos_model_metadata.json").read_text(encoding="utf-8"))
    add("deployed model reported test accuracy", meta.get("test_accuracy"), "app/ml/artifacts/pcos_model_metadata.json")
    add("deployed model reported CV accuracy", meta.get("cv_accuracy"), "app/ml/artifacts/pcos_model_metadata.json")

    # PCOS dataset
    df = pd.read_csv(pcos_dataset_path(), encoding="utf-8-sig")
    add("PCOS rows (raw)", len(df), pcos_dataset_path().name)
    add("PCOS patient file numbers (raw)", int(df["Patient File No."].nunique()), pcos_dataset_path().name)
    add("PCOS max rows per patient file number", int(df["Patient File No."].value_counts().max()), pcos_dataset_path().name)
    add("PCOS rows with cycle code 5 (dropped)", int((df["Cycle(R/I)"] == 5).sum()), pcos_dataset_path().name)
    kept = df[df["Cycle(R/I)"].isin([2, 4])]
    add("PCOS rows kept", len(kept), "after dropping cycle code 5")
    add("PCOS patient file numbers kept", int(kept["Patient File No."].nunique()), "after dropping cycle code 5")
    add("PCOS positives kept", int(kept["PCOS (Y/N)"].sum()), "after dropping cycle code 5")
    cl = df["Cycle length(days)"]
    add("'Cycle length(days)' min", float(cl.min()), pcos_dataset_path().name)
    add("'Cycle length(days)' median", float(cl.median()), pcos_dataset_path().name)
    add("'Cycle length(days)' max", float(cl.max()), pcos_dataset_path().name)

    out = pd.DataFrame(rows)
    out.to_csv(RESULTS_DIR / "provenance_numbers.csv", index=False)
    print(out.to_string(index=False))


if __name__ == "__main__":
    main()
