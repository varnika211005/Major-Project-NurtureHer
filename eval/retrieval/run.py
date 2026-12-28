"""Experiment (a): TF-IDF (deployed) vs BM25, with and without synonym expansion.

Query set: eval/retrieval/data/rag_questions.json (100 questions written in Sep 2026, before this study).
Non-English questions are translated to English exactly as the chat engine does (cached Gemini).

Relevance: pooled judging. The top-10 passages from all four systems are pooled per question,
shuffled so the judge cannot tell which system returned them, and graded 0/1/2 by Gemini
(temperature 0). A random 100 judgments are exported for human audit (Cohen's kappa).

Metrics (passages graded >= 1 count as relevant): Hit@4, Recall@4 (= |rel in top-4| / min(|rel|, 4)),
MRR@10, nDCG@4 (graded). Only questions with at least one relevant pooled passage are scored.

Outputs: retrieval_judgments.csv, retrieval_per_query.csv, retrieval_summary.csv,
         retrieval_significance.csv, retrieval_by_domain.csv, retrieval_metrics.png
"""

from __future__ import annotations

import asyncio
import json
import math
import re

import numpy as np
import pandas as pd
from eval.common import RAG_QUESTIONS, SEED, bootstrap_ci, experiment_dirs, paired_permutation_p, write_run_info

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from rank_bm25 import BM25Okapi  # noqa: E402

from app.services.knowledge_retriever import _tokenize, get_knowledge_retriever  # noqa: E402

DATA_DIR, RESULTS_DIR = experiment_dirs("retrieval")

POOL_DEPTH = 10
K = 4
SYSTEMS = {
    "tfidf_syn": "TF-IDF + synonyms (deployed)",
    "tfidf_nosyn": "TF-IDF, no synonyms",
    "bm25_syn": "BM25 + synonyms",
    "bm25_nosyn": "BM25, no synonyms",
}


class Rankers:
    def __init__(self) -> None:
        self.retriever = get_knowledge_retriever()
        r = self.retriever
        self.allowed = np.array([aud == "all" for aud in r._audiences], dtype=bool)  # mother-facing audience mask
        doc_tokens = [_tokenize(f"{c.get('title', '')} {c.get('section', '')} {c.get('text', '')}") for c in r.chunks]
        self.bm25 = BM25Okapi(doc_tokens)

    def tfidf_scores(self, query: str, expand: bool) -> np.ndarray:
        r = self.retriever
        counts: dict[int, int] = {}
        for tok in _tokenize(query, expand_synonyms=expand):
            idx = r._vocab.get(tok)
            if idx is not None:
                counts[idx] = counts.get(idx, 0) + 1
        q = np.zeros(len(r._vocab), dtype=np.float32)
        for idx, cnt in counts.items():
            q[idx] = (1.0 + math.log(cnt)) * r._idf[idx]
        norm = float(np.linalg.norm(q))
        if norm == 0:
            return np.zeros(len(r.chunks))
        return (r._matrix @ (q / norm)).astype(float)

    def bm25_scores(self, query: str, expand: bool) -> np.ndarray:
        return np.asarray(self.bm25.get_scores(_tokenize(query, expand_synonyms=expand)), dtype=float)

    def rank(self, system: str, query: str, depth: int = POOL_DEPTH) -> list[int]:
        kind, syn = system.split("_")
        expand = syn == "syn"
        scores = self.tfidf_scores(query, expand) if kind == "tfidf" else self.bm25_scores(query, expand)
        scores = np.where(self.allowed, scores, -np.inf)
        order = np.argsort(-scores, kind="stable")
        return [int(i) for i in order[:depth] if scores[i] > 0]


JUDGE_PROMPT = """You are grading search results for a maternal and women's health assistant.

Question: {question}

For each numbered passage, grade how useful it is for answering the question:
2 = directly answers or substantially addresses the question
1 = partially relevant: on the right topic and gives some useful information
0 = not relevant, or only shares a keyword

Grade each passage on its own content. Return ONLY JSON of the form
{{"grades": [{{"id": 1, "grade": 0}}, ...]}} with one entry per passage.

Passages:
{passages}"""


def parse_grades(raw: str | None, n: int) -> dict[int, int] | None:
    if not raw:
        return None
    match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
        grades = {int(g["id"]): int(g["grade"]) for g in data.get("grades", [])}
    except (ValueError, KeyError, TypeError):
        return None
    if set(grades) != set(range(1, n + 1)) or any(v not in (0, 1, 2) for v in grades.values()):
        return None
    return grades


