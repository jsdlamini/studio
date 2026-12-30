// How a course assesses: what there is to mark, what each is out of, and how
// Continuous Assessment (CA) comes out of it. Shared by the screens and the
// server, so that both always work out the same CA.
//
// Every share, cap and result here is a percentage. A mark becomes one through
// toPercent before anything else happens to it. Exams never count towards CA.

export const KINDS = ["practical", "test", "quiz", "assignment", "project", "exam"] as const;
export type AssessKind = (typeof KINDS)[number];

export const KIND_NAMES: Record<AssessKind, { one: string; many: string; short: string; maxMarks: number }> = {
  practical: { one: "Practical", many: "Practicals", short: "P", maxMarks: 10 },
  test: { one: "Test", many: "Tests", short: "T", maxMarks: 100 },
  quiz: { one: "Quiz", many: "Quizzes", short: "Q", maxMarks: 10 },
  assignment: { one: "Assignment", many: "Assignments", short: "A", maxMarks: 100 },
  project: { one: "Project", many: "Projects", short: "PR", maxMarks: 100 },
  exam: { one: "Exam", many: "Exams", short: "E", maxMarks: 100 },
};
export const isKind = (v: unknown): v is AssessKind => KINDS.includes(v as AssessKind);
export const byKind = (a: { kind: AssessKind; order: number }, b: { kind: AssessKind; order: number }) =>
  KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.order - b.order;

/** One thing to mark. `order` never changes, even when an earlier one is removed. */
export type SchemeItem = {
  kind: AssessKind;
  order: number;
  title: string;
  /** Out of 100 is the same as a percentage. */
  maxMarks: number;
  /** The most it can count, in percent. For a make-up test, for example. */
  cap: number | null;
  /** Its own share of CA. Only used by the "each" method. */
  share: number;
};

export type Take = "all" | "best" | "drop";
export type CaPart = { kind: AssessKind; weight: number; take: Take; count: number };
export type CaRule = {
  /** parts: a share for each kind. each: a share for each item. total: all marks added up. */
  method: "parts" | "each" | "total";
  parts: CaPart[];
  /** What a mark that has not been entered counts as. An absence is always zero. */
  blanks: "zero" | "skip";
  /** The CA needed to sit the exam, if there is one. */
  needed: number | null;
};

/** What every course used before it could be changed. */
export const DEFAULT_RULE: CaRule = {
  method: "parts",
  parts: [
    { kind: "practical", weight: 40, take: "all", count: 1 },
    { kind: "test", weight: 60, take: "best", count: 2 },
  ],
  blanks: "zero",
  needed: null,
};
export const defaultCap = (kind: AssessKind, order: number) => (kind === "test" && order === 3 ? 50 : null);

/** A mark as a percentage of what it is out of. Null stays null. */
export function toPercent(score: number | null | undefined, maxMarks: number): number | null {
  if (score == null) return null;
  return maxMarks > 0 && maxMarks !== 100 ? (score * 100) / maxMarks : score;
}

/** Display form: at most one decimal place. */
export function formatCa(value: number): string {
  return String(Number(value.toFixed(1)));
}

/** "8 (80%)", or just "72%" when the mark is a percentage already. */
export function showScore(score: number, maxMarks: number): string {
  return maxMarks === 100 ? `${score}%` : `${score} (${formatCa(toPercent(score, maxMarks) as number)}%)`;
}

type Scored = { score: number | null; absent?: boolean } | null | undefined;

/** What an item counts as, in percent. Null when nothing has been entered. */
export function countedPercent(item: Pick<SchemeItem, "maxMarks" | "cap">, mark: Scored): number | null {
  if (mark?.absent) return 0;
  const percent = toPercent(mark?.score, item.maxMarks);
  // A mark above the maximum is a slip that Check marks points out.
  return percent == null ? null : Math.max(0, Math.min(percent, 100, item.cap ?? 100));
}

export type CaLine = { label: string; value: number; weight: number };
type RuleItem = Pick<SchemeItem, "kind" | "title" | "maxMarks" | "cap" | "share">;

/** CA, and how it came about. Null when there is nothing to go by. */
export function workOutCa<T extends RuleItem>(items: T[], markOf: (item: T) => Scored, rule: CaRule): { ca: number | null; lines: CaLine[] } {
  const zero = rule.blanks === "zero";
  const entries = items.filter((i) => i.kind !== "exam").flatMap((item) => {
    const percent = countedPercent(item, markOf(item)) ?? (zero ? 0 : null);
    return percent == null ? [] : [{ item, percent }];
  });
  const lines: CaLine[] = [];
  if (rule.method === "parts") {
    for (const part of rule.parts) {
      const values = entries.filter((e) => e.item.kind === part.kind).map((e) => e.percent).sort((a, b) => b - a);
      if (!values.length || !part.weight) continue;
      const kept = part.take === "best" ? values.slice(0, Math.max(1, part.count))
        : part.take === "drop" ? values.slice(0, Math.max(1, values.length - part.count)) : values;
      lines.push({ label: KIND_NAMES[part.kind].many, value: kept.reduce((a, b) => a + b, 0) / kept.length, weight: part.weight });
    }
  } else {
    for (const { item, percent } of entries) {
      const weight = rule.method === "each" ? item.share : item.maxMarks;
      if (weight > 0) lines.push({ label: item.title, value: percent, weight });
    }
  }
  const sum = lines.reduce((a, l) => a + l.weight, 0);
  // With blanks as zero the shares are out of 100. Otherwise what is there fills the whole.
  const whole = zero && rule.method !== "total" ? 100 : sum;
  if (!sum) return { ca: zero ? 0 : null, lines };
  return { ca: lines.reduce((a, l) => a + l.value * l.weight, 0) / whole, lines };
}

