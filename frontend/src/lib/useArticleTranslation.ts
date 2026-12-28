import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { LanguageCode } from "@/i18n/languages";

export type ReadableArticle = { id?: string; title: string; content: string; language?: string | null };

export type ArticleView = {
  title: string;
  content: string;
  /** The language the reader asked for. */
  language: LanguageCode;
  setLanguage: (language: LanguageCode) => void;
  /** The language actually shown (English when no translation is available). */
  shownLanguage: string;
  machineTranslated: boolean;
  loading: boolean;
  /** Asked for a translation but are showing English instead. */
  fellBack: boolean;
  canTranslate: boolean;
};

/**
 * Loads an article in the chosen language from the backend, which translates each article once
 * with Gemini and stores it. Any failure (offline, no Gemini) quietly keeps the English text.
 */
export function useArticleTranslation(article: ReadableArticle | null, defaultLanguage: LanguageCode): ArticleView {
  const [language, setLanguage] = useState<LanguageCode>(defaultLanguage);
  const [loaded, setLoaded] = useState<{ key: string; title: string; content: string; shown: string; translated: boolean } | null>(null);
  const canTranslate = Boolean(article?.id) && (article?.language ?? "en") === "en";
  const key = `${article?.id ?? ""}:${language}`;

  useEffect(() => {
    setLanguage(defaultLanguage);
  }, [article?.id, defaultLanguage]);

  useEffect(() => {
    if (!article?.id || !canTranslate || language === "en") return;
    let cancelled = false;
    api
      .articleTranslation(article.id, language)
      .then((result) => {
        if (cancelled) return;
        setLoaded({
          key,
          title: result.title,
          content: result.article_content ?? article.content,
          shown: result.language,
          translated: result.machine_translated,
        });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key, title: article.title, content: article.content, shown: "en", translated: false });
      });
    return () => {
      cancelled = true;
    };
  }, [article?.id, article?.title, article?.content, canTranslate, language, key]);

  const wantsTranslation = canTranslate && language !== "en";
  const current = wantsTranslation && loaded?.key === key ? loaded : null;
  return {
    title: current?.title ?? article?.title ?? "",
    content: current?.content ?? article?.content ?? "",
    language,
    setLanguage,
    shownLanguage: current?.shown ?? article?.language ?? "en",
    machineTranslated: Boolean(current?.translated),
    loading: wantsTranslation && !current,
    fellBack: wantsTranslation && Boolean(current) && !current?.translated,
    canTranslate,
  };
}
