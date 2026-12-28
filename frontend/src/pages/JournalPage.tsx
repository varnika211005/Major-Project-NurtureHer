import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, ChevronDown, Languages, LockKeyhole, Mic, PhoneCall, Square } from "lucide-react";
import { EmergencySupport } from "@/components/alerts/EmergencySupport";
import { IconNote } from "@/components/common/InfoBlocks";
import { Page } from "@/components/common/Page";
import { EmptyState, LoadingSkeleton } from "@/components/common/States";
import { latestMoodByDay, localDayKey } from "@/components/checkin/checkin-utils";
import { MOOD_FACE, type MoodKey } from "@/components/dashboard/dashboard-data";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import { msg, tr } from "@/i18n/tr";
import { JOURNAL_PAGE, api, type Journal, type Mood } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { dictationSupported, startDictation, type DictationHandle } from "@/lib/voiceUtils";

const PROMPTS = [
  msg("What made you smile today?"),
  msg("What's been on your mind?"),
  msg("What felt hard today, and what helped a little?"),
  msg("Who or what made today easier?"),
  msg("What do you need more of this week?"),
  msg("What would you like to remember about today?"),
];

/** Entries are saved with this title; older ones may have "Mood: happy" or a title of their own. */
const ENTRY_TITLE = "Journal entry";
const OLD_MOOD_TITLE = /^Mood: (happy|sad|anxious|tired|angry)$/i;

const reasonText = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? tr(reason.message) : fallback);

