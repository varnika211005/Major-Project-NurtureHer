import { useEffect, useState } from "react";
import { ArrowLeft, MessageCircle, X } from "lucide-react";
import { useAuth } from "@/context/useAuth";
import { useLanguage } from "@/context/useLanguage";
import { ConversationButton, MessageThread, UnreadBadge } from "@/components/messages/messaging";
import { useConversations } from "@/components/messages/messaging-utils";

/** Bottom-right chat icon for mothers and caregivers: lists their care-team and private conversations. */
export function FloatingMessenger() {
  const { user } = useAuth();
  const role = user?.role;
  const enabled = role === "mother" || role === "caregiver";
  if (!enabled || !role) return null;
  return <FloatingMessengerInner role={role} />;
}

function FloatingMessengerInner({ role }: { role: "mother" | "caregiver" }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { conversations, totalUnread, loaded, error, refresh } = useConversations();
  const selected = conversations.find((conv) => conv.id === selectedId) ?? null;
  const showMotherName = role === "caregiver" && new Set(conversations.map((c) => c.mother_id)).size > 1;

  // A conversation can disappear (consent revoked); fall back to the list.
  useEffect(() => {
    if (selectedId && loaded && !selected) setSelectedId(null);
  }, [selectedId, loaded, selected]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3 sm:bottom-6 sm:right-6">
      {open && (
        <section
          role="dialog"
          aria-label={t.messages.title}
          className="flex h-[min(34rem,calc(100vh-7rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border border-lavender-100 bg-surface shadow-card"
        >
          <header className="flex items-center gap-2 border-b border-lavender-100 px-4 py-3">
            {selected && (
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label={t.messages.back}
                className="rounded-xl p-1 text-muted hover:bg-lavender-50"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h2 className="flex-1 text-sm font-black text-ink">{t.messages.title}</h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t.messages.close}
              className="rounded-xl p-1 text-muted hover:bg-lavender-50"
            >
              <X className="h-4 w-4" />
            </button>
          </header>
          {selected ? (
            <MessageThread conversation={selected} viewerRole={role} onActivity={refresh} className="flex-1" />
          ) : (
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {error && conversations.length === 0 && <p className="text-xs text-danger">{t.messages.loadFailed}</p>}
              {loaded && !error && conversations.length === 0 && <p className="p-2 text-xs text-muted">{t.messages.empty}</p>}
              {conversations.map((conv) => (
                <ConversationButton
                  key={conv.id}
                  conv={conv}
                  viewerRole={role}
                  subtitle={showMotherName && conv.kind === "care_team" ? conv.mother_name ?? undefined : undefined}
                  onSelect={(c) => setSelectedId(c.id)}
                />
              ))}
            </div>
          )}
        </section>
      )}
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? t.messages.close : t.messages.open}
        aria-expanded={open}
        className="relative inline-flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-r from-primary to-accent text-onbrand shadow-glow transition hover:-translate-y-0.5"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
        <UnreadBadge count={totalUnread} className="absolute -right-1 -top-1" />
      </button>
    </div>
  );
}
