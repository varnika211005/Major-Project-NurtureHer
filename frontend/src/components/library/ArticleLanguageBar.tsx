import { Languages, Loader2 } from "lucide-react";
import { SUPPORTED_LANGUAGES } from "@/i18n/languages";
import type { ArticleView } from "@/lib/useArticleTranslation";
import { cn } from "@/lib/utils";
import { useContext } from "react";
import { LanguageContext } from "@/context/language-context";
import { translations } from "@/i18n";

/** "Read in" language chips plus the machine-translation note and link back to the English original. */
export function ArticleLanguageBar({ view }: { view: ArticleView }) {
  // Safe outside a LanguageProvider (the public library renders in tests without one).
  const t = useContext(LanguageContext)?.t ?? translations.en;
  if (!view.canTranslate) return null;
  const name = (code: string) => SUPPORTED_LANGUAGES.find((l) => l.code === code)?.nativeName ?? code;

  return (
    <div className="space-y-2" data-testid="article-language-bar">
      <div role="group" aria-label={t.article.readIn} className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 inline-flex items-center gap-1 text-xs font-bold text-muted">
          <Languages className="h-3.5 w-3.5" aria-hidden="true" /> {t.article.readIn}
        </span>
        {SUPPORTED_LANGUAGES.map((lang) => (
          <button
            key={lang.code}
            type="button"
            lang={lang.code}
            aria-pressed={view.language === lang.code}
            onClick={() => view.setLanguage(lang.code)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              view.language === lang.code
                ? "border-primary bg-primary text-onbrand"
                : "border-lavender-200 bg-surface text-ink hover:bg-lavender-50 dark:border-white/15 dark:bg-white/5 dark:hover:bg-white/10",
            )}
          >
            {lang.nativeName}
          </button>
        ))}
      </div>
      <p role="status" className="min-h-[1rem] text-xs text-muted">
        {view.loading ? (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" /> {t.article.translating}
          </span>
        ) : view.machineTranslated ? (
          <>
            <span className="font-semibold">{t.article.machineTranslated}</span>{" "}
            <button type="button" onClick={() => view.setLanguage("en")} className="font-bold text-primary underline-offset-2 hover:underline">
              {t.article.readOriginal}
            </button>
          </>
        ) : view.fellBack ? (
          t.article.unavailable.replace("{language}", name(view.language))
        ) : null}
      </p>
    </div>
  );
}
