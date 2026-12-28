import React, { useEffect, useMemo, useState } from "react";
import { DEFAULT_LANGUAGE, LanguageCode, SUPPORTED_LANGUAGES, translations } from "@/i18n";
import { isUiLanguageLoaded, loadUiLanguage, setUiLanguage } from "@/i18n/tr";
import { LanguageContext, LANGUAGE_STORAGE_KEY } from "./language-context";

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY) as LanguageCode | null;
    const initial = saved && SUPPORTED_LANGUAGES.some((item) => item.code === saved) ? saved : DEFAULT_LANGUAGE;
    // Before the first render, because dates are formatted in the document's language.
    document.documentElement.lang = initial;
    return initial;
  });

  const setLanguage = (lang: LanguageCode) => {
    document.documentElement.lang = lang;
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    setLanguageState(lang);
  };

  // Set while rendering, so that every tr() call below uses this language.
  setUiLanguage(language);
  const [phrasesFor, setPhrasesFor] = useState<LanguageCode | null>(null);
  useEffect(() => {
    if (isUiLanguageLoaded(language)) return;
    let current = true;
    loadUiLanguage(language)
      .then(() => current && setPhrasesFor(language))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [language]);

  useEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  }, [language]);

  const t = useMemo(() => {
    return translations[language] || translations[DEFAULT_LANGUAGE];
  }, [language]);

  const currentLanguage = useMemo(() => {
    return SUPPORTED_LANGUAGES.find((item) => item.code === language) || SUPPORTED_LANGUAGES[0];
  }, [language]);

  // phrasesFor gives consumers a new value, and so a re-render, once the phrase dictionary arrives.
  const value = useMemo(
    () => ({
      phrasesFor,
      language,
      setLanguage,
      t,
      languages: SUPPORTED_LANGUAGES,
      currentLanguage,
    }),
    [language, t, currentLanguage, phrasesFor],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}
