import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Lock, Send, Users } from "lucide-react";
import { api, Conversation, DirectMessage, UserRole } from "@/lib/api";
import { useLanguage } from "@/context/useLanguage";
import { formatDateTime } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { conversationScope, conversationTitle, fill, roleLabel, THREAD_POLL_MS, usePolling } from "@/components/messages/messaging-utils";

export function UnreadBadge({ count, className }: { count: number; className?: string }) {
  const { t } = useLanguage();
  if (count <= 0) return null;
  return (
    <span
      className={cn("inline-flex min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-black leading-5 text-onbrand", className)}
      aria-label={fill(t.messages.unread, { count })}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function ConversationButton({
  conv,
  viewerRole,
  active,
  subtitle,
  onSelect,
}: {
  conv: Conversation;
  viewerRole: UserRole;
  active?: boolean;
  subtitle?: string;
  onSelect: (conv: Conversation) => void;
}) {
  const { t } = useLanguage();
  const Icon = conv.kind === "care_team" ? Users : Lock;
  return (
    <button
      type="button"
      onClick={() => onSelect(conv)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition",
        active ? "border-primary/40 bg-primary/10" : "border-lavender-100 bg-surface hover:bg-lavender-50/60",
      )}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lavender-50 text-primary">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-ink">{conversationTitle(conv, viewerRole, t)}</span>
        <span className="block truncate text-xs text-muted">{subtitle ?? conv.last_message?.body ?? t.messages.noMessages}</span>
      </span>
      <UnreadBadge count={conv.unread_count} />
    </button>
  );
}

export function MessageThread({
  conversation,
  viewerRole,
  onActivity,
  className,
}: {
  conversation: Conversation;
  viewerRole: UserRole;
  onActivity?: () => void;
  className?: string;
}) {
  const { t } = useLanguage();
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastId = useRef<string | null>(null);
  const conversationId = conversation.id;

  const load = useCallback(async () => {
    try {
      const data = await api.conversationMessages(conversationId);
      setMessages(data.messages);
      setError(null);
      const newest = data.messages[data.messages.length - 1]?.id ?? null;
      if (newest !== lastId.current) {
        lastId.current = newest;
        onActivity?.();
      }
    } catch {
      setError(t.messages.loadFailed);
    }
  }, [conversationId, onActivity, t.messages.loadFailed]);

  useEffect(() => {
    setMessages([]);
    lastId.current = null;
  }, [conversationId]);

  usePolling(() => void load(), THREAD_POLL_MS);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const sent = await api.sendDirectMessage(conversationId, body);
      setMessages((current) => [...current, sent]);
      lastId.current = sent.id;
      setDraft("");
      setError(null);
      onActivity?.();
    } catch {
      setError(t.messages.sendFailed);
    } finally {
      setSending(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  const ScopeIcon = conversation.kind === "care_team" ? Users : Lock;

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex items-start gap-2 border-b border-lavender-100 px-4 py-3">
        <ScopeIcon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="min-w-0">
          <p className="truncate text-sm font-black text-ink">{conversationTitle(conversation, viewerRole, t)}</p>
          <p className="text-xs text-muted">{conversationScope(conversation, viewerRole, t)}</p>
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 && !error && <p className="py-6 text-center text-xs text-muted">{t.messages.noMessages}</p>}
        {messages.map((message) => (
          <div key={message.id} className={cn("flex", message.is_mine ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-2 text-sm",
                message.is_mine ? "bg-gradient-to-r from-primary to-accent text-onbrand" : "bg-lavender-50 text-ink",
              )}
            >
              <p className={cn("text-[10px] font-bold", message.is_mine ? "text-onbrand/80" : "text-muted")}>
                {message.is_mine
                  ? t.messages.you
                  : [message.sender_name, roleLabel(message.sender_role, t)].filter(Boolean).join(" · ")}
              </p>
              <p className="whitespace-pre-wrap break-words">{message.body}</p>
              <p className={cn("mt-0.5 text-[10px]", message.is_mine ? "text-onbrand/70" : "text-muted")}>
                {formatDateTime(message.created_at)}
              </p>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {error && (
        <p role="alert" className="px-4 pb-1 text-xs font-semibold text-danger">
          {error}
        </p>
      )}
      <form onSubmit={submit} className="flex items-end gap-2 border-t border-lavender-100 px-3 py-3">
        <label className="sr-only" htmlFor={`dm-input-${conversationId}`}>
          {t.messages.placeholder}
        </label>
        <textarea
          id={`dm-input-${conversationId}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          rows={1}
          maxLength={2000}
          placeholder={t.messages.placeholder}
          className="max-h-28 min-h-10 flex-1 resize-none rounded-2xl border border-lavender-100 bg-surface px-3 py-2 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          aria-label={t.messages.send}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-r from-primary to-accent text-onbrand shadow-glow transition disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
      <p className="px-4 pb-3 text-[10px] leading-snug text-muted">{t.messages.notAi}</p>
    </div>
  );
}
