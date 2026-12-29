import base64
import json
import logging
import re
import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

_LANGUAGE_NAMES = {"en": "English", "kn": "Kannada", "hi": "Hindi", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam"}
_SUPPORTED_CODES = set(_LANGUAGE_NAMES)


def parse_transcription(raw: str) -> tuple[str, str | None]:
    """The spoken words and language code from a transcription reply. Never returns JSON: unreadable replies give ""."""
    cleaned = re.sub(r"^```\w*|```$", "", raw.strip(), flags=re.MULTILINE).strip()
    start = re.search(r"[{\[]", cleaned)
    if start is None:
        return cleaned.strip('" '), None
    try:
        parsed, _ = json.JSONDecoder(strict=False).raw_decode(cleaned[start.start() :])
    except ValueError:
        return "", None
    items = [item for item in (parsed if isinstance(parsed, list) else [parsed]) if isinstance(item, dict)]
    words = [item["transcript"].strip() for item in items if isinstance(item.get("transcript"), str)]
    code = str(items[0].get("language", "")).strip().lower()[:2] if items else ""
    return " ".join(word for word in words if word), (code if code in _SUPPORTED_CODES else None)


class GeminiService:
    _DEFAULT_MODEL = "gemini-3.5-flash-lite"
    _FALLBACK_MODELS = [
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-flash-lite-latest",
        "gemini-3-flash-preview",
        "gemini-flash-latest",
        "gemma-4-26b-a4b-it",
        "gemini-2.5-flash",
    ]
    _INVALID_PLACEHOLDER_MODELS = {"", "gemini-3.6-flash", "gemini-1.5-flash"}
    _cached_working_model: str | None = None
    _cached_key_prefix: str = ""

    def __init__(self) -> None:
        self.api_key = (settings.gemini_api_key or "").strip("'\" \t\r\n")
        raw_model = (settings.gemini_model or self._DEFAULT_MODEL).strip("'\" \t\r\n")
        self.model = self._DEFAULT_MODEL if raw_model in self._INVALID_PLACEHOLDER_MODELS else raw_model
        # Reset cached working model if the configured API key changed
        key_prefix = self.api_key[:12]
        if key_prefix != GeminiService._cached_key_prefix:
            GeminiService._cached_key_prefix = key_prefix
            GeminiService._cached_working_model = None

    @property
    def is_configured(self) -> bool:
        return bool(self.api_key and self.api_key != "change-me")

    async def _post_parts(
        self,
        parts: list[dict],
        *,
        temperature: float,
        max_output_tokens: int,
        timeout: float,
        log_label: str,
        json_reply: bool = False,
    ) -> str | None:
        ordered: list[str] = []
        if GeminiService._cached_working_model:
            ordered.append(GeminiService._cached_working_model)
        ordered.append(self.model)
        ordered.extend(self._FALLBACK_MODELS)

        seen: set[str] = set()
        payload = {
            "contents": [{"parts": parts}],
            "generationConfig": {"temperature": temperature, "maxOutputTokens": max_output_tokens},
        }
        if json_reply:
            payload["generationConfig"]["responseMimeType"] = "application/json"
        async with httpx.AsyncClient(timeout=timeout) as client:
            for model_name in ordered:
                if model_name in seen:
                    continue
                seen.add(model_name)
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
                try:
                    response = await client.post(url, params={"key": self.api_key}, json=payload)
                    response.raise_for_status()
                    data = response.json()
                    candidates = data.get("candidates", [])
                    if candidates and "content" in candidates[0]:
                        resp_parts = candidates[0]["content"].get("parts", [])
                        # One reply can arrive split over several parts; reading only the first cuts it short.
                        text = "".join(part.get("text", "") for part in resp_parts if not part.get("thought")).strip()
                        if text:
                            GeminiService._cached_working_model = model_name
                            return text
                except httpx.HTTPStatusError as exc:
                    if GeminiService._cached_working_model == model_name:
                        GeminiService._cached_working_model = None
                    logger.warning("%s failed with model %s: HTTP %s", log_label, model_name, exc.response.status_code)
                except Exception as exc:
                    logger.warning("%s failed with model %s: %s", log_label, model_name, type(exc).__name__)
        return None

    async def _post_generate_content(
        self,
        prompt: str,
        *,
        temperature: float,
        max_output_tokens: int,
        timeout: float,
        log_label: str,
    ) -> str | None:
        return await self._post_parts(
            [{"text": prompt}],
            temperature=temperature,
            max_output_tokens=max_output_tokens,
            timeout=timeout,
            log_label=log_label,
        )

    async def detect_language_code(self, text: str) -> str | None:
        """Detect language code (en/kn/hi/ta/te/ml) for natural or transliterated text."""
        if not self.is_configured or not text.strip():
            return None
        instruction = (
            "Identify the primary language of the message below from these options ONLY: "
            "en (English), kn (Kannada, including Romanized Kannada like 'nanage tale novu'), "
            "hi (Hindi, including Hinglish like 'mujhe dard hai'), "
            "ta (Tamil, including Tanglish), te (Telugu, including Tenglish), "
            "ml (Malayalam, including Manglish). "
            "Reply with ONLY the 2-letter code (en, kn, hi, ta, te, or ml).\n\n"
            f"Message: {text[:400]}"
        )
        raw = await self._post_generate_content(
            instruction,
            temperature=0.0,
            max_output_tokens=8,
            timeout=8.0,
            log_label="Gemini language detect",
        )
        if not raw:
            return None
        code = raw.strip().lower()[:2]
        return code if code in _SUPPORTED_CODES else None

    async def transcribe_audio(
        self, content: bytes, mime_type: str = "audio/webm", language: str | None = None
    ) -> tuple[str, str | None]:
        """Transcribe audio using Gemini multimodal input and detect spoken language (en/kn/hi/ta/te/ml).

        ``language`` is the one the speaker chose; another clearly spoken language still wins.
        """
        if not self.is_configured or not content:
            return "", None
        # Gemini inlineData.mimeType rejects codec parameters such as ';codecs=opus'
        clean_mime = (mime_type or "audio/webm").split(";")[0].strip().lower()
        if not clean_mime.startswith("audio/"):
            clean_mime = "audio/webm"
        b64 = base64.b64encode(content).decode("ascii")
        chosen = _LANGUAGE_NAMES.get(language or "")
        hint = f"The speaker chose {chosen}, so expect {chosen} unless another language is clearly spoken. " if chosen else ""
        instruction = (
            "Listen carefully to this spoken maternal/medical health audio clip. "
            "1. Detect which language is being spoken among: en (English), kn (Kannada), hi (Hindi), ta (Tamil), te (Telugu), ml (Malayalam). "
            "2. Transcribe the exact spoken words in that language's own script (never Latin letters for an Indian language). Do not translate. "
            f"{hint}"
            'Return ONLY valid JSON: {"language": "<code>", "transcript": "<exact transcript>"}'
        )
        raw = await self._post_parts(
            [
                {"text": instruction},
                {"inlineData": {"mimeType": clean_mime, "data": b64}},
            ],
            temperature=0.0,
            max_output_tokens=1024,
            timeout=30.0,
            log_label="Gemini audio transcription",
            json_reply=True,
        )
        if not raw:
            return "", None
        return parse_transcription(raw)

    async def generate_response(self, prompt: str, language: str) -> str:
        if not self.is_configured:
            logger.warning("Gemini API key is not configured; using RAG clinical guidance response.")
            return self._fallback_response(prompt, language)

        generated = await self._post_generate_content(
            prompt,
            temperature=0.3,
            max_output_tokens=2048,
            timeout=25.0,
            log_label="Gemini request",
        )
        if generated:
            return generated
        return self._fallback_response(prompt, language)

    async def generate_strict(self, prompt: str, *, temperature: float = 0.25, max_output_tokens: int = 2048) -> str:
        """Call Gemini and raise ValueError/RuntimeError on missing key or total failure."""
        if not self.is_configured:
            raise ValueError("Gemini API key is not configured in backend environment (GEMINI_API_KEY).")
        generated = await self._post_generate_content(
            prompt,
            temperature=temperature,
            max_output_tokens=max_output_tokens,
            timeout=25.0,
            log_label="Gemini strict request",
        )
        if not generated:
            raise RuntimeError("All configured Gemini models failed to respond. Check API key or quota.")
        return generated

    async def translate_to_english(self, text: str, source_language: str) -> str | None:
        """Best-effort query translation for retrieval. Never logs query text."""
        if not self.is_configured:
            logger.warning("Gemini query translation skipped (no API key): %s->en", source_language)
            return None
        instruction = (
            f"Translate the following user health question from {source_language} to English. "
            "Preserve all medical terms, patient names, numbers, symptoms, and original meaning exactly. "
            "Do not add, omit, or interpret clinical details. Reply with only the translation.\n\n"
            f"Question: {text}"
        )
        return await self._post_generate_content(
            instruction,
            temperature=0.0,
            max_output_tokens=256,
            timeout=10.0,
            log_label=f"Gemini query translation ({source_language}->en)",
        )

    async def translate_text(self, text: str, target_language: str, source_language: str = "en") -> str | None:
        """Translate health guidance into the target language preserving medical accuracy and citations."""
        if not self.is_configured:
            return None
        target_name = {
            "kn": "Kannada",
            "hi": "Hindi",
            "ta": "Tamil",
            "te": "Telugu",
            "ml": "Malayalam",
            "en": "English",
        }.get(target_language, target_language)
        instruction = (
            f"Translate the following maternal health guidance text into {target_name}. "
            "Preserve all medical terminology, disclaimers, warnings, and source citations exactly as formatted (e.g., [source:...]). "
            "Do not add speculative clinical advice. Reply with only the translated text.\n\n"
            f"Text: {text}"
        )
        return await self._post_generate_content(
            instruction,
            temperature=0.0,
            max_output_tokens=1024,
            timeout=15.0,
            log_label=f"Gemini text translation (->{target_language})",
        )

    async def translate_markdown(self, text: str, target_language: str) -> str | None:
        """Translate an English Markdown article section, keeping its structure. Used for the library (E1)."""
        if not self.is_configured:
            return None
        target_name = {"kn": "Kannada", "hi": "Hindi", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam"}.get(target_language)
        if not target_name:
            return None
        instruction = (
            f"Translate the following maternal health article section from English into {target_name}.\n"
            "Rules:\n"
            "- Keep the Markdown structure exactly: the same headings (#, ##), list items (-, 1.), bold markers (**), "
            "blank lines and line breaks, in the same order.\n"
            "- Translate the meaning faithfully. Keep medical terms accurate; you may keep a common English medical term "
            "in brackets after the translation.\n"
            "- Keep numbers, units, dates, phone numbers, URLs and abbreviations (e.g. CBC, TSH, EPDS) unchanged.\n"
            "- Do not add, remove or summarise anything. Reply with only the translated Markdown.\n\n"
            f"{text}"
        )
        return await self._post_generate_content(
            instruction,
            temperature=0.0,
            max_output_tokens=8192,
            timeout=60.0,
            log_label=f"Gemini article translation (->{target_language})",
        )

    def _fallback_response(self, prompt: str, language: str) -> str:
        retrieved_section = ""
        user_section = ""

        retrieved_match = re.search(r"Retrieved (?:medical education|clinical) context:\n(.*?)(?=\n\n|\Z)", prompt, re.DOTALL)
        if retrieved_match:
            retrieved_section = retrieved_match.group(1).strip()

        user_match = re.search(r"(?:User health|Patient clinical) context:\n(.*?)(?=\n\n|\Z)", prompt, re.DOTALL)
        if user_match:
            user_section = user_match.group(1).strip()

        response_parts = []
        if language != "en":
            response_parts.append(f"**[{language.upper()} Care Response]**")

        response_parts.append("Here is clinical wellness and health guidance based on your query and medical record:\n")

        if retrieved_section and "none" not in retrieved_section.lower()[:40]:
            clean_docs = [line.lstrip("- ").strip() for line in retrieved_section.split("\n") if line.strip()]
            response_parts.append("### Key Clinical Recommendations")
            for doc in clean_docs:
                marker = ""
                id_match = re.match(r"\[([^\s\]]+)\]", doc)
                if id_match:
                    marker = f" [source:{id_match.group(1)}]"
                    doc = doc[id_match.end() :].strip()
                response_parts.append(f"- {doc}{marker}")

        if user_section:
            response_parts.append("\n### Personalized Care Record Context")
            for line in user_section.split("\n"):
                if line.strip():
                    response_parts.append(f"- **{line.strip()}**")

        response_parts.append(
            "\n*Note: This information is for educational guidance. Please consult a doctor or qualified healthcare professional for medical diagnosis or emergency care.*"
        )
        response_parts.append("\nDo you have any specific symptoms or questions you'd like to discuss next?")

        return "\n".join(response_parts)
