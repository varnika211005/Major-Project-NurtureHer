import { formatFactorValue } from "@/components/doctor/pcosFactors";
import { fill } from "@/components/messages/messaging-utils";
import type { RiskTier, TranslationSchema } from "@/i18n/types";
import type { CareCircleRequestItem, Conversation, PCOSPrediction } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import { generatePrintableReportWindow } from "@/lib/reportPdf";

export const SHORT_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
export const TIERS: RiskTier[] = ["low", "moderate", "high"];

export const TIER_ORDER: Record<RiskTier, number> = { low: 0, moderate: 1, high: 2 };

export const TIER_BADGE: Record<RiskTier, string> = {
  low: "border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-900/40 dark:text-emerald-200",
  moderate: "border-amber-200 bg-amber-100 text-amber-900 dark:border-amber-900/50 dark:bg-amber-900/40 dark:text-amber-200",
  high: "border-rose-200 bg-rose-100 text-rose-800 dark:border-rose-900/50 dark:bg-rose-900/40 dark:text-rose-200",
};

const RETAKE_MONTHS = 3;

export function riskTier(level: string): RiskTier {
  const value = level.toLowerCase();
  return value === "high" || value === "moderate" ? value : "low";
}

export function retakeDate(createdAt: string): Date {
  const date = new Date(createdAt);
  date.setMonth(date.getMonth() + RETAKE_MONTHS);
  return date;
}

export function isRetakeDue(createdAt: string, now = new Date()): boolean {
  return retakeDate(createdAt) <= now;
}

/**
 * Names of doctors who can open her screenings, by the same rule as the doctor API: a linked doctor sees
 * them unless she approved a CareCircle share for that doctor with the risk scope off; a CareCircle-only
 * doctor sees them when that scope is on. A mother-doctor conversation lists its doctor only while linked.
 */
export function doctorsWhoSeeScreenings(conversations: Conversation[], requests: CareCircleRequestItem[]): string[] {
  const shares = requests.filter((r) => r.requester_role === "doctor" && r.status === "approved" && !r.revoked_at);
  const names = new Set(shares.filter((r) => r.share_risk_category).map((r) => r.requester_name));
  for (const conv of conversations) {
    if (conv.kind !== "mother_doctor") continue;
    for (const member of conv.members) {
      if (member.role === "doctor" && !shares.some((r) => r.requester_name === member.name)) names.add(member.name);
    }
  }
  return [...names];
}

/** A factor's recorded value in her language ("Cycle" is stored as the dataset codes 2 and 4). */
export function factorValue(feature: string, value: number, h: TranslationSchema["pcosHistory"]): string {
  if (feature === "Cycle") return value === 2 ? h.regular : h.irregular;
  if (feature === "Period duration") return fill(h.days, { count: value });
  const text = formatFactorValue(feature, value);
  return text === "Yes" ? h.yes : text === "No" ? h.no : text;
}

/** One-page summary for her doctor, in her language: the tier and what influenced it, no exact probability. */
export function printPcosSummary(item: PCOSPrediction, h: TranslationSchema["pcosHistory"], patientName: string): void {
  const tier = riskTier(item.risk_level);
  const factors = (item.top_factors ?? []).slice(0, 3);
  generatePrintableReportWindow({
    patientName,
    reports: [
      {
        title: h.reportTitle,
        type: "PCOS",
        date: formatDate(item.created_at, SHORT_DATE),
        risk_level: h.risk[tier],
        risk_tier: tier,
        score: h.meaning[tier],
        recommendations: [
          ...factors.map((f) => `${h.factors[f.feature] ?? f.feature}: ${factorValue(f.feature, f.value, h)} (${f.shap_value >= 0 ? h.raises : h.lowers})`),
          h.next[tier],
        ].join("<br>"),
      },
    ],
    disclaimer: h.notDiagnosis,
  });
}
