/**
 * Simple, clearly-labelled cycle ESTIMATES for the Cycle Tracker and the dashboard.
 *
 * Rules (kept deliberately simple; not a diagnosis or contraception):
 * - Day 1 is the first day of a period; periods repeat every `cycleLength` days.
 * - Estimated ovulation follows the backend rule in app/services/wellness.py: the luteal phase is
 *   14 days (cycles of 24+ days) or max(10, cycleLength / 2) days, counted back from the next period.
 * - The fertile window is 5 days before to 1 day after estimated ovulation (same as the backend).
 * - Phases: period (days 1..periodLength), ovulation (estimated ovulation day +/- 1),
 *   follicular (between period and ovulation), luteal (after ovulation).
 *
 * Dates are handled as whole "day numbers" (days since 1970-01-01, UTC) so time zones never
 * shift a date by one.
 */

export const PERIOD_LENGTH_MIN = 2;
export const PERIOD_LENGTH_MAX = 10;
export const CYCLE_LENGTH_MIN = 21;
export const CYCLE_LENGTH_MAX = 45;
export const DEFAULT_PERIOD_LENGTH = 5;
export const DEFAULT_CYCLE_LENGTH = 28;
/** The calendar shows up to ten years (120 months) ahead of the current month. */
export const MONTHS_AHEAD = 120;

const DAY_MS = 86_400_000;
const PERIOD_LENGTH_KEY = "nurtureher_period_length";

export type CyclePhase = "period" | "follicular" | "ovulation" | "luteal";

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function toDayNumber(date: Date): number {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

export function todayDayNumber(): number {
  return toDayNumber(new Date());
}

export function parseIsoDay(value: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!match) return null;
  return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS);
}

/** A Date at UTC midnight; format it with `timeZone: "UTC"` to show the intended calendar day. */
export function dayNumberToDate(dayNumber: number): Date {
  return new Date(dayNumber * DAY_MS);
}

export function dayNumberToIso(dayNumber: number): string {
  return dayNumberToDate(dayNumber).toISOString().slice(0, 10);
}

export function lutealDays(cycleLength: number): number {
  return cycleLength >= 24 ? 14 : Math.max(10, Math.floor(cycleLength / 2));
}

export type CycleLayout = {
  periodLength: number;
  cycleLength: number;
  ovulationDay: number;
  ovulation: [number, number];
  fertile: [number, number];
};

/** Cycle-day positions (1-based) of each phase for a given period and cycle length. */
export function cycleLayout(periodLength: number, cycleLength: number): CycleLayout {
  const P = clamp(Math.round(periodLength), PERIOD_LENGTH_MIN, PERIOD_LENGTH_MAX);
  const L = clamp(Math.round(cycleLength), CYCLE_LENGTH_MIN, CYCLE_LENGTH_MAX);
  const ovulationDay = clamp(L - lutealDays(L) + 1, P + 2, L - 1);
  return {
    periodLength: P,
    cycleLength: L,
    ovulationDay,
    ovulation: [Math.max(P + 1, ovulationDay - 1), Math.min(L, ovulationDay + 1)],
    fertile: [Math.max(1, ovulationDay - 5), Math.min(L, ovulationDay + 1)],
  };
}

export function phaseForCycleDay(cycleDay: number, layout: CycleLayout): CyclePhase {
  if (cycleDay <= layout.periodLength) return "period";
  if (cycleDay >= layout.ovulation[0] && cycleDay <= layout.ovulation[1]) return "ovulation";
  return cycleDay < layout.ovulation[0] ? "follicular" : "luteal";
}

/** Phase lengths in cycle days, in wheel order. */
export function phaseSegments(layout: CycleLayout): { phase: CyclePhase; from: number; to: number }[] {
  return [
    { phase: "period" as const, from: 1, to: layout.periodLength },
    { phase: "follicular" as const, from: layout.periodLength + 1, to: layout.ovulation[0] - 1 },
    { phase: "ovulation" as const, from: layout.ovulation[0], to: layout.ovulation[1] },
    { phase: "luteal" as const, from: layout.ovulation[1] + 1, to: layout.cycleLength },
  ].filter((segment) => segment.to >= segment.from);
}

export type DayInfo = { cycleDay: number; cycleIndex: number; phase: CyclePhase };

/** Phase of a calendar day, or null before the logged period start. cycleIndex 0 is the logged cycle. */
export function dayInfo(dayNumber: number, startDay: number, layout: CycleLayout): DayInfo | null {
  const diff = dayNumber - startDay;
  if (diff < 0) return null;
  const cycleIndex = Math.floor(diff / layout.cycleLength);
  const cycleDay = (diff % layout.cycleLength) + 1;
  return { cycleDay, cycleIndex, phase: phaseForCycleDay(cycleDay, layout) };
}

export type CycleSummary = {
  cycleDay: number;
  phase: CyclePhase;
  nextPeriod: number;
  daysUntilNextPeriod: number;
  nextOvulation: number;
  fertileStart: number;
  fertileEnd: number;
};

/** Where today falls, plus the next estimated period, ovulation and fertile window. Null if the start is in the future. */
export function cycleSummary(startDay: number, layout: CycleLayout, today = todayDayNumber()): CycleSummary | null {
  if (today < startDay) return null;
  const L = layout.cycleLength;
  const k = Math.floor((today - startDay) / L);
  const cycleStart = startDay + k * L;
  const cycleDay = today - cycleStart + 1;
  const nextPeriod = cycleStart + L;
  let nextOvulation = cycleStart + layout.ovulationDay - 1;
  if (nextOvulation < today) nextOvulation += L;
  return {
    cycleDay,
    phase: phaseForCycleDay(cycleDay, layout),
    nextPeriod,
    daysUntilNextPeriod: nextPeriod - today,
    nextOvulation,
    fertileStart: nextOvulation - (layout.ovulationDay - layout.fertile[0]),
    fertileEnd: nextOvulation + (layout.fertile[1] - layout.ovulationDay),
  };
}

/** Period length is not stored by the backend, so it is kept on this device. */
export function readPeriodLength(): number {
  try {
    const stored = Number(window.localStorage.getItem(PERIOD_LENGTH_KEY));
    if (Number.isFinite(stored) && stored >= PERIOD_LENGTH_MIN && stored <= PERIOD_LENGTH_MAX) return stored;
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_PERIOD_LENGTH;
}

export function storePeriodLength(value: number): void {
  try {
    window.localStorage.setItem(PERIOD_LENGTH_KEY, String(clamp(value, PERIOD_LENGTH_MIN, PERIOD_LENGTH_MAX)));
  } catch {
    /* storage unavailable — the value still applies for this visit */
  }
}
