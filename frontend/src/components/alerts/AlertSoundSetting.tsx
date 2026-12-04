import { useEffect, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { SectionHeader } from "@/components/common/Premium";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import { api } from "@/lib/api";
import { SOUND_PREF_EVENT, unlockChime } from "./chime";

/** Settings card: turn the care-team alert chime on or off (saved per user on the server, default on). */
export function AlertSoundSetting() {
  const { t } = useLanguage();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api
      .careAlertPreferences()
      .then((p) => setEnabled(p.sound_enabled))
      .catch(() => setEnabled(true));
  }, []);

  async function toggle() {
    if (enabled === null) return;
    const next = !enabled;
    unlockChime();
    setEnabled(next);
    setError(false);
    try {
      const saved = await api.setCareAlertSound(next);
      setEnabled(saved.sound_enabled);
      window.dispatchEvent(new CustomEvent(SOUND_PREF_EVENT, { detail: saved.sound_enabled }));
    } catch {
      setEnabled(!next);
      setError(true);
    }
  }

  return (
    <Card className="p-6">
      <SectionHeader title={t.careAlerts.soundTitle} subtitle={t.careAlerts.soundDesc} />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={enabled === true}
          aria-label={t.careAlerts.soundTitle}
          disabled={enabled === null}
          onClick={() => void toggle()}
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50 ${
            enabled ? "bg-primary" : "bg-lavender-200"
          }`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-surface shadow transition ${enabled ? "translate-x-6" : "translate-x-1"}`} />
        </button>
        <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
          {enabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          {enabled ? t.careAlerts.soundOn : t.careAlerts.soundOff}
        </span>
        {error && <span className="text-xs text-danger">{t.careAlerts.saveFailed}</span>}
      </div>
    </Card>
  );
}
