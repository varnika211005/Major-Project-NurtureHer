import { msg, tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { CalendarDays, CheckCircle2, ChevronRight, Heart, HeartPulse, Moon, Plus, Shield } from "lucide-react";
import { useId, useMemo, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Area, AreaChart, Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Cycle, CyclePrediction, Journal, PCOSPrediction, PPDAssessment, Symptom } from "@/lib/api";
import { cycleLayout, cycleSummary, dayNumberToDate, parseIsoDay, phaseSegments, readPeriodLength } from "@/lib/cycle";
import { formatDate } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { CELL_CLASS } from "@/components/cycle/styles";
import { riskTier, TIER_ORDER } from "@/components/pcos/pcos-history";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useLanguage } from "@/context/useLanguage";
import type { AnalyticsData } from "./dashboard-data";

export type InsightTab = "body" | "cycle" | "mind" | "journal";
type TabKey = InsightTab;
const TAB_ORDER: TabKey[] = ["body", "cycle", "mind", "journal"];

type Props = {
  symptoms: Symptom[];
  windowSymptoms: Symptom[];
  onLogSymptoms: () => void;
  prediction: CyclePrediction | null;
  cycles: Cycle[];
  analytics: AnalyticsData | null;
  pcosHistory: PCOSPrediction[];
  ppdHistory: PPDAssessment[];
  journals: Journal[];
  translateRisk: (risk: string | null | undefined) => string;
};

type TabsProps = Props & {
  tab: InsightTab;
  onTabChange: (tab: InsightTab) => void;
  /** Extra Mind-tab content (the mood charts). */
  mind: ReactNode;
  /** Controls above the tabs (time window, refresh). */
  toolbar: ReactNode;
};

