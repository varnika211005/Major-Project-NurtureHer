# langid

Script: [`eval/langid/run.py`](../../langid/run.py). Recomputed; Gemini calls replayed from `eval/cache/gemini.jsonl`.

## Accuracy on 278 messages

`langid_summary.csv`

| system | accuracy | accuracy_ci95 | macro_f1 | n | mcnemar_p_vs_nurtureher_production |
|---|---|---|---|---|---|
| nurtureher_rules | 0.8237 | [0.777, 0.867] | 0.8453 | 278 | 3.64e-12 |
| nurtureher_production | 0.964 | [0.939, 0.986] | 0.9648 | 278 | 1 |
| langdetect | 0.7446 | [0.694, 0.795] | 0.8469 | 278 | 8.67e-19 |
| lingua | 0.518 | [0.457, 0.579] | 0.5696 | 278 | 9.4e-38 |

## Accuracy by message group

`langid_by_group.csv`

| group | n | langdetect | lingua | nurtureher_production | nurtureher_rules |
|---|---|---|---|---|---|
| English | 48 | 0.9375 | 1 | 1 | 1 |
| English (short) | 5 | 0.6 | 0.6 | 1 | 1 |
| Native-script Indic | 150 | 1 | 0.5933 | 1 | 1 |
| Native-script Indic (short) | 10 | 0.9 | 0.4 | 1 | 1 |
| Romanized Indic | 50 | 0 | 0 | 0.88 | 0.3 |
| Romanized Indic (short) | 15 | 0 | 0 | 0.7333 | 0.0667 |

## Figures

![langid_confusion_langdetect.png](langid_confusion_langdetect.png)
![langid_confusion_lingua.png](langid_confusion_lingua.png)
![langid_confusion_nurtureher_production.png](langid_confusion_nurtureher_production.png)
![langid_confusion_nurtureher_rules.png](langid_confusion_nurtureher_rules.png)
