import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Mood } from "@/lib/api";
import { formatDate } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { useLanguage } from "@/context/useLanguage";
import { MOOD_FACE } from "./dashboard-data";
import { FIELD_WORDS, WORD_POSITION, WORD_STYLE, clampPoint, recentMarks, wordAt, type FieldPoint, type FieldWord } from "./mood-field";

const SHORT_DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };

/**
 * The mood map: tap, drag or use the arrow keys to place today's mood, or pick a chip. The last three
 * moods are drawn as dots. It only reports the position; the check-in card saves it.
 */
export function MoodField({
  moods,
  point,
  onPlace,
  wordLabel,
}: {
  moods: Mood[];
  point: FieldPoint | null;
  onPlace: (point: FieldPoint) => void;
  wordLabel: Record<FieldWord, string>;
}) {
  const { t } = useLanguage();
  const f = t.today;
  const dragging = useRef(false);
  const word = point ? wordAt(point) : null;
  const moodName = (mood: string) => t.journal.moods[mood.toLowerCase() as Mood["mood"]] ?? mood;

  const place = (next: FieldPoint) => onPlace(clampPoint(next));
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

  const marks = recentMarks(moods);
  const corner = "pointer-events-none absolute max-w-[36%] text-sm font-bold leading-tight";
  const axis = "pointer-events-none absolute text-[11px] leading-tight text-muted";

  return (
    <>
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
        className="relative min-h-[300px] flex-1 cursor-crosshair touch-none select-none overflow-hidden rounded-3xl border border-lavender-200 bg-lavender-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:border-white/10 dark:bg-white/5"
      >
        {/* Soft corner washes */}
        <span aria-hidden="true" className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-teal-300/25 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-pink-300/30 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-16 -left-16 h-56 w-56 rounded-full bg-sky-300/30 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-16 -right-16 h-56 w-56 rounded-full bg-amber-300/25 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-lavender-200 dark:bg-white/10" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-lavender-200 dark:bg-white/10" />

        {/* The last moods joined by a dashed line */}
        {marks.length > 1 ? (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
            <polyline
              points={marks.map((m) => `${m.x},${m.y}`).join(" ")}
              fill="none"
              className="stroke-primary/50 motion-safe:animate-soft-fade"
              strokeWidth={2}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
        <ul className="sr-only">
          {marks.map((m) => (
            <li key={m.id}>{`${formatDate(m.date, SHORT_DAY)} · ${moodName(m.mood)}`}</li>
          ))}
        </ul>
        {marks.map((m) => (
          <span key={m.id} aria-hidden="true" className="pointer-events-none absolute" style={{ left: `${m.x}%`, top: `${m.y}%` }}>
            <span className="absolute -ml-1.5 -mt-1.5 h-3 w-3 rounded-full bg-primary/80" />
            {/* One short label per mood, above its dot and turned towards the middle, so it stays inside the map. */}
            {m.labelled ? (
              <span
                className={cn(
                  "absolute bottom-2.5 whitespace-nowrap text-[11px] font-semibold text-muted",
                  m.x > 60 ? "-right-3" : m.x < 40 ? "-left-3" : "left-0 -translate-x-1/2",
                )}
              >
                {MOOD_FACE[m.mood]} {formatDate(m.date, SHORT_DAY)}
              </span>
            ) : null}
          </span>
        ))}

        {/* Corner and axis labels */}
        <span aria-hidden="true" className={cn(corner, "left-4 top-3", WORD_STYLE.tired.text)}>{f.wordTired}</span>
        <span aria-hidden="true" className={cn(corner, "right-4 top-3 text-right", WORD_STYLE.bright.text)}>{f.wordBright}</span>
        <span aria-hidden="true" className={cn(corner, "bottom-3 left-4", WORD_STYLE.heavy.text)}>{f.wordHeavy}</span>
        <span aria-hidden="true" className={cn(corner, "bottom-3 right-4 text-right", WORD_STYLE.restless.text)}>{f.wordRestless}</span>
        <span aria-hidden="true" className={cn(axis, "left-1/2 top-3 -translate-x-1/2")}>{f.lighter}</span>
        <span aria-hidden="true" className={cn(axis, "bottom-3 left-1/2 -translate-x-1/2")}>{f.heavier}</span>
        <span aria-hidden="true" className={cn(axis, "left-3 top-1/2 max-w-[28%] -translate-y-1/2")}>{f.drained}</span>
        <span aria-hidden="true" className={cn(axis, "right-3 top-1/2 max-w-[28%] -translate-y-1/2 text-right")}>{f.energised}</span>

        {point && word ? (
          <span
            aria-hidden="true"
            className={cn("pointer-events-none absolute -ml-7 -mt-7 h-14 w-14 rounded-full border-2 border-white/90 shadow-glow", WORD_STYLE[word].dot)}
            style={{ left: `${point.x}%`, top: `${point.y}%` }}
          />
        ) : (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 flex h-28 w-28 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-dashed border-lavender-300 px-1 text-center text-[11px] font-semibold leading-tight text-muted dark:border-white/25"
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
                "inline-flex min-h-[44px] items-center gap-2 rounded-full border px-4 text-sm font-bold text-ink transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-safe:hover:-translate-y-0.5",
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
    </>
  );
}
