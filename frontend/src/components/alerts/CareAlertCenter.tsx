import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, HeartHandshake, PhoneCall, ShieldAlert } from "lucide-react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { fill, usePolling } from "@/components/messages/messaging-utils";
import { useAuth } from "@/context/useAuth";
import { useLanguage } from "@/context/useLanguage";
import { api, CareAlert, CareAlertList } from "@/lib/api";
import { formatDateTime } from "@/lib/locale";
import { alertLink, alertTypeLabel, CARE_ALERT_POLL_MS, minutesSpan, triggerKey } from "./care-alert-utils";
import { SOUND_PREF_EVENT, startAlarm, stopAlarm, unlockChime } from "./chime";

/**
 * Live care-team alerts, pushed by the server (SSE) with polling as a fallback: a pop-up that stays
 * until acknowledged, a bell with the unread count and an alert list, and a repeating alarm for every
 * new trigger (doctor/caregiver only, respects the mute setting).
 * The mother gets a gentle "your care team has been notified" note with the emergency guidance.
 */
export function CareAlertCenter() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const role = user?.role;
  const enabled = role === "doctor" || role === "caregiver" || role === "mother";
  const isCareTeam = role === "doctor" || role === "caregiver";

  const [alerts, setAlerts] = useState<CareAlert[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [live, setLive] = useState(false);
  const soundRef = useRef(true);
  const seenRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const unlock = () => unlockChime();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    const onPref = (e: Event) => {
      soundRef.current = Boolean((e as CustomEvent<boolean>).detail);
      if (!soundRef.current) stopAlarm();
    };
    window.addEventListener(SOUND_PREF_EVENT, onPref);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener(SOUND_PREF_EVENT, onPref);
      stopAlarm();
    };
  }, []);

  const apply = useCallback(
    (data: CareAlertList) => {
      soundRef.current = data.sound_enabled;
      // Every trigger is a new event: the server bumps trigger_count and re-arms the alert, so the key
      // includes it. Each new unacknowledged trigger (re)starts the alarm; nothing is suppressed.
      const seen = seenRef.current;
      const fresh = data.alerts.filter((a) => !a.acknowledged_at && !seen.has(triggerKey(a)));
      data.alerts.forEach((a) => seen.add(triggerKey(a)));
      if (isCareTeam) {
        if (!data.sound_enabled || data.alerts.every((a) => a.acknowledged_at)) stopAlarm();
        else if (fresh.length > 0) startAlarm();
      }
      setAlerts(data.alerts);
    },
    [isCareTeam],
  );

  const refresh = useCallback(async () => {
    try {
      apply(await api.careAlerts());
    } catch {
      /* keep the last known alerts; the next poll retries */
    }
  }, [apply]);

  // Real-time push (SSE); polling runs only while the stream is down.
  useEffect(() => {
    if (!enabled) return undefined;
    const abort = new AbortController();
    let attempt = 0;
    void (async () => {
      while (!abort.signal.aborted) {
        try {
          await api.careAlertStream((data) => {
            attempt = 0;
            setLive(true);
            apply(data);
          }, abort.signal);
        } catch {
          /* fall through to back-off and polling */
        }
        setLive(false);
        if (abort.signal.aborted) break;
        attempt += 1;
        await new Promise((r) => window.setTimeout(r, Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5))));
      }
    })();
    return () => abort.abort();
  }, [enabled, apply]);

  usePolling(() => void refresh(), CARE_ALERT_POLL_MS, enabled && !live);

  async function acknowledge(alert: CareAlert) {
    const now = new Date().toISOString();
    const next = alerts.map((a) => (a.id === alert.id ? { ...a, acknowledged_at: now } : a));
    setAlerts(next);
    if (next.every((a) => a.acknowledged_at)) stopAlarm();
    await api.acknowledgeCareAlert(alert.id).catch(() => undefined);
  }

  if (!enabled) return null;

  const unread = alerts.filter((a) => !a.acknowledged_at);
  // Oldest unacknowledged first, one pop-up at a time.
  const popup = unread.length > 0 ? unread[unread.length - 1] : null;

  return (
    <>
      <div className="relative">
        <Button
          variant="secondary"
          className="relative h-10 w-10 rounded-2xl px-0"
          onClick={() => setListOpen((v) => !v)}
          aria-label={`${t.careAlerts.bellLabel}${unread.length ? ` (${fill(t.careAlerts.unreadCount, { count: unread.length })})` : ""}`}
          title={t.careAlerts.bellLabel}
          aria-expanded={listOpen}
        >
          <BellRing className="h-4 w-4" />
          {unread.length > 0 && (
            <span
              data-testid="care-alert-unread"
              className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-black text-onbrand"
            >
              {unread.length}
            </span>
          )}
        </Button>
        {listOpen && (
          <div
            role="region"
            aria-label={t.careAlerts.title}
            className="absolute right-0 top-12 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-3xl border border-lavender-200 bg-surface p-4 shadow-glow"
          >
            <h2 className="text-sm font-black text-ink">{t.careAlerts.title}</h2>
            {alerts.length === 0 ? (
              <p className="mt-2 text-xs text-muted">{t.careAlerts.empty}</p>
            ) : (
              <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto">
                {alerts.map((a) => (
                  <li key={a.id} className="rounded-2xl border border-lavender-200/70 p-3">
                    <p className="text-xs font-black text-ink">
                      {a.recipient_role === "mother" ? t.careAlerts.motherNoteTitle : `${alertTypeLabel(a.alert_type, t)} · ${a.mother_name}`}
                    </p>
                    <p className="text-[11px] text-muted">{fill(t.careAlerts.raisedAt, { time: formatDateTime(a.last_triggered_at) })}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {a.recipient_role !== "mother" && (
                        <Button size="sm" variant="secondary" onClick={() => { setListOpen(false); navigate(alertLink(a)); }}>
                          {a.recipient_role === "doctor" ? t.careAlerts.openPatient : t.careAlerts.openStatus}
                        </Button>
                      )}
                      {a.acknowledged_at ? (
                        <span className="self-center text-[11px] font-bold text-muted">{t.careAlerts.acknowledged}</span>
                      ) : (
                        <Button size="sm" onClick={() => void acknowledge(a)}>
                          {t.careAlerts.acknowledge}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Pop-ups are portalled to <body>: the Topbar header uses backdrop-filter, which would otherwise
          become the containing block for these fixed elements and clip them to the header's box. */}
      {popup && isCareTeam && createPortal(
        <div
          data-testid="care-alert-overlay"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/25 p-4 backdrop-blur-sm sm:p-6"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="care-alert-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-[28px] border border-rose-200 bg-surface p-5 shadow-glow sm:max-h-[calc(100dvh-3rem)] sm:p-6 dark:border-rose-900/50"
          >
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-1 h-6 w-6 shrink-0 text-danger" />
              <div className="min-w-0">
                <p className="text-xs font-black uppercase tracking-wider text-danger">{t.careAlerts.popupHeading}</p>
                <h2 id="care-alert-title" className="text-xl font-black text-ink">
                  {alertTypeLabel(popup.alert_type, t)}
                </h2>
                <p className="mt-1 text-sm text-ink">{fill(t.careAlerts.popupBody, { name: popup.mother_name })}</p>
                <p className="mt-1 text-xs text-muted">{fill(t.careAlerts.raisedAt, { time: formatDateTime(popup.last_triggered_at) })}</p>
                {popup.trigger_count > 1 && (
                  <p className="text-xs font-bold text-danger">
                    {fill(t.careAlerts.repeated, { count: popup.trigger_count, minutes: minutesSpan(popup) })}
                  </p>
                )}
                <p className="mt-3 text-[11px] text-muted">{t.careAlerts.decisionSupport}</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  void acknowledge(popup);
                  navigate(alertLink(popup));
                }}
              >
                {popup.recipient_role === "doctor" ? t.careAlerts.openPatient : t.careAlerts.openStatus}
              </Button>
              <Button onClick={() => void acknowledge(popup)}>{t.careAlerts.acknowledge}</Button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {popup && role === "mother" && createPortal(
        <div
          role="status"
          className="fixed bottom-24 left-1/2 z-50 max-h-[calc(100dvh-8rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 overflow-y-auto overscroll-contain rounded-3xl border border-lavender-200 bg-surface p-5 shadow-glow"
        >
          <div className="flex items-start gap-3">
            <HeartHandshake className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>
              <h2 className="text-sm font-black text-ink">{t.careAlerts.motherNoteTitle}</h2>
              <p className="mt-1 text-xs leading-5 text-muted">{t.careAlerts.motherNoteBody}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="secondary" className="gap-1.5" onClick={() => navigate("/emergency")}>
              <PhoneCall className="h-3.5 w-3.5" />
              {t.careAlerts.openSos}
            </Button>
            <Button size="sm" onClick={() => void acknowledge(popup)}>
              {t.careAlerts.acknowledge}
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
