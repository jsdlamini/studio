// Tells students about their own early warning signs by email, for courses
// whose lecturer has turned it on.
import { decodeClassItemId, getAssessmentForClass } from "@/lib/assess-store";
import { db, ensureMigrated, inTransaction } from "@/lib/db";
import { earlySigns, signEmail, type EarlySign, type Overdue, type SignEmail } from "@/lib/early-signs";
import { courseLook } from "@/lib/course-look";
import { emailReady, sendEmail } from "@/lib/email";
import { box, button, courseTheme, emailPage, escapeHtml, paragraph, siteUrl } from "@/lib/email-look";
import type { Sheet } from "@/lib/mark-check";
import { getStudentMarksVisibility, isCaVisible, isSessionVisible, type StudentMarksVisibility } from "@/lib/student-marks-visibility";
import { getEmailsForUsers } from "@/lib/user-roles";

/** Time to notice and correct a wrong mark before the student hears about it. */
export const WAIT_MINUTES = 60;
/** For each course, in any 24 hours. The rest wait for the next day. */
export const DAILY_LIMIT = 10;
const MAX_TRIES = 5;
const CHECK_EVERY = 10 * 60_000;

/** Assignments past their due date, with the students who sent nothing in.
 *  Someone who joined after that date could not have done it. */
async function overdueWork(courseId: number): Promise<Overdue[]> {
  const r = await db.query(
    `SELECT p.id, p.title, p.allow_late, array_agg(DISTINCT m.user_id) AS user_ids
     FROM wiserfiles_problem_sets p
     JOIN wiserfiles_groups g ON g.course_id = p.course_id
     JOIN wiserfiles_group_members m ON m.group_id = g.id AND m.joined_at < p.due_at
     WHERE p.course_id = $1 AND p.due_at < NOW()
       AND (p.kind = 'report' OR EXISTS (SELECT 1 FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = p.id))
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_reports r WHERE r.problem_set_id = p.id AND r.user_id = m.user_id)
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_assignment_work w WHERE w.problem_set_id = p.id AND w.user_id = m.user_id)
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_test_sittings s WHERE s.problem_set_id = p.id AND s.user_id = m.user_id AND s.started_at IS NOT NULL)
     GROUP BY p.id, p.title, p.allow_late, p.due_at ORDER BY p.due_at`,
    [courseId]
  );
  return r.rows.map((x) => ({ id: Number(x.id), title: String(x.title), canStillHandIn: x.allow_late === true, userIds: x.user_ids as string[] }));
}

/** Only what the student may already see in Studio. */
function forStudents(sheet: Sheet, overdue: Overdue[], shown: StudentMarksVisibility): EarlySign[] {
  const visible = (itemId: number) => {
    const { kind, order } = decodeClassItemId(itemId);
    return isSessionVisible(kind, order, shown);
  };
  return earlySigns({ ...sheet, marks: sheet.marks.filter((m) => visible(m.itemId)) }, overdue)
    .map((s) => ({ ...s, reasons: s.reasons.filter((r) => r.key !== "low" || isCaVisible(shown)) }))
    .filter((s) => s.reasons.length);
}

const courseLink = (courseId: number) => `${siteUrl()}/course/${courseId}`;

export type SignsView = {
  total: number;
  signs: (EarlySign & { emailedAt: string | null })[];
  emails: { on: boolean; ready: boolean; example: { subject: string; html: string } | null };
};

