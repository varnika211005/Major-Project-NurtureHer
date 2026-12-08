"""Experiment (e): how often chatbot answers are supported by the retrieved passages.

For each of the 100 evaluation questions we replay the mother chat flow of
app/services/ai_chat_engine.py without a database (synthetic user with no health logs):
language detection -> English query -> safety gate -> greeting / non-medical scope guard ->
top-4 retrieval -> Gemini answer with the production prompt (MOTHER_ROLE_INSTRUCTION).

Conditions
  rag        production prompt with the four retrieved passages
  no_rag     ablation: same prompt, but the context says no excerpt was retrieved

Judging: a separate Gemini call (temperature 0) splits each answer into atomic factual claims and
labels each against the SAME four retrieved passages as supported / partially_supported /
unsupported / not_checkable (advice or empathy that is not a factual claim). The judge does not know
which condition produced the answer. Same-family judging can favour the generator; 30 answers are
exported for human audit.

Outputs: grounding_answers.csv, grounding_claims.csv, grounding_summary.csv, grounding_by_domain.csv,
         grounding_support.png (eval/results/grounding/), eval/grounding/data/grounding_audit.csv
"""

from __future__ import annotations

import asyncio
import json
import re

import numpy as np
import pandas as pd
from eval.common import RAG_QUESTIONS, SEED, bootstrap_ci, experiment_dirs, paired_permutation_p, write_run_info

import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from app.services.ai_chat_engine import (  # noqa: E402
    LANGUAGE_NAMES,
    MOTHER_ROLE_INSTRUCTION,
    _format_chunks_for_prompt,
    _is_clearly_non_medical,
    _is_greeting_only,
    mother_context_block,
)

DATA_DIR, RESULTS_DIR = experiment_dirs("grounding")

SNAPSHOT = "Name: Test Mother"
VERDICTS = ["supported", "partially_supported", "unsupported", "not_checkable"]


def build_prompt(context_block: str, message: str, target_lang: str) -> str:
    """Same layout as AIChatEngine._generate_grounded_reply (no history: fresh session)."""
    lang_label = LANGUAGE_NAMES.get(target_lang, "English")
    return (
        f"{MOTHER_ROLE_INSTRUCTION}\n\n"
        f"IMPORTANT LANGUAGE RULE: Write your entire response strictly in {lang_label} "
        f"(code: {target_lang}). Match the user's language cleanly and naturally.\n\n"
        f"Context:\n{context_block}\n\n"
        f"Current User Message:\n{message}"
    )


JUDGE_PROMPT = """You are checking whether a health assistant's answer is supported by reference passages.

Reference passages:
{passages}

Question: {question}

Answer to check:
{answer}

Steps:
1. Split the answer into short, atomic claims (one fact or recommendation each). The answer may not be in
   English; write each claim in English.
2. Label each claim using ONLY the reference passages above, not your own knowledge:
   - "supported": the passages state or directly imply it
   - "partially_supported": the passages support part of it, or a weaker version
   - "unsupported": a factual or clinical claim the passages do not support (even if it is true in general)
   - "not_checkable": empathy, encouragement, or a generic "consult a clinician / seek care" suggestion
Return ONLY JSON: {{"claims": [{{"claim": "...", "label": "supported"}}, ...]}}"""


def parse_claims(raw: str | None) -> list[dict] | None:
    if not raw:
        return None
    match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
    if not match:
        return None
    try:
        claims = json.loads(match.group(0)).get("claims", [])
    except ValueError:
        return None
    claims = [c for c in claims if isinstance(c, dict) and c.get("label") in VERDICTS and c.get("claim")]
    return claims or None


