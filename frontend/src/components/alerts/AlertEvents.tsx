import { useLanguage } from "@/context/useLanguage";
import { CareAlert } from "@/lib/api";
import { formatDateTime } from "@/lib/locale";

/** When each emergency in an alert happened, and where it came from. Never the message text. */
export function AlertEvents({ alert }: { alert: CareAlert }) {
  const { t } = useLanguage();
  return (
    <div className="mt-1">
      <p className="font-bold text-ink">{t.careAlerts.eventsTitle}</p>
      <ul className="mt-1 space-y-0.5">
        {alert.events.map((event) => (
          <li key={event.id}>
            {event.source === "epds" ? t.careAlerts.eventEpds : t.careAlerts.eventChat} · {formatDateTime(event.created_at)}
          </li>
        ))}
      </ul>
    </div>
  );
}