/** For the lecturer. */
export async function getSigns(courseId: number): Promise<SignsView> {
  await ensureMigrated();
  const [sheet, overdue, shown] = await Promise.all([getAssessmentForClass(courseId), overdueWork(courseId), getStudentMarksVisibility()]);
  const course = (await db.query(`SELECT code, title, sign_emails FROM wiserfiles_courses WHERE id = $1`, [courseId])).rows[0];
  const sent = await db.query(`SELECT user_id, MAX(sent_at) AS at FROM wiserfiles_sign_emails WHERE course_id = $1 AND sent_at IS NOT NULL GROUP BY user_id`, [courseId]);
  const sentAt = new Map(sent.rows.map((x) => [x.user_id as string, new Date(x.at).toISOString()]));
  const first = forStudents(sheet, overdue, shown)[0];
  const about = { id: courseId, code: String(course.code), title: String(course.title) };
  const example = first ? signEmail(about, first.student.name, first.reasons.map((r) => r.message)) : null;
  return {
    total: sheet.students.length,
    signs: earlySigns(sheet, overdue).map((s) => ({ ...s, emailedAt: sentAt.get(s.student.userId) ?? null })),
    emails: {
      on: course.sign_emails === true,
      ready: emailReady(),
      example: example ? { subject: example.subject, html: toHtml(example, about, courseLink(courseId)) } : null,
    },
  };
}

export async function setSignEmails(courseId: number, on: boolean): Promise<void> {
  await ensureMigrated();
  await db.query(`UPDATE wiserfiles_courses SET sign_emails = $2 WHERE id = $1`, [courseId, on]);
  // Turned off: whatever was still waiting is not sent later.
  if (!on) await db.query(`DELETE FROM wiserfiles_sign_emails WHERE course_id = $1 AND sent_at IS NULL`, [courseId]);
}

export function toHtml(email: SignEmail, course: { id: number; code: string; title: string }, courseUrl: string): string {
  const theme = courseTheme(courseLook(course));
  return emailPage({
    // No marks in the preview either: it shows on a locked phone.
    theme, title: "A note about your progress", under: `${course.title}, ${course.code}`, preview: "A short note from Studio, with a way to catch up.",
    content: paragraph(escapeHtml(email.greeting))
      + box(email.messages.map((m, i) => `<p style="margin:${i ? "12px 0 0" : "0"};font-weight:600">${escapeHtml(m)}</p>`).join("\n"), theme)
      + paragraph(escapeHtml(email.closing)) + button(courseUrl, "Open your course", theme.buttons[0]),
    footer: "Studio sent this because you are in this course. Only you and your lecturers can see your marks.",
  });
}
const toText = (e: SignEmail, url: string) => [e.greeting, ...e.messages, e.closing, `Open your course: ${url}`].join("\n\n");

type Send = typeof sendEmail;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Marks a student's due warnings as sent before sending them, so that two
 *  rounds at once can't both send, or pass the limit together. */
