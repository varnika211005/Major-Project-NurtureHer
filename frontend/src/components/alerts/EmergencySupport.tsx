import { PhoneCall } from "lucide-react";
import { setMotherNoteSlot } from "@/components/alerts/mother-note-slot";
import { MarkdownMessage } from "@/components/chat/MarkdownMessage";
import { useLanguage } from "@/context/useLanguage";

/** The chat's approved crisis text (112 and helplines) for urgent check-ins and journal entries. */
export function EmergencySupport({ message }: { message: string }) {
  const { t } = useLanguage();
  return (
    <div className="space-y-3">
      {/* The "care team notified" note goes here, so it never covers the emergency text. */}
      <div ref={setMotherNoteSlot} />
      <div role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-ink dark:border-rose-900/50 dark:bg-rose-950/30">
        <MarkdownMessage content={message} />
        <a
          href="tel:112"
          className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-rose-600 px-4 text-sm font-black text-white hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
        >
          <PhoneCall className="h-4 w-4" /> {t.checkin.callEmergency}
        </a>
      </div>
    </div>
  );
}
