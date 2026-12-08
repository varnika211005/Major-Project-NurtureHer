"""Export every phrase in app/services/safety.py to eval/safety/data/lexicon_review.csv for human review.

Language labels come from the section comments in safety.py ("# Hindi", "# Kannada", ...),
so the sheet always matches the source. Reviewer columns are left blank on purpose:
native speakers and a clinician fill them in by hand.
"""

from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SAFETY = ROOT / "app" / "services" / "safety.py"
OUT = ROOT / "eval" / "safety" / "data" / "lexicon_review.csv"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

LANG_FROM_COMMENT = {
    "english": "en",
    "romanized hindi": "hi-Latn",
    "hindi": "hi",
    "kannada": "kn",
    "tamil": "ta",
    "telugu": "te",
    "malayalam": "ml",
}
BLOCKS = {"SELF_HARM_PHRASES": "self_harm", "URGENT_MEDICAL_PHRASES": "urgent_medical"}


def parse() -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    category = None
    language = None
    for line in SAFETY.read_text(encoding="utf-8").splitlines():
        start = re.match(r"^(\w+): tuple\[str, \.\.\.\] = \($", line)
        if start:
            category = BLOCKS.get(start.group(1))
            language = None
            continue
        if category is None:
            continue
        if line.strip() == ")":
            category = None
            continue
        comment = re.match(r"^\s*#\s*(.+)$", line)
        if comment:
            text = comment.group(1).lower()
            language = next((code for name, code in LANG_FROM_COMMENT.items() if text.startswith(name)), language)
            continue
        phrase = re.match(r'^\s*"(.*)",\s*$', line)
        if phrase:
            rows.append({"language": language or "unknown", "phrase": phrase.group(1), "category": category})
    return rows


def main() -> None:
    from app.services import safety

    rows = parse()
    expected = len(safety.SELF_HARM_PHRASES) + len(safety.URGENT_MEDICAL_PHRASES)
    if len(rows) != expected:
        raise SystemExit(f"Parsed {len(rows)} phrases but safety.py defines {expected}; parser needs updating.")
    with OUT.open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=["language", "phrase", "category", "reviewer_name", "correct", "suggested_fix"])
        writer.writeheader()
        for row in rows:
            writer.writerow({**row, "reviewer_name": "", "correct": "", "suggested_fix": ""})
    print(f"Wrote {len(rows)} phrases to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
