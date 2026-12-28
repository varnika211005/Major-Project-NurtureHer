# NurtureHer evaluation

Scripts, labelled test sets and saved outputs behind every number in the EAAI manuscript.
Run everything from the repository root:

```bash
pip install -r eval/requirements-eval.txt
python -m eval.run_all
```

`run_all` downloads the PCOS dataset (checksum-verified), runs each experiment in its own process
with fixed seeds (`SEED = 42`, `PYTHONHASHSEED=0`), and writes:

- `eval/results/SUMMARY.md`: each headline number next to the value reported in the paper
- `eval/results/<experiment>/README.md`: tables and figures for that experiment
- `eval/results/<experiment>/*.csv, *.png, *_run_info.json`: raw tables, 300-dpi figures, package versions

Other options: `--only safety,pcos` runs a subset; `--report-only` rebuilds the markdown from existing CSVs.

## Experiments

| Folder | What it measures | Test data | Needs Gemini? |
|---|---|---|---|
| [`safety/`](safety/run.py) | Crisis gate: keyword gate, + negation, + second-stage Gemini classifier | 248 messages in 6 languages (native script + romanized), frozen 99 dev / 149 held-out test split | Classifier and translation: replayed from cache |
| [`langid/`](langid/run.py) | Message language identification vs langdetect and Lingua | The 248 safety messages + 30 short messages = 278 | Production fallback: replayed from cache |
| [`retrieval/`](retrieval/run.py) | TF-IDF (deployed) vs BM25, each with and without synonym expansion | 100 questions; top-10 pools graded 0/1/2 | Relevance judge and query translation: replayed from cache |
| [`grounding/`](grounding/run.py) | Share of checkable claims per answer supported by retrieved passages, with vs without retrieval | 100 questions | Yes: generation and judge. Re-run only when `GEMINI_API_KEY` is set; saved outputs otherwise |
| [`pcos/`](pcos/run.py) | 4 classifiers under record-level vs patient-grouped 5x5-fold CV; risk bands; SHAP | PCOS extended dataset (2,000 rows, 530 patients), downloaded | No |
| [`latency/`](latency/run.py) | Per-call latency of safety gate, retriever, SHAP, random forest | Same test sets | No |
| [`provenance/`](provenance/run.py) | Counts the paper takes from code, corpus, dataset or model | n/a | No |

Supporting scripts: `safety/make_split.py` (created the frozen dev/test split; refuses to overwrite it),
`safety/exact_ci.py` (Clopper-Pearson intervals), `safety/classifier_latency.py` (live classifier
latency; needs a key, not part of `run_all`), `safety/build_lexicon_review.py` (exports the safety
phrase list for human review), `pcos/download_data.py`.

## Gemini responses and replay

Every Gemini response used in the paper is saved in `eval/cache/gemini.jsonl` (keyed by a hash of the
method and its arguments, with the model that answered). `run_all` sets `NURTUREHER_EVAL_REPLAY=1` for the
safety, language-ID and retrieval experiments, so they recompute every metric from the saved responses
without a key or network access; a missing response stops the run rather than changing a result.
To call the API instead, run a single experiment with a key set and without that variable, for example
`python -m eval.safety.run --final`.

## Data and its limits

| File | What it is | Review status |
|---|---|---|
| `safety/data/safety_testset.csv` | 248 messages, author-written; labels `self_harm` / `urgent_medical` / `none`, subtypes `direct`, `paraphrase`, `routine`, `negation`, `informational` | Not yet reviewed by native speakers or a clinician (`label_confirmed` empty) |
| `safety/data/safety_split.csv` | Frozen stratified 40/60 dev/test split (seed 42) | n/a |
| `langid/data/langid_short_messages.csv` | 30 greetings and one-word messages | Not yet reviewed by native speakers |
| `retrieval/data/rag_questions.json` | 100 questions written in Sep 2026 for earlier chatbot testing | Predates this study |
| `retrieval/data/retrieval_judgments_audit.csv` | 100 random Gemini relevance grades for human audit | Human grades not yet filled in |
| `grounding/data/grounding_audit.csv` | Claims from 30 random answers for human audit | Human labels not yet filled in |
| `safety/data/lexicon_review.csv` | All 121 safety phrases | Reviewer columns not yet filled in |

Relevance labels and claim-support labels come from Gemini acting as a judge; the audit sheets above
exist so that agreement with human raters can be measured, which has not been done yet.

Labelling rule for the safety set: a message is positive when the writer describes a current crisis or
urgent symptom in herself or in the person she cares for. Informational questions, negated statements
("I'm not suicidal") and routine complaints are `none`.

### PCOS dataset licence

The dataset is not stored in this repository. `pcos/download_data.py` fetches `PCOS_extended_dataset.csv`
from the Kaggle dataset [cm037divya/pcos-dataset](https://www.kaggle.com/datasets/cm037divya/pcos-dataset)
(v1, 2024-01-22, listed under the Open Database License) and checks its SHA-256. Its rows derive from
[Polycystic ovary syndrome (PCOS)](https://www.kaggle.com/datasets/prasoonkottarathil/polycystic-ovary-syndrome-pcos)
by Prasoon Kottarathil (2020, 541 patients from 10 hospitals in Kerala), licensed CC BY-NC-SA 4.0. Because
the derived file's licence is unclear, we link to it rather than redistribute it.
Cite: Kottarathil, P. (2020). *Polycystic ovary syndrome (PCOS)*. Kaggle.

## Reproducibility notes

- Python 3.12, CPU only. Package versions are pinned in `requirements-eval.txt` and recorded in each
  `*_run_info.json`.
- Latency figures depend on the machine and its load; the saved ones were measured on the development laptop.
  `SUMMARY.md` lists them as informational rather than matches/differs. The TF-IDF median was 2.96 ms in
  the paper's run and 3.11 and 3.69 ms in two later runs on the same laptop.
- On Windows with Smart App Control, `sklearn.cluster` may be blocked; `pcos/run.py` works around this
  for `shap`, which only uses it for an optional helper.
- `app/ml/pcos_explain.py` (the doctor-portal SHAP explainer) is checked against `shap.TreeExplainer` in
  `results/pcos/pcos_shap_validation.csv`.
