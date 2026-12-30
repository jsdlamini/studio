import { describe, expect, it } from "vitest";
import { DEFAULT_RULE, type AssessKind, type CaRule } from "./assessment-ca";
import { DEFAULT_FINAL, describeFinal, finalProblem, readFinalRule, workOutFinal, type FinalRule } from "./final-mark";

type S = { kind: AssessKind; title: string; maxMarks: number; cap: null; share: number; score: number | null; absent?: boolean };
const item = (kind: AssessKind, score: number | null, maxMarks = 100, absent = false): S => ({ kind, title: kind, maxMarks, cap: null, share: 0, score, absent });
const ca: CaRule = { ...DEFAULT_RULE, method: "total" };
const work = (items: S[], rule: Partial<FinalRule> = {}, caRule: Partial<CaRule> = {}) => workOutFinal(items, (i) => i, { ...ca, ...caRule }, { ...DEFAULT_FINAL, ...rule });

describe("workOutFinal", () => {
  it("weighs CA and the exam, with the exam as a percentage of what it is out of", () => {
    expect(work([item("test", 60), item("exam", 40, 80)])).toEqual({ ca: 60, exam: 50, final: 54, outcome: "pass" });
    expect(work([item("test", 60), item("exam", 40)])).toMatchObject({ final: 48, outcome: "fail" });
  });
  it("counts exam papers equally and waits until each has a mark", () => {
    expect(work([item("test", 50), item("exam", 30, 50), item("exam", 80)])).toMatchObject({ exam: 70, final: 62 });
    expect(work([item("test", 50), item("exam", 30, 50), item("exam", null)])).toMatchObject({ exam: null, final: null, outcome: "waiting" });
    expect(work([item("test", 50)])).toMatchObject({ final: null, outcome: "waiting" });
  });
  it("tells an absence from a missing mark", () => {
    expect(work([item("test", 100), item("exam", null, 100, true)])).toMatchObject({ exam: 0, final: 40, outcome: "absent" });
    expect(work([item("test", 100), item("exam", null, 100, true), item("exam", 80)])).toMatchObject({ exam: 40, final: 64, outcome: "pass" });
  });
  it("holds back a pass when the exam or CA is too low", () => {
    expect(work([item("test", 95), item("exam", 35)], { examNeeded: 40 })).toMatchObject({ final: 59, outcome: "low-exam" });
    expect(work([item("test", 95), item("exam", 40)], { examNeeded: 40 })).toMatchObject({ outcome: "pass" });
    expect(work([item("test", 30), item("exam", 90)], {}, { needed: 40 })).toMatchObject({ final: 66, outcome: "low-ca" });
    expect(work([item("test", 30), item("exam", null)], {}, { needed: 40 })).toMatchObject({ final: null, outcome: "low-ca" });
  });
  it("rounds only when asked, once, and without tripping over fractions", () => {
    const at = (exam: number, round: boolean) => work([item("test", exam), item("exam", exam)], { round });
    expect(at(49.5, false)).toMatchObject({ final: 49.5, outcome: "fail" });
    expect(at(49.5, true)).toMatchObject({ final: 50, outcome: "pass" });
    // 49.45 is shown as 49.5 but is not half way.
    expect(at(49.45, true)).toMatchObject({ final: 49, outcome: "fail" });
    expect(work([item("test", 49.5), item("exam", 49.5)], { exam: 70, round: true })).toMatchObject({ final: 50 });
  });
});

describe("the rule", () => {
  it("is described in words", () => {
    expect(describeFinal({ exam: 60, pass: 50, examNeeded: 40, round: true }, 35)).toBe("40% from CA and 60% from the exam. 50% passes. At least 40% is needed in the exam itself. A CA under 35% does not qualify for the exam. Final marks are rounded to a whole number first.");
    expect(describeFinal(DEFAULT_FINAL, null)).toBe("40% from CA and 60% from the exam. 50% passes.");
  });
  it("is refused when a number makes no sense", () => {
    for (const bad of [{ exam: 101 }, { pass: 0 }, { examNeeded: 200 }, { exam: NaN }]) expect(finalProblem({ ...DEFAULT_FINAL, ...bad })).toBeTruthy();
    expect(readFinalRule({ exam: "60", pass: 50 })).toBeNull();
    expect(readFinalRule(null)).toBeNull();
    expect(readFinalRule({ exam: 50, pass: 50, extra: 1 })).toEqual({ exam: 50, pass: 50, examNeeded: null, round: false });
  });
});
