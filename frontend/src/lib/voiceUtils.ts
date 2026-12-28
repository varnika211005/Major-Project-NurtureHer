import { tr } from "@/i18n/tr";
const LOCALE_BY_LANG: Record<string, string> = {
  en: "en-IN",
  hi: "hi-IN",
  kn: "kn-IN",
  ta: "ta-IN",
  te: "te-IN",
  ml: "ml-IN",
};

export function toSpeechLocale(language?: string): string {
  return LOCALE_BY_LANG[(language || "en").toLowerCase()] || "en-IN";
}

export function speakTextInLanguage(
  text: string,
  language: string | undefined,
  onEnd: () => void,
): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onEnd();
    return;
  }
  window.speechSynthesis.cancel();
  const cleanText = text.replace(/\[source:[^\]]+\]/g, "").replace(/[#*_`~]/g, "");
  const utterance = new SpeechSynthesisUtterance(cleanText);
  utterance.lang = toSpeechLocale(language);
  utterance.onend = onEnd;
  utterance.onerror = onEnd;
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

export interface AudioRecorderHandle {
  stop: () => void;
}

/**
 * Record microphone audio and emit a File upon stop() so Gemini backend STT
 * can transcribe and auto-detect any spoken language (en/kn/hi/ta/te/ml)
 * regardless of the UI dropdown setting.
 */
export async function startAudioRecorder(
  onAudioReady: (file: File) => Promise<void>,
  onError: (message: string) => void,
): Promise<AudioRecorderHandle | null> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === "undefined"
  ) {
    return null;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks: BlobPart[] = [];
    const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks, { type: mimeType || "audio/webm" });
      if (blob.size === 0) return;
      const ext = mimeType.includes("ogg") ? "ogg" : "webm";
      const file = new File([blob], `voice-query.${ext}`, { type: blob.type || "audio/webm" });
      try {
        await onAudioReady(file);
      } catch (err) {
        onError(err instanceof Error ? err.message : tr("Voice transcription failed."));
      }
    };

    recorder.start();
    return {
      stop: () => {
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
      },
    };
  } catch {
    onError(tr("Microphone permission denied or unavailable."));
    return null;
  }
}

type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionWindow = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const recognitionClass = () => {
  if (typeof window === "undefined") return undefined;
  const scope = window as unknown as RecognitionWindow;
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
};

export const dictationSupported = () => Boolean(recognitionClass());

export interface DictationHandle {
  /** Finish: words already spoken still arrive. */
  stop: () => void;
  /** Drop everything, with no more callbacks (for leaving the page). */
  cancel: () => void;
}

/**
 * Speech to editable text with the browser's own speech service. The server only transcribes audio as part
 * of saving a check-in or sending a chat message, so it cannot return text to edit first.
 */
export function startDictation(
  language: string,
  on: { onText: (text: string) => void; onInterim: (text: string) => void; onError: (code: string) => void; onEnd: () => void },
): DictationHandle | null {
  const Recognizer = recognitionClass();
  if (!Recognizer) return null;
  const recognition = new Recognizer();
  recognition.lang = toSpeechLocale(language);
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result[0].transcript.trim();
      if (!result.isFinal) interim += `${text} `;
      else if (text) on.onText(text);
    }
    on.onInterim(interim.trim());
  };
  recognition.onerror = (event) => {
    if (event.error !== "aborted") on.onError(event.error);
  };
  recognition.onend = on.onEnd;
  try {
    recognition.start();
  } catch {
    on.onError("start");
    return null;
  }
  return {
    stop: () => recognition.stop(),
    cancel: () => {
      recognition.onresult = recognition.onerror = recognition.onend = null;
      recognition.abort();
    },
  };
}
