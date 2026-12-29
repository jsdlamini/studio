// Early warning signs: students who may need help, and why. Uses only work
// that is already marked or already due, so nobody is flagged for the future.
import { toPercent } from "@/lib/assessment-ca";
import { averageSoFar, type MarkItem, type MarkStudent, type Sheet } from "@/lib/mark-check";

export const LOW_AVERAGE = 50;
export const DROP = 20;

export type Overdue = { title: string; userIds: string[] };
export type EarlySign = { student: MarkStudent; average: number | null; reasons: string[] };

/** The newest mark of a kind against the average of the earlier ones. */
function drop(sheet: Sheet, items: MarkItem[], studentId: string): string | null {
  const marks = items.flatMap((item) => {
    const m = sheet.marks.find((x) => x.itemId === item.id && x.studentId === studentId);
    return m?.score != null ? [{ title: item.title, percent: toPercent(m.score, item.maxMarks) as number }] : [];
  });
  if (marks.length < 2) return null;
  const last = marks[marks.length - 1];
  const earlier = marks.slice(0, -1).reduce((a, m) => a + m.percent, 0) / (marks.length - 1);
  return earlier - last.percent >= DROP ? `Dropped from ${Math.round(earlier)}% to ${Math.round(last.percent)}% in ${last.title}` : null;
}

export function earlySigns(sheet: Sheet, overdue: Overdue[]): EarlySign[] {
  const work = [...sheet.practicals, ...sheet.tests];
  return sheet.students
    .map((student) => {
      const { studentId } = student;
      const average = averageSoFar(sheet, studentId);
      const absent = work.filter((i) => sheet.marks.some((m) => m.itemId === i.id && m.studentId === studentId && m.absent)).map((i) => i.title);
      const late = overdue.filter((o) => o.userIds.includes(student.userId)).map((o) => o.title);
      const reasons = [
        average != null && average < LOW_AVERAGE ? `Average ${Math.floor(average)}% so far` : null,
        drop(sheet, sheet.tests, studentId),
        drop(sheet, sheet.practicals, studentId),
        absent.length ? `Absent from ${absent.join(", ")}` : null,
        late.length ? `Not handed in: ${late.join(", ")}` : null,
      ].filter((r): r is string => r !== null);
      return { student, average, reasons };
    })
    .filter((s) => s.reasons.length)
    .sort((a, b) => b.reasons.length - a.reasons.length || (a.average ?? 101) - (b.average ?? 101));
}
