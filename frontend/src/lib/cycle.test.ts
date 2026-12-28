import { describe, expect, it } from "vitest";
import { cycleLayout, cycleSummary, dayInfo, phaseForCycleDay, phaseSegments } from "./cycle";

describe("cycle estimates", () => {
  it("places ovulation where the backend does (14-day luteal phase) for a 28-day cycle", () => {
    const layout = cycleLayout(5, 28);
    expect(layout.ovulationDay).toBe(15); // backend: next period - 14 days
    expect(layout.fertile).toEqual([10, 16]); // backend: ovulation - 5 .. ovulation + 1
    expect(phaseForCycleDay(1, layout)).toBe("period");
    expect(phaseForCycleDay(5, layout)).toBe("period");
    expect(phaseForCycleDay(6, layout)).toBe("follicular");
    expect(phaseForCycleDay(15, layout)).toBe("ovulation");
    expect(phaseForCycleDay(17, layout)).toBe("luteal");
    expect(phaseSegments(layout).map((s) => [s.phase, s.from, s.to])).toEqual([
      ["period", 1, 5],
      ["follicular", 6, 13],
      ["ovulation", 14, 16],
      ["luteal", 17, 28],
    ]);
  });

  it("keeps lengths inside the allowed ranges", () => {
    expect(cycleLayout(1, 10)).toMatchObject({ periodLength: 2, cycleLength: 21 });
    expect(cycleLayout(14, 90)).toMatchObject({ periodLength: 10, cycleLength: 45 });
    // Short cycle: backend luteal rule max(10, L / 2) gives ovulation on day 12 of 21.
    expect(cycleLayout(5, 21).ovulationDay).toBe(12);
  });

  it("marks later cycles as predicted and computes the next dates", () => {
    const layout = cycleLayout(5, 28);
    const start = 20_000;
    expect(dayInfo(start - 1, start, layout)).toBeNull();
    expect(dayInfo(start, start, layout)).toEqual({ cycleDay: 1, cycleIndex: 0, phase: "period" });
    expect(dayInfo(start + 28, start, layout)).toEqual({ cycleDay: 1, cycleIndex: 1, phase: "period" });

    const early = cycleSummary(start, layout, start + 3);
    expect(early).toMatchObject({ cycleDay: 4, phase: "period", nextPeriod: start + 28, daysUntilNextPeriod: 25, nextOvulation: start + 14 });
    expect(early).toMatchObject({ fertileStart: start + 9, fertileEnd: start + 15 });

    // After this cycle's ovulation, the next one is in the following cycle.
    const late = cycleSummary(start, layout, start + 20);
    expect(late).toMatchObject({ cycleDay: 21, phase: "luteal", nextOvulation: start + 42 });
    expect(cycleSummary(start, layout, start - 1)).toBeNull();
  });
});
