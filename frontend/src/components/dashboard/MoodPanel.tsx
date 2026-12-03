import { Brain, Moon } from "lucide-react";
import { useMemo, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type Mood } from "@/lib/api";
import { formatDate, formatTime } from "@/lib/locale";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import { cn } from "@/lib/utils";
import { MOOD_KEYS, MOOD_SCORES, type MoodKey } from "./dashboard-data";

/**
 * Left column of the dashboard: a quick mood check-in, the emotional energy flow chart for the
 * selected window, and the mood distribution ("Emotional Balance").
 */
export function MoodPanel({ moods, windowMoods, onSaved }: { moods: Mood[]; windowMoods: Mood[]; onSaved: () => Promise<void> | void }) {
  const { t } = useLanguage();
  const [mood, setMood] = useState<MoodKey | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    if (!mood) return;
    setSaving(true);
    setStatus(null);
    try {
      await api.createMood(mood, note.trim() || null);
      setMood(null);
      setNote("");
      setStatus({ ok: true, text: t.common.saved });
      await onSaved();
    } catch (reason) {
      setStatus({ ok: false, text: reason instanceof Error ? reason.message : "Failed to save mood" });
    } finally {
      setSaving(false);
    }
  }

  const moodChartData = useMemo(
    () =>
      [...windowMoods]
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
        .map((m, idx) => {
          const d = new Date(m.created_at);
          const valid = !Number.isNaN(d.getTime());
          const meta = MOOD_SCORES[m.mood.toLowerCase()] || { score: 3, label: m.mood, color: "#EC4899", emoji: "🌸" };
          return {
            date: valid ? formatDate(d, { month: "short", day: "numeric" }) : `Log ${idx + 1}`,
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
    <Card className="space-y-6 p-6">
      {/* Mood check-in */}
      <section id="mood-checkin" aria-labelledby="mood-checkin-title" className="scroll-mt-6">
        <h2 id="mood-checkin-title" className="text-lg font-black text-ink">
          {t.journal.moodPrompt}
        </h2>
        <p className="text-xs text-muted">{t.journal.moodSubtitle}</p>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-labelledby="mood-checkin-title">
          {MOOD_KEYS.map((key) => {
            const selected = mood === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setMood(selected ? null : key);
                  setStatus(null);
                }}
                className={cn(
                  "flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  selected
                    ? "border-primary bg-primary text-onbrand shadow-soft"
                    : "border-lavender-300 bg-surface text-ink hover:border-primary/50 hover:bg-lavender-50 dark:border-white/25 dark:bg-white/10 dark:hover:bg-white/15",
                )}
              >
                <span aria-hidden="true">{MOOD_SCORES[key].emoji}</span>
                {t.journal.moods[key]}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="mood-checkin-note">
            {t.journal.notePlaceholder}
          </label>
          <input
            id="mood-checkin-note"
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t.journal.notePlaceholder}
            className="h-11 flex-1 rounded-2xl border border-lavender-200 bg-surface px-4 text-sm text-ink placeholder:text-muted/70 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 dark:border-white/15"
          />
          <Button className="h-11 rounded-2xl" disabled={!mood || saving} onClick={() => void save()}>
            {saving ? t.common.saving : t.common.save}
          </Button>
        </div>
        {status ? (
          <p role="status" className={cn("mt-2 text-xs font-bold", status.ok ? "text-success" : "text-danger")}>
            {status.text}
          </p>
        ) : null}
      </section>

      {/* Mood flow curve */}
      <section id="wellness-trends" aria-labelledby="mood-flow-title" className="scroll-mt-6 border-t border-lavender-100 pt-5 dark:border-white/10">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 id="mood-flow-title" className="text-sm font-black text-ink">
              Emotional Energy Flow Curve
            </h3>
            <p className="text-xs text-muted">Higher scores represent joyful/peaceful moods; dips highlight rest needs</p>
          </div>
          <Badge variant="outline" className="shrink-0 border-pink-200 text-pink-600 dark:border-pink-800 dark:text-pink-300">
            {windowMoods.length} {windowMoods.length === 1 ? "entry" : "entries"}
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
                  tickFormatter={(v) => (v === 5 ? "Happy" : v === 3 ? "Tired" : v === 1 ? "Low" : "")}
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
                          <span>{d.moodLabel}</span>
                        </p>
                        {d.note && <p className="mt-1 max-w-[200px] text-[11px] italic text-muted">"{d.note}"</p>}
                      </div>
                    );
                  }}
                />
                <Area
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
            <p className="text-xs font-bold text-muted">No mood records in this window</p>
          </div>
        )}
      </section>

      {/* Emotional balance */}
      <section aria-labelledby="mood-balance-title" className="border-t border-lavender-100 pt-5 dark:border-white/10">
        <div className="flex items-center gap-2">
          <Brain className="h-4 w-4 text-purple-600 dark:text-purple-300" />
          <h3 id="mood-balance-title" className="text-sm font-black text-ink">
            Emotional Balance
          </h3>
        </div>
        <p className="mt-1 text-xs text-muted">Proportion of recorded emotional states</p>
        {moodBreakdown.length > 0 ? (
          <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:items-start">
            {predominantMood ? (
              <div className="rounded-2xl bg-gradient-to-r from-pink-500/10 to-purple-500/10 p-3.5 text-xs text-ink">
                <span className="font-bold">Most frequent state: </span>
                <span className="font-black text-primary">
                  {predominantMood.name} ({predominantMood.value} {predominantMood.value === 1 ? "log" : "logs"})
                </span>
              </div>
            ) : null}
            <div className="space-y-2">
              {moodBreakdown.map((item) => (
                <div key={item.key} className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="flex items-center gap-1.5 text-muted">
                      <span>{item.emoji}</span>
                      <span>{item.name}</span>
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
          <p className="mt-4 text-center text-xs text-muted">No mood logs recorded yet.</p>
        )}
      </section>
    </Card>
  );
}
