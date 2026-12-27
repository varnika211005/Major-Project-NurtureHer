import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { fill } from "@/components/messages/messaging-utils";
import { useLanguage } from "@/context/useLanguage";
import { api, CareAlert } from "@/lib/api";
import { formatDateTime } from "@/lib/locale";
import { alertTypeLabel, CARE_ALERTS_CHANGED_EVENT } from "./care-alert-utils";

/** Admin portal: emergencies from mothers with no doctor or consented caregiver. Never shows message text. */
export function UnassignedEmergencies() {
  const { t } = useLanguage();
  const [alerts, setAlerts] = useState<CareAlert[]>([]);

  useEffect(() => {
    const load = () => void api.careAlerts().then((data) => setAlerts(data.alerts)).catch(() => undefined);
    load();
    window.addEventListener(CARE_ALERTS_CHANGED_EVENT, load);
    return () => window.removeEventListener(CARE_ALERTS_CHANGED_EVENT, load);
  }, []);

  if (alerts.length === 0) return null;
  return (
    <Card className="mb-6 border-rose-200 p-6 dark:border-rose-900/40" role="region" aria-label={t.careAlerts.unassignedLabel}>
      <h2 className="flex items-center gap-2 text-sm font-black text-ink">
        <ShieldAlert className="h-4 w-4 text-rose-600" /> {t.careAlerts.unassignedLabel} ({alerts.length})
      </h2>
      <ul className="mt-3 space-y-2">
        {alerts.map((a) => (
          <li key={a.id} className="rounded-2xl border border-lavender-200/70 p-3 text-xs text-muted">
            <p className="font-black text-ink">
              {alertTypeLabel(a.alert_type, t)} · {a.mother_name}
            </p>
            <p className="mt-1">{fill(t.careAlerts.unassignedBody, { name: a.mother_name })}</p>
            <p className="mt-1">
              {fill(t.careAlerts.raisedAt, { time: formatDateTime(a.last_triggered_at) })}
              {a.acknowledged_at ? ` · ${t.careAlerts.acknowledged}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
