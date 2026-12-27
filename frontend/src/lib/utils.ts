import { ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

/** First letter in upper case; scripts without letter case stay as they are. */
export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
