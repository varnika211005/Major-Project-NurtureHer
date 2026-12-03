import type { CyclePhase } from "@/lib/cycle";

export type CellKind = CyclePhase | "predicted";

/** Cell colours: app theme tokens and the Tailwind palette the app already uses, in both themes. */
export const CELL_CLASS: Record<CellKind, string> = {
  period: "bg-primary text-onbrand",
  predicted: "border-2 border-dashed border-primary bg-primary/10 text-primary",
  follicular: "bg-sky-200/70 text-sky-950 dark:bg-sky-400/25 dark:text-sky-50",
  ovulation: "bg-amber-300 text-amber-950 dark:bg-amber-400/90 dark:text-amber-950",
  luteal: "bg-lilac/35 text-ink dark:bg-lilac/35",
};
export const TODAY_RING = "ring-2 ring-ink ring-offset-2 ring-offset-surface";

export const PHASE_STROKE: Record<CyclePhase, string> = {
  period: "stroke-primary",
  follicular: "stroke-sky-300 dark:stroke-sky-400/70",
  ovulation: "stroke-amber-400",
  luteal: "stroke-lilac",
};