/** The mother's private journal: one prompt, one text box (typed or spoken), and her past entries. */
export function JournalPage() {
  const { t, language, languages } = useLanguage();
  // Dictation follows the app language until she picks another one here; the app language never changes.
  const [pickedLanguage, setPickedLanguage] = useState<typeof language | null>(null);
  const speechLanguage = pickedLanguage ?? language;
  const [prompt, setPrompt] = useState(() => new Date().getDate() % PROMPTS.length);
  const [text, setText] = useState("");
  const [heard, setHeard] = useState("");
  const [dictation, setDictation] = useState<DictationHandle | null>(null);
  const [entries, setEntries] = useState<Journal[]>([]);
  const [moods, setMoods] = useState<Mood[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [hasOlder, setHasOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [emergency, setEmergency] = useState<string | null>(null);
  const emergencyRef = useRef<HTMLDivElement>(null);
  const dictationRef = useRef<DictationHandle | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      // The faces are an extra: her entries still show if the mood log cannot load.
      const [items, log] = await Promise.all([api.journals(), api.moods(100).catch(() => [] as Mood[])]);
      setEntries(items);
      setHasOlder(items.length === JOURNAL_PAGE);
      setMoods(log);
    } catch (reason) {
      setLoadError(reasonText(reason, tr("Unable to load saved journal entries")));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => dictationRef.current?.cancel();
  }, [load]);

  async function loadOlder() {
    setLoading(true);
    try {
      const items = await api.journals(entries.length);
      setEntries((current) => [...current, ...items.filter((item) => !current.some((entry) => entry.id === item.id))]);
      setHasOlder(items.length === JOURNAL_PAGE);
    } catch (reason) {
      setLoadError(reasonText(reason, tr("Unable to load saved journal entries")));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (emergency) emergencyRef.current?.scrollIntoView?.({ block: "center" });
  }, [emergency]);

  const byDay = latestMoodByDay(moods);
  const todayMood = byDay.get(localDayKey(new Date()));
  const moodName = (mood: MoodKey) => t.journal.moods[mood];

  function toggleDictation() {
    if (dictation) {
      dictation.stop();
      return;
    }
    setError("");
    setSaved(false);
    const handle = startDictation(speechLanguage, {
      onText: (words) => setText((current) => (current && !/\s$/.test(current) ? `${current} ${words}` : current + words)),
      onInterim: setHeard,
      onError: (code) =>
        setError(
          code === "language-not-supported"
            ? tr("This browser cannot listen in {0}. Choose another language, or type instead.", languages.find((item) => item.code === speechLanguage)?.nativeName ?? "")
            : tr("Could not hear you. Check that the microphone is allowed, or type instead."),
        ),
      onEnd: () => {
        dictationRef.current = null;
        setDictation(null);
        setHeard("");
        boxRef.current?.focus();
      },
    });
    dictationRef.current = handle;
    setDictation(handle);
  }

  async function save() {
    const content = text.trim();
    if (!content || saving || dictation) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const { emergency_message, ...item } = await api.createJournal(ENTRY_TITLE, content, language);
      setEmergency(emergency_message);
      setEntries((items) => [item, ...items.filter((entry) => entry.id !== item.id)]);
      setText("");
      setSaved(true);
    } catch (reason) {
      setError(reasonText(reason, tr("Journal save failed")));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Page title={t.journal.title} subtitle={t.journal.subtitle}>
      <div className="mx-auto max-w-3xl space-y-6">
        {emergency && (
          <div ref={emergencyRef}>
            <EmergencySupport message={emergency} />
          </div>
        )}
        <Card className="p-5 md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-muted">
            <span className="flex items-center gap-1.5">
              {formatDate(new Date(), { weekday: "long", day: "numeric", month: "long" })}
              {todayMood && (
                <span role="img" aria-label={tr("Today's mood: {0}", moodName(todayMood))} title={tr("Today's mood: {0}", moodName(todayMood))} className="text-lg leading-none">
                  {MOOD_FACE[todayMood]}
                </span>
              )}
            </span>
            <span className="flex items-center gap-1.5 text-primary">
              <LockKeyhole className="h-3.5 w-3.5" /> {tr("Only you can see this")}
            </span>
          </div>

          <h2 id="journal-prompt" aria-live="polite" className="mt-5 text-xl font-black leading-snug text-ink md:text-2xl">
            {tr(PROMPTS[prompt])}
          </h2>
          <button
            type="button"
            className="mt-1 min-h-[32px] rounded text-xs font-bold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            onClick={() => setPrompt((index) => (index + 1) % PROMPTS.length)}
          >
            {tr("Another prompt")}
          </button>

          <textarea
            ref={boxRef}
            id="journal-note-input"
            aria-label={tr("Your journal entry")}
            aria-describedby="journal-prompt"
            className="mt-3 min-h-[220px] w-full rounded-3xl border border-lavender-200 bg-surface p-5 text-base leading-7 text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/40 dark:border-white/10"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setSaved(false);
            }}
            placeholder={tr("Write or speak, in your own words. There is no right way to do this.")}
          />
          {dictation && (
            <p role="status" className="mt-2 text-sm text-muted">
              <span className="font-bold text-primary">{tr("Listening…")}</span> {heard}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {dictationSupported() && (
              <Button
                variant="secondary"
                className={cn("min-h-[52px] rounded-full border border-primary/40 px-6 text-primary", dictation && "border-danger/50 text-danger")}
                aria-pressed={dictation !== null}
                disabled={saving}
                onClick={toggleDictation}
              >
                {dictation ? <Square className="mr-2 h-5 w-5 motion-safe:animate-pulse" /> : <Mic className="mr-2 h-5 w-5" />}
                {dictation ? tr("Stop") : tr("Speak")}
              </Button>
            )}
            {dictationSupported() && (
              <label className="relative inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-lavender-200 bg-lavender-50 pl-3 pr-2 text-xs font-bold text-ink focus-within:ring-2 focus-within:ring-primary dark:border-white/10 dark:bg-white/5">
                <Languages aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                <span className="sr-only">{tr("Language you speak in")}</span>
                <select
                  className="cursor-pointer appearance-none bg-transparent pr-4 font-bold text-ink outline-none disabled:cursor-default"
                  value={speechLanguage}
                  disabled={dictation !== null}
                  onChange={(event) => setPickedLanguage(event.target.value as typeof language)}
                >
                  {languages.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.nativeName}
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 h-3 w-3 text-muted" />
              </label>
            )}
            <Button id="save-journal-btn" className="min-h-[52px] rounded-full px-8" disabled={!text.trim() || saving || dictation !== null} onClick={() => void save()}>
              {saving ? t.common.saving : tr("Save entry")}
            </Button>
            {saved && (
              <p role="status" className="text-sm font-bold text-success">
                {tr("Your entry is saved.")}
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm font-bold text-danger">
              {error}
            </p>
          )}
          <p className="mt-3 text-xs leading-5 text-muted">
            {dictationSupported()
              ? tr("Your browser's speech service turns your voice into text. You can edit it before saving.")
              : tr("Speaking is not available in this browser, but you can type.")}
          </p>

          <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-lavender-200/70 pt-4 text-xs leading-5 text-muted dark:border-white/10">
            <span className="min-w-0 flex-[1_1_16rem]">
              {tr("Only you can read your journal. If something you write suggests you may be in danger, your care team is alerted (they won't see what you wrote).")}
            </span>
            <a href="tel:112" className="inline-flex min-h-[44px] items-center gap-1.5 font-black text-danger hover:underline">
              <PhoneCall className="h-4 w-4" /> {t.checkin.callEmergency}
            </a>
          </p>
        </Card>

        <section aria-labelledby="journal-timeline">
          <h2 id="journal-timeline" className="text-lg font-black text-ink">
            {tr("Your past entries")}
          </h2>
          <div className="mt-3">
            {loading && !entries.length ? (
              <LoadingSkeleton />
            ) : loadError ? (
              <div className="space-y-4">
                <IconNote icon={Activity} title={tr("Could not load journal history")} text={loadError} />
                <Button variant="secondary" onClick={() => void load()}>
                  {t.common.tryAgain}
                </Button>
              </div>
            ) : entries.length ? (
              <ol className="space-y-3">
                {entries.map((entry) => {
                  const oldMood = OLD_MOOD_TITLE.exec(entry.title)?.[1].toLowerCase() as MoodKey | undefined;
                  const mood = byDay.get(localDayKey(new Date(entry.created_at))) ?? oldMood;
                  const ownTitle = oldMood || entry.title === ENTRY_TITLE ? "" : entry.title;
                  const open = expanded === entry.id;
                  return (
                    <li key={entry.id} className="card-motion rounded-3xl border border-lavender-200 bg-surface shadow-card dark:border-white/10">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setExpanded(open ? null : entry.id)}
                        className="flex w-full min-w-0 items-start gap-3 rounded-3xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:p-5"
                      >
                        {mood && (
                          <span role="img" aria-label={moodName(mood)} className="text-2xl leading-none">
                            {MOOD_FACE[mood]}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-bold text-muted">
                            {formatDate(entry.created_at, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
                          </span>
                          {ownTitle && <span className="mt-1 block break-words text-sm font-black text-ink">{ownTitle}</span>}
                          <span className={cn("mt-1 block text-sm leading-6 text-ink", open ? "whitespace-pre-wrap break-words" : "truncate")}>
                            {open ? entry.content : entry.content.trim().split("\n")[0]}
                          </span>
                        </span>
                        <ChevronDown aria-hidden="true" className={cn("mt-1 h-4 w-4 shrink-0 text-muted transition-transform duration-200", open && "rotate-180")} />
                      </button>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <EmptyState title={t.journal.noEntries} text={t.journal.noEntriesDesc} />
            )}
            {hasOlder && !loadError && (
              <Button variant="secondary" className="mt-4" disabled={loading} onClick={() => void loadOlder()}>
                {tr("Show older entries")}
              </Button>
            )}
          </div>
        </section>
      </div>
    </Page>
  );
}
