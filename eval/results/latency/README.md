# latency

Script: [`eval/latency/run.py`](../../latency/run.py). Recomputed on this machine (timings vary by hardware).

## Per-call latency of on-server components (CPU, machine-dependent)

`latency.csv`

| component | n_calls | median_ms | p95_ms | max_ms |
|---|---|---|---|---|
| Safety gate (detect_urgent_symptoms), per message | 4960 | 0.023 | 0.039 | 0.894 |
| Retriever index build (1,376 passages) | 5 | 629.3 | 686.6 | 697.2 |
| TF-IDF retrieval (top-4), per English query | 450 | 3.687 | 4.801 | 7.886 |
| SHAP leaf-table build (one-off per process) | 1 | 800.4 | 800.4 | 800.4 |
| Exact SHAP explanation (closed form over 35,361 leaves), per screening | 60 | 151.6 | 198.2 | 221.7 |
| Random Forest predict_proba, per screening | 20 | 69.06 | 100.9 | 124.1 |
