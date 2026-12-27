import { describe, expect, it } from "vitest";
import { FIELD_WORDS, WORD_POSITION, WORD_TO_MOOD, clampPoint, recentMarks, rhythmSegments, wordAt } from "./mood-field";

describe("mood field mapping", () => {
  it("reads each corner and the centre as the matching word", () => {
    expect(wordAt({ x: 10, y: 10 })).toBe("calm");
    expect(wordAt({ x: 90, y: 10 })).toBe("bright");
    expect(wordAt({ x: 10, y: 90 })).toBe("heavy");
    expect(wordAt({ x: 60, y: 70 })).toBe("restless");
    expect(wordAt({ x: 90, y: 90 })).toBe("frustrated");
    expect(wordAt({ x: 50, y: 50 })).toBe("okay");
  });

  it("puts every chip where it reads as its own word, and saves an existing mood value", () => {
    for (const word of FIELD_WORDS) {
      expect(wordAt(WORD_POSITION[word])).toBe(word);
      expect(["happy", "sad", "anxious", "tired", "angry"]).toContain(WORD_TO_MOOD[word]);
    }
  });

  it("keeps the marker inside the field and sizes the rhythm meter", () => {
    expect(clampPoint({ x: -20, y: 140 })).toEqual({ x: 4, y: 94 });
    expect(rhythmSegments(0)).toBe(0);
    expect(rhythmSegments(14)).toBe(1);
    expect(rhythmSegments(100)).toBe(7);
  });

  it("draws the last three moods inside the map, with one label per mood", () => {
    const mood = (id: string, value: "happy" | "sad" | "anxious" | "tired" | "angry") => ({ id, mood: value, note: null, created_at: "2026-12-27T08:00:00Z" });
    for (const value of ["happy", "sad", "anxious", "tired", "angry"] as const) {
      const marks = recentMarks([mood("3", value), mood("2", value), mood("1", value), mood("0", value)]);
      expect(marks.map((m) => m.id)).toEqual(["1", "2", "3"]);
      expect(marks.filter((m) => m.labelled).map((m) => m.id)).toEqual(["3"]);
      // Clear of the corner words (top and bottom tenth) and of both sides.
      for (const m of marks) expect(m.y > 15 && m.y < 88 && m.x > 5 && m.x < 95).toBe(true);
    }
  });
});
