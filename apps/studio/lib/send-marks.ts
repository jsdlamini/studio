// Sends an assignment's marks to a column of the marks table. A mark that is
// already there is never changed unless the teacher ticks to replace it.
import { decodeClassItemId, getAssessmentForClass, saveAssessmentForClass, type AssessMark } from "@/lib/assess-store";
import { classInsight } from "@/lib/assignments";
import { assignmentState, getClassWork, getExercises, type Assignment } from "@/lib/assignment-store";
import { db } from "@/lib/db";
import { listReports } from "@/lib/report-store";
import { getSittings } from "@/lib/timed-test-store";
import type { AssessKind } from "@/lib/assessment-ca";

export type SendRow = {
  studentId: string;
  name: string;
  /** What the student got in the assignment. Null: nothing was handed in. */
  got: number | null;
  /** The same mark, out of what the column is out of. */
  score: number;
  /** What the table has now, if anything. */
  now: { score: number | null; absent: boolean } | null;
};
export type SendPlan = {
  items: { id: number; title: string; kind: AssessKind; maxMarks: number; locked: boolean }[];
  itemId: number | null;
  outOf: number;
  rows: SendRow[];
  /** In the course, but in no practical group, so the table has no row for them. */
  noGroup: string[];
  /** Marked but not given back yet. Sending would tell the student too early. */
  notReturned: number;
  /** Why nothing can be sent yet, or null. */
  wait: string | null;
};

const round = (n: number) => Math.round(n * 100) / 100;

/** "Practical 3: loops" belongs in Practical 3. A timed test belongs with the tests. */
export function suggestItem(title: string, timed: boolean, items: { id: number; kind: AssessKind; title: string }[]): number | null {
  const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const named = items.filter((i) => words(title).includes(words(i.title))).sort((a, b) => b.title.length - a.title.length)[0];
  if (named) return named.id;
  const kind = timed ? "test" : "assignment";
  const same = items.filter((i) => i.kind === kind);
  return same.length === 1 ? same[0].id : null;
}

/** Who got what. Null for a student who handed nothing in. */
async function results(assignment: Assignment): Promise<{ outOf: number; got: Map<string, { name: string; mark: number | null }>; notReturned: number }> {
  if (assignment.kind === "report") {
    const rows = await listReports(assignment, "all");
    const waiting = rows.filter((r) => r.report && (!r.report.returnedAt || r.report.reopened));
    return {
      outOf: assignment.maxMarks ?? 100,
      got: new Map(rows.filter((r) => !waiting.includes(r)).map((r) => [r.userId, { name: r.name, mark: r.report?.score ?? null }])),
      notReturned: waiting.length,
    };
  }
  const { students, work } = await getClassWork(assignment);
  const insight = classInsight(await getExercises(assignment.id), students, work, Date.now(), assignment.partMarks);
  return {
    outOf: insight.maxMark,
    got: new Map(insight.marks.map((m) => [m.userId, { name: m.name, mark: m.cells.some((c) => c !== "none") ? m.mark : null }])),
    notReturned: 0,
  };
}

/** A timed test is marked in the background, so its marks may not be complete yet. */
async function testNotReady(assignment: Assignment): Promise<string | null> {
  if (assignment.timeLimitMinutes === null) return null;
  const { sittings, waiting } = await getSittings(assignment.id);
  if (Object.values(sittings).some((s) => s.status === "writing")) return "A student is still writing this test.";
  return waiting ? "Studio is still marking this test. Try again in a minute." : null;
}

export async function planMarks(assignment: Assignment, wanted: number | null): Promise<SendPlan> {
  const sheet = await getAssessmentForClass(assignment.courseId);
  const locked = new Set(sheet.lockedItemIds);
  const items = sheet.items.map((i) => ({ id: i.id, title: i.title, kind: i.kind, maxMarks: i.maxMarks, locked: locked.has(i.id) }));
  const last = sheet.items.find((i) => `${i.kind}:${i.order}` === assignment.markItem)?.id;
  const itemId = wanted ?? last ?? suggestItem(assignment.title, assignment.timeLimitMinutes !== null, items);
  const item = items.find((i) => i.id === itemId);
  const { outOf, got, notReturned } = await results(assignment);
  const inGroup = new Map(sheet.students.map((s) => [s.userId, s]));
  const table = new Map(sheet.marks.map((m) => [`${m.itemId}:${m.studentId}`, m]));
  const state = assignmentState(assignment, Date.now());
  const rows: SendRow[] = [];
  for (const [userId, g] of got) {
    const s = inGroup.get(userId);
    if (!s || !item || !outOf) continue;
    const now = table.get(`${item.id}:${s.studentId}`);
    rows.push({
      studentId: s.studentId, name: `${s.name} ${s.surname}`.trim() || g.name, got: g.mark,
      score: round(((g.mark ?? 0) * item.maxMarks) / outOf),
      now: now ? { score: now.score, absent: now.absent === true } : null,
    });
  }
  return {
    items, itemId: item?.id ?? null, outOf, rows, notReturned,
    noGroup: [...got].filter(([id, g]) => !inGroup.has(id) && g.mark != null).map(([, g]) => g.name),
    // Students could see a test's marks while others are still writing it.
    wait: state === "upcoming" ? "This has not opened yet." : state === "open" && assignment.dueAt ? "You can send the marks once the deadline has passed." : await testNotReady(assignment),
  };
}

export type SendChoice = {
  itemId: number;
  /** Give the students who handed nothing in a zero. */
  zeros: boolean;
  /** Student numbers whose mark in the table may be replaced, each with the mark
   *  the teacher saw there. Null means absent. */
  replace: Record<string, number | null>;
};

/** Saves the marks, as worked out now. Returns how many were saved. */
export async function sendMarks(assignment: Assignment, choice: SendChoice): Promise<{ ok: true; sent: number } | { ok: false; error: string }> {
  const plan = await planMarks(assignment, choice.itemId);
  if (plan.wait) return { ok: false, error: plan.wait };
  if (plan.itemId == null) return { ok: false, error: "Choose where the marks go." };
  const marks: AssessMark[] = [];
  for (const r of plan.rows) {
    if (r.got == null && !choice.zeros) continue;
    if (r.now) {
      if (!r.now.absent && r.now.score === r.score) continue;
      // Somebody may have typed another mark since: that one stays.
      if (!Object.hasOwn(choice.replace, r.studentId) || choice.replace[r.studentId] !== r.now.score) continue;
    }
    marks.push({ itemId: plan.itemId, studentId: r.studentId, score: r.score });
  }
  if (marks.length) {
    const saved = await saveAssessmentForClass(marks, assignment.courseId);
    if (!saved.ok) return saved;
  }
  const { kind, order } = decodeClassItemId(plan.itemId);
  await db.query(`UPDATE wiserfiles_problem_sets SET mark_item = $2 WHERE id = $1`, [assignment.id, `${kind}:${order}`]);
  return { ok: true, sent: marks.length };
}
