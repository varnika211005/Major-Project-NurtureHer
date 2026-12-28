import { tr } from "@/i18n/tr";
import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, HeartHandshake, PhoneCall, ShieldAlert } from "lucide-react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { fill, usePolling } from "@/components/messages/messaging-utils";
import { CHECKIN_ANCHOR } from "@/components/checkin/checkin-utils";
import { QuietNoticeList } from "@/components/checkin/QuietNoticeList";
import { useQuietNotices } from "@/components/checkin/useQuietNotices";
import { useAuth } from "@/context/useAuth";
import { useLanguage } from "@/context/useLanguage";
import { api, CareAlert, CareAlertList } from "@/lib/api";
import { formatDateTime } from "@/lib/locale";
import { alertLink, alertLinkLabel, alertTypeLabel, CARE_ALERT_POLL_MS, CARE_ALERTS_CHANGED_EVENT, minutesSpan, triggerKey } from "./care-alert-utils";
import { SOUND_PREF_EVENT, startAlarm, stopAlarm, unlockChime, unlockChimeIfAllowed } from "./chime";
import { useMotherNoteSlot } from "./mother-note-slot";
import { NotificationItem } from "./NotificationItem";

/**
 * Notification center: live care-team alerts, pushed by the server (SSE) with polling as a fallback: a pop-up that stays
 * until acknowledged, a bell with the unread count and a New/Earlier list, and a repeating alarm for every
 * new trigger (never for the mother; respects the mute setting). Opening an alert is logged per person.
 * The mother gets a gentle note: her care team was notified, or "call 112" when nobody could be.
 * Quiet check-in items (useQuietNotices) are listed below the alerts and never pop up or make a sound.
 * Admins only ever receive unassigned alerts (the server decides).
 */
export function CareAlertCenter() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const role = user?.role;
  const enabled = role === "doctor" || role === "caregiver" || role === "mother" || role === "admin";
  const isResponder = enabled && role !== "mother";

  const [alerts, setAlerts] = useState<CareAlert[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [live, setLive] = useState(false);
  const noteSlot = useMotherNoteSlot();
  const quiet = useQuietNotices(role);
  const soundRef = useRef(true);
  const seenRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const unlock = () => unlockChime();
    unlockChimeIfAllowed();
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
      if (isResponder) {
        if (!data.sound_enabled || data.alerts.every((a) => a.acknowledged_at)) stopAlarm();
        else if (fresh.length > 0) startAlarm();
      }
      setAlerts(data.alerts);
      window.dispatchEvent(new Event(CARE_ALERTS_CHANGED_EVENT));
    },
    [isResponder],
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

  function markOpened(alert: CareAlert) {
    setAlerts((all) => all.map((a) => (a.id === alert.id ? { ...a, opened_at: a.opened_at ?? new Date().toISOString() } : a)));
    void api.openCareAlert(alert.id).catch(() => undefined);
  }

  function follow(alert: CareAlert) {
    markOpened(alert);
    setListOpen(false);
    navigate(alertLink(alert));
  }

  if (!enabled) return null;

  const unread = alerts.filter((a) => !a.acknowledged_at);
  const sections = [
    { label: t.careAlerts.sectionNew, items: unread },
    { label: t.careAlerts.sectionEarlier, items: alerts.filter((a) => a.acknowledged_at) },
  ].filter((s) => s.items.length > 0);
  // Oldest unacknowledged first, one pop-up at a time.
  const popup = unread.length > 0 ? unread[unread.length - 1] : null;

  return (
    <>
      <div className="relative">
        <Button
          variant="secondary"
          className="relative h-10 w-10 rounded-2xl px-0"
          onClick={() => setListOpen((v) => !v)}
          aria-label={`${t.careAlerts.bellLabel}${unread.length ? ` (${fill(t.careAlerts.unreadCount, { count: unread.length })})` : ""}${quiet.hasUnread ? ` · ${t.checkin.bellQuiet}` : ""}`}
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
          {unread.length === 0 && quiet.hasUnread && (
            <span data-testid="quiet-dot" className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary" />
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
              !quiet.checkinPending && quiet.notices.length === 0 && <p className="mt-2 text-xs text-muted">{t.careAlerts.empty}</p>
            ) : (
              <div className="mt-2 max-h-96 space-y-3 overflow-y-auto">
                {sections.map((section) => (
                  <section key={section.label} aria-label={section.label}>
                    <h3 className="text-[11px] font-black uppercase tracking-wider text-muted">{section.label}</h3>
                    <ul className="mt-1 space-y-2">
                      {section.items.map((a) => (
                        <NotificationItem
                          key={a.id}
                          alert={a}
                          onOpen={() => markOpened(a)}
                          onFollow={() => follow(a)}
                          onAcknowledge={() => void acknowledge(a)}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
            <QuietNoticeList
              checkinPending={quiet.checkinPending}
              notices={quiet.notices}
              onCheckin={() => {
                setListOpen(false);
                navigate(`/dashboard#${CHECKIN_ANCHOR}`);
              }}
              onNotice={(notice) => {
                quiet.open(notice.id);
                setListOpen(false);
                navigate(`/doctor?patient=${encodeURIComponent(notice.mother_id)}`);
              }}
            />
          </div>
        )}
      </div>

      {/* Pop-ups are portalled to <body>: the Topbar header uses backdrop-filter, which would otherwise
          become the containing block for these fixed elements and clip them to the header's box. */}
      {popup && isResponder && createPortal(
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
                <p className="text-xs font-black uppercase tracking-wider text-danger">{popup.unassigned ? t.careAlerts.unassignedLabel : t.careAlerts.popupHeading}</p>
                <h2 id="care-alert-title" className="text-xl font-black text-ink">
                  {alertTypeLabel(popup.alert_type, t)}
                </h2>
                <p className="mt-1 text-sm text-ink">{fill(popup.unassigned ? t.careAlerts.unassignedBody : t.careAlerts.popupBody, { name: popup.mother_name })}</p>
                {popup.events[0]?.source === "journal" && (
                  <p className="mt-1 text-sm font-bold text-ink">{tr("A journal entry raised a safety concern")}</p>
                )}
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
                  follow(popup);
                }}
              >
                {alertLinkLabel(popup, t)}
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
          className={`overflow-y-auto overscroll-contain border-lavender-200 bg-surface ${
            noteSlot
              ? "max-h-56 border-t px-4 py-3 sm:px-8"
              : "fixed left-1/2 top-20 z-50 max-h-[50dvh] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 rounded-3xl border p-5 shadow-glow"
          }`}
        >
          <div className="flex items-start gap-3">
            <HeartHandshake className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>
              <h2 className="text-sm font-black text-ink">{popup.unassigned ? t.careAlerts.motherNoTeamTitle : t.careAlerts.motherNoteTitle}</h2>
              <p className="mt-1 text-xs leading-5 text-muted">{popup.unassigned ? t.careAlerts.motherNoTeamBody : t.careAlerts.motherNoteBody}</p>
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
        noteSlot ?? document.body,
      )}
    </>
  );
}