const list = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const lower = (kind: AssessKind, n: number) => (n === 1 ? KIND_NAMES[kind].one : KIND_NAMES[kind].many).toLowerCase();

/** The rule in words, for the teacher and for students. */
export function describeRule(items: RuleItem[], rule: CaRule): string {
  const counting = items.filter((i) => i.kind !== "exam");
  if (!counting.length) return "Nothing counts towards CA yet.";
  let how: string;
  if (rule.method === "total") how = "All the marks added up, as a percentage of all there is to get.";
  else if (rule.method === "each") how = `${list(counting.filter((i) => i.share > 0).map((i) => `${formatCa(i.share)}% from ${i.title}`))}.`;
  else {
    const parts = rule.parts.flatMap((p) => {
      const n = counting.filter((i) => i.kind === p.kind).length;
      if (!n || !p.weight) return [];
      const what = n === 1 ? `the ${lower(p.kind, 1)}`
        : p.take === "best" && p.count < n ? `the best ${p.count === 1 ? "" : `${p.count} `}of ${n} ${lower(p.kind, n)}`
        : p.take === "drop" ? `${n} ${lower(p.kind, n)} without the lowest${p.count === 1 ? "" : ` ${p.count}`}`
        : `all ${n} ${lower(p.kind, n)}`;
      return [`${formatCa(p.weight)}% from ${what}`];
    });
    how = parts.length ? `${list(parts)}.` : "";
  }
  const caps = counting.filter((i) => i.cap != null && i.cap < 100).map((i) => `${i.title} counts up to ${i.cap}%.`);
  return [how, ...caps, rule.blanks === "zero" ? "A mark not entered yet counts as zero." : "A mark not entered yet is left out."].filter(Boolean).join(" ");
}

export const MAX_OUT_OF = 1000;
export const MAX_OF_A_KIND = 30;
const between = (n: number, low: number, high: number) => Number.isFinite(n) && n >= low && n <= high;
const adds = (n: number) => Math.abs(n - 100) < 0.05;

/** Why this can't be saved, or null when it can. */
export function schemeProblem(items: (Omit<SchemeItem, "order"> & { order?: number | null })[], rule: CaRule): string | null {
  const seen = new Set<string>();
  for (const i of items) {
    const title = i.title.trim();
    if (!title) return `Give every ${KIND_NAMES[i.kind].one.toLowerCase()} a name.`;
    if (title.length > 40) return `Shorten the name “${title.slice(0, 40)}…”.`;
    if (seen.has(title.toLowerCase())) return `Two are called ${title}. Change one of the names.`;
    seen.add(title.toLowerCase());
    if (!Number.isInteger(i.maxMarks) || !between(i.maxMarks, 1, MAX_OUT_OF)) return `${title}: marks can be out of any whole number from 1 to ${MAX_OUT_OF}.`;
    if (i.cap != null && !between(i.cap, 1, 100)) return `${title}: the most it can count is from 1 to 100%.`;
  }
  for (const kind of KINDS) {
    if (items.filter((i) => i.kind === kind).length > MAX_OF_A_KIND) return `There can be at most ${MAX_OF_A_KIND} ${KIND_NAMES[kind].many.toLowerCase()}.`;
  }
  if (rule.needed != null && !between(rule.needed, 1, 100)) return "The CA needed for the exam is from 1 to 100%.";
  const counting = items.filter((i) => i.kind !== "exam");
  if (!counting.length || rule.method === "total") return null;
  if (rule.method === "each") {
    if (counting.some((i) => !between(i.share, 0, 100))) return "Give each one a share from 0 to 100%.";
    const sum = counting.reduce((a, i) => a + i.share, 0);
    return adds(sum) ? null : `The shares add up to ${formatCa(sum)}%. They need to make 100%.`;
  }
  let sum = 0;
  for (const kind of new Set(counting.map((i) => i.kind))) {
    const part = rule.parts.find((p) => p.kind === kind);
    const n = counting.filter((i) => i.kind === kind).length;
    const many = KIND_NAMES[kind].many;
    if (!part || !between(part.weight, 0, 100)) return `${many}: give them a share from 0 to 100%.`;
    if (part.take === "best" && (!Number.isInteger(part.count) || !between(part.count, 1, n))) return `${many}: choose the best 1 to ${n}.`;
    if (part.take === "drop" && (!Number.isInteger(part.count) || !between(part.count, 1, n - 1))) return n < 2 ? `${many}: there is only one, so none can be left out.` : `${many}: leave out from 1 to ${n - 1}.`;
    sum += part.weight;
  }
  return adds(sum) ? null : `The shares add up to ${formatCa(sum)}%. They need to make 100%.`;
}

const TAKES = ["all", "best", "drop"];
const num = (v: unknown) => (typeof v === "number" ? v : NaN);

/** Reads a rule from outside. Null when it has the wrong shape; the numbers are
 *  for schemeProblem to judge. */
export function readRule(value: unknown): CaRule | null {
  const r = value as Partial<CaRule> | null;
  if (!r || !["parts", "each", "total"].includes(r.method as string) || !["zero", "skip"].includes(r.blanks as string) || !Array.isArray(r.parts)) return null;
  if (r.parts.length > KINDS.length || !r.parts.every((p) => p && isKind(p.kind) && p.kind !== "exam" && TAKES.includes(p.take))) return null;
  if (new Set(r.parts.map((p) => p.kind)).size !== r.parts.length) return null;
  return {
    method: r.method as CaRule["method"],
    blanks: r.blanks as CaRule["blanks"],
    needed: r.needed == null ? null : num(r.needed),
    parts: r.parts.map((p) => ({ kind: p.kind, take: p.take, weight: num(p.weight), count: num(p.count) })),
  };
}