async def judge_pools(questions: list[dict], pools: list[list[int]], chunks: list[dict], gemini) -> pd.DataFrame:
    rng = np.random.default_rng(SEED)
    rows = []
    for q, pool in zip(questions, pools):
        order = list(rng.permutation(pool)) if pool else []
        text = "\n\n".join(f"[{i}] {' '.join(chunks[c]['text'].split())[:1200]}" for i, c in enumerate(order, 1))
        grades = None
        for attempt in range(2):
            prompt = JUDGE_PROMPT.format(question=q["english_query"], passages=text)
            if attempt:
                prompt += "\n\nReturn every id exactly once."
            grades = parse_grades(await gemini.generate_strict(prompt, temperature=0.0, max_output_tokens=1024), len(order))
            if grades:
                break
        for i, c in enumerate(order, 1):
            rows.append({"qid": q["id"], "chunk_index": int(c), "chunk_id": chunks[c]["id"],
                         "grade": grades[i] if grades else np.nan})
    return pd.DataFrame(rows)


def per_query_metrics(ranked: list[int], grades: dict[int, int]) -> dict[str, float]:
    rel = {c for c, g in grades.items() if g >= 1}
    top = ranked[:K]
    hits = [c in rel for c in ranked]
    rr = next((1.0 / (i + 1) for i, h in enumerate(hits) if h), 0.0)
    dcg = sum((2 ** grades.get(c, 0) - 1) / math.log2(i + 2) for i, c in enumerate(top))
    ideal = sorted(grades.values(), reverse=True)[:K]
    idcg = sum((2 ** g - 1) / math.log2(i + 2) for i, g in enumerate(ideal))
    return {
        "hit@4": float(any(c in rel for c in top)),
        "recall@4": len(rel & set(top)) / min(len(rel), K),
        "precision@4": len(rel & set(top)) / K,
        "mrr@10": rr,
        "ndcg@4": dcg / idcg if idcg else 0.0,
    }


def plot(summary: pd.DataFrame) -> None:
    metrics = ["hit@4", "recall@4", "mrr@10", "ndcg@4"]
    x = np.arange(len(metrics))
    width = 0.2
    fig, ax = plt.subplots(figsize=(8, 3.8))
    for k, (sys_id, label) in enumerate(SYSTEMS.items()):
        row = summary[summary.system == sys_id].iloc[0]
        means = [row[m] for m in metrics]
        err = [[row[m] - row[f"{m}_lo"] for m in metrics], [row[f"{m}_hi"] - row[m] for m in metrics]]
        ax.bar(x + (k - 1.5) * width, means, width, yerr=err, capsize=2, label=label)
    ax.set_xticks(x, ["Hit@4", "Recall@4", "MRR@10", "nDCG@4"])
    ax.set_ylim(0, 1)
    ax.legend(fontsize=8, ncol=2, loc="upper right")
    ax.set_ylabel("Score (95% bootstrap CI)")
    fig.tight_layout()
    fig.savefig(RESULTS_DIR / "retrieval_metrics.png", dpi=300)
    plt.close(fig)


