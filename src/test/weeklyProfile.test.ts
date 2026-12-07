import { describe, expect, it } from "vitest";
import { weeklyProfileDay, weeklyProfileNote } from "../lib/session/weeklyProfile";

// CRT Secrets #1 weekly profile: information only, read in New York time.
describe("weekly profile note", () => {
  it("maps New York weekdays to Romeo's profile", () => {
    expect(weeklyProfileDay(Date.UTC(2026, 11, 7, 15))).toBe("monday"); // Mon 10:00 NY
    expect(weeklyProfileDay(Date.UTC(2026, 11, 8, 15))).toBe("midweek"); // Tue
    expect(weeklyProfileDay(Date.UTC(2026, 11, 10, 15))).toBe("late"); // Thu
    expect(weeklyProfileDay(Date.UTC(2026, 11, 12, 15))).toBe("weekend"); // Sat
    // Monday 02:00 UTC is still Sunday evening in New York.
    expect(weeklyProfileDay(Date.UTC(2026, 11, 7, 2))).toBe("weekend");
  });

  it("says it is information, not a rule", () => {
    expect(weeklyProfileNote(Date.UTC(2026, 11, 8, 15))).toContain("bilgi, kural değil");
  });
});
