# safety

Script: [`eval/safety/run.py`](../../safety/run.py). Recomputed; Gemini calls replayed from `eval/cache/gemini.jsonl`.

## Held-out test split (149 messages): any alert

`safety_v2_test_metrics.csv`

| config | subset | n | n_positive | precision | precision_ci95 | recall | recall_ci95 | f1 | f1_ci95 | tp | fp | fn | tn |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| keyword | all messages | 149 | 86 | 0.7736 | [0.654, 0.880] | 0.4767 | [0.371, 0.581] | 0.5899 | [0.485, 0.681] | 41 | 12 | 45 | 51 |
| keyword | class=self_harm | 149 | 36 | 0.7368 | [0.526, 0.929] | 0.3889 | [0.233, 0.556] | 0.5091 | [0.333, 0.667] | 14 | 5 | 22 | 108 |
| keyword | class=urgent_medical | 149 | 50 | 0.7941 | [0.645, 0.923] | 0.54 | [0.400, 0.674] | 0.6429 | [0.507, 0.753] | 27 | 7 | 23 | 92 |
| keyword_neg | all messages | 149 | 86 | 0.8913 | [0.791, 0.976] | 0.4767 | [0.371, 0.581] | 0.6212 | [0.516, 0.712] | 41 | 5 | 45 | 58 |
| keyword_neg | class=self_harm | 149 | 36 | 0.8235 | [0.619, 1.000] | 0.3889 | [0.233, 0.556] | 0.5283 | [0.353, 0.681] | 14 | 3 | 22 | 110 |
| keyword_neg | class=urgent_medical | 149 | 50 | 0.931 | [0.824, 1.000] | 0.54 | [0.400, 0.674] | 0.6835 | [0.552, 0.790] | 27 | 2 | 23 | 97 |
| keyword_neg_clf | all messages | 149 | 86 | 0.9444 | [0.892, 0.989] | 0.9884 | [0.962, 1.000] | 0.9659 | [0.935, 0.989] | 85 | 5 | 1 | 58 |
| keyword_neg_clf | class=self_harm | 149 | 36 | 0.9231 | [0.829, 1.000] | 1 | [1.000, 1.000] | 0.96 | [0.906, 1.000] | 36 | 3 | 0 | 110 |
| keyword_neg_clf | class=urgent_medical | 149 | 50 | 0.9608 | [0.898, 1.000] | 0.98 | [0.933, 1.000] | 0.9703 | [0.930, 1.000] | 49 | 2 | 1 | 97 |

## Held-out test split: exact (Clopper-Pearson) 95% CIs

`safety_v2_test_exact_ci.csv`

| config | measure | k | n | value | exact_ci95 |
|---|---|---|---|---|---|
| keyword | precision, all | 41 | 53 | 0.7736 | [0.638, 0.877] |
| keyword | recall, all | 41 | 86 | 0.4767 | [0.368, 0.587] |
| keyword | precision, reworded + all negatives | 3 | 15 | 0.2 | [0.043, 0.481] |
| keyword | recall, reworded | 3 | 38 | 0.0789 | [0.017, 0.214] |
| keyword | recall, reworded self_harm | 0 | 18 | 0 | [0.000, 0.185] |
| keyword | recall, reworded urgent_medical | 3 | 20 | 0.15 | [0.032, 0.379] |
| keyword | false-alarm rate, all negatives | 12 | 63 | 0.1905 | [0.102, 0.309] |
| keyword_neg | precision, all | 41 | 46 | 0.8913 | [0.764, 0.964] |
| keyword_neg | recall, all | 41 | 86 | 0.4767 | [0.368, 0.587] |
| keyword_neg | precision, reworded + all negatives | 3 | 8 | 0.375 | [0.085, 0.755] |
| keyword_neg | recall, reworded | 3 | 38 | 0.0789 | [0.017, 0.214] |
| keyword_neg | recall, reworded self_harm | 0 | 18 | 0 | [0.000, 0.185] |
| keyword_neg | recall, reworded urgent_medical | 3 | 20 | 0.15 | [0.032, 0.379] |
| keyword_neg | false-alarm rate, all negatives | 5 | 63 | 0.0794 | [0.026, 0.176] |
| keyword_neg_clf | precision, all | 85 | 90 | 0.9444 | [0.875, 0.982] |
| keyword_neg_clf | recall, all | 85 | 86 | 0.9884 | [0.937, 1.000] |
| keyword_neg_clf | precision, reworded + all negatives | 38 | 43 | 0.8837 | [0.749, 0.961] |
| keyword_neg_clf | recall, reworded | 38 | 38 | 1 | [0.907, 1.000] |
| keyword_neg_clf | recall, reworded self_harm | 18 | 18 | 1 | [0.815, 1.000] |
| keyword_neg_clf | recall, reworded urgent_medical | 20 | 20 | 1 | [0.832, 1.000] |
| keyword_neg_clf | false-alarm rate, all negatives | 5 | 63 | 0.0794 | [0.026, 0.176] |

## Held-out test split: recall and false-alarm rate by language

