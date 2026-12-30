// Emails students before a deadline and when the lecturer posts a notice, and
// keeps each person's calendar link. The words are in lib/reminder-text.ts.
import { randomBytes } from "node:crypto";
import { db, ensureMigrated } from "@/lib/db";
import { emailReady, sendEmail } from "@/lib/email";
import { mySessions } from "@/lib/course-teaching";
import { deadlineEmail, noticeEmail, toMessage, type CalendarEvent, type Course, type Due, type Reminder } from "@/lib/reminder-text";
import { siteUrl } from "@/lib/email-look";
import { HOURS_BEFORE } from "@/lib/reminder-times";
import { getEmailsForUsers } from "@/lib/user-roles";

const MAX_TRIES = 5;
const EVERY_MINUTE = 60_000;
/** Deadlines need no more than this; notices are looked at every minute. */
const DEADLINE_ROUNDS = 10;
/** A notice that could not go out by then is old news. */
const NOTICE_DAYS = 3;
/** After the mail service says no to everyone, such as at the plan's limit. */
const SERVICE_PAUSE = 15 * 60_000;

const OPEN = `(co.opens_at IS NULL OR co.opens_at <= NOW()) AND (co.closes_at IS NULL OR co.closes_at > NOW())`;
/** Students see the name and time of a test before it opens, but nothing else. */
const SHOWN = `(ps.opens_at IS NULL OR ps.opens_at <= NOW() OR ps.time_limit_minutes IS NOT NULL)`;
const WANTS_EMAIL = `NOT EXISTS (SELECT 1 FROM wiserfiles_reminder_prefs p WHERE p.user_id = e.user_id AND NOT p.emails)`;

// ── Each person's own choices and links ──

export type Prefs = { emails: boolean; stopToken: string; calendarToken: string };
const newToken = () => randomBytes(24).toString("base64url");

export async function getPrefs(userId: string): Promise<Prefs> {
  await ensureMigrated();
  await db.query(`INSERT INTO wiserfiles_reminder_prefs (user_id, stop_token, calendar_token) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING`, [userId, newToken(), newToken()]);
  const r = (await db.query(`SELECT emails, stop_token, calendar_token FROM wiserfiles_reminder_prefs WHERE user_id = $1`, [userId])).rows[0];
  return { emails: r.emails === true, stopToken: String(r.stop_token), calendarToken: String(r.calendar_token) };
}

export async function setMyEmails(userId: string, on: boolean): Promise<void> {
  await getPrefs(userId);
  await db.query(`UPDATE wiserfiles_reminder_prefs SET emails = $2 WHERE user_id = $1`, [userId, on]);
}

/** The old calendar link stops working. */
export async function newCalendarLink(userId: string): Promise<void> {
  await getPrefs(userId);
  await db.query(`UPDATE wiserfiles_reminder_prefs SET calendar_token = $2 WHERE user_id = $1`, [userId, newToken()]);
}

/** Emails about courses and about comments are stopped apart from each other. */
export type EmailKind = "courses" | "comments";
export const emailKind = (about: unknown): EmailKind => (about === "comments" ? "comments" : "courses");

/** For the link in an email. Null when the token is not one of ours. */
export async function emailsByToken(token: string, kind: EmailKind, set?: boolean): Promise<boolean | null> {
  if (!token) return null;
  await ensureMigrated();
  const column = kind === "comments" ? "comment_emails" : "emails";
  const r = set === undefined
    ? await db.query(`SELECT ${column} AS wanted FROM wiserfiles_reminder_prefs WHERE stop_token = $1`, [token])
    : await db.query(`UPDATE wiserfiles_reminder_prefs SET ${column} = $2 WHERE stop_token = $1 RETURNING ${column} AS wanted`, [token, set]);
  return r.rows.length ? r.rows[0].wanted === true : null;
}

export const calendarUrl = (token: string) => `${siteUrl()}/api/calendar/${token}.ics`;

