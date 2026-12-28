import { tr } from "@/i18n/tr";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Symptom } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/context/useLanguage";

const SYMPTOM_OPTIONS = [
  { key: "fatigue", get label() { return tr("Fatigue"); }, emoji: "😴", get description() { return tr("Feeling unusually tired or low on energy"); } },
  { key: "headache", get label() { return tr("Headache"); }, emoji: "🤕", get description() { return tr("Pain or pressure in head or temples"); } },
  { key: "sleep_issue", get label() { return tr("Sleep Issues"); }, emoji: "🌙", get description() { return tr("Difficulty falling asleep or staying asleep"); } },
  { key: "anxiety", get label() { return tr("Anxiety"); }, emoji: "😰", get description() { return tr("Feeling nervous, restless, or on edge"); } },
  { key: "cramps", get label() { return tr("Cramps"); }, emoji: "⚡", get description() { return tr("Abdominal or pelvic muscle cramping"); } },
] as const;

type SymptomKey = (typeof SYMPTOM_OPTIONS)[number]["key"];

function fromLatest(latest: Symptom | null): Record<SymptomKey, boolean> {
  return {
    fatigue: Boolean(latest?.fatigue),
    headache: Boolean(latest?.headache),
    sleep_issue: Boolean(latest?.sleep_issue),
    anxiety: Boolean(latest?.anxiety),
    cramps: Boolean(latest?.cramps),
  };
}

/** The "Log Today's Symptoms" modal, prefilled with the latest entry. */
export function SymptomLogDialog({
  open,
  onOpenChange,
  latest,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  latest: Symptom | null;
  onSaved: () => Promise<void> | void;
}) {
  const { t } = useLanguage();
  const [selectedSymptoms, setSelectedSymptoms] = useState<Record<SymptomKey, boolean>>(() => fromLatest(latest));
  const [savingSymptoms, setSavingSymptoms] = useState(false);
  const [symptomStatus, setSymptomStatus] = useState<"success" | "error" | null>(null);
  const [symptomError, setSymptomError] = useState("");

  useEffect(() => {
    if (open) {
      setSelectedSymptoms(fromLatest(latest));
      setSymptomStatus(null);
    }
  }, [open, latest]);

  async function handleSaveSymptoms() {
    setSavingSymptoms(true);
    setSymptomStatus(null);
    setSymptomError("");
    try {
      await api.createSymptoms({ ...selectedSymptoms });
      setSymptomStatus("success");
      await onSaved();
      setTimeout(() => {
        onOpenChange(false);
        setSymptomStatus(null);
      }, 900);
    } catch (reason) {
      setSymptomStatus("error");
      setSymptomError(reason instanceof Error ? tr(reason.message) : tr("Failed to save symptoms"));
    } finally {
      setSavingSymptoms(false);
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/30 backdrop-blur-sm transition-opacity" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[28px] border border-lavender-200 bg-surface/95 p-6 shadow-glow backdrop-blur-xl outline-none">
          <div className="flex items-start justify-between gap-4">
            <div>
              <DialogPrimitive.Title className="text-lg font-black text-ink">{tr("Log Today's Symptoms")}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 text-xs leading-5 text-muted">{tr("Select any symptoms you are experiencing today to keep your care team informed.")}</DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" className="h-9 w-9 shrink-0 px-0" aria-label={tr("Close dialog")}>
                <X className="h-4 w-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>

          <div className="mt-5 space-y-2">
            {SYMPTOM_OPTIONS.map((opt) => {
              const isSelected = Boolean(selectedSymptoms[opt.key]);
              return (
                <button
                  key={opt.key}
                  id={`symptom-toggle-${opt.key}`}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedSymptoms((prev) => ({ ...prev, [opt.key]: !prev[opt.key] }));
                    setSymptomStatus(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-2xl border p-3 text-left transition-all ${
                    isSelected ? "border-primary bg-primary/10 text-primary shadow-xs" : "border-lavender-100 bg-lavender-50/40 text-ink hover:bg-lavender-100/60"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-xl">{opt.emoji}</span>
                    <div>
                      <p className="text-xs font-black">{tr(opt.label)}</p>
                      <p className="text-[11px] text-muted">{tr(opt.description)}</p>
                    </div>
                  </div>
                  <div
                    className={`flex h-5 w-5 items-center justify-center rounded-lg border transition-all ${
                      isSelected ? "border-primary bg-primary text-onbrand" : "border-muted/30 bg-surface/80"
                    }`}
                  >
                    {isSelected ? <Check className="h-3 w-3" /> : null}
                  </div>
                </button>
              );
            })}
          </div>

          {symptomStatus === "error" ? <p className="mt-3 text-xs font-bold text-danger">{symptomError || tr("Failed to save symptoms.")}</p> : null}
          {symptomStatus === "success" ? (
            <p className="mt-3 text-xs font-bold text-emerald-700 dark:text-emerald-300">{tr("✅ Symptoms logged successfully!")}</p>
          ) : null}

          <div className="mt-6 flex items-center gap-3">
            <Button id="submit-symptoms-btn" className="flex-1" disabled={savingSymptoms} onClick={() => void handleSaveSymptoms()}>
              {savingSymptoms ? t.common.saving : tr("Save Symptoms")}
            </Button>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>{tr("Cancel")}</Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
