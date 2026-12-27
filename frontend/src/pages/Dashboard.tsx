import { tr } from "@/i18n/tr";
import { Activity, CalendarDays, HeartPulse, LifeBuoy, PhoneCall, RefreshCw, ShieldCheck, Sparkles, Stethoscope } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  api,
  type Cycle,
  type CyclePrediction,
  type DashboardStats,
  type Journal,
  type Mood,
  type PCOSPrediction,
  type PPDAssessment,
  type Symptom,
} from "@/lib/api";
import { cycleLayout, cycleSummary, parseIsoDay, readPeriodLength } from "@/lib/cycle";
import { formatDate } from "@/lib/locale";
import { ErrorState, LoadingSkeleton } from "@/components/common/States";
import { MetricCard } from "@/components/common/Premium";
import { DailyCheckinCard } from "@/components/checkin/DailyCheckinCard";
import { CareSuite } from "@/components/dashboard/CareSuite";
import { InsightTabs, type InsightTab } from "@/components/dashboard/InsightTabs";
import { MoodField } from "@/components/dashboard/MoodField";
import { MoodTrends } from "@/components/dashboard/MoodTrends";
import { NextSteps } from "@/components/dashboard/NextSteps";
import { SymptomLogDialog } from "@/components/dashboard/SymptomLogDialog";
import {
  activeSymptomNames,
  buildRecommendations,
  filterByWindow,
  trackingConsistency,
  type AnalyticsData,
  type TimeFilter,
} from "@/components/dashboard/dashboard-data";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/useAuth";
import { useLanguage } from "@/context/useLanguage";
import { setPageHeading } from "@/layout/page-heading";

type Records = {
  analytics: AnalyticsData | null;
  moods: Mood[];
  symptoms: Symptom[];
  journals: Journal[];
  cycles: Cycle[];
  prediction: CyclePrediction | null;
  ppdHistory: PPDAssessment[];
  pcosHistory: PCOSPrediction[];
};

const EMPTY_RECORDS: Records = { analytics: null, moods: [], symptoms: [], journals: [], cycles: [], prediction: null, ppdHistory: [], pcosHistory: [] };

const settled = <T,>(result: PromiseSettledResult<T>, fallback: T): T => (result.status === "fulfilled" && result.value != null ? result.value : fallback);

/**
 * The mother's dashboard: today's overview and the former Health Insights page in one place.
 * Layout follows design/MergedDashboard_design.html (header, mood check-in beside tabbed
 * insights, safety strip, next steps) using the app's own theme.
 */
