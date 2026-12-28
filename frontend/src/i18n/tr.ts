import type { LanguageCode } from "./languages";
export { msg } from "./msg";
import { SERVER_PATTERNS } from "./serverPhrases";

export type UiDictionary = Record<string, string>;

const LOADERS: Partial<Record<LanguageCode, () => Promise<{ default: UiDictionary }>>> = {
  hi: () => import("./ui/hi"),
  kn: () => import("./ui/kn"),
  ta: () => import("./ui/ta"),
  te: () => import("./ui/te"),
  ml: () => import("./ui/ml"),
};

const loaded: Partial<Record<LanguageCode, UiDictionary>> = { en: {} };
let active: LanguageCode = "en";

/** Loads a language's phrase dictionary. If that fails (offline, say), tr() falls back to English. */
export async function loadUiLanguage(language: LanguageCode): Promise<void> {
  if (loaded[language]) return;
  const module = await LOADERS[language]?.();
  if (module) loaded[language] = module.default;
}

export function isUiLanguageLoaded(language: LanguageCode): boolean {
  return Boolean(loaded[language]);
}

export function setUiLanguage(language: LanguageCode): void {
  active = language;
}

function translateSentence(text: string): string {
  const phrases = loaded[active]!;
  // The server sends some known words in lower case ("breakfast").
  const exact = phrases[text] ?? phrases[text.charAt(0).toUpperCase() + text.slice(1)];
  if (exact) return exact;
  for (const [pattern, template] of SERVER_PATTERNS) {
    const match = pattern.exec(text);
    const phrase = match && phrases[template];
    if (phrase) return fill(phrase, match.slice(1));
  }
  return text;
}

/** An exact phrase first; then server text made of several known sentences, or of a sentence with values in it. */
function lookup(text: string): string {
  if (active === "en" || !loaded[active]) return text;
  const whole = translateSentence(text);
  if (whole !== text) return whole;
  const sentences = text.split(/(?<=[.!?])\s+/);
  const result: string[] = [];
  // A phrase may hold several sentences, so take the longest known run each time.
  for (let start = 0; start < sentences.length; ) {
    let end = sentences.length;
    while (end > start + 1 && translateSentence(sentences.slice(start, end).join(" ")) === sentences.slice(start, end).join(" ")) end--;
    result.push(translateSentence(sentences.slice(start, end).join(" ")));
    start = end;
  }
  return result.join(" ");
}

function fill(phrase: string, values: unknown[]): string {
  return phrase.replace(/\{(\d+)\}/g, (_, index: string) => {
    const value = values[Number(index)];
    return value === null || value === undefined || typeof value === "boolean" ? "" : lookup(String(value));
  });
}

/**
 * Translates an English phrase into the active language. "{0}", "{1}"… are filled with `values`; a value that is itself
 * a known phrase (a risk level, a status) is translated too. Unknown phrases come back unchanged, so it is safe on
 * text from the server. Components that call it need useLanguage() so that they re-render when the language changes.
 */
export function tr(text: string | null | undefined, ...values: unknown[]): string {
  if (!text) return "";
  const phrase = lookup(text);
  return values.length ? fill(phrase, values) : phrase;
}