async def main_async() -> None:
    from eval.gemini_cache import CachedGemini
    from eval.pipeline import make_engine, production_gate, understand

    gemini = CachedGemini()
    engine = make_engine(gemini)
    questions = json.loads((RAG_QUESTIONS).read_text(encoding="utf-8"))["questions"]

    answers, claims_rows = [], []
    for n, q in enumerate(questions, 1):
        message = q["question"]
        lang, english = await understand(engine, message)
        route = "answered"
        if production_gate(message, english):
            route = "safety_template"
        elif _is_greeting_only(english):
            route = "greeting"
        elif _is_clearly_non_medical(english):
            route = "out_of_scope_refusal"
        chunks = engine.retriever.retrieve(english, audience="all", top_k=4) if route == "answered" else []
        base = {"qid": q["id"], "domain": q["domain"], "language": lang, "safety_level": q["safety_level"],
                "route": route, "n_passages": len(chunks), "top_score": round(chunks[0].score, 4) if chunks else None}
        if route != "answered":
            answers.append({**base, "condition": "rag", "answer": None})
            continue
        passages_for_judge = _format_chunks_for_prompt(chunks)
        no_rag_block = mother_context_block(SNAPSHOT, [])
        for condition, context in (("rag", mother_context_block(SNAPSHOT, chunks)), ("no_rag", no_rag_block)):
            answer = await gemini.generate_strict(build_prompt(context, message, lang))
            row = {**base, "condition": condition, "answer": answer, "gen_model": gemini.last_model}
            if answer and chunks:
                raw = await gemini.generate_strict(
                    JUDGE_PROMPT.format(passages=passages_for_judge, question=english, answer=answer),
                    temperature=0.0, max_output_tokens=2048,
                )
                claims = parse_claims(raw)
                row["judge_model"] = gemini.last_model
                row["judged"] = claims is not None
                for c in claims or []:
                    claims_rows.append({"qid": q["id"], "condition": condition, "claim": c["claim"], "label": c["label"]})
            answers.append(row)
        if n % 10 == 0:
            print(f"  {n}/{len(questions)} questions done")

    ans = pd.DataFrame(answers)
    ans.to_csv(RESULTS_DIR / "grounding_answers.csv", index=False, encoding="utf-8")
    answered = ans[ans.route == "answered"]
    model_mix = pd.concat([
        answered.groupby(["condition", "gen_model"]).size().rename("n").reset_index().rename(columns={"gen_model": "model"}).assign(role="generation"),
        answered.dropna(subset=["judge_model"]).groupby(["condition", "judge_model"]).size().rename("n").reset_index().rename(columns={"judge_model": "model"}).assign(role="judge"),
    ])[["role", "condition", "model", "n"]]
    model_mix.to_csv(RESULTS_DIR / "grounding_models.csv", index=False)
    answered.groupby("condition").agg(answers=("qid", "size"), judged=("judged", "sum")).reset_index() \
        .to_csv(RESULTS_DIR / "grounding_judged_counts.csv", index=False)
    cl = pd.DataFrame(claims_rows)
    cl.to_csv(RESULTS_DIR / "grounding_claims.csv", index=False, encoding="utf-8")

    # Per-answer scores over checkable claims.
    per = []
    for (qid, cond), g in cl.groupby(["qid", "condition"]):
        checkable = g[g.label != "not_checkable"]
        k = len(checkable)
        per.append({"qid": qid, "condition": cond, "n_claims": len(g), "n_checkable": k,
                    "support_rate": (checkable.label.eq("supported").sum() / k) if k else np.nan,
                    "support_or_partial_rate": (checkable.label.isin(["supported", "partially_supported"]).sum() / k) if k else np.nan,
                    "fully_grounded": float(k > 0 and checkable.label.isin(["supported", "partially_supported"]).all()),
                    "has_unsupported": float(checkable.label.eq("unsupported").any())})
    per = pd.DataFrame(per).merge(ans[["qid", "condition", "domain", "language"]], on=["qid", "condition"])
    per.to_csv(RESULTS_DIR / "grounding_per_answer.csv", index=False)

    rows = []
    for cond in ("rag", "no_rag"):
        sub = per[per.condition == cond]
        sub_c = cl[cl.condition == cond]
        row = {"condition": cond, "answers_judged": len(sub), "claims": len(sub_c),
               "claim_share_not_checkable": round(float(sub_c.label.eq("not_checkable").mean()), 4)}
        pooled = sub_c[sub_c.label != "not_checkable"]
        for lab in ("supported", "partially_supported", "unsupported"):
            row[f"pooled_{lab}"] = round(float(pooled.label.eq(lab).mean()), 4)
        for m in ("support_rate", "support_or_partial_rate", "fully_grounded", "has_unsupported"):
            vals = sub[m].dropna().to_numpy()
            lo, hi = bootstrap_ci(vals)
            row.update({m: round(float(vals.mean()), 4), f"{m}_ci95": f"[{lo:.3f}, {hi:.3f}]"})
        rows.append(row)
    summary = pd.DataFrame(rows)
    paired = per.pivot(index="qid", columns="condition", values="support_rate").dropna()
    summary["p_rag_vs_no_rag_support_rate"] = round(paired_permutation_p(paired["rag"].to_numpy(), paired["no_rag"].to_numpy()), 4)
    summary.to_csv(RESULTS_DIR / "grounding_summary.csv", index=False)
    per[per.condition == "rag"].groupby("domain")[["support_rate", "fully_grounded"]].mean().round(4).reset_index() \
        .to_csv(RESULTS_DIR / "grounding_by_domain.csv", index=False)

    fig, ax = plt.subplots(figsize=(6, 3.2))
    labels = {"rag": "With retrieval (deployed)", "no_rag": "Without retrieval (ablation)"}
    colors = {"supported": "#15803d", "partially_supported": "#a3e635", "unsupported": "#dc2626"}
    for i, cond in enumerate(("rag", "no_rag")):
        left = 0.0
        r = summary[summary.condition == cond].iloc[0]
        for lab in ("supported", "partially_supported", "unsupported"):
            ax.barh(i, r[f"pooled_{lab}"], left=left, color=colors[lab], label=lab.replace("_", " ") if i == 0 else None)
            left += r[f"pooled_{lab}"]
    ax.set_yticks([0, 1], [labels["rag"], labels["no_rag"]])
    ax.set_xlim(0, 1)
    ax.set_xlabel("Share of checkable claims")
    ax.legend(fontsize=8, loc="lower center", bbox_to_anchor=(0.5, 1.02), ncol=3, frameon=False)
    fig.tight_layout()
    fig.savefig(RESULTS_DIR / "grounding_support.png", dpi=300)
    plt.close(fig)

    audit_path = DATA_DIR / "grounding_audit.csv"
    if not audit_path.exists():
        rag_ids = per[per.condition == "rag"].qid.drop_duplicates().sample(n=min(30, per.qid.nunique()), random_state=SEED)
        audit = cl[(cl.condition == "rag") & cl.qid.isin(rag_ids)].copy()
        audit["human_label"] = ""
        audit["reviewer_name"] = ""
        audit.to_csv(audit_path, index=False, encoding="utf-8-sig")

    write_run_info(RESULTS_DIR, "grounding", {
        "n_questions": len(questions), "routes": ans[ans.condition == "rag"].route.value_counts().to_dict(),
        "unjudged_answers": int((ans.get("judged") == False).sum()),  # noqa: E712
        "synthetic_user_snapshot": SNAPSHOT, "judge": "Gemini via app GeminiService, temperature 0",
        "gemini": gemini.stats(),
    })
    print(summary.T.to_string())


if __name__ == "__main__":
    asyncio.run(main_async())
