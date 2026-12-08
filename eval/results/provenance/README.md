# provenance

Script: [`eval/provenance/run.py`](../../provenance/run.py). Recomputed from code, corpus, dataset and model.

## Numbers taken from code, corpus, dataset or model

`provenance_numbers.csv`

| quantity | value | source |
|---|---|---|
| corpus passages | 1376 | data/knowledge_corpus/chunks.json |
| corpus passages, doctor-only | 194 | chunks.json audience field |
| corpus passages, all audiences | 1182 | chunks.json audience field |
| corpus sources (doc_id) | 10 | chunks.json doc_id field |
| corpus curated summaries | 4 | doc_id prefix nurtureher- |
| passages in mohfw-cho | 20 | chunks.json doc_id field |
| passages in mohfw-hrp | 30 | chunks.json doc_id field |
| passages in mohfw-pnc | 9 | chunks.json doc_id field |
| passages in mohfw-stg-og | 193 | chunks.json doc_id field |
| passages in nurtureher-clinical-obgyn | 1 | chunks.json doc_id field |
| passages in nurtureher-pcos | 1 | chunks.json doc_id field |
| passages in nurtureher-ppd | 1 | chunks.json doc_id field |
| passages in nurtureher-wellness | 1 | chunks.json doc_id field |
| passages in who-pmh-2022 | 190 | chunks.json doc_id field |
| passages in who-pnc-2022 | 930 | chunks.json doc_id field |
| synonym expansion entries | 32 | app/services/knowledge_retriever.py |
| retrieval top_k (default) | 4 | KnowledgeRetriever.retrieve signature |
| retrieval min_score (default) | 0.06 | KnowledgeRetriever.retrieve signature |
| self-harm phrases | 40 | app/services/safety.py |
| urgent-medical phrases | 81 | app/services/safety.py |
| response templates | 12 | app/services/safety.py |
| lexicon phrases en self_harm | 20 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases en urgent_medical | 29 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases hi self_harm | 5 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases hi urgent_medical | 11 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases hi-Latn self_harm | 3 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases kn self_harm | 3 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases kn urgent_medical | 11 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases ml self_harm | 3 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases ml urgent_medical | 11 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases ta self_harm | 3 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases ta urgent_medical | 10 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases te self_harm | 3 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| lexicon phrases te urgent_medical | 9 | eval/safety/data/lexicon_review.csv (parsed from safety.py) |
| random forest trees | 200 | app/ml/artifacts/pcos_random_forest.pkl |
| random forest leaves (total) | 3.536e+04 | app/ml/artifacts/pcos_random_forest.pkl |
| random forest nodes (total) | 7.052e+04 | app/ml/artifacts/pcos_random_forest.pkl |
| random forest max depth | 20 | app/ml/artifacts/pcos_random_forest.pkl |
| deployed model reported test accuracy | 0.975 | app/ml/artifacts/pcos_model_metadata.json |
| deployed model reported CV accuracy | 0.9785 | app/ml/artifacts/pcos_model_metadata.json |
| PCOS rows (raw) | 2000 | PCOS_extended_dataset.csv |
| PCOS patient file numbers (raw) | 530 | PCOS_extended_dataset.csv |
| PCOS max rows per patient file number | 10 | PCOS_extended_dataset.csv |
| PCOS rows with cycle code 5 (dropped) | 3 | PCOS_extended_dataset.csv |
| PCOS rows kept | 1997 | after dropping cycle code 5 |
| PCOS patient file numbers kept | 529 | after dropping cycle code 5 |
| PCOS positives kept | 605 | after dropping cycle code 5 |
| 'Cycle length(days)' min | 0 | PCOS_extended_dataset.csv |
| 'Cycle length(days)' median | 5 | PCOS_extended_dataset.csv |
| 'Cycle length(days)' max | 12 | PCOS_extended_dataset.csv |
