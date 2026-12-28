import { useEffect, useState } from "react";
import { HandHeart } from "lucide-react";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import type { CheckinTopic } from "@/i18n/types";
import { api } from "@/lib/api";

/**
 * "How to help her today" for a caregiver she shares Wellness with. The server returns only the day's
 * theme (never a score, her words, or whether she answered) and refuses when the scope is off.
 */
export function HelpTodayCard({ accessId }: { accessId: string }) {
  const { t } = useLanguage();
  const [topic, setTopic] = useState<CheckinTopic | null>(null);

  useEffect(() => {
    let active = true;
    setTopic(null);
    api
      .checkinCaregiverHelp(accessId)
      .then((data) => active && setTopic(data.topic))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [accessId]);

  if (!topic) return null;
  return (
    <Card role="region" aria-labelledby="help-today-title" className="p-5">
      <h3 id="help-today-title" className="flex items-center gap-2 text-sm font-black text-ink">
        <HandHeart className="h-4 w-4 text-primary" /> {t.checkin.helpTitle}
      </h3>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-6 text-ink">
        {t.checkin.help[topic].map((idea) => (
          <li key={idea}>{idea}</li>
        ))}
      </ul>
      <p className="mt-3 text-[11px] text-muted">{t.checkin.helpPrivate}</p>
    </Card>
  );
}
