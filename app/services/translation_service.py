import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.services.gemini_service import GeminiService

SUPPORTED_LANGUAGES = {
    "en": "English",
    "kn": "Kannada",
    "hi": "Hindi",
    "ta": "Tamil",
    "te": "Telugu",
    "ml": "Malayalam",
}

LANGUAGE_KEYWORDS = {
    "kn": {"ನಾನು", "ಆರೋಗ್ಯ", "ನೋವು", "ಗರ್ಭ", "ಹೆಣ್ಣು"},
    "hi": {"मैं", "स्वास्थ्य", "दर्द", "गर्भ", "महिला"},
    "ta": {"நான்", "ஆரோக்கியம்", "வலி", "கர்ப்ப", "பெண்"},
    "te": {"నేను", "ఆరోగ్యం", "నొప్పి", "గర్భం", "మహిళ"},
    "ml": {"ഞാൻ", "ആരോഗ്യം", "വേദന", "ഗർഭം", "സ്ത്രീ"},
}

# Unambiguous Romanized (transliterated) tokens used when users type regional languages
# in Latin characters (e.g. "nanage tale novu ide", "mujhe dard hai").
ROMANIZED_LANGUAGE_TOKENS: dict[str, set[str]] = {
    "kn": {
        "namaskara", "nanage", "nanna", "nanu", "hegiddare", "hegiddale", "hege", "yake",
        "beku", "illa", "maadi", "aagide", "tale novu", "novu", "sustagide", "avaru", "avalu",
        "nimma", "hudge", "rakta", "jvara", "maga", "magu", "prasava", "garbha", "bengaluru",
    },
    "hi": {
        "namaste", "mujhe", "mera", "meri", "kya", "kaise", "kaisi", "hai", "nahi",
        "dard", "batao", "bukhar", "chakkar", "neend", "aati", "kuch", "samasya", "garbh",
        "prasav", "pet", "sir", "thik", "theek",
    },
    "ta": {
        "vanakkam", "enakku", "eppadi", "enna", "irukku", "illai", "vali", "thalaivali",
        "kavalai", "thookam", "sapadu", "udal", "nalam", "aval",
    },
    "te": {
        "namaskaram", "naaku", "ela", "enti", "undi", "ledu", "noppi", "talanoppi",
        "jwaram", "aame", "garbham", "nidra", "arogyam",
    },
    "ml": {
        "enikku", "engane", "enthu", "entha", "undu", "illa", "vedana", "thalavedana",
        "aval", "urakkam", "garbham", "pani",
    },
}


# Romanized tokens that are also English words, so one of them alone proves nothing.
_ENGLISH_LOOKALIKES = {"sir", "pet"}
# Words that settle a Latin-script message as English on their own.
_ENGLISH_FUNCTION_WORDS = {
    "what", "how", "when", "where", "why", "who", "was", "were", "my", "her", "she", "can", "should",
    "have", "had", "feel", "feeling", "and", "with", "this", "that", "you", "your", "am", "does", "about",
}
# English words that people also mix into Indian languages ("pcos unte emi tinali") or that double as
# Romanized Hindi ("is", "the", "to"): they mean English only when nothing else is in the message.
_MIXED_WORDS = {
    "is", "are", "i", "a", "the", "to", "me", "do", "in", "for", "of", "patient", "mother", "baby", "pcos", "ppd",
    "epds", "symptoms", "bleeding", "pain", "help", "doctor", "diet", "nutrition", "hello", "hi", "thanks",
    "pregnant", "postpartum", "tired", "today", "sleep", "plan", "meals", "meal", "write", "code", "capital",
}