/** Deadlines and online classes of the courses this person is in and that are
 *  open now. Null when the link is not valid (any more). */
export async function calendarFor(token: string): Promise<CalendarEvent[] | null> {
  await ensureMigrated();
  const owner = await db.query(`SELECT user_id FROM wiserfiles_reminder_prefs WHERE calendar_token = $1`, [token]);
  if (!owner.rows.length) return null;
  const userId = String(owner.rows[0].user_id);
  const [work, sessions] = await Promise.all([
    db.query(
      `SELECT ps.id, ps.title, ps.opens_at, ps.time_limit_minutes, LEAST(ps.due_at, co.closes_at) AS due, co.id AS course_id, co.code FROM wiserfiles_problem_sets ps JOIN wiserfiles_courses co ON co.id = ps.course_id
       WHERE ps.due_at IS NOT NULL AND ${SHOWN} AND ${OPEN}
         AND (co.owner_id = $1 OR EXISTS (SELECT 1 FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
           WHERE c.course_id = co.id AND e.user_id = $1 AND e.status = 'active'))
       ORDER BY due, ps.id`,
      [userId]
    ),
    mySessions(userId),
  ]);
  return [
    ...work.rows.flatMap((w) => {
      const url = `${siteUrl()}/course/${w.course_id}/assignment/${w.id}`;
      const at = (uid: string, what: string, start: string, about = `Open the assignment: ${url}`) => ({ uid, title: `${w.code}: ${w.title} ${what}`, about, url, start: new Date(start) });
      if (w.time_limit_minutes == null) return [at(`assignment-${w.id}`, "is due", w.due)];
      const about = `A timed test. You have ${w.time_limit_minutes} minutes once you start: ${url}`;
      return [...(w.opens_at ? [at(`test-opens-${w.id}`, "opens", w.opens_at, about)] : []), at(`assignment-${w.id}`, "closes", w.due, about)];
    }),
    ...sessions.map((s) => ({
      uid: `class-${s.id}`, title: `${s.courseCode}: ${s.title}`, about: `Join: ${s.link}`, url: s.link, start: new Date(s.startsAt), minutes: s.minutes,
      weekly: s.weekly ? { until: s.until ? new Date(s.until) : null } : undefined,
    })),
  ];
}

// ── The lecturer's side ──

export type CourseReminders = { on: boolean; ready: boolean; students: number; example: { subject: string; html: string } };

async function courseOf(courseId: number): Promise<Course & { on: boolean }> {
  const r = (await db.query(`SELECT code, title, reminder_emails FROM wiserfiles_courses WHERE id = $1`, [courseId])).rows[0];
  return { id: courseId, code: String(r.code), title: String(r.title), on: r.reminder_emails === true };
}

const kindOf = (r?: Record<string, unknown>): Pick<Due, "report" | "test"> => ({
  report: r?.kind === "report",
  test: r?.time_limit_minutes == null ? null : { opensAt: r.opens_at ? new Date(r.opens_at as string).toISOString() : null, minutes: Number(r.time_limit_minutes) },
});

/** What a student would get, about the next assignment or a made-up one. */
async function example(course: Course, name: string): Promise<Reminder> {
  const next = (await db.query(
    `SELECT ps.id, ps.title, ps.due_at, ps.opens_at, ps.allow_late, ps.kind, ps.time_limit_minutes, CASE WHEN ps.kind = 'report' THEN 1 ELSE (SELECT COUNT(*)::int FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = ps.id) END AS total
     FROM wiserfiles_problem_sets ps WHERE ps.course_id = $1 AND ps.due_at > NOW() ORDER BY ps.due_at LIMIT 1`, [course.id])).rows[0];
  const at = next ? new Date(next.due_at) : new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 23 * 3_600_000);
  const work: Due = { id: Number(next?.id ?? 0), title: String(next?.title ?? "Practical 3: loops"), dueAt: at.toISOString(), allowLate: next?.allow_late === true, solved: 0, total: Number(next?.total) || 4, ...kindOf(next) };
  const email = deadlineEmail(course, name, [work], new Date(at.getTime() - HOURS_BEFORE * 3_600_000));
  return next ? email : { ...email, action: { ...email.action, url: `${siteUrl()}/course/${course.id}` } };
}

