import { describe, expect, it } from "vitest";
import { advanceStreak, currentStreak, levelFor, localDay, weekOf } from "./learn-game";
import { LEARN_LESSONS } from "./learn-curriculum";
import { exerciseXp } from "./learn-game";

describe("levels", () => {
  it.each([[0, 1, 100], [99, 1, 1], [100, 2, 200], [600, 4, 400], [4499, 9, 1]])("%i XP is level %i", (xp, level, toNext) =>
    expect(levelFor(xp)).toMatchObject({ level, toNext })
  );
  it("stops at the top level", () => expect(levelFor(1e6)).toMatchObject({ level: 10, toNext: 0, progress: 1 }));
  it("keeps every level but the last within reach of today's lessons", () => {
    const total = LEARN_LESSONS.flatMap((l) => l.challenges).reduce((n, c) => n + exerciseXp(c.kind), 0);
    expect(levelFor(total).level).toBe(9);
  });
});

describe("days", () => {
  it("follows the student's clock and survives a bad time zone", () => {
    const late = new Date("2026-12-27T22:30:00Z");
    expect(localDay(late, "Africa/Mbabane")).toBe("2026-12-28");
    expect(localDay(late, "UTC")).toBe("2026-12-27");
    expect(localDay(late, "Not/AZone")).toBe("2026-12-28");
  });
  it("starts weeks on Monday", () => {
    expect(weekOf("2026-12-27")[0]).toBe("2026-12-21");
    expect(weekOf("2026-12-28")[0]).toBe("2026-12-28");
  });
});

describe("streaks", () => {
  const s = (streak: number, restDays: number, lastActive: string | null) => ({ streak, restDays, lastActive });
  it("starts, holds within a day and grows the next day", () => {
    expect(advanceStreak(s(0, 1, null), "2026-12-01").streak).toBe(1);
    expect(advanceStreak(s(3, 1, "2026-12-01"), "2026-12-01").streak).toBe(3);
    expect(advanceStreak(s(3, 1, "2026-12-01"), "2026-12-02")).toEqual(s(4, 1, "2026-12-02"));
  });
  it("uses a rest day for one missed day, then starts again", () => {
    expect(advanceStreak(s(3, 1, "2026-12-01"), "2026-12-03")).toEqual(s(4, 0, "2026-12-03"));
    expect(advanceStreak(s(3, 0, "2026-12-01"), "2026-12-03").streak).toBe(1);
  });
  it("earns a rest day every seven days, up to two", () => {
    expect(advanceStreak(s(6, 0, "2026-12-01"), "2026-12-02").restDays).toBe(1);
    expect(advanceStreak(s(13, 2, "2026-12-01"), "2026-12-02").restDays).toBe(2);
  });
  it("shows zero only when the streak is really lost", () => {
    expect(currentStreak(s(5, 1, "2026-12-01"), "2026-12-03")).toBe(5);
    expect(currentStreak(s(5, 1, "2026-12-01"), "2026-12-04")).toBe(0);
  });
});
