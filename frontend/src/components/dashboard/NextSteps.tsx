import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import type { Recommendation } from "./dashboard-data";

/** "Your next steps": one gentle suggestion at a time, with previous/next controls. */
export function NextSteps({ recommendations }: { recommendations: Recommendation[] }) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  if (recommendations.length === 0) return null;
  const current = recommendations[Math.min(index, recommendations.length - 1)];
  const Icon = current.icon;
  const count = recommendations.length;

  const act = () => {
    if (current.actionPath.startsWith("#")) {
      const target = document.getElementById(current.actionPath.slice(1));
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      target?.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
      return;
    }
    navigate(current.actionPath);
  };

  return (
    <section aria-labelledby="next-steps-title" aria-roledescription="carousel">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h2 id="next-steps-title" className="text-lg font-black text-ink">
            Your Next Steps & Action Plan
          </h2>
          <p className="text-xs text-muted">Personalized suggestions generated only from your own wellness records</p>
        </div>
        {count > 1 ? (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              className="h-9 w-9 rounded-2xl px-0"
              aria-label={t.dashboard.previousStep}
              onClick={() => setIndex((i) => (i - 1 + count) % count)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-[3rem] text-center text-xs font-bold text-muted" aria-live="polite">
              {Math.min(index, count - 1) + 1} / {count}
            </span>
            <Button
              type="button"
              variant="secondary"
              className="h-9 w-9 rounded-2xl px-0"
              aria-label={t.dashboard.nextStep}
              onClick={() => setIndex((i) => (i + 1) % count)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        ) : null}
      </div>
      <Card key={current.id} className="flex flex-col gap-5 p-6 motion-safe:animate-logo-slide sm:flex-row sm:items-center" aria-roledescription="slide">
        <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-3xl bg-gradient-to-br text-white shadow-sm ${current.tone}`}>
          <Icon className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <Badge variant="outline" className="text-[10px] font-bold">
            {current.badge}
          </Badge>
          <h3 className="mt-2 text-base font-black text-ink">{current.title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted">{current.explanation}</p>
        </div>
        <Button className="shrink-0 rounded-2xl" onClick={act}>
          {current.actionText}
          <ArrowRight className="ml-1.5 h-4 w-4" />
        </Button>
      </Card>
      {count > 1 ? (
        <div className="mt-3 flex justify-center gap-1.5" aria-hidden="true">
          {recommendations.map((rec, i) => (
            <span key={rec.id} className={`h-1.5 rounded-full transition-all ${i === Math.min(index, count - 1) ? "w-5 bg-primary" : "w-1.5 bg-lavender-300"}`} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