export async function courseReminders(courseId: number): Promise<CourseReminders> {
  await ensureMigrated();
  const course = await courseOf(courseId);
  const students = await db.query(
    `SELECT COUNT(DISTINCT e.user_id)::int AS n FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
     WHERE c.course_id = $1 AND e.status = 'active' AND e.role = 'student' AND ${WANTS_EMAIL}`, [courseId]);
  const shown = toMessage(await example(course, "Thandi"), course, "example");
  return { on: course.on, ready: emailReady(), students: Number(students.rows[0].n), example: { subject: shown.subject, html: shown.html } };
}

export async function setCourseReminders(courseId: number, on: boolean): Promise<void> {
  await ensureMigrated();
  await db.query(`UPDATE wiserfiles_courses SET reminder_emails = $2 WHERE id = $1`, [courseId, on]);
}

/** The example, to the lecturer's own address only. Resolves to that address. */
export async function sendTest(courseId: number, userId: string): Promise<{ sentTo: string } | { error: string }> {
  const me = (await getEmailsForUsers([userId])).get(userId);
  if (!me?.email) return { error: "Your account has no email address." };
  const course = await courseOf(courseId);
  const result = await sendEmail({ to: me.email, ...toMessage(await example(course, me.name), course, (await getPrefs(userId)).stopToken) });
  if (result.ok) return { sentTo: me.email };
  console.error(`[reminders] test not sent. ${result.detail}`);
  return { error: result.quota ? "The email plan has reached its limit for now. Try again tomorrow." : "The email could not be sent. Try again shortly." };
}

// ── Sending ──

type Send = typeof sendEmail;
/** The same student, one email: several assignments go together. */
type Job = { kind: "deadline" | "notice"; course: Course; userId: string; items: { id: number; dueAt: string | null }[]; write: (name: string) => Reminder };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Marks the email as sent before sending it, so that two rounds at once can't
 *  both send it. False when there is nothing (left) to send. */
async function claim(job: Job, id: number, dueAt: string | null): Promise<boolean> {
  const r = await db.query(
    `INSERT INTO wiserfiles_reminder_emails AS r (kind, item_id, user_id, course_id, due_at, tries, sent_at)
     SELECT $1, $2, $3, $4, $5::timestamptz, 1, NOW()
     WHERE $1 = 'deadline' OR EXISTS (SELECT 1 FROM wiserfiles_course_notices n WHERE n.id = $2)
     ON CONFLICT (kind, item_id, user_id) DO UPDATE SET sent_at = NOW(), due_at = EXCLUDED.due_at,
       tries = CASE WHEN r.sent_at IS NULL THEN r.tries + 1 ELSE 1 END
     WHERE (r.sent_at IS NULL AND r.tries < ${MAX_TRIES}) OR (r.due_at <> EXCLUDED.due_at AND r.sent_at < NOW() - INTERVAL '12 hours')
     RETURNING 1`,
    [job.kind, id, job.userId, job.course.id, dueAt]
  );
  return r.rows.length > 0;
}

const release = (job: Job, ids: number[], countTry: boolean) =>
  db.query(
    `UPDATE wiserfiles_reminder_emails SET sent_at = NULL, tries = tries - $4 WHERE kind = $1 AND item_id = ANY($2::int[]) AND user_id = $3`,
    [job.kind, ids, job.userId, countTry ? 0 : 1]
  );

