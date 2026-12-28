import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { formatFactorValue, type PcosFactor } from "./pcosFactors";

/**
 * Top SHAP contributions behind one PCOS screening. Values come from the backend
 * (app/ml/pcos_explain.py) and are the same SHAP values reported in the evaluation.
 */
export function PcosFactorsPanel({ factors }: { factors: PcosFactor[] | null | undefined }) {
  useTr();
  if (!factors || factors.length === 0) {
    return (
      <p className="mt-2 text-[11px] text-muted">{tr("Contributing factors unavailable (screening predates explanations, or wellness details are not shared).")}</p>
    );
  }
  const maxMagnitude = Math.max(...factors.map((f) => Math.abs(f.shap_value)), 1e-9);
  return (
    <section aria-label={tr("Top contributing factors")} className="mt-2 rounded-lg border border-lavender-100 bg-surface/80 p-2.5">
      <h5 className="text-[10px] font-black uppercase tracking-wider text-muted">{tr("Top contributing factors")}</h5>
      <ul className="mt-1.5 space-y-1.5">
        {factors.map((f) => {
          const raises = f.shap_value >= 0;
          const Icon = raises ? ArrowUpRight : ArrowDownRight;
          const sign = raises ? "+" : "−";
          return (
            <li key={f.feature} className="text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-ink">
                  {tr(f.feature)}: <span className="font-semibold text-muted">{formatFactorValue(f.feature, f.value)}</span>
                </span>
                <span className={`flex items-center gap-0.5 font-bold ${raises ? "text-danger" : "text-success"}`}>
                  <Icon className="h-3 w-3" aria-hidden="true" />{tr("{0} risk {1}{2} pts", raises ? "raises" : "lowers", sign, Math.round(Math.abs(f.shap_value) * 100))}</span>
              </div>
              <div className="mt-0.5 h-1 rounded-full bg-lavender-100" aria-hidden="true">
                <div
                  className={`h-1 rounded-full ${raises ? "bg-danger/70" : "bg-success/70"}`}
                  style={{ width: `${(Math.abs(f.shap_value) / maxMagnitude) * 100}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[10px] text-muted">{tr("SHAP contributions to the model's probability, in percentage points. They explain the screening estimate, not the cause of a condition.")}</p>
    </section>
  );
}
