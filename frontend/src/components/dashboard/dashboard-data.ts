import { tr } from "@/i18n/tr";
import { Brain, Calendar, CalendarDays, Moon, ShieldAlert, Smile, Sparkles, Sun, Utensils, type LucideIcon } from "lucide-react";
import type { Cycle, Mood, PPDAssessment, Symptom } from "@/lib/api";
import { formatDate } from "@/lib/locale";

// Analytics aggregate shape from /wellness/analytics
export type AnalyticsData = {
  mood_trends?: Record<string, number>;
  symptom_trends?: { fatigue?: number; headache?: number; sleep_issue?: number; anxiety?: number; cramps?: number };
  cycle_insights?: {
    last_period_date?: string | null;
    next_period_prediction?: string | null;
    cycle_length?: number | null;
    cycle_entries?: number;
    average_cycle_length?: number | null;
    regularity_range_days?: number | null;
    regularity?: string | null;
  };
  pcos_history?: Record<string, number>;
  pcos_latest?: { risk_level?: string | null; probability?: number | null; recommendations?: string | null };
  ppd_history?: Record<string, number>;
  ppd_latest?: { risk_level?: string | null; epds_score?: number | null; sentiment?: string | null };
};

export type TimeFilter = "7d" | "30d" | "all";

export type MoodKey = Mood["mood"];
export const MOOD_KEYS: MoodKey[] = ["happy", "tired", "anxious", "sad", "angry"];

// Mood weight score for trend visualization
export const MOOD_SCORES: Record<string, { score: number; label: string; color: string; emoji: string }> = {
  happy: { score: 5, get label() { return tr("Happy & Joyful"); }, color: "#EC4899", emoji: "🌸" },
  calm: { score: 4, get label() { return tr("Calm & Peaceful"); }, color: "#8B5CF6", emoji: "🕊️" },
  tired: { score: 3, get label() { return tr("Tired & Rest Needed"); }, color: "#A855F7", emoji: "🌙" },
  anxious: { score: 2, get label() { return tr("Anxious & Uneasy"); }, color: "#F59E0B", emoji: "🌿" },
  sad: { score: 1, get label() { return tr("Low & Heavy"); }, color: "#3B82F6", emoji: "🌧️" },
  angry: { score: 1, get label() { return tr("Frustrated"); }, color: "#EF4444", emoji: "⚡" },
};

export function activeSymptomNames(symptom: Symptom | null | undefined): string[] {
  if (!symptom) return [];
  return [
    symptom.fatigue && tr("Fatigue"),
    symptom.headache && tr("Headache"),
    symptom.sleep_issue && tr("Sleep"),
    symptom.anxiety && tr("Anxiety"),
    symptom.cramps && tr("Cramps"),
  ].filter(Boolean) as string[];
}

/** Records within the selected window; falls back to the latest seven so charts are never blank. */
export function filterByWindow<T extends { created_at: string }>(items: T[], filter: TimeFilter): T[] {
  if (filter === "all") return items;
  const cutoff = Date.now() - (filter === "7d" ? 7 : 30) * 86_400_000;
  const inWindow = items.filter((item) => {
    const time = new Date(item.created_at).getTime();
    return Number.isNaN(time) ? true : time >= cutoff;
  });
  return inWindow.length > 0 ? inWindow : items.slice(-7);
}

/** Percentage of the last seven days with at least one mood or symptom record. */
export function trackingConsistency(moods: Mood[], symptoms: Symptom[]): number {
  if (moods.length === 0 && symptoms.length === 0) return 0;
  const logged = new Set<string>();
  [...moods, ...symptoms].forEach((item) => {
    const d = new Date(item.created_at);
    if (!Number.isNaN(d.getTime())) logged.add(d.toISOString().slice(0, 10));
  });
  let days = 0;
  for (let i = 0; i < 7; i++) {
    if (logged.has(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10))) days++;
  }
  return Math.min(100, Math.round((days / 7) * 100));
}

export type Recommendation = {
  id: string;
  title: string;
  explanation: string;
  actionText: string;
  /** A route, or "#id" to move to a section on the dashboard itself. */
  actionPath: string;
  icon: LucideIcon;
  badge: string;
  tone: string;
};