class TranslationService:
    def detect_language(self, text: str | None) -> str | None:
        """Detect regional language from native scripts (Unicode ranges) and native keywords.

        Returns None for ASCII/English text so English-by-default contracts remain deterministic.
        """
        if not text:
            return None
        scores = {language: 0 for language in LANGUAGE_KEYWORDS}
        for language, keywords in LANGUAGE_KEYWORDS.items():
            scores[language] += sum(1 for keyword in keywords if keyword in text)
        for character in text:
            codepoint = ord(character)
            if 0x0C80 <= codepoint <= 0x0CFF:
                scores["kn"] += 1
            elif 0x0900 <= codepoint <= 0x097F:
                scores["hi"] += 1
            elif 0x0B80 <= codepoint <= 0x0BFF:
                scores["ta"] += 1
            elif 0x0C00 <= codepoint <= 0x0C7F:
                scores["te"] += 1
            elif 0x0D00 <= codepoint <= 0x0D7F:
                scores["ml"] += 1
        detected, score = max(scores.items(), key=lambda item: item[1])
        return detected if score > 0 else None

    def detect_transliterated_language(self, text: str | None) -> str | None:
        """Detect clear Romanized Kannada/Hindi/Tamil/Telugu/Malayalam phrases."""
        if not text:
            return None
        lowered = text.lower()
        words = set(re.findall(r"[a-z]+", lowered))
        scores: dict[str, int] = {}
        for lang, tokens in ROMANIZED_LANGUAGE_TOKENS.items():
            hits = sum(1 for tok in tokens if (" " in tok and tok in lowered) or (tok in words))
            if hits > 0:
                scores[lang] = hits
        if not scores:
            return None
        best_lang, best_score = max(scores.items(), key=lambda item: item[1])
        # Require at least 2 distinct tokens (or unambiguous 2-word phrase hit) to avoid false triggers on English
        has_multi_word = any(" " in tok and tok in lowered for tok in ROMANIZED_LANGUAGE_TOKENS[best_lang])
        if best_score >= 2 or has_multi_word:
            return best_lang
        return None

    def _single_romanized_match(self, text: str | None) -> str | None:
        """The one language whose Romanized tokens appear, when only one language's do."""
        words = set(re.findall(r"[a-z]+", (text or "").lower())) - _ENGLISH_LOOKALIKES
        matches = [lang for lang, tokens in ROMANIZED_LANGUAGE_TOKENS.items() if words & tokens]
        return matches[0] if len(matches) == 1 else None

    async def detect_message_language(
        self,
        text: str | None,
        fallback: str = "en",
        gemini: "GeminiService | None" = None,
    ) -> str:
        """Auto-detect the language of a message across en/kn/hi/ta/te/ml.

        Message language always overrides saved profile or UI language preferences
        when a clear signal is found.
        """
        native = self.detect_language(text)
        if native:
            return native

        romanized = self.detect_transliterated_language(text)
        if romanized:
            return romanized

        # Fast-path clear English sentences without spending an LLM roundtrip
        likely = self._single_romanized_match(text)
        words = set(re.findall(r"[a-z]+", (text or "").lower()))
        if not likely and words and (words & _ENGLISH_FUNCTION_WORDS or words <= _MIXED_WORDS):
            return "en"

        # For ambiguous ASCII text when Gemini is configured, detect if the user actually
        # wrote transliterated regional language (e.g., "hegiddare", "nanna mood hege ide")
        if text and gemini is not None and getattr(gemini, "api_key", "") and gemini.api_key != "change-me":
            try:
                detected_code = await gemini.detect_language_code(text)
                if detected_code in SUPPORTED_LANGUAGES:
                    return detected_code
            except Exception:
                pass

        return likely or self.normalize_language(fallback)

    def normalize_language(self, language: str | None, fallback: str = "en") -> str:
        if language and language in SUPPORTED_LANGUAGES:
            return language
        return fallback if fallback in SUPPORTED_LANGUAGES else "en"

    async def translate_text(self, text: str, target_language: str, source_language: str = "en") -> str:
        language = self.normalize_language(target_language)
        if language == "en" and source_language == "en":
            return text
        try:
            from app.services.gemini_service import GeminiService

            translated = await GeminiService().translate_text(text, language, source_language)
            if translated:
                return translated
        except Exception:
            pass
        return text