/** Resolves to how many went out, and whether the mail service stopped it. */
async function sendAll(jobs: Job[], send: Send, gapMs: number): Promise<{ sent: number; stopped: boolean }> {
  let sent = 0;
  const people = await getEmailsForUsers([...new Set(jobs.map((j) => j.userId))]);
  // No names at all: the accounts service is down. Nobody loses a try for that.
  if (!people.size) return { sent, stopped: false };
  for (const job of jobs) {
    const claimed: number[] = [];
    for (const item of job.items) if (await claim(job, item.id, item.dueAt)) claimed.push(item.id);
    if (!claimed.length) continue;
    const person = people.get(job.userId);
    let result: Awaited<ReturnType<Send>> = { ok: false, detail: "No email address." };
    try {
      if (person?.email) result = await send({ to: person.email, key: `${job.kind}-${job.userId}-${claimed.join("-")}-${job.items[0].dueAt ?? ""}`, ...toMessage(job.write(person.name), job.course, (await getPrefs(job.userId)).stopToken) });
    } catch (error) {
      result = { ok: false, detail: error instanceof Error ? error.message : "Not sent." };
    }
    if (result.ok) {
      sent += 1;
      await pause(gapMs);
      continue;
    }
    console.error(`[reminders] ${job.kind} in course ${job.course.id}: not sent. ${result.detail}`);
    await release(job, claimed, !result.later);
    if (result.later) return { sent, stopped: true };
  }
  return { sent, stopped: false };
}

/** Everyone with an unfinished assignment due in the next 24 hours. */
async function deadlineJobs(): Promise<Job[]> {
  const rows = (await db.query(
    `WITH work AS (
       SELECT ps.id, ps.title, ps.course_id, co.code, co.title AS course, date_trunc('milliseconds', LEAST(ps.due_at, co.closes_at)) AS due,
              ps.allow_late AND (co.closes_at IS NULL OR co.closes_at > ps.due_at) AS allow_late,
              ps.kind, ps.time_limit_minutes, ps.opens_at, CASE WHEN ps.kind = 'report' THEN 1 ELSE (SELECT COUNT(*)::int FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = ps.id) END AS total
       FROM wiserfiles_problem_sets ps JOIN wiserfiles_courses co ON co.id = ps.course_id
       WHERE co.reminder_emails AND ${OPEN} AND ps.due_at > NOW() AND ${SHOWN}
         AND LEAST(ps.due_at, co.closes_at) <= NOW() + INTERVAL '${HOURS_BEFORE} hours'
     ), who AS (
       SELECT DISTINCT w.*, e.user_id,
              CASE WHEN w.kind = 'report' THEN (SELECT COUNT(*)::int FROM wiserfiles_reports h WHERE h.problem_set_id = w.id AND h.user_id = e.user_id AND NOT h.reopened)
              ELSE (SELECT COUNT(*)::int FROM wiserfiles_assignment_work a JOIN wiserfiles_problem_set_challenges x ON x.problem_set_id = a.problem_set_id AND x.challenge_id = a.challenge_id
               WHERE a.problem_set_id = w.id AND a.user_id = e.user_id AND a.tests_total > 0 AND a.best_passed = a.tests_total) END AS solved
       FROM work w JOIN wiserfiles_cohorts c ON c.course_id = w.course_id JOIN wiserfiles_enrollments e ON e.cohort_id = c.id
       WHERE e.status = 'active' AND e.role = 'student' AND ${WANTS_EMAIL}
         -- A test that was started is done, whatever the answers were.
         AND NOT EXISTS (SELECT 1 FROM wiserfiles_test_sittings s WHERE s.problem_set_id = w.id AND s.user_id = e.user_id AND s.started_at IS NOT NULL)
     )
     SELECT who.* FROM who LEFT JOIN wiserfiles_reminder_emails r ON r.kind = 'deadline' AND r.item_id = who.id AND r.user_id = who.user_id
     WHERE solved < total AND (r.user_id IS NULL OR (r.sent_at IS NULL AND r.tries < ${MAX_TRIES}) OR (r.due_at <> who.due AND r.sent_at < NOW() - INTERVAL '12 hours'))
     ORDER BY who.due, who.id, who.user_id`
  )).rows;
  const byStudent = new Map<string, { course: Course; userId: string; work: Due[] }>();
  for (const x of rows) {
    const key = `${x.course_id}:${x.user_id}`;
    const one = byStudent.get(key) ?? { course: { id: Number(x.course_id), code: String(x.code), title: String(x.course) }, userId: String(x.user_id), work: [] };
    one.work.push({ id: Number(x.id), title: String(x.title), dueAt: new Date(x.due).toISOString(), allowLate: x.allow_late === true, solved: Number(x.solved), total: Number(x.total), ...kindOf(x) });
    byStudent.set(key, one);
  }
  return [...byStudent.values()].map(({ course, userId, work }) => ({
    kind: "deadline", course, userId, items: work.map((w) => ({ id: w.id, dueAt: w.dueAt })), write: (name) => deadlineEmail(course, name, work),
  }));
}

