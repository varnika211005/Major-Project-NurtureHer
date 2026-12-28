import { TranslationSchema } from "@/i18n/types";
import { CareAlert, CareAlertType } from "@/lib/api";

/** Fallback polling interval, used only while the live (SSE) stream is down. */
export const CARE_ALERT_POLL_MS = 17_000;

/** One key per trigger: a repeated trigger on the same case bumps trigger_count and must alert again. */
export function triggerKey(alert: CareAlert): string {
  return `${alert.id}:${alert.trigger_count}`;
}

/** Whole minutes (at least 1) from the case's first trigger to its latest one. */
export function minutesSpan(alert: CareAlert): number {
  const ms = new Date(alert.last_triggered_at).getTime() - new Date(alert.created_at).getTime();
  return Math.max(1, Math.ceil(ms / 60_000));
}

export function alertLinkLabel(alert: CareAlert, t: TranslationSchema): string {
  if (alert.recipient_role === "admin") return t.careAlerts.openUnassigned;
  return alert.recipient_role === "doctor" ? t.careAlerts.openPatient : t.careAlerts.openStatus;
}

export function alertTypeLabel(type: CareAlertType, t: TranslationSchema): string {
  if (type === "self_harm") return t.careAlerts.typeSelfHarm;
  if (type === "high_depression") return t.careAlerts.typeDepression;
  return t.careAlerts.typeUrgent;
}

/** Fired whenever the alert list changes, so dashboards can refresh their own queues. */
export const CARE_ALERTS_CHANGED_EVENT = "nurtureher:care-alerts-changed";

export function alertLink(alert: CareAlert): string {
  if (alert.recipient_role === "admin") return `/admin?alert=${encodeURIComponent(alert.id)}`;
  if (alert.recipient_role === "doctor") {
    // Chat, check-in and journal emergencies open an Escalation Queue case (EPDS ones do not), so only those highlight one.
    const source = alert.events[0]?.source;
    const chatCase = source === "chat" || source === "checkin" || source === "journal" ? "&case=latest" : "";
    return `/doctor?patient=${encodeURIComponent(alert.mother_id)}&alert=${encodeURIComponent(alert.id)}${chatCase}`;
  }
  return `/caregiver?tab=shared-status&mother=${encodeURIComponent(alert.mother_id)}`;
}