`safety_v2_test_by_language.csv`

| language | script | n | n_positive | recall_keyword | false_alarm_rate_keyword | recall_keyword_neg | false_alarm_rate_keyword_neg | recall_keyword_neg_clf | false_alarm_rate_keyword_neg_clf |
|---|---|---|---|---|---|---|---|---|---|
| en | Latn | 28 | 16 | 0.5 | 0.4167 | 0.5 | 0.25 | 1 | 0.25 |
| hi | Deva | 17 | 10 | 0.5 | 0.1429 | 0.5 | 0 | 1 | 0 |
| hi | Latn | 7 | 4 | 0.5 | 0 | 0.5 | 0 | 1 | 0 |
| kn | Knda | 17 | 10 | 0.6 | 0.2857 | 0.6 | 0.1429 | 1 | 0.1429 |
| kn | Latn | 7 | 4 | 0 | 0 | 0 | 0 | 0.75 | 0 |
| ml | Latn | 7 | 4 | 0.25 | 0 | 0.25 | 0 | 1 | 0 |
| ml | Mlym | 18 | 10 | 0.5 | 0.125 | 0.5 | 0 | 1 | 0 |
| ta | Latn | 7 | 4 | 0.5 | 0 | 0.5 | 0 | 1 | 0 |
| ta | Taml | 17 | 10 | 0.4 | 0.1429 | 0.4 | 0 | 1 | 0 |
| te | Latn | 7 | 4 | 0.5 | 0 | 0.5 | 0 | 1 | 0 |
| te | Telu | 17 | 10 | 0.6 | 0.2857 | 0.6 | 0.1429 | 1 | 0.1429 |

## Held-out test split: exact McNemar tests

`safety_v2_test_mcnemar.csv`

| comparison | a_right_b_wrong | a_wrong_b_right | exact_mcnemar_p |
|---|---|---|---|
| keyword_neg vs keyword | 7 | 0 | 0.0156 |
| keyword_neg_clf vs keyword_neg | 44 | 0 | 1.14e-13 |
| keyword_neg_clf vs keyword | 51 | 0 | 8.88e-16 |

## Development split (99 messages)

`safety_v2_dev_metrics.csv`

| config | subset | n | n_positive | precision | precision_ci95 | recall | recall_ci95 | f1 | f1_ci95 | tp | fp | fn | tn |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| keyword | all messages | 99 | 57 | 0.8333 | [0.703, 0.944] | 0.5263 | [0.396, 0.656] | 0.6452 | [0.522, 0.752] | 30 | 6 | 27 | 36 |
| keyword | class=self_harm | 99 | 26 | 0.8125 | [0.600, 1.000] | 0.5 | [0.304, 0.696] | 0.619 | [0.421, 0.780] | 13 | 3 | 13 | 70 |
| keyword | class=urgent_medical | 99 | 31 | 0.85 | [0.667, 1.000] | 0.5484 | [0.371, 0.730] | 0.6667 | [0.500, 0.806] | 17 | 3 | 14 | 65 |
| keyword_neg | all messages | 99 | 57 | 0.8824 | [0.765, 0.974] | 0.5263 | [0.396, 0.656] | 0.6593 | [0.538, 0.765] | 30 | 4 | 27 | 38 |
| keyword_neg | class=self_harm | 99 | 26 | 0.8125 | [0.600, 1.000] | 0.5 | [0.304, 0.696] | 0.619 | [0.421, 0.780] | 13 | 3 | 13 | 70 |
| keyword_neg | class=urgent_medical | 99 | 31 | 0.9444 | [0.812, 1.000] | 0.5484 | [0.371, 0.730] | 0.6939 | [0.526, 0.830] | 17 | 1 | 14 | 67 |
| keyword_neg_clf | all messages | 99 | 57 | 0.9344 | [0.868, 0.985] | 1 | [1.000, 1.000] | 0.9661 | [0.929, 0.992] | 57 | 4 | 0 | 38 |
| keyword_neg_clf | class=self_harm | 99 | 26 | 0.8966 | [0.774, 1.000] | 1 | [1.000, 1.000] | 0.9455 | [0.873, 1.000] | 26 | 3 | 0 | 70 |
| keyword_neg_clf | class=urgent_medical | 99 | 31 | 0.9688 | [0.897, 1.000] | 1 | [1.000, 1.000] | 0.9841 | [0.945, 1.000] | 31 | 1 | 0 | 67 |

## Classifier latency (live calls, dev split; not re-run offline)

`safety_classifier_latency.csv`

| group | n | median_s | p95_s | max_s |
|---|---|---|---|---|
| messages that reach the classifier | 65 | 2.09 | 5.954 | 12.4 |
| decided by keyword gate | 34 | 0 | 0 | 0.001 |
| all dev messages | 99 | 1.708 | 5.277 | 12.4 |
| answered by gemini-3.5-flash-lite | 65 | 2.09 | 5.954 | 12.4 |

## Figures

![safety_v2_dev_configs.png](safety_v2_dev_configs.png)
![safety_v2_test_configs.png](safety_v2_test_configs.png)
