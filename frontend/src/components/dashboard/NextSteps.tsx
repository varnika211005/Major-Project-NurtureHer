import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/context/useLanguage";
import { cn } from "@/lib/utils";
import type { Recommendation } from "./dashboard-data";

/**
 * "Gentle steps" bar: one suggestion from her own records at a time, with previous/next,
 * dots and a button to the matching page (or section of the dashboard).
 */
export function NextSteps({ recommendations, onLocalAction }: { recommendations: Recommendation[]; onLocalAction?: (id: string) => void }) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  if (recommendations.length === 0) return null;
  const count = recommendations.length;
  const position = Math.min(index, count - 1);
  const current = recommendations[position];
  const Icon = current.icon;

  const act = () => {
    if (current.actionPath.startsWith("#")) {
      onLocalAction?.(current.actionPath.slice(1));
      const target = document.getElementById(current.actionPath.slice(1));
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      target?.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
      return;
    }
    navigate(current.actionPath);
  };

  return (
    <section
      aria-labelledby="next-steps-title"
      aria-roledescription="carousel"
      className="card-motion flex flex-col gap-4 rounded-[28px] border border-lavender-100 bg-surface p-4 shadow-soft dark:border-white/10 md:flex-row md:items-center md:px-5"
    >
      <h2 id="next-steps-title" className="sr-only">
        {t.today.gentleSteps}
      </h2>
      {count > 1 ? (
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            className="h-11 w-11 rounded-full px-0"
            aria-label={t.dashboard.previousStep}
            onClick={() => setIndex((i) => (i - 1 + count) % count)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="h-11 w-11 rounded-full px-0"
            aria-label={t.dashboard.nextStep}
            onClick={() => setIndex((i) => (i + 1) % count)}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      ) : null}
      <div key={current.id} className="flex min-w-0 flex-1 items-center gap-3 motion-safe:animate-logo-slide" aria-roledescription="slide">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-sm ${current.tone}`}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-muted" aria-live="polite">
            {t.today.gentleStep.replace("{n}", String(position + 1)).replace("{total}", String(count))} · {current.badge}
          </p>
          <h3 className="break-words text-sm font-black text-ink md:text-base">{current.title}</h3>
          <p className="text-xs leading-relaxed text-muted md:text-sm">{current.explanation}</p>
        </div>
      </div>
      {count > 1 ? (
        <div className="flex shrink-0 justify-center gap-1.5" aria-hidden="true">
          {recommendations.map((rec, i) => (
            <span key={rec.id} className={cn("h-2 rounded-full transition-all", i === position ? "w-5 bg-primary" : "w-2 bg-lavender-300 dark:bg-white/25")} />
          ))}
        </div>
      ) : null}
      <Button className="shrink-0 rounded-2xl" onClick={act}>
        {current.actionText}
        <ArrowRight className="ml-1.5 h-4 w-4" />
      </Button>
    </section>
  );
}
