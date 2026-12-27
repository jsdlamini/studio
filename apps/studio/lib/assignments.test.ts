import { describe, expect, it } from "vitest";
import { classInsight, exerciseMark, exerciseTitle, marksCsv, normalizeCode, windowState, type Exercise, type WorkRow } from "./assignments";

const now = Date.parse("2026-12-10T12:00:00Z");
const exercises: Exercise[] = [
  { id: 1, title: "Sum two", language: "python", points: 10, own: false },
  { id: 2, title: "Prime", language: "python", points: 20, own: false },
];
const student = (userId: string, lastPractice: string | null = null) => ({ userId, name: userId, studentId: `20${userId}`, lastPractice });
const work = (userId: string, challengeId: number, over: Partial<WorkRow> = {}): WorkRow => ({
  userId, challengeId, attempts: 1, bestPassed: 4, testsTotal: 4, late: false, codeHash: null, lastAt: "2026-12-10T08:00:00Z", ...over,
});

describe("deadlines", () => {
  const w = (allowLate: boolean) => ({ opensAt: "2026-12-10T08:00:00Z", dueAt: "2026-12-10T12:00:00Z", allowLate });
  it("opens, closes on the second and can take late work", () => {
    expect(windowState(w(false), Date.parse("2026-12-10T07:59:59Z"))).toBe("upcoming");
    expect(windowState(w(false), now)).toBe("open");
    expect(windowState(w(false), now + 1000)).toBe("closed");
    expect(windowState(w(true), now + 1000)).toBe("late");
    expect(windowState({ opensAt: null, dueAt: null, allowLate: false }, now)).toBe("open");
  });
});

describe("marks and names", () => {
  it("gives part marks", () => {
    expect(exerciseMark(10, 3, 4)).toBe(7.5);
    expect(exerciseMark(10, 0, 0)).toBe(0);
    expect(exerciseMark(20, 3, 5, false)).toBe(0);
    expect(exerciseMark(20, 5, 5, false)).toBe(20);
  });
  it("turns library names into titles", () => {
    expect(exerciseTitle("py-gen-sum-two-1", "")).toBe("Sum two");
    expect(exerciseTitle("course-3-x", "Clinic queue")).toBe("Clinic queue");
  });
  it("ignores layout when comparing code", () => expect(normalizeCode("a = 1\n\n  b = 2 ")).toBe("a = 1\nb = 2"));
});

describe("class insight", () => {
  const insight = classInsight(
    exercises,
    [student("ann"), student("ben"), student("cat"), student("dan", "2026-11-28")],
    [work("ann", 1, { codeHash: "h" }), work("ann", 2, { late: true, bestPassed: 2 }), work("ben", 1, { codeHash: "h" }), work("ben", 2, { attempts: 9, bestPassed: 1 }), work("left-the-class", 1)],
    now
  );
  it("counts solved, stuck and not started for the current class only", () => {
    expect(insight.perExercise).toEqual([
      { id: 1, title: "Sum two", solved: 2, stuck: 0, notStarted: 2 },
      { id: 2, title: "Prime", solved: 0, stuck: 1, notStarted: 2 },
    ]);
  });
  it("adds up marks and flags late work", () => {
    expect(insight.maxMark).toBe(30);
    expect(insight.marks[0]).toMatchObject({ mark: 20, late: true, solved: 1 });
  });
  it("says who to check in with, most urgent first", () => {
    expect(insight.checkIn).toEqual([
      { userIds: ["ben"], reason: "9 tries on Prime" },
      { userIds: ["dan"], reason: "No activity for 12 days" },
      { userIds: ["cat"], reason: "Has not started" },
    ]);
  });
  it("lists matching code", () => expect(insight.same).toEqual([{ userIds: ["ann", "ben"], title: "Sum two" }]));
  it("exports safely to a spreadsheet", () => {
    const evil = classInsight(exercises, [{ ...student("x"), name: '=HYPERLINK("bad")' }], [], now);
    expect(marksCsv("Practical 1", exercises, evil)).toContain(`"'=HYPERLINK(""bad"")"`);
  });
});
