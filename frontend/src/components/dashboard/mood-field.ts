import type { Mood } from "@/lib/api";

/**
 * The dashboard's 2D mood field. x runs Drained (0) to Energised (100); y runs Lighter (0, top)
 * to Heavier (100, bottom). A position reads as one word, and each word is saved through the
 * existing mood API. There is one word per stored value, so what she picks is what every page shows.
 */
export type FieldWord = "heavy" | "restless" | "frustrated" | "tired" | "bright";
export type FieldPoint = { x: number; y: number };

export const FIELD_WORDS: FieldWord[] = ["heavy", "restless", "frustrated", "tired", "bright"];

export const WORD_TO_MOOD: Record<FieldWord, Mood["mood"]> = {
  bright: "happy",
  tired: "tired",
  heavy: "sad",
  restless: "anxious",
  frustrated: "angry",
};

/** Where a mood chip places the marker. */
export const WORD_POSITION: Record<FieldWord, FieldPoint> = {
  heavy: { x: 24, y: 82 },
  restless: { x: 66, y: 74 },
  frustrated: { x: 88, y: 88 },
  tired: { x: 26, y: 26 },
  bright: { x: 78, y: 20 },
};

/** Where a saved check-in is drawn; the stored value is all that is kept, so this is approximate. */
export const MOOD_POSITION: Record<Mood["mood"], FieldPoint> = {
  happy: { x: 74, y: 24 },
  tired: { x: 26, y: 40 },
  anxious: { x: 64, y: 70 },
  sad: { x: 26, y: 78 },
  angry: { x: 88, y: 80 },
};

/**
 * The last three moods as dots, oldest first. Repeats of a mood step down and left of its latest dot, and
 * only that latest dot is labelled, so labels never cover each other, the corner words or the map's edge.
 */
export function recentMarks(moods: Mood[]) {
  const seen: Partial<Record<Mood["mood"], number>> = {};
  return moods
    .slice(0, 3)
    .map((m) => {
      const key = m.mood.toLowerCase() as Mood["mood"];
      const mood = MOOD_POSITION[key] ? key : "tired";
      const repeat = seen[mood] ?? 0;
      seen[mood] = repeat + 1;
      const base = MOOD_POSITION[mood];
      return { id: m.id, mood, date: m.created_at, labelled: repeat === 0, x: base.x - repeat * 4, y: base.y + repeat * 2.5 };
    })
    .reverse();
}

/** Tailwind classes per word (literal strings so Tailwind keeps them). */
export const WORD_STYLE: Record<FieldWord, { dot: string; text: string }> = {
  heavy: { dot: "bg-sky-400", text: "text-sky-700 dark:text-sky-300" },
  restless: { dot: "bg-amber-400", text: "text-amber-700 dark:text-amber-300" },
  frustrated: { dot: "bg-rose-500", text: "text-rose-700 dark:text-rose-300" },
  tired: { dot: "bg-teal-400", text: "text-teal-700 dark:text-teal-300" },
  bright: { dot: "bg-pink-400", text: "text-pink-700 dark:text-pink-300" },
};

export const clampPoint = ({ x, y }: FieldPoint): FieldPoint => ({
  x: Math.max(4, Math.min(96, x)),
  y: Math.max(6, Math.min(94, y)),
});

/** The word whose place on the map is nearest. */
export function wordAt({ x, y }: FieldPoint): FieldWord {
  const distance = (word: FieldWord) => Math.hypot(WORD_POSITION[word].x - x, WORD_POSITION[word].y - y);
  return FIELD_WORDS.reduce((best, word) => (distance(word) < distance(best) ? word : best));
}

/** How many of the last seven days have a check-in, as 0–7 segments of the rhythm meter. */
export const rhythmSegments = (consistencyPercent: number) => Math.max(0, Math.min(7, Math.round((consistencyPercent / 100) * 7)));
