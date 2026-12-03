import { Activity, CalendarDays, HeartPulse, LifeBuoy, PhoneCall, Plus, RefreshCw, ShieldCheck, Sparkles, Stethoscope } from "lucide-react";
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
import { CareSuite } from "@/components/dashboard/CareSuite";
import { InsightTabs } from "@/components/dashboard/InsightTabs";
import { MoodPanel } from "@/components/dashboard/MoodPanel";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";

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
  const navigate = useNavigate();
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
  const recommendations = useMemo(
    () => buildRecommendations({ moods, symptoms, cycles, analytics, ppdHistory }),
    [moods, symptoms, cycles, analytics, ppdHistory],
  );
  const cycleDay = useMemo(() => {
    const start = parseIsoDay(prediction?.last_period_date);
    if (start === null || !prediction) return null;
    return cycleSummary(start, cycleLayout(readPeriodLength(), prediction.cycle_length))?.cycleDay ?? null;
  }, [prediction]);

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

  const todayLine = [
    formatDate(new Date(), { weekday: "long", day: "numeric", month: "long" }),
    cycleDay ? `${t.cycle.cycleDay} ${cycleDay}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const openSymptoms = () => setShowSymptomModal(true);

  return (
    <div className="space-y-7">
      {/* Medical Non-diagnostic Disclaimer */}
      <div className="flex items-center gap-2 rounded-2xl border border-lavender-200 bg-lavender-50/70 px-4 py-2.5 text-xs text-lavender-900">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="font-semibold">Clinical Decision Support:</span>
        <span className="truncate">NurtureHer AI provides screening insights, not medical diagnoses. Consult a licensed healthcare provider for clinical evaluation.</span>
      </div>

      {/* Header: date, greeting, today's status */}
      <Card className="overflow-hidden border-lavender-100 bg-gradient-to-br from-surface via-lavender-50/40 to-lavender-100/40 p-6 md:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-bold text-primary">{todayLine}</p>
            <h1 className="mt-2 max-w-3xl text-3xl font-black tracking-tight text-ink md:text-4xl">{t.dashboard.heading}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{t.dashboard.subheading}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Badge>{t.dashboard.badge}</Badge>
            <div className="inline-flex rounded-2xl border border-lavender-200 bg-surface/80 p-1 shadow-soft" role="group" aria-label="Time window">
              {(["7d", "30d", "all"] as TimeFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={timeFilter === f}
                  onClick={() => setTimeFilter(f)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                    timeFilter === f ? "bg-primary text-onbrand shadow-sm" : "text-muted hover:text-ink"
                  }`}
                >
                  {f === "7d" ? "7 Days" : f === "30d" ? "30 Days" : "All Time"}
                </button>
              ))}
            </div>
            <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={refreshing} className="h-9 rounded-2xl">
              <RefreshCw className={`h-4 w-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} />
              <span className="ml-1.5 hidden sm:inline">{t.common.refresh}</span>
            </Button>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <div className="rounded-2xl border border-lavender-100 bg-surface/90 px-4 py-2.5 text-xs font-black text-ink shadow-xs">
            {t.dashboard.moodLabel}: <span className="capitalize text-primary">{moodDisplay}</span>
          </div>
          <div className="rounded-2xl border border-lavender-100 bg-surface/90 px-4 py-2.5 text-xs font-black text-ink shadow-xs">
            {t.dashboard.symptomsLabel}: <span className="text-lavender-700 dark:text-lavender-300">{symptomCount} active</span>
          </div>
          <div className="rounded-2xl border border-lavender-100 bg-surface/90 px-4 py-2.5 text-xs font-black text-ink shadow-xs">
            {t.dashboard.cycleLabel}: <span className="text-primary">{current.cycle_prediction ?? t.common.notTracked}</span>
          </div>
          <Button id="open-symptoms-modal-btn" size="sm" className="rounded-2xl shadow-soft" onClick={openSymptoms}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Log Symptoms
          </Button>
        </div>
      </Card>

      {/* Quick metrics */}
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
          label="7-Day Consistency"
          value={`${consistency}%`}
          icon={Sparkles}
          progress={consistency}
          note={consistency >= 70 ? "High tracking rhythm" : consistency >= 30 ? "Moderate regular tracking" : "Regular check-ins recommended"}
          tone="from-teal-400 to-mint"
        />
        <MetricCard
          label="Cycle Rhythm"
          value={analytics?.cycle_insights?.regularity || (cycles.length > 0 ? "Tracking" : "Untracked")}
          icon={CalendarDays}
          note={
            analytics?.cycle_insights?.average_cycle_length ? `Avg cycle: ${analytics.cycle_insights.average_cycle_length} days` : "Log periods to track rhythm"
          }
          tone="from-rose-400 to-secondary"
        />
      </section>

      {/* Main row: mood check-in and charts | tabbed insights */}
      <section className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] xl:items-start">
        <MoodPanel moods={moods} windowMoods={windowMoods} onSaved={load} />
        <InsightTabs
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
      </section>

      {/* Safety strip */}
      <section
        aria-labelledby="safety-strip-title"
        className="flex flex-col gap-4 rounded-[28px] border border-rose-100 bg-rose-50/50 p-5 dark:border-rose-900/30 dark:bg-rose-950/20 md:flex-row md:items-center"
      >
        <div className="flex flex-1 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-rose-600 dark:bg-rose-900/50">
            <LifeBuoy className="h-5 w-5" />
          </div>
          <div>
            <h2 id="safety-strip-title" className="text-sm font-black text-rose-700 dark:text-rose-300">
              {t.dashboard.emergencyTitle}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">{t.dashboard.emergencyDesc}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="tel:112"
            className="inline-flex h-10 items-center gap-1.5 rounded-2xl border border-rose-200 bg-surface px-4 text-xs font-black text-rose-600 transition hover:bg-rose-100 dark:border-rose-900/50 dark:text-rose-300"
          >
            <PhoneCall className="h-4 w-4" /> {t.topbar.sosLabel}
          </a>
          <Button variant="danger" size="sm" className="h-10" onClick={() => navigate("/emergency")}>
            {t.dashboard.openEmergencyBtn}
          </Button>
        </div>
      </section>

      <NextSteps recommendations={recommendations} />

      <CareSuite />

      <SymptomLogDialog open={showSymptomModal} onOpenChange={setShowSymptomModal} latest={current.symptoms} onSaved={load} />
    </div>
  );
}

function riskProgress(value: string | null) {
  return value?.toLowerCase() === "high" ? 90 : value?.toLowerCase() === "moderate" ? 55 : value ? 20 : 0;
}
