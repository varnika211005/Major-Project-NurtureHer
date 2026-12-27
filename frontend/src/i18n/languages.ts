export type LanguageCode = "en" | "hi" | "kn" | "ta" | "te" | "ml";

export interface LanguageInfo {
  code: LanguageCode;
  name: string;
  nativeName: string;
  flag: string;
  direction?: "ltr" | "rtl";
}

export const SUPPORTED_LANGUAGES: LanguageInfo[] = [
  { code: "en", name: "English", nativeName: "English", flag: "🇬🇧" },
  { code: "hi", name: "Hindi", nativeName: "हिन्दी", flag: "🇮🇳" },
  { code: "kn", name: "Kannada", nativeName: "ಕನ್ನಡ", flag: "🇮🇳" },
  { code: "ta", name: "Tamil", nativeName: "தமிழ்", flag: "🇮🇳" },
  { code: "te", name: "Telugu", nativeName: "తెలుగు", flag: "🇮🇳" },
  { code: "ml", name: "Malayalam", nativeName: "മലയാളം", flag: "🇮🇳" },
];

/** The English name for a stored language ("kn" or "Kannada"), to be shown with tr(). */
export function languageName(value: string): string {
  return SUPPORTED_LANGUAGES.find((language) => language.code === value)?.name ?? value;
}

export const DEFAULT_LANGUAGE: LanguageCode = "en";
