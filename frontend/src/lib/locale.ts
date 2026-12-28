function activeLocale(): string {
  if (typeof document !== "undefined" && document.documentElement.lang) {
    // Indian English, so dates read "26 Dec 2026" rather than "Dec 26, 2026".
    return document.documentElement.lang === "en" ? "en-IN" : document.documentElement.lang;
  }
  return "en-IN";
}

export function formatDate(
  value: string | number | Date,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Date(value).toLocaleDateString(activeLocale(), options);
}

export function formatTime(
  value: string | number | Date,
  options?: Intl.DateTimeFormatOptions,
): string {
  return new Date(value).toLocaleTimeString(activeLocale(), options);
}

export function formatDateTime(value: string | number | Date): string {
  return new Date(value).toLocaleString(activeLocale(), { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function formatNumber(value: number): string {
  return value.toLocaleString(activeLocale());
}

/** A reusable formatter in the active UI locale, for formatting many dates quickly. */
export function dateFormatter(options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(activeLocale(), options);
}
