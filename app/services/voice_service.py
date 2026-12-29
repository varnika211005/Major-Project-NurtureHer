import base64
import logging

from app.services.gemini_service import GeminiService
from app.services.translation_service import TranslationService

logger = logging.getLogger(__name__)

MAX_VOICE_BYTES = 10 * 1024 * 1024


class SpeechToTextService:
    async def transcribe_with_language(
        self,
        content: bytes,
        language: str = "en",
        mime_type: str = "audio/webm",
    ) -> tuple[str, str]:
        """Transcribe spoken audio and auto-detect its language (en/kn/hi/ta/te/ml).

        Uses Gemini multimodal audio understanding when GEMINI_API_KEY is configured so
        speaking Kannada even while the UI language is set to English transcribes and responds
        in Kannada automatically. Raises ValueError when there are no spoken words to return.
        """
        translator = TranslationService()
        normalized_language = translator.normalize_language(language)
        logger.info("Received voice input for STT: bytes=%s hint_language=%s", len(content), normalized_language)

        gemini = GeminiService()
        if gemini.is_configured:
            if not content:
                raise ValueError("Audio recording was empty. Please speak clearly and try again.")
            transcript, detected = await gemini.transcribe_audio(content, mime_type=mime_type, language=normalized_language)
            if transcript:
                resolved_lang = translator.normalize_language(
                    detected or translator.detect_language(transcript),
                    normalized_language,
                )
                return transcript, resolved_lang
            raise ValueError("Could not clearly hear speech in the audio clip. Please try again.")

        raise ValueError("Voice input is not available right now. Please type instead.")

    async def transcribe(self, content: bytes, language: str) -> str:
        transcript, _ = await self.transcribe_with_language(content, language)
        return transcript


class TextToSpeechService:
    async def synthesize(self, text: str, language: str) -> str:
        normalized_language = TranslationService().normalize_language(language)
        logger.info("Generating local TTS payload for language=%s", normalized_language)
        return base64.b64encode(f"[{normalized_language}] {text}".encode("utf-8")).decode("ascii")


class VoiceService:
    def __init__(self) -> None:
        self.stt = SpeechToTextService()
        self.tts = TextToSpeechService()

    async def transcribe(self, content: bytes, language: str) -> str:
        return await self.stt.transcribe(content, language)

    async def transcribe_with_language(
        self,
        content: bytes,
        language: str = "en",
        mime_type: str = "audio/webm",
    ) -> tuple[str, str]:
        return await self.stt.transcribe_with_language(content, language, mime_type=mime_type)

    async def synthesize(self, text: str, language: str) -> str:
        return await self.tts.synthesize(text, language)