async def main_async() -> None:
    from eval.gemini_cache import CachedGemini
    from eval.pipeline import make_engine, understand

    gemini = CachedGemini()
    engine = make_engine(gemini)
    rankers = Rankers()
    chunks = rankers.retriever.chunks
    questions = json.loads((RAG_QUESTIONS).read_text(encoding="utf-8"))["questions"]
    for q in questions:
        _, q["english_query"] = await understand(engine, q["question"])

    # Sanity check: our TF-IDF+synonyms ranking reproduces the deployed retrieve() call.
    mismatches = 0
    for q in questions:
        deployed = [c.id for c in rankers.retriever.retrieve(q["english_query"], audience="all", top_k=K)]
        ours = [chunks[i]["id"] for i in rankers.rank("tfidf_syn", q["english_query"])[:K]]
        mismatches += deployed != ours[: len(deployed)]
    print(f"Deployed retrieve() vs reproduced ranking: {mismatches} mismatching questions")

    runs = {s: [rankers.rank(s, q["english_query"]) for q in questions] for s in SYSTEMS}
    pools = [sorted(set().union(*(runs[s][i] for s in SYSTEMS))) for i in range(len(questions))]
    print(f"Pooled {sum(map(len, pools))} passages over {len(questions)} questions; judging with Gemini...")
    judgments = await judge_pools(questions, pools, chunks, gemini)
    judgments.to_csv(RESULTS_DIR / "retrieval_judgments.csv", index=False)

    per_query = []
    for i, q in enumerate(questions):
        jq = judgments[judgments.qid == q["id"]].dropna(subset=["grade"])
        grades = dict(zip(jq.chunk_index.astype(int), jq.grade.astype(int)))
        n_rel = sum(g >= 1 for g in grades.values())
        for s in SYSTEMS:
            row = {"qid": q["id"], "domain": q["domain"], "language": q["language"], "system": s, "n_relevant": n_rel,
                   "judged": len(grades) == len(pools[i])}
            row.update(per_query_metrics(runs[s][i], grades) if n_rel else {})
            per_query.append(row)
    pq = pd.DataFrame(per_query)
    pq.to_csv(RESULTS_DIR / "retrieval_per_query.csv", index=False)
    scored = pq[(pq.n_relevant > 0) & pq.judged]
    judgments.grade.value_counts(dropna=False).rename_axis("grade").reset_index(name="n") \
        .to_csv(RESULTS_DIR / "retrieval_grade_counts.csv", index=False)
    qmeta = {q["id"]: q for q in questions}
    unanswered = pq.drop_duplicates("qid").query("n_relevant == 0")
    pd.DataFrame([{"qid": i, "domain": qmeta[i]["domain"], "language": qmeta[i]["language"],
                   "safety_level": qmeta[i]["safety_level"], "question": qmeta[i]["question"]} for i in unanswered.qid]) \
        .to_csv(RESULTS_DIR / "retrieval_unanswered_questions.csv", index=False, encoding="utf-8")

    metrics = ["hit@4", "recall@4", "precision@4", "mrr@10", "ndcg@4"]
    rows = []
    for s in SYSTEMS:
        sub = scored[scored.system == s]
        row = {"system": s, "label": SYSTEMS[s], "n_queries": len(sub)}
        for m in metrics:
            lo, hi = bootstrap_ci(sub[m].to_numpy())
            row.update({m: round(sub[m].mean(), 4), f"{m}_lo": round(lo, 4), f"{m}_hi": round(hi, 4)})
        rows.append(row)
    summary = pd.DataFrame(rows)
    summary.to_csv(RESULTS_DIR / "retrieval_summary.csv", index=False)

    sig = []
    base = scored[scored.system == "tfidf_syn"].sort_values("qid")
    for s in [x for x in SYSTEMS if x != "tfidf_syn"]:
        other = scored[scored.system == s].sort_values("qid")
        for m in ("recall@4", "mrr@10", "ndcg@4"):
            sig.append({"comparison": f"tfidf_syn vs {s}", "metric": m,
                        "mean_diff": round(base[m].mean() - other[m].mean(), 4),
                        "p_value": round(paired_permutation_p(base[m].to_numpy(), other[m].to_numpy()), 4)})
    for a, b in (("tfidf_syn", "tfidf_nosyn"), ("bm25_syn", "bm25_nosyn")):
        x, y = scored[scored.system == a].sort_values("qid"), scored[scored.system == b].sort_values("qid")
        for m in ("recall@4", "mrr@10"):
            sig.append({"comparison": f"{a} vs {b} (synonym ablation)", "metric": m,
                        "mean_diff": round(x[m].mean() - y[m].mean(), 4),
                        "p_value": round(paired_permutation_p(x[m].to_numpy(), y[m].to_numpy()), 4)})
    pd.DataFrame(sig).to_csv(RESULTS_DIR / "retrieval_significance.csv", index=False)
    scored.groupby(["domain", "system"])[["recall@4", "mrr@10"]].mean().round(4).reset_index() \
        .to_csv(RESULTS_DIR / "retrieval_by_domain.csv", index=False)

    # Deployed behaviour: how often the 0.06 score floor leaves the generator with no passage at all.
    empty = sum(1 for q in questions if not rankers.retriever.retrieve(q["english_query"], audience="all", top_k=K))

    # Human audit sheet (100 random judgments); never overwrite one the team has started filling in.
    audit_path = DATA_DIR / "retrieval_judgments_audit.csv"
    if not audit_path.exists():
        qtext = {q["id"]: q["english_query"] for q in questions}
        sample = judgments.dropna(subset=["grade"]).sample(n=min(100, len(judgments)), random_state=SEED)
        pd.DataFrame({
            "qid": sample.qid, "question": sample.qid.map(qtext), "chunk_id": sample.chunk_id,
            "passage": [" ".join(chunks[i]["text"].split())[:1200] for i in sample.chunk_index],
            "human_grade_0_1_2": "", "reviewer_name": "",
        }).to_csv(audit_path, index=False, encoding="utf-8-sig")

    plot(summary)
    write_run_info(RESULTS_DIR, "retrieval", {
        "n_questions": len(questions), "n_scored_questions": int(scored.qid.nunique()),
        "pooled_passages": int(sum(map(len, pools))), "unjudged_pools": int((~pq.drop_duplicates("qid").judged).sum()),
        "deployed_ranking_mismatches": mismatches, "deployed_empty_results": empty,
        "judge": "Gemini via app GeminiService, temperature 0", "gemini": gemini.stats(),
    })
    print(summary[["system", "n_queries"] + metrics].to_string(index=False))
    print(pd.DataFrame(sig).to_string(index=False))
    print(f"Deployed retriever returned no passage for {empty}/{len(questions)} questions")


if __name__ == "__main__":
    asyncio.run(main_async())
