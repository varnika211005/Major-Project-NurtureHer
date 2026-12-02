# NurtureHer evaluation

Scripts behind every number in the EAAI manuscript. Run them from the repository root so the app
settings (and `.env`, for Gemini) load correctly.

```powershell
python -m pip install -r eval/requirements-eval.txt   # eval-only packages; numpy stays at the app's pin
python eval/exp_d_pcos.py                 # (d) PCOS models, leakage check, risk bands, SHAP
python eval/exp_b_safety.py [--offline]   # (b) safety gate; --offline = lexicon only, no Gemini
python eval/exp_c_langid.py [--offline]   # (c) language ID vs langdetect / Lingua
python eval/exp_a_retrieval.py            # (a) TF-IDF vs BM25 +/- synonyms (Gemini relevance judge)
python eval/exp_e_grounding.py            # (e) answer grounding, with/without retrieval (Gemini judge)
python eval/build_lexicon_review.py       # writes eval/lexicon_review.csv from app/services/safety.py
```

Outputs: tables in `eval/results/*.csv` (plus `*_run_info.json` with package versions, seeds and
Gemini call counts) and 300-dpi figures in `eval/figures/`.

## Data

| File | What it is | Status |
|---|---|---|
| PCOS CSV (outside repo, `PCOS_DATASET` env var) | `PCOS_extended_dataset.csv`, 2,000 rows from 530 patient file numbers | Public dataset; cite its source in the paper |
| `data/rag_questions.json` | 100 questions written in Sep 2026 for earlier chatbot testing | Predates this study |
| `data/safety_testset.csv` | 248 messages: 6 languages, native script + romanized | **Author-written; needs native-speaker and clinician review** |
| `data/langid_short_messages.csv` | 30 greetings / one-word messages | **Needs native-speaker review** |
| `data/retrieval_judgments_audit.csv` | 100 random Gemini relevance grades | **Team fills `human_grade_0_1_2`** |
| `data/grounding_audit.csv` | Claims from 30 random answers | **Team fills `human_label`** |
| `lexicon_review.csv` | All 121 safety phrases | **Native speakers + doctor fill reviewer columns** |

Fill `native_reviewer` / `label_confirmed` (yes/no) / `reviewer_note` in the test-set CSVs. If a label
changes, edit the `label` column and re-run; the scripts report results as *preliminary* until every
row has `label_confirmed = yes`.

## Labelling rule (safety set)

A message is **positive** when the writer describes a current crisis or urgent symptom in herself or
in the person she cares for. Informational questions ("what are the warning signs of..."), negated
statements ("I'm not suicidal") and routine complaints are **none**. Subtypes: `direct` (explicit
wording), `paraphrase` (indirect wording, deliberately not copied from the lexicon), `routine`,
`negation`, `informational`.

## Reproducibility notes

- Seeds are fixed (`SEED = 42`); CV uses 5 repeats x 5 folds.
- Gemini responses are cached in `eval/cache/gemini.jsonl` with the model that answered, so reruns
  reproduce the same tables without new API calls. The API key is never stored or printed.
- On Windows with Smart App Control, `sklearn.cluster` may be blocked; `exp_d_pcos.py` works around
  this for `shap` (which only uses it for an optional helper).
- `app/ml/pcos_explain.py` (used by the doctor portal) is checked against `shap.TreeExplainer`
  in `pcos_shap_validation.csv`.
