import { useEffect, useRef, useState } from "react";
import { HeartHandshake, Lightbulb, Mic, PhoneCall, Square, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { setMotherNoteSlot } from "@/components/alerts/mother-note-slot";
import { MarkdownMessage } from "@/components/chat/MarkdownMessage";
import { fill } from "@/components/messages/messaging-utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import { api, type CheckinToday } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { startAudioRecorder, type AudioRecorderHandle } from "@/lib/voiceUtils";
import { CHECKIN_ANCHOR, CHECKIN_CHANGED_EVENT, checkinDate, FACES } from "./checkin-utils";

/**
 * One gentle question a day at the top of the mother's dashboard. Optional, skippable and editable the
 * same day; if it cannot load, the dashboard simply shows without it. The server runs every written or
 * spoken answer through the same safety gate as the chat.
 */
export function DailyCheckinCard() {
  const { t, language } = useLanguage();
  const c = t.checkin;
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [today, setToday] = useState<CheckinToday | null>(null);
  const [editing, setEditing] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [voice, setVoice] = useState<File | null>(null);
  const [recorder, setRecorder] = useState<AudioRecorderHandle | null>(null);
  const [busy, setBusy] = useState(false);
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
    if (loaded && hash === `#${CHECKIN_ANCHOR}`) cardRef.current?.scrollIntoView?.({ block: "center" });
  }, [loaded, hash]);

  if (!today) return null;

  const open = editing || today.status === "pending";

  function finish(next: CheckinToday) {
    setToday(next);
    setEditing(false);
    setVoice(null);
    window.dispatchEvent(new Event(CHECKIN_CHANGED_EVENT));
  }

  async function run(action: () => Promise<CheckinToday>) {
    setBusy(true);
    setError("");
    try {
      finish(await action());
    } catch (err) {
      setError(err instanceof Error && err.message ? `${c.saveFailed} ${err.message}` : c.saveFailed);
      // A new day may have started while the page was open: load the current question.
      const fresh = await api.checkinToday().catch(() => null);
      if (fresh && fresh.date !== today?.date) {
        setScore(null);
        setToday(fresh);
      }
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (!today || score === null) return;
    const answer = { topic: today.topic, score, language };
    void run(() => (voice ? api.checkinVoice(voice, answer) : api.saveCheckin({ ...answer, note: note.trim() || null })));
  }

  function edit() {
    setScore(today?.score ?? null);
    setNote(today?.note ?? "");
    setEditing(true);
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

  const thanks = today.score === null ? "" : today.score <= 2 ? c.thanksLow : today.score === 3 ? c.thanksMid : c.thanksHigh;

  return (
    <div ref={cardRef} id={CHECKIN_ANCHOR} className="scroll-mt-28">
      <Card role="region" aria-labelledby="checkin-title" className="p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="checkin-title" className="flex items-center gap-2 text-base font-black text-ink">
            <HeartHandshake className="h-4 w-4 text-primary" /> {c.title}
          </h2>
          <p className="text-xs text-muted">{c.intro}</p>
        </div>

        {/* The "care team notified" note goes here, so it never covers the emergency text or her answer. */}
        {today.emergency_message && <div ref={setMotherNoteSlot} className="mt-3" />}
        {open ? (
          <div className="mt-3">
            <fieldset disabled={busy}>
              <legend className="text-lg font-black text-ink">{c.questions[today.topic]}</legend>
              <div className="mt-3 grid grid-cols-5 gap-2 sm:max-w-xl">
                {FACES.map((face, i) => (
                  <label
                    key={face}
                    className={cn(
                      "flex min-h-[72px] cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border px-1 py-2 text-center transition focus-within:ring-2 focus-within:ring-primary/50",
                      score === i + 1 ? "border-primary bg-primary/10" : "border-lavender-200 bg-surface hover:border-primary/40 dark:border-white/10",
                    )}
                  >
                    <input type="radio" name="checkin-score" className="sr-only" checked={score === i + 1} onChange={() => setScore(i + 1)} />
                    <span aria-hidden="true" className="text-2xl leading-none">
                      {face}
                    </span>
                    <span className="text-[11px] font-bold leading-tight text-ink">{c.scale[i]}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {score !== null && (
              <div className="mt-3 sm:max-w-xl">
                {voice ? (
                  <div className="flex items-center justify-between gap-2 rounded-2xl border border-lavender-200 px-4 py-3 text-sm font-bold text-ink dark:border-white/10">
                    <span className="flex items-center gap-2">
                      <Mic className="h-4 w-4 text-primary" /> {c.voiceReady}
                    </span>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => setVoice(null)} aria-label={c.removeVoice} title={c.removeVoice}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-end gap-2">
                    <textarea
                      aria-label={c.noteLabel}
                      placeholder={c.notePlaceholder}
                      value={note}
                      maxLength={1000}
                      rows={2}
                      disabled={busy || recorder !== null}
                      onChange={(e) => setNote(e.target.value)}
                      className="min-h-[60px] w-full rounded-2xl border border-lavender-200 bg-surface px-4 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60 dark:border-white/10"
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
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={score === null || busy || recorder !== null} onClick={save}>
                {busy ? c.saving : c.save}
              </Button>
              {editing ? (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setEditing(false)}>
                  {t.common.cancel}
                </Button>
              ) : (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => api.skipCheckin(today.topic))}>
                  {c.skip}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {today.emergency_message ? (
              <div role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-ink dark:border-rose-900/50 dark:bg-rose-950/30">
                <MarkdownMessage content={today.emergency_message} />
                <a
                  href="tel:112"
                  className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-rose-600 px-4 text-sm font-black text-white hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2"
                >
                  <PhoneCall className="h-4 w-4" /> {c.callEmergency}
                </a>
              </div>
            ) : (
              <p role="status" className="text-sm font-bold text-ink">
                {today.score === null ? c.skippedText : `${FACES[today.score - 1]} ${thanks}`}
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
            <Button size="sm" variant="secondary" onClick={edit}>
              {today.score === null ? c.answerNow : c.edit}
            </Button>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-xs font-bold text-danger">
            {error}
          </p>
        )}

        {today.suggest_epds && !today.emergency_message && (
          <div role="note" className="mt-4 rounded-2xl border border-lavender-200 bg-lavender-50/70 p-4 dark:border-white/10 dark:bg-white/5">
            <p className="text-sm font-black text-ink">{c.epdsTitle}</p>
            <p className="mt-1 text-xs leading-5 text-muted">{c.epdsBody}</p>
            <Button size="sm" className="mt-3" onClick={() => navigate("/ppd")}>
              {c.epdsButton}
            </Button>
          </div>
        )}

        <div className="mt-4 border-t border-lavender-200/70 pt-3 dark:border-white/10">
          <h3 className="text-xs font-black text-muted">{c.weekTitle}</h3>
          <ol className="mt-2 grid max-w-xl grid-cols-7 gap-1.5">
            {today.week.map((day) => {
              const date = checkinDate(day.date);
              const label = day.score && day.topic ? `${c.topics[day.topic]}: ${c.scale[day.score - 1]}` : c.weekEmpty;
              return (
                <li key={day.date} title={label} className="flex flex-col items-center gap-1 text-center">
                  <span className="text-[10px] font-bold text-muted">{formatDate(date, { weekday: "short" })}</span>
                  <span
                    aria-hidden="true"
                    className={cn("flex h-9 w-9 items-center justify-center rounded-full text-lg", day.score ? "bg-primary/10" : "border border-dashed border-lavender-200 dark:border-white/20")}
                  >
                    {day.score ? FACES[day.score - 1] : ""}
                  </span>
                  <span className="sr-only">{label}</span>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-[11px] text-muted">{c.notDiagnosis}</p>
        </div>
      </Card>
    </div>
  );
}
