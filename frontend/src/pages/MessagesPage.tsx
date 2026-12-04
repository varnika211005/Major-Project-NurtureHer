import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import { Conversation } from "@/lib/api";
import { ConversationButton, MessageThread, UnreadBadge } from "@/components/messages/messaging";
import { useConversations } from "@/components/messages/messaging-utils";

/** Doctor Messages: per patient, the care-team group and the private chat with that mother. */
export function MessagesPage() {
  const { t } = useLanguage();
  const [params, setParams] = useSearchParams();
  const { conversations, loaded, error, refresh } = useConversations();
  const [selectedId, setSelectedId] = useState<string | null>(params.get("conversation"));

  const patients = useMemo(() => {
    const groups = new Map<string, { name: string; items: Conversation[] }>();
    for (const conv of conversations) {
      const group = groups.get(conv.mother_id) ?? { name: conv.mother_name ?? "", items: [] };
      group.items.push(conv);
      groups.set(conv.mother_id, group);
    }
    return [...groups.entries()].map(([id, group]) => ({ id, ...group }));
  }, [conversations]);

  // "Message" from the patient Inspect view links here with ?patient=<id>: open the private chat.
  const patientParam = params.get("patient");
  useEffect(() => {
    if (!patientParam || !loaded) return;
    const match =
      conversations.find((c) => c.mother_id === patientParam && c.kind === "mother_doctor") ??
      conversations.find((c) => c.mother_id === patientParam);
    if (match) setSelectedId(match.id);
    setParams({}, { replace: true });
  }, [patientParam, loaded, conversations, setParams]);

  const selected = conversations.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-black text-ink">{t.messages.title}</h1>
      <div className="grid gap-5 lg:grid-cols-[20rem_1fr]">
        <Card className="space-y-4 p-4">
          <h2 className="text-xs font-black uppercase tracking-wider text-muted">{t.messages.patients}</h2>
          {error && conversations.length === 0 && <p className="text-xs text-danger">{t.messages.loadFailed}</p>}
          {loaded && !error && conversations.length === 0 && <p className="text-xs text-muted">{t.messages.emptyDoctor}</p>}
          {patients.map((patient) => (
            <div key={patient.id} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-bold text-ink">{patient.name}</p>
                <UnreadBadge count={patient.items.reduce((sum, c) => sum + c.unread_count, 0)} />
              </div>
              {patient.items.map((conv) => (
                <ConversationButton
                  key={conv.id}
                  conv={conv}
                  viewerRole="doctor"
                  active={conv.id === selectedId}
                  onSelect={(c) => setSelectedId(c.id)}
                />
              ))}
            </div>
          ))}
        </Card>
        <Card className="flex h-[min(40rem,calc(100vh-12rem))] flex-col overflow-hidden p-0">
          {selected ? (
            <MessageThread conversation={selected} viewerRole="doctor" onActivity={refresh} className="flex-1" />
          ) : (
            <p className="m-auto p-6 text-sm text-muted">{t.messages.selectConversation}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
