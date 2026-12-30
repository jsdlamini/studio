// The final mark: CA and the exam put together, and whether that is a pass.
// Shared by the screen and the server, so both always give the same result.
import { countedPercent, formatCa, workOutCa, type CaRule, type SchemeItem } from "@/lib/assessment-ca";

export type FinalRule = {
  /** The exam's share of the final mark, in percent. CA is the rest. */
  exam: number;
  /** The final mark needed to pass. */
  pass: number;
  /** The least a student must get in the exam itself, if there is such a rule. */
  examNeeded: number | null;
  /** Round to a whole number before comparing, so that 49.5 passes at 50. */
  round: boolean;
};

export const DEFAULT_FINAL: FinalRule = { exam: 60, pass: 50, examNeeded: null, round: false };

export type Outcome = "pass" | "fail" | "low-exam" | "low-ca" | "absent" | "waiting";
export const OUTCOMES: Record<Outcome, string> = {
  pass: "Pass",
  fail: "Fail",
  "low-exam": "Fail, exam too low",
  "low-ca": "CA too low for the exam",
  absent: "Absent from the exam",
  waiting: "No exam mark yet",
};
export type FinalMark = { ca: number | null; exam: number | null; final: number | null; outcome: Outcome };

type Item = Pick<SchemeItem, "kind" | "title" | "maxMarks" | "cap" | "share">;
type Scored = { score: number | null; absent?: boolean } | null | undefined;
const shown = (n: number | null) => (n == null ? null : Number(formatCa(n)));

/** One student's final mark. Several exam papers count equally. Nothing is
 *  final until every paper has a mark or an absence. */
export function workOutFinal<T extends Item>(items: T[], markOf: (item: T) => Scored, ca: CaRule, rule: FinalRule): FinalMark {
  const caMark = workOutCa(items, markOf, ca).ca;
  const papers = items.filter((i) => i.kind === "exam").map(markOf);
  const percents = items.filter((i) => i.kind === "exam").map((i) => countedPercent({ maxMarks: i.maxMarks, cap: null }, markOf(i)));
  const done = percents.length > 0 && percents.every((p) => p != null);
  const examMark = done ? (percents as number[]).reduce((a, b) => a + b, 0) / percents.length : null;
  // Compared as they are shown, so that a 40 on the screen is never "under 40".
  const lowCa = ca.needed != null && caMark != null && (shown(caMark) as number) < ca.needed;
  const out = { ca: shown(caMark), exam: shown(examMark), final: null as number | null };
  if (examMark == null || caMark == null) return { ...out, outcome: lowCa ? "low-ca" : "waiting" };
  // Six decimals take away what adding fractions leaves behind (49.49999999).
  const exact = Number(((caMark * (100 - rule.exam) + examMark * rule.exam) / 100).toFixed(6));
  const final = rule.round ? Math.round(exact) : (shown(exact) as number);
  const outcome: Outcome = lowCa ? "low-ca"
    : papers.every((p) => p?.absent) ? "absent"
    : final < rule.pass ? "fail"
    : rule.examNeeded != null && (out.exam as number) < rule.examNeeded ? "low-exam"
    : "pass";
  return { ...out, final, outcome };
}

/** The rule in words, for the teacher, the students and the printed list. */
export function describeFinal(rule: FinalRule, caNeeded: number | null): string {
  return [
    `${formatCa(100 - rule.exam)}% from CA and ${formatCa(rule.exam)}% from the exam.`,
    `${formatCa(rule.pass)}% passes.`,
    rule.examNeeded != null ? `At least ${formatCa(rule.examNeeded)}% is needed in the exam itself.` : "",
    caNeeded != null ? `A CA under ${formatCa(caNeeded)}% does not qualify for the exam.` : "",
    rule.round ? "Final marks are rounded to a whole number first." : "",
  ].filter(Boolean).join(" ");
}

const within = (n: number, low: number, high: number) => Number.isFinite(n) && n >= low && n <= high;

/** Why this can't be saved, or null when it can. */
export function finalProblem(rule: FinalRule): string | null {
  if (!within(rule.exam, 0, 100)) return "The exam’s share is from 0 to 100%.";
  if (!within(rule.pass, 1, 100)) return "The pass mark is from 1 to 100%.";
  if (rule.examNeeded != null && !within(rule.examNeeded, 1, 100)) return "The least needed in the exam is from 1 to 100%.";
  return null;
}

/** Reads a rule from outside or from the database. Null when it is not one. */
export function readFinalRule(value: unknown): FinalRule | null {
  const v = value as Partial<FinalRule> | null | undefined;
  if (!v || typeof v.exam !== "number" || typeof v.pass !== "number") return null;
  const rule: FinalRule = { exam: v.exam, pass: v.pass, examNeeded: typeof v.examNeeded === "number" ? v.examNeeded : null, round: v.round === true };
  return finalProblem(rule) ? null : rule;
}
