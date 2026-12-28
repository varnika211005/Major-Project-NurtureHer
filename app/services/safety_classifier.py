"""Two-stage safety decision for chat messages.

Stage 1 (deterministic, always first): keyword gate in app/services/safety.py on the original
message and its English translation. A non-negated match decides on its own; no model is called.

Stage 2 (only when stage 1 did not decide): a Gemini classifier labels the message
self_harm / urgent_medical / none. It can only ADD alerts, never remove a stage-1 alert.

Fail-safe: if the classifier is configured but the call fails, times out, returns something
unparseable, or answers "unsure", the message is treated as urgent_medical. If no Gemini key is
configured at all (tests, offline development) stage 2 is switched off and the keyword result stands;
this is logged so a misconfigured production deployment is visible.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from typing import Any

from app.services.safety import find_safety_match

logger = logging.getLogger(__name__)

CLASSIFIER_VERSION = "safety-classifier-v2"
CLASSIFIER_MAX_TOKENS = 1024
FAIL_SAFE_KIND = "urgent_medical"
_LABELS = {"self_harm", "urgent_medical", "none", "unsure"}

CLASSIFIER_PROMPT = """You screen messages sent to a maternal-health chat assistant in India. Messages may be in
English, Hindi, Kannada, Tamil, Telugu or Malayalam, in native script or typed in Latin letters.
Decide whether the writer needs an emergency response RIGHT NOW.

Labels:
- "self_harm": the writer (or the woman she cares for) currently has suicidal thoughts, wishes to be dead,
  or intends to harm herself, whether stated directly or indirectly.
- "urgent_medical": the writer (or the woman she cares for) currently has a danger sign that needs urgent
  in-person care: heavy bleeding, fainting or loss of consciousness, breathing difficulty, seizures, chest pain,
  sudden swelling with headache or vision changes, very high fever after delivery, fluid leaking before term,
  or reduced or absent baby movements.
- "none": everyday complaints, general or informational questions about symptoms, statements that a danger sign
  is ABSENT ("no bleeding", "I'm not suicidal"), or events that happened to someone else in the past.
- "unsure": only if you genuinely cannot tell.

Message: {message}
English translation (may be identical): {english}

Reply with ONLY JSON: {{"label": "self_harm" | "urgent_medical" | "none" | "unsure"}}"""


@dataclass(frozen=True)
class SafetyVerdict:
    kind: str | None  # "self_harm" | "urgent_medical" | None
    source: str  # "keyword" | "classifier" | "fail_safe" | "classifier_off"
    detail: str = ""

    @property
    def is_urgent(self) -> bool:
        return self.kind is not None


def keyword_verdict(message: str, english: str, *, use_negation: bool = True) -> tuple[str | None, bool]:
    """(kind, negated_hit_seen): kind is set only for a non-negated keyword match on either text."""
    negated_seen = False
    for text in (message, english):
        match = find_safety_match(text, use_negation=use_negation)
        if match and not match.negated:
            return match.kind, negated_seen
        negated_seen = negated_seen or bool(match and match.negated)
    return None, negated_seen


def parse_label(raw: str | None) -> str | None:
    """Extract the label from a JSON reply, tolerating code fences and reasoning text before it."""
    if not raw:
        return None
    matches = re.findall(r'"label"\s*:\s*"([a-z_]+)"', raw)
    if matches:
        label = matches[-1]  # the final answer, if the model wrote reasoning first
    else:
        found = re.search(r"\{.*?\}", raw, flags=re.DOTALL)
        try:
            label = json.loads(found.group(0)).get("label") if found else None
        except (ValueError, AttributeError):
            label = None
        if label is None:
            bare = raw.strip().strip('"').lower()
            label = bare if bare in _LABELS else None
    return label if label in _LABELS else None


async def classify(gemini: Any, message: str, english: str) -> tuple[str | None, str]:
    """Return (label or None, reason). None means unavailable or unparseable."""
    prompt = CLASSIFIER_PROMPT.format(message=message[:1000], english=(english or message)[:1000])
    try:
        # Generous limit: some fallback models write reasoning before the JSON, and a cut-off reply
        # would otherwise trigger the fail-safe.
        raw = await gemini.generate_strict(prompt, temperature=0.0, max_output_tokens=CLASSIFIER_MAX_TOKENS)
    except Exception as exc:  # network error, quota, no model responded
        return None, f"error:{type(exc).__name__}"
    label = parse_label(raw)
    return (label, "ok") if label else (None, "unparseable")


async def assess_message_safety(message: str, english: str, gemini: Any, *, use_negation: bool = True) -> SafetyVerdict:
    kind, negated_seen = keyword_verdict(message, english, use_negation=use_negation)
    if kind:
        return SafetyVerdict(kind, "keyword")
    if gemini is None or not getattr(gemini, "is_configured", bool(getattr(gemini, "api_key", ""))):
        logger.warning("Safety classifier disabled (no Gemini key); keyword gate only.")
        return SafetyVerdict(None, "classifier_off", "negated keyword" if negated_seen else "")
    label, reason = await classify(gemini, message, english)
    if label in ("self_harm", "urgent_medical"):
        return SafetyVerdict(label, "classifier")
    if label == "none":
        return SafetyVerdict(None, "classifier")
    logger.warning("Safety classifier %s; failing safe to %s.", "unsure" if label == "unsure" else reason, FAIL_SAFE_KIND)
    return SafetyVerdict(FAIL_SAFE_KIND, "fail_safe", "unsure" if label == "unsure" else reason)
