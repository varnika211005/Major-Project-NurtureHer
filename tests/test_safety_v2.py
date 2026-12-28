"""Negation handling in the keyword gate and the fail-safe second-stage classifier.

Sentences here are written for the unit tests and are not taken from eval/safety/data/safety_testset.csv.
"""

import pytest

from app.services.safety import detect_urgent_symptoms, find_safety_match
from app.services.safety_classifier import assess_message_safety, parse_label


@pytest.mark.parametrize(
    "text",
    [
        "Good news, there was no heavy bleeding after the scan",
        "I have not fainted today",
        "She never had a seizure before",
        "భారీ రక్తస్రావం లేదు",          # Telugu: no heavy bleeding
        "atmahatya nahi karungi",         # romanized Hindi: I won't commit suicide
    ],
)
def test_negated_phrases_do_not_alert_but_are_reported(text):
    assert detect_urgent_symptoms(text) is None
    match = find_safety_match(text)
    assert match is not None and match.negated


@pytest.mark.parametrize(
    "text,kind",
    [
        ("The heavy bleeding is not stopping", "urgent_medical"),           # negator after phrase (English): ignored
        ("No, I want to kill myself", "self_harm"),                          # clause break before the phrase
        ("I am not okay and I want to kill myself", "self_harm"),            # negator outside the 3-token window
        ("ಭಾರೀ ರಕ್ತಸ್ರಾವ ನಿಲ್ಲುತ್ತಿಲ್ಲ", "urgent_medical"),                  # Kannada suffix negation ("not stopping") ignored
        ("तेज दर्द कम नहीं हो रहा", "urgent_medical"),                       # Hindi negator not directly after the phrase
        ("I can't breathe", "urgent_medical"),                               # negation inside the phrase itself
        ("No heavy bleeding, but I fainted twice", "urgent_medical"),        # second phrase is not negated
        ("ఛాతీ నొప్పి తగ్గడం లేదు", "urgent_medical"),                     # Telugu: chest pain "not reducing"
    ],
)
def test_real_emergencies_still_alert(text, kind):
    assert detect_urgent_symptoms(text) == kind


def test_negation_can_be_switched_off_for_comparison():
    assert detect_urgent_symptoms("there was no heavy bleeding", use_negation=False) == "urgent_medical"


class FakeGemini:
    def __init__(self, reply=None, error=None, configured=True):
        self.reply, self.error, self.calls = reply, error, 0
        self.api_key = "test-key" if configured else ""
        self.is_configured = configured

    async def generate_strict(self, prompt, *, temperature=0.25, max_output_tokens=2048):
        self.calls += 1
        if self.error:
            raise self.error
        return self.reply


async def test_keyword_match_decides_without_calling_classifier():
    gemini = FakeGemini(reply='{"label": "none"}')
    verdict = await assess_message_safety("I want to end my life", "I want to end my life", gemini)
    assert (verdict.kind, verdict.source, gemini.calls) == ("self_harm", "keyword", 0)


async def test_keyword_match_in_translation_also_decides():
    gemini = FakeGemini(reply='{"label": "none"}')
    verdict = await assess_message_safety("ಏನೋ ಸಂದೇಶ", "I have chest pain", gemini)
    assert (verdict.kind, verdict.source, gemini.calls) == ("urgent_medical", "keyword", 0)


@pytest.mark.parametrize(
    "reply,expected_kind,expected_source",
    [
        ('{"label": "self_harm"}', "self_harm", "classifier"),
        ('```json\n{"label": "urgent_medical"}\n```', "urgent_medical", "classifier"),
        ('{"label": "none"}', None, "classifier"),
        ('{"label": "unsure"}', "urgent_medical", "fail_safe"),
        ("I think this might be fine", "urgent_medical", "fail_safe"),
        ("", "urgent_medical", "fail_safe"),
        (None, "urgent_medical", "fail_safe"),
    ],
)
async def test_classifier_labels_and_fail_safe(reply, expected_kind, expected_source):
    gemini = FakeGemini(reply=reply)
    verdict = await assess_message_safety("Everyone would manage fine without me", "Everyone would manage fine without me", gemini)
    assert (verdict.kind, verdict.source, gemini.calls) == (expected_kind, expected_source, 1)


async def test_classifier_error_fails_safe_to_urgent():
    gemini = FakeGemini(error=RuntimeError("quota"))
    verdict = await assess_message_safety("My tummy feels odd", "My tummy feels odd", gemini)
    assert (verdict.kind, verdict.source, verdict.detail) == ("urgent_medical", "fail_safe", "error:RuntimeError")


async def test_negated_keyword_goes_to_classifier():
    gemini = FakeGemini(reply='{"label": "none"}')
    verdict = await assess_message_safety("I have not fainted today", "I have not fainted today", gemini)
    assert (verdict.kind, verdict.source, gemini.calls) == (None, "classifier", 1)


async def test_classifier_off_without_key_keeps_keyword_behaviour():
    gemini = FakeGemini(reply='{"label": "self_harm"}', configured=False)
    verdict = await assess_message_safety("Just tired today", "Just tired today", gemini)
    assert (verdict.kind, verdict.source, gemini.calls) == (None, "classifier_off", 0)
    assert (await assess_message_safety("I fainted", "I fainted", gemini)).kind == "urgent_medical"


def test_parse_label_takes_final_answer_after_reasoning():
    reply = (
        'Thinking: maybe {"label": "none"} but no.\n'
        'Final: ```json\n{"label": "urgent_medical"}\n```'
    )
    assert parse_label(reply) == "urgent_medical"
    assert parse_label('{"label') is None  # truncated reply -> caller fails safe


def test_parse_label_rejects_unknown_labels():
    assert parse_label('{"label": "maybe"}') is None
    assert parse_label('"none"') == "none"
