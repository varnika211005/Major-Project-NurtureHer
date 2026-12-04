import { TranslationSchema } from "@/i18n/types";
import { CareAlert, CareAlertType } from "@/lib/api";

export const CARE_ALERT_POLL_MS = 17_000;

export function alertTypeLabel(type: CareAlertType, t: TranslationSchema): string {
  if (type === "self_harm") return t.careAlerts.typeSelfHarm;
  if (type === "high_depression") return t.careAlerts.typeDepression;
  return t.careAlerts.typeUrgent;
}

export function alertLink(alert: CareAlert): string {
  if (alert.recipient_role === "doctor") return `/doctor?patient=${encodeURIComponent(alert.mother_id)}`;
  return `/caregiver?tab=shared-status&mother=${encodeURIComponent(alert.mother_id)}`;
}
