import { useCallback, useEffect, useState } from "react";
import { usePolling } from "@/components/messages/messaging-utils";
import { api, type CheckinTrendNotice } from "@/lib/api";
import { CHECKIN_CHANGED_EVENT } from "./checkin-utils";

const QUIET_POLL_MS = 60_000;

/**
 * Low-priority items for the bell: the mother's "Today's check-in" reminder and the doctor's check-in
 * trend notices. Kept apart from care alerts on purpose: no pop-up, no alarm sound, no red badge.
 */
export function useQuietNotices(role: string | undefined) {
  const [checkinPending, setCheckinPending] = useState(false);
  const [notices, setNotices] = useState<CheckinTrendNotice[]>([]);
  const enabled = role === "mother" || role === "doctor";

  const refresh = useCallback(async () => {
    try {
      if (role === "mother") setCheckinPending((await api.checkinToday()).status === "pending");
      else if (role === "doctor") setNotices(await api.checkinNotices());
    } catch {
      /* quiet by design: the next poll retries */
    }
  }, [role]);

  usePolling(() => void refresh(), QUIET_POLL_MS, enabled);
  useEffect(() => {
    if (!enabled) return undefined;
    const onChange = () => void refresh();
    window.addEventListener(CHECKIN_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(CHECKIN_CHANGED_EVENT, onChange);
  }, [enabled, refresh]);

  const open = useCallback((id: string) => {
    setNotices((all) => all.map((n) => (n.id === id ? { ...n, opened_at: n.opened_at ?? new Date().toISOString() } : n)));
    void api.openCheckinNotice(id).catch(() => undefined);
  }, []);

  return { checkinPending, notices, open, hasUnread: checkinPending || notices.some((n) => !n.opened_at) };
}
