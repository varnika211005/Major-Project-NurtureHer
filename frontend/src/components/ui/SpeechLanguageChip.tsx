import { ChevronDown, Languages } from "lucide-react";

import { SUPPORTED_LANGUAGES, type LanguageCode } from "@/i18n";
import { tr } from "@/i18n/tr";

/** Picks the language someone is about to speak in. It never changes the app language. */
export function SpeechLanguageChip({ value, disabled, onChange }: { value: LanguageCode; disabled: boolean; onChange: (language: LanguageCode) => void }) {
  return (
    <label className="relative inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-lavender-200 bg-lavender-50 pl-3 pr-2 text-xs font-bold text-ink focus-within:ring-2 focus-within:ring-primary dark:border-white/10 dark:bg-white/5">
      <Languages aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
      <span className="sr-only">{tr("Language you speak in")}</span>
      <select
        className="cursor-pointer appearance-none bg-transparent pr-4 font-bold text-ink outline-none disabled:cursor-default"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as LanguageCode)}
      >
        {SUPPORTED_LANGUAGES.map((item) => (
          <option key={item.code} value={item.code}>
            {item.nativeName}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 h-3 w-3 text-muted" />
    </label>
  );
}
