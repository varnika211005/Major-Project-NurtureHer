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
