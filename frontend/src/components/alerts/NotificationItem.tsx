import { useState } from "react";
import { Button } from "@/components/ui/button";
import { fill } from "@/components/messages/messaging-utils";
import { useLanguage } from "@/context/useLanguage";
import { CareAlert } from "@/lib/api";
import { formatDateTime } from "@/lib/locale";
import { alertLinkLabel, alertTypeLabel } from "./care-alert-utils";

type Props = {
  alert: CareAlert;
  onOpen: () => void;
  onFollow: () => void;
  onAcknowledge: () => void;
};

/** One alert in the notification center. Shows type, name and times only, never the message text. */
export function NotificationItem({ alert, onOpen, onFollow, onAcknowledge }: Props) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const isMother = alert.recipient_role === "mother";
  const motherTitle = alert.unassigned ? t.careAlerts.motherNoTeamTitle : t.careAlerts.motherNoteTitle;
  const motherBody = alert.unassigned ? t.careAlerts.motherNoTeamBody : t.careAlerts.motherNoteBody;

  function toggle() {
    if (!expanded) onOpen();
    setExpanded(!expanded);
  }

  return (
    <li className="rounded-2xl border border-lavender-200/70 p-3">
      {alert.recipient_role === "admin" && (
        <p className="text-[10px] font-black uppercase tracking-wider text-danger">{t.careAlerts.unassignedLabel}</p>
      )}
      <p className="text-xs font-black text-ink">
        {isMother ? motherTitle : `${alertTypeLabel(alert.alert_type, t)} · ${alert.mother_name}`}
      </p>
      <p className="text-[11px] text-muted">{fill(t.careAlerts.raisedAt, { time: formatDateTime(alert.last_triggered_at) })}</p>
      <p className="text-[11px] text-muted">
        {alert.opened_at ? fill(t.careAlerts.openedAt, { time: formatDateTime(alert.opened_at) }) : t.careAlerts.notOpened}
      </p>
      {expanded && (
        <div className="mt-2 rounded-xl bg-lavender-50/60 p-2 text-[11px] text-muted">
          {isMother && <p className="mb-2 leading-5 text-ink">{motherBody}</p>}
          <p className="font-bold text-ink">{t.careAlerts.eventsTitle}</p>
          <ul className="mt-1 space-y-0.5">
            {alert.events.map((event) => (
              <li key={event.id}>
                {event.source === "epds" ? t.careAlerts.eventEpds : t.careAlerts.eventChat} · {formatDateTime(event.created_at)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" aria-expanded={expanded} onClick={toggle}>
          {expanded ? t.careAlerts.hideDetails : t.careAlerts.viewDetails}
        </Button>
        {!isMother && (
          <Button size="sm" variant="secondary" onClick={onFollow}>
            {alertLinkLabel(alert, t)}
          </Button>
        )}
        {alert.acknowledged_at ? (
          <span className="self-center text-[11px] font-bold text-muted">{t.careAlerts.acknowledged}</span>
        ) : (
          <Button size="sm" onClick={onAcknowledge}>
            {t.careAlerts.acknowledge}
          </Button>
        )}
      </div>
    </li>
  );
}
