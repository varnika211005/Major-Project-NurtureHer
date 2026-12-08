"""Split safety_testset.csv into a 40% dev set and a 60% held-out test set.

Stratified by language x script x label x wording subtype. Within each stratum, floor(0.4 n)
items go to dev; the remaining dev slots (to reach round(0.4 N) overall) go to the strata with the
largest fractional remainders, ties broken by a seeded shuffle. Items are chosen at random (seed 42).
Writes eval/safety/data/safety_split.csv (id, split). The split is fixed once written: re-running refuses to
overwrite it, so the held-out set cannot drift after development starts.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
from eval.common import SEED, experiment_dirs

DATA_DIR, RESULTS_DIR = experiment_dirs("safety")

OUT = DATA_DIR / "safety_split.csv"
DEV_SHARE = 0.4


def main() -> None:
    if OUT.exists():
        raise SystemExit(f"{OUT.name} already exists; the split is frozen. Delete it deliberately to re-split.")
    df = pd.read_csv(DATA_DIR / "safety_testset.csv", encoding="utf-8")
    rng = np.random.default_rng(SEED)
    strata = {key: g.id.tolist() for key, g in df.groupby(["language", "script", "label", "subtype"])}
    quota = {k: math.floor(DEV_SHARE * len(ids)) for k, ids in strata.items()}
    target = round(DEV_SHARE * len(df))
    keys = list(strata)
    order = rng.permutation(len(keys))
    remainders = sorted(keys, key=lambda k: (-(DEV_SHARE * len(strata[k]) - quota[k]), order[keys.index(k)]))
    for k in remainders[: target - sum(quota.values())]:
        quota[k] += 1
    rows = []
    for k, ids in strata.items():
        shuffled = list(rng.permutation(ids))
        rows += [{"id": i, "split": "dev" if j < quota[k] else "test"} for j, i in enumerate(shuffled)]
    split = pd.DataFrame(rows).set_index("id").loc[df.id].reset_index()
    split.to_csv(OUT, index=False)
    merged = df.merge(split, on="id")
    print(merged.groupby("split").size().to_dict())
    print(merged.pivot_table(index=["label", "subtype"], columns="split", values="id", aggfunc="count").to_string())
    print(merged.pivot_table(index=["language", "script"], columns="split", values="id", aggfunc="count").to_string())


if __name__ == "__main__":
    main()
