import type { CheckinToday, Mood } from "@/lib/api";

/** Emoji faces for the 5-point tap scale, 1 (hard) to 5 (good). */
export const FACES = ["😣", "🙁", "😐", "🙂", "😄"] as const;

/** Fired after the mother answers or skips, so the bell drops its reminder at once. */
export const CHECKIN_CHANGED_EVENT = "nurtureher:checkin-changed";

/** Where the bell's reminder leads. */
export const CHECKIN_ANCHOR = "daily-checkin";

/** A check-in date ("2026-12-27") as local midnight, so formatting never shifts it by a day. */
export function checkinDate(iso: string): Date {
  return new Date(`${iso}T00:00:00`);
}

export const localDayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Each local day's latest logged mood, keyed by localDayKey. */
export function latestMoodByDay(moods: Mood[]): Map<string, Mood["mood"]> {
  const latest = new Map<string, Mood>();
  for (const mood of moods) {
    const key = localDayKey(new Date(mood.created_at));
    const seen = latest.get(key);
    if (!seen || new Date(mood.created_at) > new Date(seen.created_at)) latest.set(key, mood);
  }
  return new Map([...latest].map(([key, mood]) => [key, mood.mood.toLowerCase() as Mood["mood"]]));
}

/** The last seven days, oldest first: each day's latest logged mood, and that day's question answer if there is one. */
export function moodWeek(moods: Mood[], answers: CheckinToday["week"], now = new Date()) {
  const latest = latestMoodByDay(moods);
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i);
    const key = localDayKey(date);
    const answer = answers.find((day) => day.date === key);
    return { key, date, mood: latest.get(key) ?? null, topic: answer?.topic ?? null, score: answer?.score ?? null };
  });
}
