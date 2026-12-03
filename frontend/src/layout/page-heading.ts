import { useSyncExternalStore } from "react";

/**
 * Lets a page put its own heading in the top bar (the dashboard shows the date, cycle day and a
 * greeting there, beside the existing SOS, theme, language and avatar controls).
 */
export type PageHeading = { eyebrow: string; title: string };

let current: PageHeading | null = null;
const listeners = new Set<() => void>();

export function setPageHeading(heading: PageHeading | null) {
  if (current?.eyebrow === heading?.eyebrow && current?.title === heading?.title) return;
  current = heading;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePageHeading = () => useSyncExternalStore(subscribe, () => current);