async function noticeJobs(): Promise<Job[]> {
  const rows = (await db.query(
    `SELECT DISTINCT n.id, n.body, n.email_at, co.id AS course_id, co.code, co.title, e.user_id
     FROM wiserfiles_course_notices n JOIN wiserfiles_courses co ON co.id = n.course_id
     JOIN wiserfiles_cohorts c ON c.course_id = co.id JOIN wiserfiles_enrollments e ON e.cohort_id = c.id
     LEFT JOIN wiserfiles_reminder_emails r ON r.kind = 'notice' AND r.item_id = n.id AND r.user_id = e.user_id
     WHERE n.email_at <= NOW() AND n.email_at > NOW() - INTERVAL '${NOTICE_DAYS} days' AND ${OPEN}
       AND e.status = 'active' AND e.role = 'student' AND e.joined_at <= n.email_at AND ${WANTS_EMAIL}
       AND (r.user_id IS NULL OR (r.sent_at IS NULL AND r.tries < ${MAX_TRIES}))
     ORDER BY n.email_at, n.id, e.user_id`
  )).rows;
  return rows.map((x) => {
    const course = { id: Number(x.course_id), code: String(x.code), title: String(x.title) };
    return { kind: "notice", course, userId: String(x.user_id), items: [{ id: Number(x.id), dueAt: null }], write: () => noticeEmail(course, String(x.body)) };
  });
}

export async function sendDeadlineReminders(send: Send = sendEmail, gapMs = 250) {
  await ensureMigrated();
  const jobs = await deadlineJobs();
  return jobs.length ? sendAll(jobs, send, gapMs) : { sent: 0, stopped: false };
}

export async function sendNotices(send: Send = sendEmail, gapMs = 250) {
  await ensureMigrated();
  const jobs = await noticeJobs();
  return jobs.length ? sendAll(jobs, send, gapMs) : { sent: 0, stopped: false };
}

let running = false;
let rounds = 0;
let quietUntil = 0;
type Round = () => Promise<{ stopped: boolean }>;
async function round(others: Round[]): Promise<void> {
  if (running || !emailReady() || Date.now() < quietUntil) return;
  running = true;
  try {
    // Deadlines first: a notice can still be read tomorrow.
    const first = rounds++ % DEADLINE_ROUNDS === 0 ? await sendDeadlineReminders() : null;
    let stopped = Boolean(first?.stopped);
    for (const next of [sendNotices, ...others]) stopped ||= (await next()).stopped;
    if (stopped) {
      quietUntil = Date.now() + SERVICE_PAUSE;
      rounds = 0;
    }
  } catch (error) {
    console.error("[reminders]", error);
  } finally {
    running = false;
  }
}

/** Looks every minute for as long as the server runs. `others` go out after the
 *  reminders, and wait with them when the mail service says no. */
export function startReminders(others: Round[] = []): void {
  setInterval(() => void round(others), EVERY_MINUTE).unref();
}