/** Gentle next steps generated only from the mother's own records. */
export function buildRecommendations({
  moods,
  symptoms,
  cycles,
  analytics,
  ppdHistory,
}: {
  moods: Mood[];
  symptoms: Symptom[];
  cycles: Cycle[];
  analytics: AnalyticsData | null;
  ppdHistory: PPDAssessment[];
}): Recommendation[] {
  const list: Recommendation[] = [];
  const todayStr = new Date().toISOString().slice(0, 10);
  const hasTodayMood = moods.some((m) => m.created_at.slice(0, 10) === todayStr);

  if (!hasTodayMood) {
    list.push({
      id: "daily-checkin",
      title: tr("Check in with yourself today"),
      explanation: tr("You haven't recorded how you're feeling today. A 30-second mood check-in keeps your wellness rhythm up to date."),
      actionText: tr("Record Today's Mood"),
      actionPath: "#mood-checkin",
      icon: Sun,
      badge: tr("Daily Habit"),
      tone: "from-pink-500 to-rose-400",
    });
  } else {
    list.push({
      id: "streak-congrats",
      title: tr("Wellness check logged today!"),
      explanation: tr("Great job staying mindful of your health journey. Continuous logs allow your wellness patterns to emerge naturally."),
      actionText: tr("View Your Trends"),
      actionPath: "#wellness-trends",
      icon: Sparkles,
      badge: tr("Streak Active"),
      tone: "from-emerald-500 to-teal-400",
    });
  }

  const recentNegativeMood = moods.slice(0, 3).some((m) => ["sad", "anxious", "angry", "tired"].includes(m.mood.toLowerCase()));
  if (recentNegativeMood) {
    list.push({
      id: "emotional-care",
      title: tr("Gentle emotional self-care"),
      explanation: tr("Your recent logs reflect feelings of fatigue or stress. Give yourself permission to pause, rest, and express your thoughts."),
      actionText: tr("Open Mood Journal"),
      actionPath: "/journal",
      icon: Moon,
      badge: tr("Self-Care"),
      tone: "from-purple-500 to-indigo-400",
    });
  } else if (moods.length > 0) {
    list.push({
      id: "journal-positivity",
      title: tr("Reflect in your journal"),
      explanation: tr("Documenting positive milestones, thoughts, and reflections builds maternal emotional resilience over time."),
      actionText: tr("Write a Journal Entry"),
      actionPath: "/journal",
      icon: Smile,
      badge: tr("Mindfulness"),
      tone: "from-primary to-accent",
    });
  }

  if (symptoms.slice(0, 3).some((s) => s.fatigue || s.cramps || s.headache)) {
    list.push({
      id: "nutrition-nourishment",
      title: tr("Nourish your body & stay hydrated"),
      explanation: tr("You have logged fatigue or physical tension. Traditional balanced meals and regular water intake provide gentle relief."),
      actionText: tr("Explore Nutrition Guide"),
      actionPath: "/nutrition",
      icon: Utensils,
      badge: tr("Body Care"),
      tone: "from-amber-500 to-orange-400",
    });
  }

  if (cycles.length > 0 && analytics?.cycle_insights?.next_period_prediction) {
    const predDate = new Date(analytics.cycle_insights.next_period_prediction);
    const formattedDate = !Number.isNaN(predDate.getTime())
      ? formatDate(predDate, { month: "short", day: "numeric" })
      : analytics.cycle_insights.next_period_prediction;
    list.push({
      id: "cycle-tracking",
      title: tr("Estimated period: {0}", formattedDate),
      explanation: tr("Your estimated cycle window is approaching. Log cycle milestones when they occur to refine the estimate."),
      actionText: tr("Open Cycle Tracker"),
      actionPath: "/cycle",
      icon: CalendarDays,
      badge: tr("Reproductive Health"),
      tone: "from-rose-500 to-pink-400",
    });
  } else if (cycles.length === 0) {
    list.push({
      id: "start-cycle",
      title: tr("Track your menstrual cycle"),
      explanation: tr("Recording your last period date unlocks estimated fertility windows and reproductive pattern insights."),
      actionText: tr("Log First Cycle"),
      actionPath: "/cycle",
      icon: Calendar,
      badge: tr("Cycle Tracking"),
      tone: "from-primary to-secondary",
    });
  }

  const latestPpd = ppdHistory[0] || (analytics?.ppd_latest?.epds_score !== undefined ? analytics.ppd_latest : null);
  if (latestPpd && latestPpd.epds_score != null && latestPpd.epds_score >= 10) {
    list.push({
      id: "ppd-followup",
      title: tr("Discuss observations with your doctor"),
      explanation:
        tr("Your recent screening indicated elevated emotional stress. We encourage discussing these observations with your doctor or healthcare worker."),
      actionText: tr("View Clinical Reports"),
      actionPath: "/reports",
      icon: ShieldAlert,
      badge: tr("Clinical Check"),
      tone: "from-rose-600 to-red-500",
    });
  } else if (ppdHistory.length === 0) {
    list.push({
      id: "take-screening",
      title: tr("Take a 3-minute PPD screening"),
      explanation: tr("The Edinburgh Postnatal Depression Scale (EPDS) offers gentle self-reflection on your postpartum feelings."),
      actionText: tr("Start Screening"),
      actionPath: "/ppd",
      icon: Brain,
      badge: tr("Self-Reflection"),
      tone: "from-purple-500 to-pink-500",
    });
  }

  return list;
}
