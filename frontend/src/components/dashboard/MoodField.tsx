import { tr } from "@/i18n/tr";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { api, type Mood } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useLanguage } from "@/context/useLanguage";
import {
  FIELD_WORDS,
  MOOD_POSITION,
  WORD_POSITION,
  WORD_STYLE,
  WORD_TO_MOOD,
  clampPoint,
  rhythmSegments,
  wordAt,
  type FieldPoint,
  type FieldWord,
} from "./mood-field";

/**
 * "How does today feel?" — tap or drag on the field (or pick a chip) to place today's mood,
 * then save it through the existing mood API. The last three check-ins are drawn as dots.
 */
export function MoodField({ moods, consistency, onSaved }: { moods: Mood[]; consistency: number; onSaved: () => Promise<void> | void }) {
  const { t } = useLanguage();
  const f = t.today;
  const [point, setPoint] = useState<FieldPoint | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const dragging = useRef(false);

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
  const moodName = (mood: string) => t.journal.moods[mood as Mood["mood"]] ?? mood;

  const place = (next: FieldPoint) => {
    setPoint(clampPoint(next));
    setStatus(null);
  };
  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    place({ x: ((event.clientX - rect.left) / rect.width) * 100, y: ((event.clientY - rect.top) / rect.height) * 100 });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 15 : 5;
    const from = point ?? { x: 50, y: 50 };
    const move: Record<string, FieldPoint> = {
      ArrowLeft: { x: from.x - step, y: from.y },
      ArrowRight: { x: from.x + step, y: from.y },
      ArrowUp: { x: from.x, y: from.y - step },
      ArrowDown: { x: from.x, y: from.y + step },
    };
    if (!move[event.key]) return;
    event.preventDefault();
    place(move[event.key]);
  };

  async function save() {
    if (!word) return;
    setSaving(true);
    setStatus(null);
    try {
      await api.createMood(WORD_TO_MOOD[word], note.trim() || null);
      setPoint(null);
      setNote("");
      setStatus({ ok: true, text: f.saved });
      await onSaved();
    } catch (reason) {
      setStatus({ ok: false, text: reason instanceof Error ? tr(reason.message) : f.saveError });
    } finally {
      setSaving(false);
    }
  }

  // Last three check-ins, oldest first, nudged apart so repeats stay visible.
  const recent = moods
    .slice(0, 3)
    .reverse()
    .map((m, i) => {
      const base = MOOD_POSITION[m.mood.toLowerCase() as Mood["mood"]] ?? MOOD_POSITION.tired;
      return { id: m.id, x: base.x + (i - 1) * 4, y: base.y + (i - 1) * 3, label: `${formatDate(m.created_at, { day: "numeric", month: "short" })} · ${moodName(m.mood)}` };
    });
  const last = moods[0];
  const filled = rhythmSegments(consistency);

  return (
    <Card id="mood-checkin" className="flex h-full scroll-mt-6 flex-col gap-4 p-5 md:p-6" aria-labelledby="mood-checkin-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_18rem]">
          <h2 id="mood-checkin-title" className="text-2xl font-black tracking-tight text-ink md:text-3xl">
            {word ? (
              <>
                {f.todayFeels} <em className={cn("not-italic", WORD_STYLE[word].text)}>{wordLabel[word]}</em>
              </>
            ) : (
              f.question
            )}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {word
              ? reading[word]
              : last
                ? `${f.hint} ${f.lastCheckIn.replace("{date}", formatDate(last.created_at, { day: "numeric", month: "short" })).replace("{mood}", moodName(last.mood))}`
                : f.hint}
          </p>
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

      {/* The field */}
      <div
        role="group"
        tabIndex={0}
        aria-label={f.fieldLabel}
        aria-describedby="mood-field-reading"
        data-testid="mood-field"
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          fromPointer(event);
        }}
        onPointerMove={(event) => {
          if (dragging.current) fromPointer(event);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
        onKeyDown={onKeyDown}
        className="relative min-h-[300px] flex-1 cursor-crosshair touch-none select-none overflow-hidden rounded-3xl border border-lavender-200 bg-lavender-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:border-white/10 dark:bg-white/5 md:min-h-[330px]"
      >
        {/* Soft corner washes */}
        <span aria-hidden="true" className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-teal-300/25 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-pink-300/30 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-16 -left-16 h-56 w-56 rounded-full bg-sky-300/30 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-16 h-56 w-56 rounded-full bg-amber-300/25 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-lavender-200 dark:bg-white/10" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-lavender-200 dark:bg-white/10" />

        {/* Last check-ins joined by a dashed line */}
        {recent.length > 1 ? (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
            <polyline
              points={recent.map((r) => `${r.x},${r.y}`).join(" ")}
              fill="none"
              className="stroke-primary/50"
              strokeWidth={2}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
        <ul className="sr-only">
          {recent.map((r) => (
            <li key={r.id}>{r.label}</li>
          ))}
        </ul>
        {recent.map((r) => (
          <span key={r.id} aria-hidden="true" className="pointer-events-none absolute" style={{ left: `${r.x}%`, top: `${r.y}%` }}>
            <span className="absolute -ml-1.5 -mt-1.5 h-3 w-3 rounded-full bg-primary/80" />
            <span className={cn("absolute -mt-2.5 whitespace-nowrap text-[11px] font-semibold text-muted", r.x < 50 ? "right-3" : "left-3")}>{r.label}</span>
          </span>
        ))}

        {/* Corner and axis labels */}
        <span aria-hidden="true" className={cn("pointer-events-none absolute left-4 top-3 text-sm font-bold", WORD_STYLE.calm.text)}>{f.wordCalm}</span>
        <span aria-hidden="true" className={cn("pointer-events-none absolute right-4 top-3 text-sm font-bold", WORD_STYLE.bright.text)}>{f.wordBright}</span>
        <span aria-hidden="true" className={cn("pointer-events-none absolute bottom-3 left-4 text-sm font-bold", WORD_STYLE.heavy.text)}>{f.wordHeavy}</span>
        <span aria-hidden="true" className={cn("pointer-events-none absolute bottom-3 right-4 text-sm font-bold", WORD_STYLE.restless.text)}>{f.wordRestless}</span>
        <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 text-[11px] text-muted">{f.lighter}</span>
        <span aria-hidden="true" className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 text-[11px] text-muted">{f.heavier}</span>
        <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">{f.drained}</span>
        <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">{f.energised}</span>

        {point && word ? (
          <span
            aria-hidden="true"
            className={cn("pointer-events-none absolute -ml-7 -mt-7 h-14 w-14 rounded-full border-2 border-white/90 shadow-glow", WORD_STYLE[word].dot)}
            style={{ left: `${point.x}%`, top: `${point.y}%` }}
          />
        ) : (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-dashed border-lavender-300 p-3 text-center text-xs font-semibold text-muted dark:border-white/25"
          >
            {f.placeYourself}
          </span>
        )}
        <span id="mood-field-reading" className="sr-only">
          {word ? `${f.todayFeels} ${wordLabel[word]}` : ""}
        </span>
      </div>

      {/* Chips: the same choice without dragging */}
      <div role="group" aria-label={f.chipsLabel} className="flex flex-wrap gap-2">
        {FIELD_WORDS.map((key) => {
          const selected = word === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={selected}
              onClick={() => place(WORD_POSITION[key])}
              className={cn(
                "inline-flex min-h-[44px] items-center gap-2 rounded-full border px-4 text-sm font-bold text-ink transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                selected
                  ? "border-ink bg-lavender-100 dark:border-white dark:bg-white/15"
                  : "border-lavender-200 bg-surface hover:bg-lavender-50 dark:border-white/15 dark:bg-white/5 dark:hover:bg-white/10",
              )}
            >
              <span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-full", WORD_STYLE[key].dot)} />
              {wordLabel[key]}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="sr-only" htmlFor="mood-checkin-note">
          {t.journal.notePlaceholder}
        </label>
        <input
          id="mood-checkin-note"
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t.journal.notePlaceholder}
          className="h-11 flex-1 rounded-2xl border border-lavender-200 bg-surface px-4 text-sm text-ink placeholder:text-muted/70 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 dark:border-white/15"
        />
        <Button className="h-11 rounded-2xl px-6" disabled={!word || saving} onClick={() => void save()}>
          {saving ? t.common.saving : t.common.save}
        </Button>
      </div>
      <p role="status" className={cn("-mt-1 min-h-[1rem] text-xs font-semibold", status ? (status.ok ? "text-success" : "text-danger") : "text-muted")}>
        {status ? status.text : word ? f.savesAs.replace("{mood}", moodName(WORD_TO_MOOD[word])) : f.noTyping}
      </p>
    </Card>
  );
}
