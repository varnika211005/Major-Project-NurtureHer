import { useEffect, useRef, useState } from "react";
import { HeartHandshake, Lightbulb, Mic, PhoneCall, Square, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { setMotherNoteSlot } from "@/components/alerts/mother-note-slot";
import { MarkdownMessage } from "@/components/chat/MarkdownMessage";
import { MOOD_FACE } from "@/components/dashboard/dashboard-data";
import { MoodField } from "@/components/dashboard/MoodField";
import { WORD_STYLE, WORD_TO_MOOD, rhythmSegments, wordAt, type FieldPoint, type FieldWord } from "@/components/dashboard/mood-field";
import { fill } from "@/components/messages/messaging-utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import { tr } from "@/i18n/tr";
import { api, type CheckinToday, type Mood } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { startAudioRecorder, type AudioRecorderHandle } from "@/lib/voiceUtils";
import { CHECKIN_ANCHOR, CHECKIN_CHANGED_EVENT, FACES, moodWeek } from "./checkin-utils";

/**
 * Today's check-in: her mood on the map, one gentle question and an optional note, saved together. The mood
 * goes to her mood log; the answer and the note go to the daily check-in, where the server runs the note
 * through the same safety gate as the chat. The note is therefore never saved without an answer. Everything
 * is optional, and if the question cannot load the mood map still works.
 */
export function DailyCheckinCard({ moods, consistency, onSaved }: { moods: Mood[]; consistency: number; onSaved?: () => Promise<void> | void }) {
  const { t, language } = useLanguage();
  const c = t.checkin;
  const f = t.today;
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [today, setToday] = useState<CheckinToday | null>(null);
  const [editing, setEditing] = useState(false);
  const [point, setPoint] = useState<FieldPoint | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [voice, setVoice] = useState<File | null>(null);
  const [recorder, setRecorder] = useState<AudioRecorderHandle | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const recorderRef = useRef<AudioRecorderHandle | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const loaded = today !== null;

  useEffect(() => {
    let active = true;
    api
      .checkinToday()
      .then((data) => active && setToday(data))
      .catch(() => undefined);
    return () => {
      active = false;
      recorderRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (loaded && hash === `#${CHECKIN_ANCHOR}`) cardRef.current?.scrollIntoView?.({ block: "start" });
  }, [loaded, hash]);

  // The emergency text sits at the top of the card; bring it into view when it appears.
  const emergency = today?.emergency_message ?? null;
  const seenEmergency = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    if (emergency && seenEmergency.current === null) cardRef.current?.scrollIntoView?.({ block: "start" });
    seenEmergency.current = emergency;
  }, [loaded, emergency]);

  const word = point ? wordAt(point) : null;
  const wordLabel: Record<FieldWord, string> = {
    heavy: f.wordHeavy,
    restless: f.wordRestless,
    frustrated: f.wordFrustrated,
    okay: f.wordOkay,
    calm: f.wordCalm,
    bright: f.wordBright,
  };
  const reading: Record<FieldWord, string> = {
    heavy: f.readingHeavy,
    restless: f.readingRestless,
    frustrated: f.readingFrustrated,
    okay: f.readingOkay,
    calm: f.readingCalm,
    bright: f.readingBright,
  };
  const moodName = (mood: string) => t.journal.moods[mood.toLowerCase() as Mood["mood"]] ?? mood;

  const open = today !== null && (editing || today.status === "pending");
  const noteNeedsAnswer = open && score === null && Boolean(voice || note.trim());
  const canSave = !busy && recorder === null && !noteNeedsAnswer && (word !== null || (open && score !== null));

  function finish(next: CheckinToday) {
    setToday(next);
    setEditing(false);
    setScore(null);
    setNote("");
    setVoice(null);
    window.dispatchEvent(new Event(CHECKIN_CHANGED_EVENT));
  }

  function showError(reason: unknown) {
    setError(reason instanceof Error && reason.message ? `${c.saveFailed} ${tr(reason.message)}` : c.saveFailed);
  }

  /** Saves or skips today's question. */
  async function runQuestion(action: () => Promise<CheckinToday>): Promise<boolean> {
    try {
      finish(await action());
      return true;
    } catch (reason) {
      showError(reason);
      // A new day may have started while the page was open: load the current question.
      const fresh = await api.checkinToday().catch(() => null);
      if (fresh && fresh.date !== today?.date) {
        setScore(null);
        setToday(fresh);
      }
      return false;
    }
  }

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError("");
    setSaved(false);
    let ok = true;
    if (open && today && score !== null) {
      const answer = { topic: today.topic, score, language };
      ok = await runQuestion(() => (voice ? api.checkinVoice(voice, answer) : api.saveCheckin({ ...answer, note: note.trim() || null })));
    }
    if (word) {
      try {
        await api.createMood(WORD_TO_MOOD[word], null);
        setPoint(null);
        await onSaved?.();
      } catch (reason) {
        ok = false;
        showError(reason);
      }
    }
    setSaved(ok);
    setBusy(false);
  }

  async function skip() {
    if (!today) return;
    setBusy(true);
    setError("");
    await runQuestion(() => api.skipCheckin(today.topic));
    setBusy(false);
  }

  function edit() {
    setScore(today?.score ?? null);
    setNote(today?.note ?? "");
    setSaved(false);
    setEditing(true);
  }

  function cancelEdit() {
    setScore(null);
    setNote("");
    setVoice(null);
    setEditing(false);
  }

  async function toggleRecording() {
    if (recorder) {
      recorder.stop();
      recorderRef.current = null;
      setRecorder(null);
      return;
    }
    setError("");
    const handle = await startAudioRecorder(
      async (file) => setVoice(file),
      () => setError(c.voiceFailed),
    );
    if (!handle) setError(c.voiceFailed);
    recorderRef.current = handle;
    setRecorder(handle);
  }

  const last = moods[0];
  const filled = rhythmSegments(consistency);
  const thanks = !today || today.score === null ? "" : today.score <= 2 ? c.thanksLow : today.score === 3 ? c.thanksMid : c.thanksHigh;

  return (
    <div ref={cardRef} id={CHECKIN_ANCHOR} className="h-full min-w-0 scroll-mt-28">
      <Card role="region" aria-labelledby="checkin-title" className="flex h-full flex-col gap-4 p-5 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-[1_1_14rem]">
            <h2 id="checkin-title" className="flex items-center gap-2 text-xl font-black tracking-tight text-ink md:text-2xl">
              <HeartHandshake className="h-5 w-5 shrink-0 text-primary" /> {c.title}
            </h2>
            <p className="mt-1 text-xs text-muted">{tr("Your mood, one small question and a note if you like. It is not a test.")}</p>
          </div>
          <div className="flex items-center gap-3 rounded-2xl bg-lavender-50 px-3.5 py-2.5 dark:bg-white/5" role="img" aria-label={`${f.rhythm}: ${consistency}%`}>
            <div className="leading-tight">
              <p className="text-[11px] font-bold text-muted">{f.rhythm}</p>
              <p className="text-xl font-black text-ink">{consistency}%</p>
            </div>
            <div className="flex gap-[3px]" aria-hidden="true">
              {Array.from({ length: 7 }, (_, i) => (
                <span key={i} className={cn("h-6 w-2 rounded-full", i < filled ? "bg-primary" : "bg-lavender-200 dark:bg-white/15")} />
              ))}
            </div>
          </div>
        </div>

        {emergency && (
          <div className="space-y-3">
            {/* The "care team notified" note goes here, so it never covers the emergency text or her answer. */}
            <div ref={setMotherNoteSlot} />
            <div role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-ink dark:border-rose-900/50 dark:bg-rose-950/30">
              <MarkdownMessage content={emergency} />
              <a
                href="tel:112"
                className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-rose-600 px-4 text-sm font-black text-white hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
              >
                <PhoneCall className="h-4 w-4" /> {c.callEmergency}
              </a>
            </div>
          </div>
        )}

        {/* 1. Mood */}
        <div>
          <h3 className="text-lg font-black text-ink">
            {word ? (
              <>
                {f.todayFeels} <em className={cn("not-italic", WORD_STYLE[word].text)}>{wordLabel[word]}</em>
              </>
            ) : (
              f.question
            )}
          </h3>
          <p className="mt-0.5 text-sm text-muted">
            {word
              ? reading[word]
              : last
                ? `${f.hint} ${f.lastCheckIn.replace("{date}", formatDate(last.created_at, { day: "numeric", month: "short" })).replace("{mood}", moodName(last.mood))}`
                : f.hint}
          </p>
        </div>
        <MoodField
          moods={moods}
          point={point}
          wordLabel={wordLabel}
          onPlace={(next) => {
            setPoint(next);
            setSaved(false);
          }}
        />

        {/* 2. Today's question, then the note */}
        {today && (
          <div className="border-t border-lavender-200/70 pt-4 dark:border-white/10">
            {open ? (
              <>
                <fieldset disabled={busy}>
                  <legend className="text-lg font-black text-ink">{c.questions[today.topic]}</legend>
                  <div className="mt-3 grid grid-cols-5 gap-1.5 sm:gap-2">
                    {FACES.map((face, i) => (
                      <label
                        key={face}
                        className={cn(
                          "flex min-h-[72px] min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border px-0.5 py-2 text-center transition duration-200 focus-within:ring-2 focus-within:ring-primary/50 motion-safe:hover:-translate-y-0.5",
                          score === i + 1 ? "border-primary bg-primary/10" : "border-lavender-200 bg-surface hover:border-primary/40 dark:border-white/10",
                        )}
                      >
                        <input
                          type="radio"
                          name="checkin-score"
                          className="sr-only"
                          checked={score === i + 1}
                          onChange={() => {
                            setScore(i + 1);
                            setSaved(false);
                          }}
                        />
                        <span aria-hidden="true" className="text-2xl leading-none">
                          {face}
                        </span>
                        <span className="w-full text-[11px] font-bold leading-tight text-ink [overflow-wrap:anywhere]">{c.scale[i]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                {voice ? (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-lavender-200 px-4 py-3 text-sm font-bold text-ink dark:border-white/10">
                    <span className="flex items-center gap-2">
                      <Mic className="h-4 w-4 text-primary" /> {c.voiceReady}
                    </span>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => setVoice(null)} aria-label={c.removeVoice} title={c.removeVoice}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="mt-3 flex items-end gap-2">
                    <textarea
                      aria-label={c.noteLabel}
                      placeholder={c.notePlaceholder}
                      value={note}
                      maxLength={1000}
                      rows={2}
                      disabled={busy || recorder !== null}
                      onChange={(e) => {
                        setNote(e.target.value);
                        setSaved(false);
                      }}
                      className="min-h-[60px] w-full min-w-0 rounded-2xl border border-lavender-200 bg-surface px-4 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60 dark:border-white/10"
                    />
                    <Button
                      variant="secondary"
                      className="h-12 w-12 shrink-0 rounded-2xl px-0"
                      disabled={busy}
                      aria-pressed={recorder !== null}
                      aria-label={recorder ? c.stop : c.record}
                      title={recorder ? c.stop : c.record}
                      onClick={() => void toggleRecording()}
                    >
                      {recorder ? <Square className="h-4 w-4 text-danger motion-safe:animate-pulse" /> : <Mic className="h-4 w-4" />}
                    </Button>
                  </div>
                )}
                {noteNeedsAnswer && <p className="mt-2 text-xs font-semibold text-muted">{tr("To save your note, please also answer the question above.")}</p>}
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-xs font-bold text-muted">{c.questions[today.topic]}</p>
                {today.score === null ? (
                  <p className="text-sm font-bold text-ink">{c.skippedText}</p>
                ) : (
                  <p className="text-sm font-bold text-ink">
                    {FACES[today.score - 1]} {emergency ? c.scale[today.score - 1] : thanks}
                  </p>
                )}
                {today.note && (
                  <p className="whitespace-pre-wrap break-words rounded-2xl bg-lavender-50/70 p-3 text-sm text-ink dark:bg-white/5">
                    <span className="block text-xs font-black text-muted">{c.noteLabel}</span>
                    {today.note}
                  </p>
                )}
                {today.tip && (
                  <div className="rounded-2xl bg-lavender-50/70 p-3 text-sm text-ink dark:bg-white/5">
                    <p className="flex items-center gap-1.5 text-xs font-black text-primary">
                      <Lightbulb className="h-3.5 w-3.5" /> {c.tipLabel}
                    </p>
                    <p className="mt-1 leading-6">{c.tips[today.tip.topic]}</p>
                    <p className="mt-1 text-[11px] text-muted">
                      {fill(c.tipSource, { source: `${today.tip.title}, ${today.tip.publisher}` })}
                      {today.tip.page ? `, ${fill(c.tipPage, { page: today.tip.page })}` : ""}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* One save for everything above */}
        <div className="flex flex-wrap items-center gap-2">
          <Button className="px-6" disabled={!canSave} onClick={() => void save()}>
            {busy ? c.saving : c.save}
          </Button>
          {today && !open && (
            <Button variant="secondary" disabled={busy} onClick={edit}>
              {today.score === null ? c.answerNow : c.edit}
            </Button>
          )}
          {open && editing && (
            <Button variant="secondary" disabled={busy} onClick={cancelEdit}>
              {t.common.cancel}
            </Button>
          )}
          {open && !editing && (
            <Button variant="secondary" disabled={busy} onClick={() => void skip()}>
              {c.skip}
            </Button>
          )}
          <p role="status" className={cn("min-w-0 flex-[1_1_10rem] text-xs font-semibold", saved ? "text-success" : "text-muted")}>
            {saved ? f.saved : word ? f.savesAs.replace("{mood}", moodName(WORD_TO_MOOD[word])) : ""}
          </p>
        </div>

        {error && (
          <p role="alert" className="text-xs font-bold text-danger">
            {error}
          </p>
        )}

        {today?.suggest_epds && !emergency && (
          <div role="note" className="rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 dark:border-white/10 dark:bg-white/5">
            <p className="text-sm font-black text-ink">{c.epdsTitle}</p>
            <p className="mt-1 text-xs leading-5 text-muted">{c.epdsBody}</p>
            <Button size="sm" className="mt-3" onClick={() => navigate("/ppd")}>
              {c.epdsButton}
            </Button>
          </div>
        )}

        {/* My week: the latest logged mood of each day, from the same mood log as the map. */}
        <div className="border-t border-lavender-200/70 pt-3 dark:border-white/10">
          <h3 className="text-xs font-black text-muted">{c.weekTitle}</h3>
          <ol className="mt-2 grid grid-cols-7 gap-1">
            {moodWeek(moods, today?.week ?? []).map((day) => {
              const answer = day.topic && day.score ? `${c.topics[day.topic]}: ${c.scale[day.score - 1]}` : "";
              const label = [day.mood ? moodName(day.mood) : "", answer].filter(Boolean).join(" · ") || c.weekEmpty;
              return (
                <li key={day.key} title={label} className="flex min-w-0 flex-col items-center gap-1 text-center">
                  <span className="text-[10px] font-bold text-muted">{formatDate(day.date, { weekday: "short" })}</span>
                  <span
                    aria-hidden="true"
                    className={cn("flex h-9 w-9 items-center justify-center rounded-full text-lg", day.mood ? "bg-primary/10" : "border border-dashed border-lavender-200 dark:border-white/20")}
                  >
                    {day.mood ? MOOD_FACE[day.mood] : ""}
                  </span>
                  <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", answer ? "bg-primary" : "bg-transparent")} />
                  <span className="sr-only">{label}</span>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-[11px] text-muted">
            {tr("Faces show your latest mood each day. A dot means you answered that day's question.")} {c.notDiagnosis}
          </p>
        </div>
      </Card>
    </div>
  );
}
