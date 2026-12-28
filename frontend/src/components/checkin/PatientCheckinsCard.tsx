import { useEffect, useMemo, useState } from "react";
import { CalendarHeart, Sparkles, TrendingDown } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import type { CheckinTopic } from "@/i18n/types";
import { api, type PatientCheckins } from "@/lib/api";
import { useChartMotion } from "@/lib/useChartMotion";
import { formatDate } from "@/lib/locale";
import { checkinDate } from "./checkin-utils";

const TOPICS: CheckinTopic[] = ["sleep", "energy", "mood", "support", "bonding", "appetite", "worry"];
// One hue, stronger for a higher score. The number is always printed, so colour is never the only cue.
const TINTS = ["bg-primary/5", "bg-primary/10", "bg-primary/20", "bg-primary/30", "bg-primary/40"];
const LINE = "rgb(var(--nh-primary, 154 85 96))";
const MUTED = "rgb(var(--nh-muted, 110 92 134))";

/** Daily check-ins in the doctor's Inspect view: 14-day scores, days missed and the low-trend flag. */
export function PatientCheckinsCard({ patientId }: { patientId: string }) {
  const chartMotion = useChartMotion();
  const { t } = useLanguage();
  const c = t.checkin;
  const [data, setData] = useState<PatientCheckins | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [summaryState, setSummaryState] = useState<"idle" | "loading" | "failed">("idle");

  useEffect(() => {
    let active = true;
    setData(null);
    setUnavailable(false);
    setSummary(null);
    setSummaryState("idle");
    api
      .patientCheckins(patientId)
      .then((value) => active && setData(value))
      .catch(() => active && setUnavailable(true));
    return () => {
      active = false;
    };
  }, [patientId]);

  const points = useMemo(
    () => (data?.days ?? []).map((d) => ({ ...d, label: formatDate(checkinDate(d.date), { day: "numeric", month: "short" }) })),
    [data],
  );

  async function summarise() {
    setSummaryState("loading");
    const result = await api.patientCheckinSummary(patientId).catch(() => null);
    setSummary(result?.summary ?? null);
    setSummaryState(result?.summary ? "idle" : "failed");
  }

  const notes = points.filter((d) => d.note);

  return (
    <Card role="region" aria-labelledby="patient-checkins-title" className="min-w-0 p-5 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="patient-checkins-title" className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-muted">
          <CalendarHeart className="h-4 w-4 text-primary" /> {c.doctorTitle}
        </h3>
        {data && data.answered > 0 && (
          <Badge className={data.low_trend ? "bg-warning/20 text-ink" : ""}>
            {data.low_trend ? (
              <>
                <TrendingDown className="mr-1 h-3.5 w-3.5" />
                {c.doctorLowTrend}: {data.low_trend === "low_streak" ? c.doctorStreak : c.doctorAverage}
              </>
            ) : (
              c.doctorNoTrend
            )}
          </Badge>
        )}
      </div>
      <p className="mt-1 text-xs text-muted">{c.doctorScale}</p>

      {unavailable ? (
        <p className="mt-3 text-xs text-muted">{c.doctorNotShared}</p>
      ) : !data ? (
        <p className="mt-3 text-xs text-muted">{t.common.loading}</p>
      ) : data.answered === 0 ? (
        <p className="mt-3 text-xs text-muted">{c.doctorNoData}</p>
      ) : (
        <>
          <dl className="mt-3 flex gap-6 text-xs text-muted">
            <div>
              <dt>{c.doctorAnswered}</dt>
              <dd className="text-lg font-black text-ink">{data.answered}</dd>
            </div>
            <div>
              <dt>{c.doctorMissed}</dt>
              <dd className="text-lg font-black text-ink">{data.days_missed}</dd>
            </div>
          </dl>

          <div className="mt-3 h-40 w-full" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke={MUTED} strokeOpacity={0.15} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={16} tick={{ fill: MUTED, fontSize: 11 }} />
                <YAxis domain={[1, 5]} ticks={[1, 3, 5]} tickLine={false} axisLine={false} width={24} tick={{ fill: MUTED, fontSize: 11 }} />
                <Tooltip
                  content={({ active, payload }) => {
                    const d = payload?.[0]?.payload as (typeof points)[number] | undefined;
                    if (!active || !d || d.score === null || !d.topic) return null;
                    return (
                      <div className="rounded-2xl border border-lavender-200 bg-surface p-3 text-xs shadow-glow">
                        <p className="text-muted">{d.label}</p>
                        <p className="font-black text-ink">
                          {c.topics[d.topic]}: {d.score}/5
                        </p>
                      </div>
                    );
                  }}
                />
                <Line type="linear" dataKey="score" stroke={LINE} strokeWidth={2} connectNulls={false} dot={{ r: 4, fill: LINE }} activeDot={{ r: 6 }} {...chartMotion} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0.5 text-center text-[11px]">
              <caption className="sr-only">{c.doctorScale}</caption>
              <thead>
                <tr className="text-muted">
                  <th scope="col" className="w-36 text-left font-bold">
                    {c.doctorTopic}
                  </th>
                  {points.map((d) => (
                    <th key={d.date} scope="col" className="font-semibold" aria-label={d.label}>
                      {checkinDate(d.date).getDate()}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {TOPICS.map((topic) => (
                  <tr key={topic}>
                    <th scope="row" className="pr-2 text-left font-bold text-ink">
                      {c.topics[topic]}
                    </th>
                    {points.map((d) => {
                      const score = d.topic === topic ? d.score : null;
                      return (
                        <td
                          key={d.date}
                          title={score ? `${d.label} · ${c.topics[topic]}: ${score}/5` : undefined}
                          className={`h-7 rounded font-black text-ink ${score ? TINTS[score - 1] : ""}`}
                        >
                          {score ?? ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 text-xs">
            {data.notes_shared ? (
              notes.length > 0 && (
                <>
                  <p className="font-black text-ink">{c.doctorNotes}</p>
                  <ul className="mt-1 space-y-1 text-muted">
                    {notes.map((d) => (
                      <li key={d.date}>
                        <span className="font-bold text-ink">{d.label}:</span> {d.note}
                      </li>
                    ))}
                  </ul>
                </>
              )
            ) : (
              <p className="text-muted">{c.doctorNotesHidden}</p>
            )}
          </div>

          <div className="mt-4 border-t border-lavender-200/70 pt-3 dark:border-white/10">
            <Button size="sm" variant="secondary" disabled={summaryState === "loading"} onClick={() => void summarise()}>
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              {summaryState === "loading" ? c.aiLoading : c.aiButton}
            </Button>
            {summary && (
              <div className="mt-3 rounded-2xl bg-lavender-50/70 p-3 text-sm text-ink dark:bg-white/5">
                <p className="text-[11px] font-black text-primary">{c.aiLabel}</p>
                <p className="mt-1 leading-6">{summary}</p>
              </div>
            )}
            {summaryState === "failed" && (
              <p role="status" className="mt-2 text-xs text-muted">
                {c.aiUnavailable}
              </p>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
