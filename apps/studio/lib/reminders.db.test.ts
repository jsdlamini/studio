// Reminders against real Postgres (skipped without DATABASE_URL). Nothing is
// ever sent: the mail service is a function that writes down what it was given.
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ userId: "", down: false }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: state.userId || null }) }));
vi.mock("@/lib/user-roles", async () => {
  const { db } = await import("./db");
  return {
    isCourseTeacher: async (user: string, course: number) => (await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND owner_id = $2`, [course, user])).rows.length > 0,
    getEmailsForUsers: async (ids: string[]) => new Map(state.down ? [] : ids.map((i) => [i, { email: `${i}@example.com`, name: "Thandi Nkosi" }])),
  };
});

import { GET as calendar } from "@/app/api/calendar/[file]/route";
import { POST as teaching, GET as listTeaching } from "@/app/api/courses/teaching/route";
import { GET, POST } from "@/app/api/reminders/route";
import { POST as stop } from "@/app/api/reminders/stop/route";
import { db, ensureMigrated } from "./db";
import type { EmailResult } from "./email";
import { getPrefs, sendDeadlineReminders, sendNotices } from "./reminders";

const id = () => randomUUID().slice(0, 12);
const HOUR = 3_600_000;
let mail: { to: string; subject: string; text?: string; key?: string }[];
let answer: EmailResult;
const send = async (m: { to: string; subject: string }) => { if (answer.ok) mail.push(m); return answer; };
const deadlines = () => sendDeadlineReminders(send, 0);
const notices = () => sendNotices(send, 0);
const to = () => mail.map((m) => m.to.split("@")[0]).sort();

async function course(students: string[], on = true) {
  const owner = id();
  const c = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id, reminder_emails) VALUES ($1, 'T', 'test', $2, $3) RETURNING id`, [id(), owner, on])).rows[0].id);
  // Two cohorts: someone in both must still get one email.
  for (let i = 0; i < 2; i++) {
    const cohort = (await db.query(`INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by) VALUES ('T', $1, $2, $3) RETURNING id`, [id(), c, owner])).rows[0].id;
    for (const s of students) await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, joined_at) VALUES ($1, $2, 'student', 'active', NOW() - INTERVAL '1 day')`, [s, cohort]);
  }
  return { c, owner };
}
async function assignment(c: number, dueIn: number, opensIn: number | null = null) {
  const at = (h: number | null) => (h === null ? null : new Date(Date.now() + h * HOUR).toISOString());
  const p = Number((await db.query(`INSERT INTO wiserfiles_problem_sets (course_id, title, due_at, opens_at, created_by) VALUES ($1, 'Loops', $2, $3, 'x') RETURNING id`, [c, at(dueIn), at(opensIn)])).rows[0].id);
  const x = Number((await db.query(`INSERT INTO wiserfiles_challenges (slug, language, statement_md) VALUES ($1, 'python', 'x') RETURNING id`, [id()])).rows[0].id);
  await db.query(`INSERT INTO wiserfiles_problem_set_challenges (problem_set_id, challenge_id) VALUES ($1, $2)`, [p, x]);
  return { p, x };
}
const post = (user: string, handler: (r: Request) => Promise<Response>, body: object) => { state.userId = user; return handler(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) })); };
const get = async (user: string, c: number) => { state.userId = user; return GET(new Request(`http://x/api?courseId=${c}`)); };
const minutesPass = (n: number) => db.query(`UPDATE wiserfiles_course_notices SET email_at = email_at - $1 * INTERVAL '1 minute'`, [n]);
const feed = async (url: string) => calendar(new Request(url), { params: Promise.resolve({ file: url.split("/").pop()! }) });

describe.skipIf(!process.env.DATABASE_URL)("reminders", () => {
  beforeAll(ensureMigrated, 60_000);
  beforeEach(async () => {
    await db.query(`UPDATE wiserfiles_courses SET reminder_emails = FALSE`);
    await db.query(`DELETE FROM wiserfiles_course_notices`);
    mail = []; answer = { ok: true }; state.down = false;
    vi.stubEnv("RESEND_API_KEY", "test");
    vi.stubGlobal("fetch", async () => { throw new Error("No real email in tests."); });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("reminds once, a day before, only those who have not finished", async () => {
    const [a, b, done, stopped] = [id(), id(), id(), id()];
    const { c } = await course([a, b, done, stopped]);
    const { p, x } = await assignment(c, 20);
    await assignment(c, 30); // too early
    await assignment(c, 10, 5); // not open yet, so students can't see it
    await assignment(c, -1); // over
    await db.query(`INSERT INTO wiserfiles_assignment_work (problem_set_id, challenge_id, user_id, best_passed, tests_total) VALUES ($1, $2, $3, 4, 4), ($1, $2, $4, 1, 4)`, [p, x, done, b]);
    const { stopToken } = await getPrefs(stopped);
    const oneClick = new FormData();
    oneClick.set("List-Unsubscribe", "One-Click");
    expect((await stop(new Request(`http://x/?token=${stopToken}`, { method: "POST", body: oneClick }))).status).toBe(200);

    await Promise.all([deadlines(), deadlines()]);
    await deadlines();
    expect(to()).toEqual([a, b].sort());
  });

  it("leaves alone whoever started a test or handed in a report, and tells of a test before it opens", async () => {
    const [a, started, extra, handed] = [id(), id(), id(), id()];
    const { c } = await course([a, started, extra, handed]);
    const { p: test } = await assignment(c, 20, 18);
    await db.query(`UPDATE wiserfiles_problem_sets SET time_limit_minutes = 60, title = 'Test 1' WHERE id = $1`, [test]);
    await db.query(`INSERT INTO wiserfiles_test_sittings (problem_set_id, user_id, extra_minutes, started_at) VALUES ($1, $2, 0, NOW()), ($1, $3, 10, NULL)`, [test, started, extra]);
    await deadlines();
    expect(to()).toEqual([a, extra, handed].sort());
    expect(mail[0].text).toMatch(/Test 1, a timed test, opens .* and closes /);
    expect(mail[0].text).not.toContain("solved");
    state.userId = a;
    const url = (await (await get(a, c)).json()).mine.calendar;
    const text = await (await feed(url)).text();
    expect(text).toContain("Test 1 opens");
    expect(text).toContain("Test 1 closes");

    mail = [];
    const { p: report } = await assignment(c, 20);
    await db.query(`DELETE FROM wiserfiles_problem_set_challenges WHERE problem_set_id = $1`, [report]);
    await db.query(`UPDATE wiserfiles_problem_sets SET kind = 'report' WHERE id = $1`, [report]);
    await db.query(`INSERT INTO wiserfiles_reports (problem_set_id, user_id, file_name, file_size) VALUES ($1, $2, 'r.pdf', 1), ($1, $3, 'r.pdf', 1)`, [report, handed, a]);
    await db.query(`UPDATE wiserfiles_reports SET reopened = TRUE WHERE problem_set_id = $1 AND user_id = $2`, [report, a]);
    await deadlines();
    expect(to()).toEqual([a, started, extra].sort());
  });

  it("stays silent when the course has it off, or is closed", async () => {
    const { c } = await course([id()], false);
    await assignment(c, 20);
    const other = await course([id()]);
    await assignment(other.c, 20);
    await db.query(`UPDATE wiserfiles_courses SET closes_at = NOW() WHERE id = $1`, [other.c]);
    expect(await deadlines()).toEqual({ sent: 0, stopped: false });
  });

  it("puts two assignments in one email, and writes again when a deadline moves", async () => {
    const s = id();
    const { c } = await course([s]);
    const { p } = await assignment(c, 20);
    await assignment(c, 21);
    await deadlines();
    expect(mail.map((m) => m.subject)).toEqual([expect.stringContaining("2 assignments")]);
    const move = (h: number) => db.query(`UPDATE wiserfiles_problem_sets SET due_at = NOW() + $2 * INTERVAL '1 hour' WHERE id = $1`, [p, h]);
    await move(22);
    await deadlines();
    expect(mail).toHaveLength(1); // told a moment ago
    await db.query(`UPDATE wiserfiles_reminder_emails SET sent_at = NOW() - INTERVAL '13 hours' WHERE user_id = $1`, [s]);
    await deadlines();
    await deadlines();
    expect(mail.map((m) => m.subject)[1]).toContain("Loops is due");
    expect(mail).toHaveLength(2);
  });

  it("does not write again when the course's last day is the deadline", async () => {
    const { c } = await course([id()]);
    await assignment(c, 20);
    await db.query(`UPDATE wiserfiles_courses SET closes_at = NOW() + INTERVAL '5 hours' WHERE id = $1`, [c]);
    await deadlines();
    await db.query(`UPDATE wiserfiles_reminder_emails SET sent_at = NOW() - INTERVAL '13 hours' WHERE course_id = $1`, [c]);
    await deadlines();
    expect(mail).toHaveLength(1);
  });

  it("stops at the mail plan's limit without costing anyone a try, and goes on later", async () => {
    const { c } = await course([id(), id(), id()]);
    await assignment(c, 20);
    answer = { ok: false, detail: "limit", later: true, quota: true };
    for (let i = 0; i < 7; i++) expect(await deadlines()).toEqual({ sent: 0, stopped: true });
    state.down = true;
    answer = { ok: true };
    expect((await deadlines()).sent).toBe(0);
    state.down = false;
    expect((await deadlines()).sent).toBe(3);
    // An address that never works is given up on.
    const bad = await course([id()]);
    await assignment(bad.c, 20);
    answer = { ok: false, detail: "bad address" };
    for (let i = 0; i < 8; i++) await deadlines();
    answer = { ok: true };
    expect((await deadlines()).sent).toBe(0);
  });

  it("emails a notice after five minutes, only when asked, and not once deleted", async () => {
    const [a, b, late] = [id(), id(), id()];
    const { c, owner } = await course([a, b]);
    const add = (body: string, email?: boolean) => post(owner, teaching, { courseId: c, action: "add-notice", body, email });
    const list = async (user: string) => { state.userId = user; return (await (await listTeaching(new Request(`http://x/api?courseId=${c}`))).json()); };
    await add("Quiet");
    await add("Room 14", true);
    await add("Oops", true);
    const oops = (await list(owner)).notices.find((n: { body: string }) => n.body === "Oops");
    expect(oops.email).toEqual({ sent: 0, waiting: true });
    await post(owner, teaching, { courseId: c, action: "delete-notice", id: oops.id });
    expect((await notices()).sent).toBe(0);
    await minutesPass(5);
    await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, joined_at) SELECT $1, id, 'student', 'active', NOW() + INTERVAL '1 minute' FROM wiserfiles_cohorts WHERE course_id = $2`, [late, c]);
    await Promise.all([notices(), notices()]);
    await notices();
    expect(to()).toEqual([a, b].sort());
    expect(mail[0].subject).toMatch(/: Room 14$/);
    expect((await list(owner)).notices.map((n: { email: unknown }) => n.email)).toEqual([{ sent: 2, waiting: false }, null]);
    const seen = await list(a);
    expect(seen.noticeEmails).toBeNull();
    expect(seen.notices.every((n: { email: unknown }) => n.email === null)).toBe(true);
  });

  it("lets only the lecturer change the course's emails, and a test goes to them alone", async () => {
    const s = id();
    const { c, owner } = await course([s], false);
    expect((await get(id(), c)).status).toBe(403);
    expect((await get("", c)).status).toBe(401);
    expect((await (await get(s, c)).json()).course).toBeNull();
    for (const action of ["course-emails", "test"]) expect((await post(s, POST, { courseId: c, action, on: true })).status).toBe(403);
    expect((await post(owner, POST, { courseId: c, action: "course-emails", on: true })).status).toBe(200);
    expect((await (await get(owner, c)).json()).course).toMatchObject({ on: true, students: 1, ready: true });
    await post(s, POST, { action: "my-emails", on: false });
    expect((await (await get(owner, c)).json()).course.students).toBe(0);

    const sent: { to: string[] }[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response("{}"); });
    expect(await (await post(owner, POST, { courseId: c, action: "test" })).json()).toEqual({ sentTo: `${owner}@example.com` });
    expect(sent.map((m) => m.to)).toEqual([[`${owner}@example.com`]]);
    vi.stubEnv("RESEND_API_KEY", "");
    expect((await post(owner, POST, { courseId: c, action: "course-emails", on: true })).status).toBe(409);
  });

  it("gives each person a calendar of their own courses, until they change the link", async () => {
    const s = id();
    const { c, owner } = await course([s]);
    const { p } = await assignment(c, 200);
    const hidden = await assignment(c, 300, 100);
    const other = await assignment((await course([id()])).c, 200);
    await post(owner, teaching, { courseId: c, action: "save-session", link: "meet.google.com/abc", startsAt: "2030-01-07T08:00:00Z", minutes: 90, weekly: true, until: "2030-03-01T00:00:00Z" });
    const link = async () => (await (await get(s, c)).json()).mine.calendar as string;
    const old = await link();
    const res = await feed(old);
    const text = await res.text();
    expect(res.headers.get("content-type")).toContain("text/calendar");
    expect(text).toContain(`UID:assignment-${p}@`);
    expect(text).toContain("RRULE:FREQ=WEEKLY;UNTIL=20300301T000000Z");
    for (const x of [hidden.p, other.p]) expect(text).not.toContain(`UID:assignment-${x}@`);
    await post(s, POST, { action: "new-link" });
    expect((await feed(old)).status).toBe(404);
    expect((await feed(await link())).status).toBe(200);
    // The link in an email opens nothing here.
    expect((await feed(`http://x/${(await getPrefs(s)).stopToken}.ics`)).status).toBe(404);
  });
});
