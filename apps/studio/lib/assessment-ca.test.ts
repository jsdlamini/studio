import { describe, expect, it } from "vitest";
import { DEFAULT_RULE, defaultCap, describeRule, formatCa, readRule, schemeProblem, showScore, workOutCa, type AssessKind, type CaRule, type SchemeItem } from "./assessment-ca";

type Scored = SchemeItem & { score: number | null; absent?: boolean };
/** Marks of one kind, in order, out of `maxMarks`, with the usual caps. */
const some = (kind: AssessKind, scores: (number | null)[], maxMarks = 100): Scored[] =>
  scores.map((score, i) => ({ kind, order: i + 1, title: `${kind} ${i + 1}`, maxMarks, cap: defaultCap(kind, i + 1), share: 0, score }));
const ca = (items: Scored[], rule: Partial<CaRule> = {}) => workOutCa(items, (i) => i, { ...DEFAULT_RULE, ...rule }).ca;
const part = (kind: AssessKind, weight: number, take: "all" | "best" | "drop" = "all", count = 1) => ({ kind, weight, take, count });

describe("the usual rule gives what it always gave", () => {
  it("60% of the best two tests, Test 3 capped at 50, and 40% of the practicals", () => {
    // Best 2 of 80, 70, min(90, 50) = 75. Practicals 65. 45 + 26.
    expect(ca([...some("test", [80, 70, 90]), ...some("practical", [50, 60, 70, 80])])).toBeCloseTo(71);
    expect(ca([...some("test", [80, 90, 90, 100]), ...some("practical", [0])])).toBeCloseTo(57);
  });
  it("counts a blank as zero, and averages fewer than two tests", () => {
    expect(ca([...some("test", [80, null, 60]), ...some("practical", [50, null, 70, 80])])).toBeCloseTo(59);
    expect(ca(some("test", [90]))).toBeCloseTo(54);
    expect(ca([])).toBe(0);
  });
  it("puts marks out of 10 and percentages on one scale", () => {
    expect(ca([...some("test", [60, 70, null]), ...some("practical", [8, 9, 7], 10)])).toBeCloseTo(0.6 * 65 + 0.4 * 80);
  });
});

describe("other rules", () => {
  const tests = some("test", [40, 80, 60]);
  const practicals = some("practical", [5, 10], 10);
  tests[2].cap = null;
  it("takes the best, leaves out the lowest, or counts all", () => {
    const parts = (take: "all" | "best" | "drop", count = 1) => ({ parts: [part("test", 100, take, count)] });
    expect(ca(tests, parts("best", 1))).toBe(80);
    expect(ca(tests, parts("drop"))).toBe(70);
    expect(ca(tests, parts("all"))).toBe(60);
  });
  it("gives each one its own share", () => {
    const items = [...tests, ...practicals].map((i, n) => ({ ...i, share: [30, 30, 20, 10, 10][n] }));
    expect(ca(items, { method: "each" })).toBeCloseTo(12 + 24 + 12 + 5 + 10);
  });
  it("adds up all the marks", () => {
    expect(ca([...tests, ...practicals], { method: "total" })).toBeCloseTo((195 / 320) * 100);
  });
  it("leaves blanks out when asked, but never an absence", () => {
    const rule = { blanks: "skip" as const };
    expect(ca([...some("test", [70, null]), ...some("practical", [null], 10)], rule)).toBe(70);
    expect(ca([...some("test", [70]), ...some("practical", [5, null], 10)], rule)).toBeCloseTo(62);
    expect(ca(some("test", [null]), rule)).toBeNull();
    const [a, b] = some("test", [70, null]);
    expect(ca([a, { ...b, absent: true }], rule)).toBe(35);
  });
  it("never counts an exam, or more than 100% for a slip", () => {
    expect(ca([...some("test", [50]), ...some("exam", [100])], { parts: [part("test", 100)] })).toBe(50);
    expect(ca(some("practical", [85], 10), { parts: [part("practical", 100)] })).toBe(100);
  });
  it("counts quizzes and assignments too", () => {
    expect(ca([...some("quiz", [10, 0], 10), ...some("assignment", [80])], { parts: [part("quiz", 25), part("assignment", 75)] })).toBeCloseTo(12.5 + 60);
  });
});

describe("in words", () => {
  const items = [...some("practical", [1, 1, 1], 10), ...some("test", [1, 1, 1])];
  it("says how CA comes about", () => {
    expect(describeRule(items, DEFAULT_RULE)).toBe("40% from all 3 practicals and 60% from the best 2 of 3 tests. test 3 counts up to 50%. A mark not entered yet counts as zero.");
    expect(describeRule(some("quiz", [1, 1, 1]), { ...DEFAULT_RULE, blanks: "skip", parts: [part("quiz", 100, "drop")] })).toBe("100% from 3 quizzes without the lowest. A mark not entered yet is left out.");
  });
  it("shows a mark, then its percentage", () => {
    expect(showScore(8, 10)).toBe("8 (80%)");
    expect(showScore(7, 30)).toBe("7 (23.3%)");
    expect(showScore(72, 100)).toBe("72%");
    expect(formatCa(71.25)).toBe("71.3");
    expect(formatCa(59)).toBe("59");
  });
});

describe("what can be saved", () => {
  const items = [...some("practical", [1, 1, 1], 10), ...some("test", [1, 1, 1]), ...some("exam", [1])];
  const problem = (rule: Partial<CaRule>, list: SchemeItem[] = items) => schemeProblem(list, { ...DEFAULT_RULE, ...rule });
  it("accepts the usual rule, and one with thirds", () => {
    expect(problem({})).toBeNull();
    expect(problem({ method: "each" }, some("test", [1, 1, 1]).map((i) => ({ ...i, share: 33.33 })))).toBeNull();
    expect(problem({}, some("exam", [1]))).toBeNull();
  });
  it("says what is wrong", () => {
    expect(problem({ parts: [part("practical", 40), part("test", 50)] })).toContain("add up to 90%");
    expect(problem({ parts: [part("practical", 40), part("test", 60, "best", 4)] })).toContain("best 1 to 3");
    expect(problem({ parts: [part("practical", 40), part("test", 60, "drop", 3)] })).toContain("from 1 to 2");
    expect(problem({ parts: [part("test", 100)] })).toContain("Practicals");
    expect(problem({ method: "each" })).toContain("add up to 0%");
    expect(problem({ needed: 0 })).toContain("from 1 to 100");
    expect(problem({}, items.map((i) => ({ ...i, title: "Same" })))).toContain("Two are called Same");
    expect(problem({}, [{ ...items[0], maxMarks: 7.5 }])).toContain("whole number");
    expect(problem({}, [{ ...items[0], maxMarks: NaN }])).toContain("whole number");
    expect(problem({}, [{ ...items[0], title: " " }])).toContain("name");
    expect(problem({}, some("quiz", Array(31).fill(1)))).toContain("at most 30");
  });
  it("refuses a rule of the wrong shape", () => {
    expect(readRule(JSON.parse(JSON.stringify(DEFAULT_RULE)))).toEqual(DEFAULT_RULE);
    for (const bad of [null, {}, { ...DEFAULT_RULE, method: "x" }, { ...DEFAULT_RULE, parts: [part("exam", 100)] }, { ...DEFAULT_RULE, parts: [part("test", 50), part("test", 50)] }]) expect(readRule(bad)).toBeNull();
    // A weight that isn't a number is caught by the check that follows.
    const odd = readRule({ ...DEFAULT_RULE, parts: [{ ...part("test", 100), weight: "100" }, part("practical", 0)] }) as CaRule;
    expect(problem(odd)).toContain("share");
  });
});
