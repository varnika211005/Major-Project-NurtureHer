import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { Brain, Moon } from "lucide-react";
import { useMemo } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Mood } from "@/lib/api";
import { formatDate, formatTime } from "@/lib/locale";
import { useChartMotion } from "@/lib/useChartMotion";
import { Badge } from "@/components/ui/badge";
import { MOOD_SCORES } from "./dashboard-data";

/**
 * Mood trends for the dashboard's Mind tab: the emotional energy flow chart for the selected
 * window and the mood distribution ("Emotional Balance"). Check-ins are made in DailyCheckinCard.
 */
export function MoodTrends({ moods, windowMoods }: { moods: Mood[]; windowMoods: Mood[] }) {
  useTr();
  const chartMotion = useChartMotion();
  const moodChartData = useMemo(
    () =>
      [...windowMoods]
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
        .map((m, idx) => {
          const d = new Date(m.created_at);
          const valid = !Number.isNaN(d.getTime());
          const meta = MOOD_SCORES[m.mood.toLowerCase()] || { score: 3, label: m.mood, color: "#EC4899", emoji: "🌸" };
          return {
            date: valid ? formatDate(d, { month: "short", day: "numeric" }) : tr("Log {0}", idx + 1),
            time: valid ? formatTime(d, { hour: "2-digit", minute: "2-digit" }) : "",
            moodLabel: meta.label,
            emoji: meta.emoji,
            score: meta.score,
            note: m.note || null,
          };
        }),
    [windowMoods],
  );

  const moodBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    moods.forEach((m) => {
      const k = m.mood.toLowerCase();
      counts[k] = (counts[k] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([key, value]) => {
        const meta = MOOD_SCORES[key] || { score: 3, label: key, color: "#EC4899", emoji: "🌸" };
        return { key, value, name: meta.label, color: meta.color, emoji: meta.emoji };
      })
      .sort((a, b) => b.value - a.value);
  }, [moods]);
  const predominantMood = moodBreakdown[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Mood flow curve */}
      <section id="wellness-trends" aria-labelledby="mood-flow-title" className="scroll-mt-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 id="mood-flow-title" className="text-sm font-black text-ink">{tr("Emotional Energy Flow Curve")}</h3>
            <p className="text-xs text-muted">{tr("Higher scores represent joyful/peaceful moods; dips highlight rest needs")}</p>
          </div>
          <Badge variant="outline" className="shrink-0 border-pink-200 text-pink-600 dark:border-pink-800 dark:text-pink-300">
            {windowMoods.length} {tr(windowMoods.length === 1 ? "entry" : "entries")}
          </Badge>
        </div>
        {moodChartData.length > 0 ? (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={moodChartData}>
                <defs>
                  <linearGradient id="moodFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#EC4899" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#8B5CF6" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "#9CA3AF", fontSize: 11, fontWeight: 600 }} />
                <YAxis
                  domain={[0, 6]}
                  ticks={[1, 2, 3, 4, 5]}
                  tickFormatter={(v) => (v === 5 ? tr("Happy") : v === 3 ? tr("Tired") : v === 1 ? tr("Low") : "")}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: "#9CA3AF", fontSize: 10, fontWeight: 600 }}
                  width={42}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || !payload.length) return null;
                    const d = payload[0].payload;
                    return (
                      <div className="rounded-2xl border border-lavender-200 bg-white/95 p-3 shadow-glow backdrop-blur-md dark:border-white/10 dark:bg-card">
                        <p className="text-[11px] font-bold text-muted">
                          {d.date} {d.time ? `• ${d.time}` : ""}
                        </p>
                        <p className="mt-1 flex items-center gap-1.5 text-xs font-black text-ink dark:text-white">
                          <span>{d.emoji}</span>
                          <span>{tr(d.moodLabel)}</span>
                        </p>
                        {d.note && <p className="mt-1 max-w-[200px] text-[11px] italic text-muted">"{d.note}"</p>}
                      </div>
                    );
                  }}
                />
                <Area
                  {...chartMotion}
                  type="monotone"
                  dataKey="score"
                  stroke="#EC4899"
                  strokeWidth={3}
                  fill="url(#moodFill)"
                  dot={{ fill: "#EC4899", r: 4, strokeWidth: 2, stroke: "#fff" }}
                  activeDot={{ r: 6, fill: "#8B5CF6" }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="flex h-40 flex-col items-center justify-center text-center">
            <Moon className="mb-2 h-8 w-8 text-muted/50" />
            <p className="text-xs font-bold text-muted">{tr("No mood records in this window")}</p>
          </div>
        )}
      </section>

      {/* Emotional balance */}
      <section aria-labelledby="mood-balance-title" className="border-t border-lavender-100 pt-5 dark:border-white/10">
        <div className="flex items-center gap-2">
          <Brain className="h-4 w-4 text-purple-600 dark:text-purple-300" />
          <h3 id="mood-balance-title" className="text-sm font-black text-ink">{tr("Emotional Balance")}</h3>
        </div>
        <p className="mt-1 text-xs text-muted">{tr("Proportion of recorded emotional states")}</p>
        {moodBreakdown.length > 0 ? (
          <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:items-start">
            {predominantMood ? (
              <div className="rounded-2xl bg-gradient-to-r from-pink-500/10 to-purple-500/10 p-3.5 text-xs text-ink">
                <span className="font-bold">{tr("Most frequent state:")}{" "}</span>
                <span className="font-black text-primary">
                  {tr(predominantMood.name)} ({predominantMood.value} {tr(predominantMood.value === 1 ? "log" : "logs")})
                </span>
              </div>
            ) : null}
            <div className="space-y-2">
              {moodBreakdown.map((item) => (
                <div key={item.key} className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="flex items-center gap-1.5 text-muted">
                      <span>{item.emoji}</span>
                      <span>{tr(item.name)}</span>
                    </span>
                    <span className="font-bold text-ink">{Math.round((item.value / moods.length) * 100)}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-lavender-100 dark:bg-white/10">
                    <div className="h-full rounded-full transition-all" style={{ width: `${(item.value / moods.length) * 100}%`, backgroundColor: item.color }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-4 text-center text-xs text-muted">{tr("No mood logs recorded yet.")}</p>
        )}
      </section>
    </div>
  );
}
