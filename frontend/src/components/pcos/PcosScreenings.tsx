import { useEffect, useId, useState } from "react";
import { ArrowDown, ArrowUp, HeartPulse, Printer, RotateCcw, ShieldCheck } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fill } from "@/components/messages/messaging-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/context/useAuth";
import { useLanguage } from "@/context/useLanguage";
import { api, type PCOSPrediction } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import { tr } from "@/i18n/tr";
import { useChartMotion } from "@/lib/useChartMotion";
import { cn } from "@/lib/utils";
import { doctorsWhoSeeScreenings, factorValue, isRetakeDue, printPcosSummary, retakeDate, riskTier, SHORT_DATE, TIER_BADGE, TIER_ORDER, TIERS } from "./pcos-history";

const LINE = "rgb(var(--nh-primary, 154 85 96))";
const MUTED = "rgb(var(--nh-muted, 110 92 134))";
const TREND_POINTS = 6;

/**
 * The mother's PCOS screenings, newest first. She sees the risk tier and what influenced it, never the
 * exact probability. The follow-up line only says what the data supports: whether a linked doctor can see it.
 */
export function PcosScreenings({ history, onRetake }: { history: PCOSPrediction[]; onRetake: () => void }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const h = t.pcosHistory;
  const titleId = useId();
  const chartMotion = useChartMotion();
  const [openId, setOpenId] = useState<string | null>(null);
  // null: not known, so no status is shown.
  const [doctors, setDoctors] = useState<string[] | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([api.conversations(), api.careCircleRequests()])
      .then(([conv, requests]) => active && setDoctors(doctorsWhoSeeScreenings(conv.conversations, requests)))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const items = [...history].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const latest = items[0];

  if (!latest) {
    return (
      <Card role="region" aria-labelledby={titleId} className="p-6 text-center">
        <h3 id={titleId} className="text-left text-base font-black text-ink">
          {h.title}
        </h3>
        <HeartPulse className="mx-auto mt-4 h-8 w-8 text-primary" />
        <p className="mt-2 text-sm font-black text-ink">{h.emptyTitle}</p>
        <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted">{h.emptyBody}</p>
        <Button size="sm" className="mt-4" onClick={onRetake}>
          {h.take}
        </Button>
      </Card>
    );
  }

  const change = items[1] ? TIER_ORDER[riskTier(latest.risk_level)] - TIER_ORDER[riskTier(items[1].risk_level)] : null;
  const trend = items
    .slice(0, TREND_POINTS)
    .reverse()
    .map((item) => ({ id: item.id, date: formatDate(item.created_at, { day: "numeric", month: "short" }), fullDate: formatDate(item.created_at, SHORT_DATE), level: TIER_ORDER[riskTier(item.risk_level)] }));

  return (
    <section aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="text-base font-black text-ink">
          {h.title}
        </h3>
        <Button size="sm" variant={isRetakeDue(latest.created_at) ? "primary" : "secondary"} onClick={onRetake}>
          <RotateCcw className="h-3.5 w-3.5" /> {h.retake}
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted">
        {isRetakeDue(latest.created_at) ? h.retakeNow : fill(h.retakeLater, { date: formatDate(retakeDate(latest.created_at), SHORT_DATE) })}
      </p>

      {change !== null && (
        <Card className="mt-3 p-4 md:p-5">
          <p className="text-sm font-bold text-ink">{change === 0 ? h.same : change < 0 ? h.lower : h.higher}</p>
          <div className="mt-3 h-44 w-full" role="img" aria-label={`${h.trendLabel}: ${trend.map((p) => `${p.date} ${h.risk[TIERS[p.level]]}`).join(", ")}`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trend} margin={{ top: 8, right: 24, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke={MUTED} strokeOpacity={0.15} />
                <XAxis dataKey="id" tickFormatter={(id: string) => trend.find((p) => p.id === id)?.date ?? ""} tickLine={false} axisLine={false} padding={{ left: 16 }} minTickGap={12} tick={{ fill: MUTED, fontSize: 11 }} />
                <YAxis domain={[0, 2]} ticks={[0, 1, 2]} width={96} tickLine={false} axisLine={false} tick={{ fill: MUTED, fontSize: 10 }} tickFormatter={(v: number) => h.risk[TIERS[v]]} />
                <Tooltip
                  cursor={{ stroke: MUTED, strokeOpacity: 0.3 }}
                  content={({ active, payload }) => {
                    const p = payload?.[0]?.payload as (typeof trend)[number] | undefined;
                    if (!active || !p) return null;
                    return (
                      <div className="rounded-2xl border border-lavender-200 bg-surface p-3 text-xs shadow-glow dark:border-white/10">
                        <p className="text-muted">{p.fullDate}</p>
                        <p className="font-black text-ink">{h.risk[TIERS[p.level]]}</p>
                      </div>
                    );
                  }}
                />
                <Line {...chartMotion} dataKey="level" stroke={LINE} strokeWidth={2} dot={{ r: 4, fill: LINE }} activeDot={{ r: 6 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <ul className="mt-3 space-y-3">
        {items.map((item) => {
          const tier = riskTier(item.risk_level);
          const factors = (item.top_factors ?? []).slice(0, 3);
          const open = openId === item.id;
          return (
            <li key={item.id} className="card-motion rounded-2xl border border-lavender-200 bg-surface p-4 shadow-soft dark:border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <time dateTime={item.created_at} className="text-sm font-black text-ink">
                  {formatDate(item.created_at, SHORT_DATE)}
                </time>
                <Badge className={TIER_BADGE[tier]}>{h.risk[tier]}</Badge>
              </div>
              <p className="mt-1.5 text-sm text-ink">{h.meaning[tier]}</p>

              {factors.length > 0 && (
                <ul aria-label={h.factorsTitle} className="mt-2 flex flex-wrap gap-1.5">
                  {factors.map((f) => {
                    const raises = f.shap_value >= 0;
                    const Icon = raises ? ArrowUp : ArrowDown;
                    return (
                      <li
                        key={f.feature}
                        title={raises ? h.raises : h.lowers}
                        className="inline-flex items-center gap-1 rounded-full bg-lavender-50 px-2.5 py-1 text-xs font-semibold text-ink dark:bg-white/10"
                      >
                        <Icon aria-hidden="true" className={cn("h-3.5 w-3.5", raises ? "text-danger" : "text-success")} />
                        {h.factors[f.feature] ?? f.feature}
                        <span className="sr-only">: {raises ? h.raises : h.lowers}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {factors.length > 0 && <p className="mt-1.5 text-[11px] text-muted">{tr("↑ raised your estimate, ↓ lowered it")}</p>}

              {doctors && (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  {doctors.length > 0 ? fill(h.shared, { name: doctors.join(", ") }) : h.notShared}
                </p>
              )}

              {open && (
                <div className="mt-3 border-t border-lavender-200/70 pt-3 text-xs leading-5 dark:border-white/10">
                  <p className="font-black text-ink">{h.factorsTitle}</p>
                  {factors.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-muted">
                      {factors.map((f) => (
                        <li key={f.feature}>
                          <span className="font-bold text-ink">{h.factors[f.feature] ?? f.feature}:</span> {factorValue(f.feature, f.value, h)} · {f.shap_value >= 0 ? h.raises : h.lowers}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-muted">{h.noFactors}</p>
                  )}
                  <p className="mt-2 font-black text-ink">{h.nextTitle}</p>
                  <p className="text-muted">{h.next[tier]}</p>
                  <p className="mt-2 text-muted">{h.notDiagnosis}</p>
                </div>
              )}

              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" aria-expanded={open} onClick={() => setOpenId(open ? null : item.id)}>
                  {open ? h.hideDetails : h.details}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => printPcosSummary(item, h, user?.name ?? "")}>
                  <Printer className="h-3.5 w-3.5" /> {h.print}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
