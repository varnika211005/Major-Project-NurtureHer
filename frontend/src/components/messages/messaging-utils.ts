import { useCallback, useEffect, useRef, useState } from "react";
import { api, Conversation, UserRole } from "@/lib/api";
import { TranslationSchema } from "@/i18n/types";

const LIST_POLL_MS = 20_000;
export const THREAD_POLL_MS = 8_000;

/** Run `fn` now and then every `ms` while the tab is visible. */
export function usePolling(fn: () => void, ms: number, enabled = true) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (!enabled) return undefined;
    saved.current();
    const id = window.setInterval(() => {
      if (document.visibilityState !== "hidden") saved.current();
    }, ms);
    return () => window.clearInterval(id);
  }, [ms, enabled]);
}

export function useConversations(enabled = true) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api.conversations();
      setConversations(data.conversations);
      setTotalUnread(data.total_unread);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoaded(true);
    }
  }, []);

  usePolling(() => void refresh(), LIST_POLL_MS, enabled);
  return { conversations, totalUnread, loaded, error, refresh };
}

export function fill(template: string, values: Record<string, string | number>) {
  return Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), template);
}

/** The other person in a private chat, as the viewer would name them. */
function privatePartner(conv: Conversation, viewerRole: UserRole, t: TranslationSchema): string {
  if (viewerRole === "mother") {
    if (conv.kind === "mother_doctor") return fill(t.messages.doctorName, { name: conv.doctor_name ?? "" });
    return conv.caregiver_name ?? "";
  }
  return conv.mother_name ?? "";
}

export function conversationTitle(conv: Conversation, viewerRole: UserRole, t: TranslationSchema): string {
  return conv.kind === "care_team" ? t.messages.careTeam : privatePartner(conv, viewerRole, t);
}

export function conversationScope(conv: Conversation, viewerRole: UserRole, t: TranslationSchema): string {
  return conv.kind === "care_team"
    ? t.messages.careTeamLabel
    : fill(t.messages.privateWith, { name: privatePartner(conv, viewerRole, t) });
}

export function roleLabel(role: UserRole | null, t: TranslationSchema): string {
  if (role === "doctor") return t.messages.roleDoctor;
  if (role === "caregiver") return t.messages.roleCaregiver;
  if (role === "mother") return t.messages.roleMother;
  return "";
}
