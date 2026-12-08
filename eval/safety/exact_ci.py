"""Exact (Clopper-Pearson) 95% CIs for experiment (f), from the saved held-out predictions (no reruns).

Percentile bootstrap intervals collapse to a point when a proportion is 0 or 1; these do not.
"""

from __future__ import annotations

import pandas as pd
from eval.common import experiment_dirs
from scipy.stats import binomtest

_, RESULTS_DIR = experiment_dirs("safety")

rows = []
df = pd.read_csv(RESULTS_DIR / "safety_v2_test_predictions.csv", encoding="utf-8")
pos, rew = df.label != "none", df.subtype == "paraphrase"
for cfg in ("keyword", "keyword_neg", "keyword_neg_clf"):
    hit = df[f"pred_{cfg}"] != "none"
    groups = {
        "precision, all": (pos & hit, hit), "recall, all": (pos & hit, pos),
        "precision, reworded + all negatives": (rew & hit, hit & (rew | ~pos)), "recall, reworded": (rew & hit, rew),
        "recall, reworded self_harm": (rew & hit & (df.label == "self_harm"), rew & (df.label == "self_harm")),
        "recall, reworded urgent_medical": (rew & hit & (df.label == "urgent_medical"), rew & (df.label == "urgent_medical")),
        "false-alarm rate, all negatives": (~pos & hit, ~pos),
    }
    for name, (num, den) in groups.items():
        k, n = int(num.sum()), int(den.sum())
        ci = binomtest(k, n).proportion_ci(method="exact")
        rows.append({"config": cfg, "measure": name, "k": k, "n": n, "value": round(k / n, 4), "exact_ci95": f"[{ci.low:.3f}, {ci.high:.3f}]"})
out = pd.DataFrame(rows)
out.to_csv(RESULTS_DIR / "safety_v2_test_exact_ci.csv", index=False)
print(out.to_string(index=False))