async function claim(courseId: number, userId: string): Promise<string[] | "limit"> {
  return inTransaction(async (tx) => {
    await tx.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 FOR UPDATE`, [courseId]);
    const sent = await tx.query(
      `SELECT COUNT(DISTINCT (user_id, sent_at))::int AS n FROM wiserfiles_sign_emails WHERE course_id = $1 AND sent_at > NOW() - INTERVAL '24 hours'`,
      [courseId]
    );
    if (Number(sent.rows[0].n) >= DAILY_LIMIT) return "limit";
    const claimed = await tx.query(
      `UPDATE wiserfiles_sign_emails SET sent_at = NOW(), tries = tries + 1
       WHERE course_id = $1 AND user_id = $2 AND sent_at IS NULL AND tries < $3 AND first_seen <= NOW() - $4 * INTERVAL '1 minute'
       RETURNING sign`,
      [courseId, userId, MAX_TRIES, WAIT_MINUTES]
    );
    return claimed.rows.map((x) => x.sign as string);
  });
}

/** One round for a course: notes new warnings, drops the ones that were
 *  corrected, and emails each student once about those that have stood long
 *  enough, those with the most warnings first, up to the daily limit. Resolves to how many emails went out. */
export async function emailCourse(courseId: number, send: Send = sendEmail, gapMs = 600): Promise<number> {
  await ensureMigrated();
  const course = (await db.query(
    `SELECT code, title FROM wiserfiles_courses WHERE id = $1 AND sign_emails
       AND (opens_at IS NULL OR opens_at <= NOW()) AND (closes_at IS NULL OR closes_at > NOW())`, [courseId])).rows[0];
  if (!course) return 0;
  const [sheet, overdue, shown] = await Promise.all([getAssessmentForClass(courseId), overdueWork(courseId), getStudentMarksVisibility()]);
  const signs = forStudents(sheet, overdue, shown);
  const rows = signs.flatMap((s) => s.reasons.map((r) => ({ user: s.student.userId, key: r.key, message: r.message })));
  const lists = [rows.map((r) => r.user), rows.map((r) => r.key), rows.map((r) => r.message)];
  // Behind the same lock as claim(): two rounds at once would otherwise lock
  // each other's rows in a different order and one would be thrown out.
  await inTransaction(async (tx) => {
    await tx.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 FOR UPDATE`, [courseId]);
    await tx.query(
      `DELETE FROM wiserfiles_sign_emails e WHERE e.course_id = $1 AND e.sent_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM unnest($2::text[], $3::text[]) AS x(user_id, sign) WHERE x.user_id = e.user_id AND x.sign = e.sign)`,
      [courseId, lists[0], lists[1]]
    );
    // A mark that changed starts its wait again.
    await tx.query(
      `INSERT INTO wiserfiles_sign_emails AS e (course_id, user_id, sign, message)
       SELECT $1, x.* FROM unnest($2::text[], $3::text[], $4::text[]) AS x
       ON CONFLICT (course_id, user_id, sign) DO UPDATE SET message = EXCLUDED.message, first_seen = NOW()
       WHERE e.sent_at IS NULL AND e.message <> EXCLUDED.message`,
      [courseId, ...lists]
    );
  });
  const due = await db.query(
    `SELECT DISTINCT user_id FROM wiserfiles_sign_emails
     WHERE course_id = $1 AND sent_at IS NULL AND tries < $2 AND first_seen <= NOW() - $3 * INTERVAL '1 minute'`,
    [courseId, MAX_TRIES, WAIT_MINUTES]
  );
  if (!due.rows.length) return 0;
  const waiting = new Set(due.rows.map((x) => x.user_id as string));
  const users = signs.map((s) => s.student.userId).filter((id) => waiting.has(id));
  const people = await getEmailsForUsers(users);
  const url = courseLink(courseId);
  const about = { id: courseId, code: String(course.code), title: String(course.title) };
  let count = 0;
  for (const userId of users) {
    const claimed = await claim(courseId, userId);
    if (claimed === "limit") break;
    if (!claimed.length) continue;
    const keys = new Set(claimed);
    const sign = signs.find((s) => s.student.userId === userId);
    const to = people.get(userId)?.email;
    let detail = "No email address.";
    if (sign && to) {
      const email = signEmail(about, sign.student.name, sign.reasons.filter((r) => keys.has(r.key)).map((r) => r.message));
      const result = await send({ to, subject: email.subject, html: toHtml(email, about, url), text: toText(email, url) });
      if (result.ok) {
        count += 1;
        await pause(gapMs); // Resend takes two a second.
        continue;
      }
      detail = result.detail;
    }
    console.error(`[sign-emails] course ${courseId}: not sent. ${detail}`);
    await inTransaction(async (tx) => {
      await tx.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 FOR UPDATE`, [courseId]);
      await tx.query(`UPDATE wiserfiles_sign_emails SET sent_at = NULL WHERE course_id = $1 AND user_id = $2 AND sign = ANY($3)`, [courseId, userId, [...keys]]);
    });
  }
  return count;
}

let running = false;
async function round(): Promise<void> {
  if (running || !emailReady()) return;
  running = true;
  try {
    await ensureMigrated();
    const courses = await db.query(`SELECT id FROM wiserfiles_courses WHERE sign_emails ORDER BY id`);
    for (const c of courses.rows) await emailCourse(Number(c.id)).catch((error) => console.error("[sign-emails]", error));
  } catch (error) {
    console.error("[sign-emails]", error);
  } finally {
    running = false;
  }
}

/** Checks every ten minutes for as long as the server runs. */
export function startSignEmails(): void {
  setInterval(() => void round(), CHECK_EVERY).unref();
}