/** Right column of the dashboard: Body (symptoms), Cycle, Mind (screenings and mood trends) and Journal. */
export function InsightTabs({ tab, onTabChange: setTab, mind, toolbar, ...props }: TabsProps) {
  const { t } = useLanguage();
  const baseId = useId();
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({ body: null, cycle: null, mind: null, journal: null });
  const labels: Record<TabKey, string> = {
    body: t.today.tabBody,
    cycle: t.today.tabCycle,
    mind: t.today.tabMind,
    journal: t.today.tabJournal,
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TAB_ORDER.indexOf(tab);
    const next =
      event.key === "ArrowRight" ? TAB_ORDER[(index + 1) % TAB_ORDER.length]
      : event.key === "ArrowLeft" ? TAB_ORDER[(index + TAB_ORDER.length - 1) % TAB_ORDER.length]
      : event.key === "Home" ? TAB_ORDER[0]
      : event.key === "End" ? TAB_ORDER[TAB_ORDER.length - 1]
      : null;
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <Card id="dashboard-insights" className="flex flex-1 scroll-mt-6 flex-col p-5 md:p-6">
      {toolbar}
      <div role="tablist" aria-label={t.dashboard.latestSignalsTitle} onKeyDown={onKeyDown} className="grid grid-cols-4 gap-1 rounded-full bg-lavender-50 p-1 dark:bg-white/5">
        {TAB_ORDER.map((key) => (
          <button
            key={key}
            ref={(el) => {
              tabRefs.current[key] = el;
            }}
            id={`${baseId}-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls={`${baseId}-panel-${key}`}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            className={cn(
              "min-h-[40px] rounded-full px-2 py-2 text-xs font-black transition sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              tab === key ? "bg-surface text-primary shadow-soft" : "text-muted hover:text-ink",
            )}
          >
            {tr(labels[key])}
          </button>
        ))}
      </div>
      <div id={`${baseId}-panel-${tab}`} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`} tabIndex={0} className="mt-5 flex-1 focus-visible:outline-none">
        {tab === "body" ? <SymptomsPanel {...props} /> : null}
        {tab === "cycle" ? <CyclePanel {...props} /> : null}
        {tab === "mind" ? (
          <div className="space-y-6">
            <ScreeningsPanel {...props} />
            {mind}
          </div>
        ) : null}
        {tab === "journal" ? <JournalPanel {...props} /> : null}
      </div>
    </Card>
  );
}

function SymptomsPanel({ symptoms, windowSymptoms, onLogSymptoms }: Props) {
  useTr();
  const data = useMemo(() => {
    const source = windowSymptoms.length > 0 ? windowSymptoms : symptoms;
    const count = (key: keyof Symptom) => source.filter((s) => Boolean(s[key])).length;
    return [
      { name: tr("Fatigue"), count: count("fatigue"), fill: "#EC4899" },
      { name: tr("Headache"), count: count("headache"), fill: "#A855F7" },
      { name: tr("Sleep Issue"), count: count("sleep_issue"), fill: "#8B5CF6" },
      { name: tr("Anxiety"), count: count("anxiety"), fill: "#F59E0B" },
      { name: tr("Cramps"), count: count("cramps"), fill: "#3B82F6" },
    ];
  }, [symptoms, windowSymptoms]);

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-ink">{tr("Reported Symptom Frequency")}</h3>
          <p className="text-xs text-muted">{tr("Tracks physical fatigue, sleep, and discomfort events over time")}</p>
        </div>
        <Badge variant="outline" className="shrink-0 border-purple-200 text-purple-600 dark:border-purple-800 dark:text-purple-300">
          {windowSymptoms.length} {tr(windowSymptoms.length === 1 ? "log" : "logs")}
        </Badge>
      </div>
      {data.some((item) => item.count > 0) ? (
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical">
              <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "#9CA3AF", fontSize: 11 }} />
              <YAxis dataKey="name" type="category" tickLine={false} axisLine={false} tick={{ fill: "#6B7280", fontSize: 11, fontWeight: 700 }} width={80} />
              <Tooltip
                cursor={{ fill: "rgba(192, 132, 252, 0.08)" }}
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const d = payload[0].payload;
                  return (
                    <div className="rounded-xl border border-lavender-200 bg-white/95 p-2.5 shadow-soft dark:border-white/10 dark:bg-card">
                      <p className="text-xs font-bold text-ink dark:text-white">{tr("{0}: {1} time{2}", d.name, d.count, d.count === 1 ? "" : "s")}</p>
                    </div>
                  );
                }}
              />
              <Bar dataKey="count" radius={[0, 8, 8, 0]} barSize={16}>
                {data.map((entry) => (
                  <Cell key={entry.name} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex h-40 flex-col items-center justify-center text-center">
          <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-500/60" />
          <p className="text-xs font-bold text-muted">{tr("No physical symptoms logged in this timeframe")}</p>
          <p className="mt-1 text-[11px] text-muted/70">{tr("Check in regularly to track physical patterns.")}</p>
        </div>
      )}
      <Button id="open-symptoms-modal-btn" size="sm" className="rounded-2xl" onClick={onLogSymptoms}>
        <Plus className="mr-1.5 h-3.5 w-3.5" />{" "}{tr("Log Symptoms")}</Button>
    </div>
  );
}

function CyclePanel({ prediction, cycles, analytics }: Props) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const start = parseIsoDay(prediction?.last_period_date);
  const layout = cycleLayout(readPeriodLength(), prediction?.cycle_length ?? 28);
  const summary = start !== null ? cycleSummary(start, layout) : null;
  const phaseName = {
    period: t.cycle.legendPeriod,
    follicular: t.cycle.legendFollicular,
    ovulation: t.cycle.legendOvulation,
    luteal: t.cycle.legendLuteal,
  };
  const shortDate = (dayNumber: number) => formatDate(dayNumberToDate(dayNumber), { day: "numeric", month: "short", timeZone: "UTC" });
  const rhythm = tr(analytics?.cycle_insights?.regularity || (cycles.length > 0 ? msg("Tracking") : msg("Untracked")));

  if (!prediction || !summary) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-center">
        <CalendarDays className="mb-2 h-8 w-8 text-muted/50" />
        <p className="text-sm font-black text-ink">{t.cycle.noPrediction}</p>
        <p className="mt-1 max-w-xs text-xs text-muted">{t.cycle.noPredictionDesc}</p>
        <Button size="sm" variant="secondary" className="mt-4 rounded-2xl" onClick={() => navigate("/cycle")}>
          {t.cycle.title} <ChevronRight className="ml-1 h-3.5 w-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-muted">{t.cycle.calendarSubtitle}</p>
        <p className="mt-1 text-2xl font-black text-ink">
          {t.cycle.cycleDay} {summary.cycleDay} <span className="text-base font-bold text-muted">/ {layout.cycleLength}</span>
        </p>
        <p className="text-sm font-bold text-primary">{phaseName[summary.phase]}</p>
      </div>
      <div aria-hidden="true">
        <div className="relative flex h-3 overflow-hidden rounded-full">
          {phaseSegments(layout).map((segment) => (
            <span
              key={segment.phase}
              className={cn("h-full border-0", CELL_CLASS[segment.phase])}
              style={{ width: `${((segment.to - segment.from + 1) / layout.cycleLength) * 100}%` }}
            />
          ))}
        </div>
        <div className="relative h-3">
          <span
            className="absolute top-0 h-0 w-0 -translate-x-1/2 border-x-[6px] border-b-[8px] border-x-transparent border-b-ink"
            style={{ left: `${((summary.cycleDay - 0.5) / layout.cycleLength) * 100}%` }}
          />
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-semibold text-muted">
          {phaseSegments(layout).map((segment) => (
            <span key={segment.phase} className="flex items-center gap-1">
              <span className={cn("h-2 w-2 rounded-full border-0", CELL_CLASS[segment.phase])} />
              {phaseName[segment.phase]}
            </span>
          ))}
        </div>
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        {[
          [tr("Last Logged Period"), prediction.last_period_date ? formatDate(prediction.last_period_date, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—"],
          [t.cycle.nextPeriod, shortDate(summary.nextPeriod)],
          [t.cycle.cycleLengthResult, `${layout.cycleLength} ${t.common.days}`],
          [
            tr("Cycle Rhythm"),
            analytics?.cycle_insights?.average_cycle_length ? tr("{0} · Avg {1} {2}", rhythm, analytics.cycle_insights.average_cycle_length, t.common.days) : rhythm,
          ],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-lavender-100 bg-lavender-50/50 p-3 dark:border-white/10 dark:bg-white/5">
            <dt className="text-[11px] font-bold text-muted">{label}</dt>
            <dd className="mt-0.5 text-sm font-black capitalize text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[11px] leading-relaxed text-muted">{t.cycle.estimateNote}</p>
      <Button size="sm" variant="secondary" className="rounded-2xl" onClick={() => navigate("/cycle")}>
        {t.cycle.title} <ChevronRight className="ml-1 h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function Sparkline({ data, max, color, id }: { data: { label: string; value: number }[]; max: number; color: string; id: string }) {
  if (data.length < 2) return null;
  return (
    <div className="h-16 w-full" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 2, bottom: 0, left: 2 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={color} stopOpacity={0.3} />
              <stop offset="95%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={[0, max]} />
          <XAxis hide dataKey="label" />
          <Tooltip
            content={({ active, payload }) =>
              active && payload?.length ? (
                <div className="rounded-xl border border-lavender-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-bold text-ink shadow-soft dark:border-white/10 dark:bg-card dark:text-white">
                  {payload[0].payload.label}: {payload[0].payload.text ?? payload[0].payload.value}
                </div>
              ) : null
            }
          />
          <Area type="monotone" dataKey="value" stroke={color} strokeWidth={2} fill={`url(#${id})`} dot={{ r: 2.5, fill: color }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

const chronological = <T extends { created_at: string }>(items: T[]) =>
  [...items].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

function ScreeningsPanel({ pcosHistory, ppdHistory, analytics, translateRisk }: Props) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const pcosRisk = pcosHistory[0]?.risk_level ?? analytics?.pcos_latest?.risk_level ?? null;
  const pcosTrend = chronological(pcosHistory).map((p) => ({
    label: formatDate(p.created_at, { month: "short", day: "numeric" }),
    // She sees the risk tier, never the exact probability.
    value: TIER_ORDER[riskTier(p.risk_level)] + 1,
    text: t.pcosHistory.risk[riskTier(p.risk_level)],
  }));
  const ppdScore = ppdHistory[0]?.epds_score ?? analytics?.ppd_latest?.epds_score ?? null;
  const ppdRisk = ppdHistory[0]?.risk_level ?? analytics?.ppd_latest?.risk_level ?? null;
  const ppdTrend = chronological(ppdHistory).map((p) => ({ label: formatDate(p.created_at, { month: "short", day: "numeric" }), value: p.epds_score }));

  return (
    <div className="space-y-4">
      {/* PCOS trend */}
      <section aria-labelledby="pcos-trend-title" className="rounded-2xl border border-lavender-100 p-4 dark:border-white/10">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <HeartPulse className="h-4 w-4 text-primary" />
            <h3 id="pcos-trend-title" className="text-sm font-black text-ink">
              {t.dashboard.pcosRiskCard}
            </h3>
          </div>
          <Badge variant="outline" className="capitalize">
            {translateRisk(pcosRisk)}
          </Badge>
        </div>
        <p className="mt-1 text-xs text-muted">
          {t.dashboard.pcosRiskNote}
          {pcosHistory.length > 0 ? tr(" · {0} screening{1}", pcosHistory.length, pcosHistory.length === 1 ? "" : "s") : ""}
        </p>
        <Sparkline data={pcosTrend} max={3} color="#9A5560" id="pcosTrendFill" />
        <Button size="sm" variant="ghost" className="mt-1 px-0 text-xs text-primary" onClick={() => navigate("/pcos")}>{tr("Screen now")}{" "}<ChevronRight className="ml-0.5 h-3 w-3" />
        </Button>
      </section>

      {/* PPD trend */}
      <section aria-labelledby="ppd-trend-title" className="rounded-2xl border border-lavender-100 p-4 dark:border-white/10">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-teal-600 dark:text-teal-300" />
          <h3 id="ppd-trend-title" className="text-sm font-black text-ink">{tr("PPD Screening Observation")}</h3>
        </div>
        <p className="mt-1 text-xs text-muted">{tr("Edinburgh Postnatal Depression Scale (EPDS) score")}</p>
        {ppdScore !== null ? (
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-muted">{tr("Score")}</span>
              <span className="text-sm font-black text-ink">{ppdScore} / 30</span>
            </div>
            <Progress value={Math.min(100, (ppdScore / 30) * 100)} className="h-2" />
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted">{tr("Observation:")}</span>
              <Badge variant="outline" className="capitalize border-teal-200 text-teal-700 dark:border-teal-800 dark:text-teal-300">{tr("{0} Risk", ppdRisk || tr("Low"))}</Badge>
            </div>
            <Sparkline data={ppdTrend} max={30} color="#0F766E" id="ppdTrendFill" />
            <p className="text-[11px] leading-relaxed text-muted">
              {ppdScore >= 10
                ? tr("Your score suggests elevated stress. We encourage discussing persistent concerns with a certified healthcare specialist.")
                : tr("Your responses suggest balanced emotional adaptation. Reach out to your support circle whenever needed.")}
            </p>
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted">{tr("No PPD check recorded yet")}</p>
        )}
        <Button size="sm" variant="ghost" className="mt-1 px-0 text-xs text-primary" onClick={() => navigate("/ppd")}>{tr("Take 3-min check")}{" "}<ChevronRight className="ml-0.5 h-3 w-3" />
        </Button>
        <p className="mt-2 border-t border-lavender-100 pt-2 text-[10px] text-muted/80 dark:border-white/10">{tr("ℹ️ NurtureHer assessments provide wellness tracking observations and are not a psychiatric diagnosis.")}</p>
      </section>
    </div>
  );
}

function JournalPanel({ journals }: Props) {
  useTr();
  const navigate = useNavigate();
  const latest = journals[0];
  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <Heart className="h-4 w-4 text-pink-600 dark:text-pink-300" />
          <h3 className="text-sm font-black text-ink">{tr("Latest Journal Reflection")}</h3>
        </div>
        <p className="mt-1 text-xs text-muted">{tr("Private thoughts recorded in your mood journal")}</p>
      </div>
      {latest ? (
        <div className="rounded-2xl border border-lavender-100 bg-lavender-50/40 p-4 dark:border-white/10 dark:bg-white/5">
          <p className="text-xs font-bold text-ink">"{latest.title}"</p>
          <p className="mt-2 line-clamp-4 text-xs leading-relaxed text-muted">{latest.content}</p>
          <p className="mt-3 text-[10px] font-semibold text-muted">{tr("Recorded on {0}", formatDate(latest.created_at, { month: "short", day: "numeric" }))}</p>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-6 text-center">
          <Moon className="mb-2 h-7 w-7 text-muted/40" />
          <p className="text-xs text-muted">{tr("No journal entries yet")}</p>
        </div>
      )}
      <div className="rounded-2xl bg-lavender-50/30 p-3 text-[11px] leading-relaxed text-muted dark:bg-white/5">
        💡 <span className="font-semibold">{tr("Gentle note:")}</span>{" "}{tr("Emotional highs and lows are a normal part of maternity. Expressing your feelings creates clarity and relief.")}</div>
      <Button size="sm" variant="secondary" className="rounded-2xl" onClick={() => navigate("/journal")}>
        {latest ? tr("Write a Journal Entry") : tr("Write first entry")} <ChevronRight className="ml-1 h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