export function Dashboard() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<InsightTab>("body");
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [records, setRecords] = useState<Records | null>(null);
  const [recordsFailed, setRecordsFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("7d");
  const [showSymptomModal, setShowSymptomModal] = useState(false);

  const load = useCallback(async () => {
    // /wellness/dashboard can be slow (it waits on its cache), so the page renders from the
    // individual records as soon as they arrive and only falls back to the summary endpoint.
    const summary = api
      .dashboard()
      .then((value) => {
        setStats(value);
        setSummaryFailed(false);
      })
      .catch(() => setSummaryFailed(true));
    const details = Promise.allSettled([
      api.analytics(),
      api.moods(),
      api.symptoms(),
      api.journals(),
      api.cycles(),
      api.cyclePrediction(),
      api.ppdHistory(),
      api.pcosHistory(),
    ]).then((results) => {
      const [analyticsRes, moodsRes, symptomsRes, journalsRes, cyclesRes, predictionRes, ppdRes, pcosRes] = results;
      setRecordsFailed(results.every((result) => result.status === "rejected"));
      setRecords({
        analytics: settled(analyticsRes, null) as AnalyticsData | null,
        moods: settled(moodsRes, []),
        symptoms: settled(symptomsRes, []),
        journals: settled(journalsRes, []),
        cycles: settled(cyclesRes, []),
        prediction: settled(predictionRes, null),
        ppdHistory: settled(ppdRes, []),
        pcosHistory: settled(pcosRes, []),
      });
    });
    await Promise.all([summary, details]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  const { analytics, moods, symptoms, journals, cycles, prediction, ppdHistory, pcosHistory } = records ?? EMPTY_RECORDS;
  const windowMoods = useMemo(() => filterByWindow(moods, timeFilter), [moods, timeFilter]);
  const windowSymptoms = useMemo(() => filterByWindow(symptoms, timeFilter), [symptoms, timeFilter]);
  const consistency = useMemo(() => trackingConsistency(moods, symptoms), [moods, symptoms]);
  // Not memoized: the texts are in the chosen language, so they must follow a language change.
  const recommendations = buildRecommendations({ moods, symptoms, cycles, analytics, ppdHistory });
  const cycleDay = useMemo(() => {
    const start = parseIsoDay(prediction?.last_period_date);
    if (start === null || !prediction) return null;
    return cycleSummary(start, cycleLayout(readPeriodLength(), prediction.cycle_length))?.cycleDay ?? null;
  }, [prediction]);

  // Header (shown in the top bar beside SOS, theme, language and avatar): date, cycle day, greeting.
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t.today.goodMorning : hour < 17 ? t.today.goodAfternoon : t.today.goodEvening;
  const firstName = user?.name?.trim().split(/\s+/)[0] ?? "";
  const todayLine = [formatDate(new Date(), { weekday: "long", day: "numeric", month: "long" }), cycleDay ? `${t.cycle.cycleDay} ${cycleDay}` : null]
    .filter(Boolean)
    .join(" · ");
  const headingTitle = firstName ? `${greeting}, ${firstName}` : greeting;
  useEffect(() => {
    setPageHeading({ eyebrow: todayLine, title: headingTitle });
  }, [todayLine, headingTitle]);
  useEffect(() => () => setPageHeading(null), []);

  const haveRecords = records !== null && !recordsFailed;
  if (!haveRecords && !stats) return summaryFailed && records !== null ? <ErrorState /> : <LoadingSkeleton />;

  // The latest of each record, as /wellness/dashboard returns it (both are ordered newest first).
  const current: DashboardStats = {
    today_mood: moods[0] ?? stats?.today_mood ?? null,
    symptoms: symptoms[0] ?? stats?.symptoms ?? null,
    cycle_prediction: cycles[0]?.next_period_prediction ?? stats?.cycle_prediction ?? null,
    pcos_risk: pcosHistory[0]?.risk_level ?? stats?.pcos_risk ?? null,
    ppd_status: ppdHistory[0]?.risk_level ?? stats?.ppd_status ?? null,
  };

  const moodKey = current.today_mood?.mood?.toLowerCase() as Mood["mood"] | undefined;
  const moodDisplay = moodKey && t.journal.moods[moodKey] ? t.journal.moods[moodKey] : (current.today_mood?.mood ?? t.common.noEntry);
  const symptomCount = activeSymptomNames(current.symptoms).length;

  const translateRisk = (risk: string | null | undefined) => {
    if (!risk) return t.common.notAssessed;
    const lower = risk.toLowerCase();
    if (lower === "low") return t.common.low;
    if (lower === "moderate") return t.common.moderate;
    if (lower === "high") return t.common.high;
    if (lower === "critical") return t.common.critical;
    return risk;
  };

  const openSymptoms = () => setShowSymptomModal(true);

  const showTrends = (id: string) => {
    if (id === "wellness-trends") setTab("mind");
  };

  const toolbar = (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div className="inline-flex rounded-2xl border border-lavender-200 bg-surface/80 p-1 dark:border-white/10" role="group" aria-label={tr("Time window")}>
        {(["7d", "30d", "all"] as TimeFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={timeFilter === f}
            onClick={() => setTimeFilter(f)}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${timeFilter === f ? "bg-primary text-onbrand shadow-sm" : "text-muted hover:text-ink"}`}
          >
            {f === "7d" ? tr("7 Days") : f === "30d" ? tr("30 Days") : tr("All Time")}
          </button>
        ))}
      </div>
      <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={refreshing} className="h-9 rounded-2xl">
        <RefreshCw className={`h-4 w-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} />
        <span className="ml-1.5 hidden sm:inline">{t.common.refresh}</span>
      </Button>
    </div>
  );

  return (
    <div className="space-y-5">
      <DailyCheckinCard />

      {/* Medical Non-diagnostic Disclaimer */}
      <div className="flex items-center gap-2 rounded-2xl border border-lavender-200 bg-lavender-50/70 px-4 py-2 text-xs text-lavender-900 dark:border-white/10 dark:bg-white/5 dark:text-white/80">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="font-semibold">{tr("Clinical Decision Support:")}</span>
        <span className="truncate">{tr("NurtureHer AI provides screening insights, not medical diagnoses. Consult a licensed healthcare provider for clinical evaluation.")}</span>
      </div>

      {/* Main: mood field | tabbed insights over the safety net (one column on narrow screens) */}
      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] xl:items-stretch">
        <MoodField moods={moods} consistency={consistency} onSaved={load} />
        <div className="flex min-w-0 flex-col gap-5">
          <InsightTabs
            tab={tab}
            onTabChange={setTab}
            toolbar={toolbar}
            mind={<MoodTrends moods={moods} windowMoods={windowMoods} />}
            symptoms={symptoms}
            windowSymptoms={windowSymptoms}
            onLogSymptoms={openSymptoms}
            prediction={prediction}
            cycles={cycles}
            analytics={analytics}
            pcosHistory={pcosHistory}
            ppdHistory={ppdHistory}
            journals={journals}
            translateRisk={translateRisk}
          />

          {/* Safety net */}
          <section aria-labelledby="safety-strip-title" className="rounded-[24px] border border-rose-200 bg-surface p-5 dark:border-rose-900/50">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 id="safety-strip-title" className="flex items-center gap-2 text-base font-black text-ink">
                <LifeBuoy className="h-4 w-4 text-rose-500" /> {t.today.needSomeone}
              </h2>
              <p className="text-xs text-muted">{t.dashboard.emergencyDesc}</p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2.5">
              <a
                href="tel:112"
                className="inline-flex min-h-[48px] flex-[1_1_9rem] items-center justify-center gap-2 rounded-2xl bg-rose-500 px-4 text-sm font-black text-white transition hover:bg-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
              >
                <PhoneCall className="h-4 w-4" /> {t.today.callSos}
              </a>
              <Button variant="secondary" className="min-h-[48px] flex-[1_1_9rem] rounded-2xl" onClick={() => navigate("/emergency")}>
                {t.dashboard.openEmergencyBtn}
              </Button>
            </div>
          </section>
        </div>
      </section>

      <NextSteps recommendations={recommendations} onLocalAction={showTrends} />

      {/* Latest signals */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6" aria-label={t.dashboard.latestSignalsTitle}>
        <MetricCard
          label={t.dashboard.pcosRiskCard}
          value={translateRisk(current.pcos_risk)}
          icon={HeartPulse}
          progress={riskProgress(current.pcos_risk)}
          note={t.dashboard.pcosRiskNote}
          tone="from-primary to-secondary"
        />
        <MetricCard
          label={t.dashboard.ppdStatusCard}
          value={translateRisk(current.ppd_status)}
          icon={Stethoscope}
          progress={riskProgress(current.ppd_status)}
          note={t.dashboard.ppdStatusNote}
          tone="from-purple-500 to-accent"
        />
        <MetricCard label={t.dashboard.latestMoodCard} value={moodDisplay} icon={ShieldCheck} note={t.dashboard.latestMoodNote} tone="from-emerald-400 to-mint" />
        <MetricCard
          label={t.dashboard.activeSymptomsCard}
          value={String(symptomCount)}
          icon={Activity}
          note={activeSymptomNames(current.symptoms).join(", ") || t.dashboard.activeSymptomsNote}
          tone="from-rose-400 to-primary"
        />
        <MetricCard
          label={tr("7-Day Consistency")}
          value={`${consistency}%`}
          icon={Sparkles}
          progress={consistency}
          note={consistency >= 70 ? tr("High tracking rhythm") : consistency >= 30 ? tr("Moderate regular tracking") : tr("Regular check-ins recommended")}
          tone="from-teal-400 to-mint"
        />
        <MetricCard
          label={tr("Cycle Rhythm")}
          value={tr(analytics?.cycle_insights?.regularity || (cycles.length > 0 ? "Tracking" : "Untracked"))}
          icon={CalendarDays}
          note={
            current.cycle_prediction
              ? `${t.dashboard.nextCycleEstimate}: ${current.cycle_prediction}`
              : analytics?.cycle_insights?.average_cycle_length
                ? tr("Avg cycle: {0} days", analytics.cycle_insights.average_cycle_length)
                : tr("Log periods to track rhythm")
          }
          tone="from-rose-400 to-secondary"
        />
      </section>

      <CareSuite />

      <SymptomLogDialog open={showSymptomModal} onOpenChange={setShowSymptomModal} latest={current.symptoms} onSaved={load} />
    </div>
  );
}

function riskProgress(value: string | null) {
  return value?.toLowerCase() === "high" ? 90 : value?.toLowerCase() === "moderate" ? 55 : value ? 20 : 0;
}
