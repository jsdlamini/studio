// Early warning signs: students who may need help, and why. Uses only work
// that is already marked or already due, so nobody is flagged for the future.
import { toPercent } from "@/lib/assessment-ca";
import { averageSoFar, type MarkItem, type MarkStudent, type Sheet } from "@/lib/mark-check";

export const LOW_AVERAGE = 50;
export const DROP = 20;

export type Overdue = { id: number; title: string; canStillHandIn: boolean; userIds: string[] };
/** `text` is for the lecturer, `message` for the student. */
export type Reason = { key: string; text: string; message: string };
export type EarlySign = { student: MarkStudent; average: number | null; reasons: Reason[] };

/** The newest mark of a kind against the average of the earlier ones. */
function drop(sheet: Sheet, items: MarkItem[], studentId: string): Reason[] {
  const marks = items.flatMap((item) => {
    const m = sheet.marks.find((x) => x.itemId === item.id && x.studentId === studentId);
    return m?.score != null ? [{ item, percent: toPercent(m.score, item.maxMarks) as number }] : [];
  });
  if (marks.length < 2) return [];
  const { item, percent } = marks[marks.length - 1];
  const earlier = marks.slice(0, -1).reduce((a, m) => a + m.percent, 0) / (marks.length - 1);
  if (earlier - percent < DROP) return [];
  const change = `from ${Math.round(earlier)}% to ${Math.round(percent)}% in ${item.title}`;
  return [{ key: `drop:${item.id}`, text: `Dropped ${change}`, message: `Your score dropped ${change}.` }];
}

export function earlySigns(sheet: Sheet, overdue: Overdue[]): EarlySign[] {
  const work = sheet.items.filter((i) => i.kind !== "exam");
  return sheet.students
    .map((student) => {
      const { studentId } = student;
      const average = averageSoFar(sheet, studentId);
      const reasons: Reason[] = [
        ...(average != null && average < LOW_AVERAGE
          ? [{ key: "low", text: `Average ${Math.floor(average)}% so far`, message: `Your average so far is ${Math.floor(average)}%.` }]
          : []),
        // Tests first, then practicals and the rest, each against its own kind.
        ...(["test", "practical", "quiz", "assignment", "project"] as const).flatMap((kind) => drop(sheet, work.filter((i) => i.kind === kind), studentId)),
        ...work
          .filter((i) => sheet.marks.some((m) => m.itemId === i.id && m.studentId === studentId && m.absent))
          .map((i) => ({ key: `absent:${i.id}`, text: `Absent from ${i.title}`, message: `You were marked absent from ${i.title}.` })),
        ...overdue
          .filter((o) => o.userIds.includes(student.userId))
          .map((o) => ({
            key: `late:${o.id}`,
            text: `Not handed in: ${o.title}`,
            message: o.canStillHandIn
              ? `You didn’t hand in “${o.title}” on time. You can still hand it in, so do it soon to avoid losing those marks.`
              : `You didn’t hand in “${o.title}” on time, and you risk losing those marks.`,
          })),
      ];
      return { student, average, reasons };
    })
    .filter((s) => s.reasons.length)
    .sort((a, b) => b.reasons.length - a.reasons.length || (a.average ?? 101) - (b.average ?? 101));
}

export type SignEmail = { subject: string; greeting: string; messages: string[]; closing: string };

/** The email a student gets. No marks in the subject, which shows on a locked phone. */
export function signEmail(course: { code: string; title: string }, firstName: string, messages: string[]): SignEmail {
  return {
    subject: `${course.code}: a note about your progress`,
    greeting: firstName ? `Hi ${firstName},` : "Hello,",
    messages,
    closing: `A little work now can still make a real difference in ${course.title}. If something is making it hard to keep up, talk to your lecturer.`,
  };
}
