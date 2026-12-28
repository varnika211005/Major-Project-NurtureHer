import { Button } from "@/components/ui/button";
import { useLanguage } from "@/context/useLanguage";
import type { CheckinTrendNotice } from "@/lib/api";
import { formatDateTime } from "@/lib/locale";
import { cn } from "@/lib/utils";

type Props = {
  checkinPending: boolean;
  notices: CheckinTrendNotice[];
  onCheckin: () => void;
  onNotice: (notice: CheckinTrendNotice) => void;
};

/** The quiet part of the notification centre. Shows no scores and none of her words. */
export function QuietNoticeList({ checkinPending, notices, onCheckin, onNotice }: Props) {
  const { t } = useLanguage();
  const c = t.checkin;
  return (
    <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">
      {checkinPending && (
        <li className="rounded-2xl border border-lavender-200/70 p-3">
          <p className="text-xs font-black text-ink">{c.title}</p>
          <p className="text-[11px] text-muted">{c.bellPrompt}</p>
          <Button size="sm" variant="secondary" className="mt-2" onClick={onCheckin}>
            {c.answerNow}
          </Button>
        </li>
      )}
      {notices.map((n) => (
        <li key={n.id} className={cn("rounded-2xl border border-lavender-200/70 p-3", n.opened_at && "opacity-75")}>
          <p className="text-[10px] font-bold text-muted">{c.trendQuiet}</p>
          <p className="text-xs font-black text-ink">
            {c.trendTitle} · {n.mother_name}
          </p>
          <p className="text-[11px] text-muted">
            {n.reason === "low_streak" ? c.trendStreak : c.trendAverage} · {formatDateTime(n.created_at)}
          </p>
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => onNotice(n)}>
            {t.careAlerts.openPatient}
          </Button>
        </li>
      ))}
    </ul>
  );
}
