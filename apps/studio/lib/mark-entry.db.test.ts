// Saving marks, "out of" and early signs against real Postgres (skipped
// without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "", noEmail: [] as string[] }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));
vi.mock("@/lib/user-roles", async () => {
  const { db } = await import("./db");
  return {
    getUserRole: async () => "user",
    isCourseTeacher: async (user: string, course: number) => (await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND owner_id = $2`, [course, user])).rows.length > 0,
    getEmailsForUsers: async (ids: string[]) => new Map(ids.filter((i) => !session.noEmail.includes(i)).map((i) => [i, { email: `${i}@example.com`, name: "" }])),
  };
});

import { GET as signsRoute } from "@/app/api/courses/early-signs/route";
import { POST as assessRoute } from "@/app/api/groups/assess/route";
import { getAssessment, getAssessmentForClass, getRosterWithMarks, getStudentScores, saveAssessment, saveAssessmentForClass, saveScheme, setMaxMarks, type SchemeInput } from "./assess-store";
import { setAssessmentWindows } from "./assessment-windows";
import { DEFAULT_RULE } from "./assessment-ca";
import { db, ensureMigrated, MIGRATIONS } from "./db";
import type { MarkItem } from "./mark-check";
import { emailCourse, setSignEmails } from "./sign-emails";
import { setStudentMarksVisibility, DEFAULT_STUDENT_MARKS_VISIBILITY } from "./student-marks-visibility";
import { startCycle } from "./course-period-store";
import { createGroup, switchGroup } from "./groups-store";

const id = () => randomUUID().slice(0, 12);

const byKinds = <T extends { items: MarkItem[] }>(sheet: T) => ({ ...sheet, practicals: sheet.items.filter((i) => i.kind === "practical"), tests: sheet.items.filter((i) => i.kind === "test") });

async function setUp() {
  const owner = id();
  const courseId = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', $2) RETURNING id`, [id(), owner])).rows[0].id);
  const groups = [id(), id()];
  for (const [i, g] of groups.entries()) await db.query(`INSERT INTO wiserfiles_groups (id, name, course_id, session_count, test_count, exam_count, sort_order) VALUES ($1, $2, $3, 1, 2, 0, $4)`, [g, `Group ${i}`, courseId, i]);
  const students = [id(), id()];
  for (const [i, s] of students.entries()) await db.query(`INSERT INTO wiserfiles_group_members (user_id, group_id, name, surname, student_id, joined_at) VALUES ($1, $2, 'N', $3, $1, NOW() - INTERVAL '30 days')`, [s, groups[i], `S${i}`]);
  const sheet = byKinds(await getAssessmentForClass(courseId));
  return { owner, courseId, groups, students, sheet };
}
const mark = (itemId: number, studentId: string, score: number | null, absent?: boolean) => ({ itemId, studentId, score, absent });

describe.skipIf(!process.env.DATABASE_URL)("mark entry", () => {
  beforeAll(async () => { await ensureMigrated(); }, 60_000);

  it("saves, replaces and clears marks, and keeps an absence apart from no mark", async () => {
    const { courseId, students: [a, b], sheet } = await setUp();
    const [t1] = sheet.tests;
    expect(t1.maxMarks).toBe(100);
    expect(await saveAssessmentForClass([mark(t1.id, a, 72), mark(t1.id, b, null, true)], courseId)).toEqual({ ok: true });
    expect((await getAssessmentForClass(courseId)).marks).toEqual(expect.arrayContaining([{ itemId: t1.id, studentId: a, score: 72 }, { itemId: t1.id, studentId: b, score: null, absent: true }]));
    await saveAssessmentForClass([mark(t1.id, a, null), mark(t1.id, b, 50)], courseId);
    expect((await getAssessmentForClass(courseId)).marks).toEqual([{ itemId: t1.id, studentId: b, score: 50 }]);
  });

  it("saves nothing when one mark in a list is wrong", async () => {
    const { courseId, students: [a, b], sheet } = await setUp();
    const [t1] = sheet.tests;
    for (const bad of [mark(t1.id, b, 101), mark(t1.id, b, -5), mark(t1.id, "stranger", 5), mark(2009, b, 5)]) {
      expect((await saveAssessmentForClass([mark(t1.id, a, 72), bad], courseId)).ok).toBe(false);
    }
    expect((await getAssessmentForClass(courseId)).marks).toEqual([]);
  });

  it("does not let one group's marker reach another group's marks", async () => {
    const { groups: [g0, g1], students: [a, b] } = await setUp();
    const mine = byKinds(await getAssessment(g0)).tests[0].id;
    const theirs = byKinds(await getAssessment(g1)).tests[0].id;
    expect((await saveAssessment(g0, [mark(theirs, b, 5)])).ok).toBe(false);
    expect((await saveAssessment(g0, [mark(mine, b, 5)])).ok).toBe(false);
    expect((await saveAssessment(g0, [mark(mine, a, 5)])).ok).toBe(true);
  });

  it("refuses marks after the editing window has closed", async () => {
    const { courseId, students: [a], sheet } = await setUp();
    await setAssessmentWindows([{ kind: "test", order: 1, startDate: null, endDate: "2020-01-01", enforced: true }]);
    try {
      expect(await saveAssessmentForClass([mark(sheet.tests[0].id, a, 5)], courseId)).toEqual({ ok: false, error: "Test 1 is closed for editing." });
    } finally {
      await setAssessmentWindows([]);
    }
  });

  it("sets what a test is out of for the whole course, and works CA out from it", async () => {
    const { courseId, groups, students: [a], sheet } = await setUp();
    const [t1, t2] = sheet.tests;
    const [p1] = sheet.practicals;
    await saveAssessmentForClass([mark(t1.id, a, 30), mark(t2.id, a, 80), mark(p1.id, a, 5)], courseId);
    const ca = async () => (await getStudentScores(groups[0], a)).ca;
    expect(await ca()).toBeCloseTo(0.6 * 55 + 0.4 * 50);
    expect(await setMaxMarks({ courseId, groupId: null, itemId: t1.id }, 25)).toEqual({ ok: false, error: "1 mark is above 25. Correct it first." });
    expect((await setMaxMarks({ courseId, groupId: null, itemId: t1.id }, 0)).ok).toBe(false);
    expect(await setMaxMarks({ courseId, groupId: null, itemId: t1.id }, 40)).toEqual({ ok: true });
    expect(await ca()).toBeCloseTo(0.6 * 77.5 + 0.4 * 50);
    expect((await getRosterWithMarks(null, courseId)).rows.find((r) => r.studentId === a)?.ca).toBeCloseTo(66.5);
    for (const g of groups) expect(byKinds(await getAssessment(g)).tests.map((t) => t.maxMarks)).toEqual([40, 100]);
    // A group made later follows.
    const late = id();
    await db.query(`INSERT INTO wiserfiles_groups (id, name, course_id, session_count, test_count, exam_count) VALUES ($1, 'Late', $2, 1, 2, 0)`, [late, courseId]);
    expect(byKinds(await getAssessment(late)).tests.map((t) => t.maxMarks)).toEqual([40, 100]);
  });

  it("keeps every CA as it was when the old rows are updated, and leaves a chosen 10 alone", async () => {
    const { courseId, groups, students: [a], sheet } = await setUp();
    await saveAssessmentForClass([mark(sheet.tests[0].id, a, 80), mark(sheet.tests[1].id, a, 7)], courseId);
    await setMaxMarks({ courseId, groupId: null, itemId: sheet.tests[1].id }, 10);
    await db.query(`UPDATE wiserfiles_group_sessions SET max_marks = 10 WHERE group_id = $1 AND NOT max_set`, [groups[0]]);
    for (const sql of MIGRATIONS.filter((s) => s.includes("max_set") || s.includes("max_marks SET DEFAULT"))) await db.query(sql);
    expect(byKinds(await getAssessment(groups[0])).tests.map((t) => t.maxMarks)).toEqual([100, 10]);
    expect((await getStudentScores(groups[0], a)).ca).toBeCloseTo(0.6 * 75);
  });

  it("shows the marks from a student's new group after a switch, with absences", async () => {
    const { courseId, groups, students: [a], sheet } = await setUp();
    const [t1, t2] = sheet.tests;
    await saveAssessmentForClass([mark(t1.id, a, 40), mark(t2.id, a, null, true)], courseId);
    expect((await switchGroup(a, groups[0], groups[1], courseId)).ok).toBe(true);
    await saveAssessmentForClass([mark(t1.id, a, 65)], courseId);
    const marks = (await getAssessmentForClass(courseId)).marks;
    expect(marks).toHaveLength(2);
    expect(marks).toEqual(expect.arrayContaining([{ itemId: t1.id, studentId: a, score: 65 }, { itemId: t2.id, studentId: a, score: null, absent: true }]));
  });

  it("shows early signs to the lecturer only, for work that was already due", async () => {
    const { owner, courseId, students: [a, b], sheet } = await setUp();
    await saveAssessmentForClass([mark(sheet.tests[0].id, a, 30), mark(sheet.tests[0].id, b, 80)], courseId);
    const challenge = Number((await db.query(`INSERT INTO wiserfiles_challenges (slug, title, language, statement_md) VALUES ($1, 'T', 'python', '') RETURNING id`, [id()])).rows[0].id);
    const set = async (title: string, days: number) => {
      const s = Number((await db.query(`INSERT INTO wiserfiles_problem_sets (title, course_id, due_at, created_by) VALUES ($1, $2, NOW() + $3 * INTERVAL '1 day', $4) RETURNING id`, [title, courseId, days, owner])).rows[0].id);
      await db.query(`INSERT INTO wiserfiles_problem_set_challenges (problem_set_id, challenge_id) VALUES ($1, $2)`, [s, challenge]);
      return s;
    };
    const past = await set("Past", -2);
    await set("Future", 2);
    await set("Before they joined", -60);
    await db.query(`INSERT INTO wiserfiles_assignment_work (problem_set_id, challenge_id, user_id) VALUES ($1, $2, $3)`, [past, challenge, b]);
    const read = async (user: string) => {
      session.userId = user;
      const res = await signsRoute(new Request(`http://x/api?courseId=${courseId}`));
      return { status: res.status, json: await res.json() };
    };
    expect((await read("")).status).toBe(401);
    expect((await read(a)).status).toBe(403);
    const { json } = await read(owner);
    expect(json.total).toBe(2);
    expect(json.signs.map((s: { student: { studentId: string }; reasons: { text: string }[] }) => [s.student.studentId, s.reasons.map((r) => r.text)])).toEqual([[a, ["Average 30% so far", "Not handed in: Past"]]]);
  });

  it("answers the screen with the reason, through the route", async () => {
    const { owner, courseId, students: [a], sheet } = await setUp();
    const post = async (user: string, body: Record<string, unknown>) => {
      session.userId = user;
      const res = await assessRoute(new Request("http://x/api", { method: "POST", body: JSON.stringify({ groupId: "__all__", courseId, ...body }) }));
      return { status: res.status, json: await res.json() };
    };
    const marks = [mark(sheet.tests[0].id, a, 780)];
    expect((await post(a, { marks })).status).toBe(403);
    expect(await post(owner, { marks })).toEqual({ status: 400, json: { error: `${a}: 780 is above 100.` } });
    expect((await post(owner, { itemId: sheet.tests[0].id, maxMarks: 800 })).status).toBe(200);
    expect((await post(owner, { marks })).status).toBe(200);
  });

  it("keeps what each test is out of in the next cycle", async () => {
    const { owner, courseId, sheet } = await setUp();
    await setMaxMarks({ courseId, groupId: null, itemId: sheet.tests[0].id }, 10);
    const next = await startCycle(courseId, owner, { name: "Next", opensAt: null, closesAt: null }, { days: 0, keepStaff: false });
    for (const sql of MIGRATIONS.filter((x) => x.includes("max_set"))) await db.query(sql);
    expect(byKinds(await getAssessmentForClass(next)).tests.map((t) => t.maxMarks)).toEqual([10, 100]);
  });

  describe("assessment setup", () => {
    const input = (sheet: { items: MarkItem[]; schemeVersion: number }, change: Partial<SchemeInput> = {}): SchemeInput => ({ version: sheet.schemeVersion, items: sheet.items.map(({ kind, order, title, maxMarks, cap, share }) => ({ kind, order, title, maxMarks, cap, share })), rule: DEFAULT_RULE, ...change });
    /** The usual shares, for a course with a single test. */
    const oneTest = { ...DEFAULT_RULE, parts: [{ ...DEFAULT_RULE.parts[0] }, { ...DEFAULT_RULE.parts[1], count: 1 }] };
    const allMarks = async (courseId: number) => (await db.query(`SELECT m.* FROM wiserfiles_assessment_marks m JOIN wiserfiles_group_sessions s ON s.id = m.session_id JOIN wiserfiles_groups g ON g.id = s.group_id WHERE g.course_id = $1 ORDER BY 1, 2`, [courseId])).rows;
    const settle = async () => { for (const sql of MIGRATIONS.filter((x) => x.includes("max_set"))) await db.query(sql); };

    it("makes old practicals out of 10 without touching a mark, and leaves percentages alone", async () => {
      const { courseId, groups, students: [a, b], sheet } = await setUp();
      const other = await setUp();
      // As before this version: every practical out of 100, and nobody chose that.
      const old = () => db.query(`UPDATE wiserfiles_group_sessions SET max_marks = 100, max_set = FALSE WHERE group_id = ANY($1)`, [[...groups, ...other.groups]]);
      await old();
      await saveAssessmentForClass([mark(sheet.practicals[0].id, a, 8), mark(sheet.practicals[0].id, b, 7.5), mark(sheet.tests[0].id, a, 60), mark(sheet.tests[1].id, a, 9)], courseId);
      await saveAssessmentForClass([mark(sheet.practicals[0].id, other.students[0], 75), mark(sheet.practicals[0].id, other.students[1], 9)], other.courseId);
      const before = [await allMarks(courseId), await allMarks(other.courseId)];
      await settle();
      await settle();
      expect([await allMarks(courseId), await allMarks(other.courseId)]).toEqual(before);
      expect((await getAssessmentForClass(courseId)).items.map((i) => i.maxMarks)).toEqual([10, 100, 100]);
      expect((await getAssessmentForClass(other.courseId)).items.map((i) => i.maxMarks)).toEqual([100, 100, 100]);
      expect((await getStudentScores(groups[0], a)).ca).toBeCloseTo(0.6 * 34.5 + 0.4 * 80);
    });

    it("adds, renames and rescales for every group, works CA out by the new rule, and keeps every mark", async () => {
      const { courseId, groups, students: [a], sheet } = await setUp();
      await saveAssessmentForClass([mark(sheet.practicals[0].id, a, 8), mark(sheet.tests[0].id, a, 60), mark(sheet.tests[1].id, a, 30)], courseId);
      const before = await allMarks(courseId);
      const scheme = input(sheet);
      scheme.items[0] = { ...scheme.items[0], title: "Lab 1", maxMarks: 20 };
      scheme.items.push({ kind: "quiz", order: null, title: "Quiz 1", maxMarks: 5, cap: null, share: 0 });
      scheme.rule = { ...DEFAULT_RULE, needed: 40, parts: [{ kind: "practical", weight: 30, take: "all", count: 1 }, { kind: "test", weight: 60, take: "best", count: 1 }, { kind: "quiz", weight: 10, take: "all", count: 1 }] };
      expect(await saveScheme(courseId, scheme)).toEqual({ ok: true });
      expect(await allMarks(courseId)).toEqual(before);
      const now = await getAssessmentForClass(courseId);
      expect(now.items.map((i) => [i.title, i.maxMarks])).toEqual([["Lab 1", 20], ["Test 1", 100], ["Test 2", 100], ["Quiz 1", 5]]);
      expect([now.schemeVersion, now.rule.needed]).toEqual([1, 40]);
      const quiz = now.items[3];
      await saveAssessmentForClass([mark(quiz.id, a, 4)], courseId);
      const ca = 0.3 * 40 + 0.6 * 60 + 0.1 * 80;
      expect((await getStudentScores(groups[0], a)).ca).toBeCloseTo(ca);
      expect((await getRosterWithMarks(null, courseId)).rows.find((r) => r.studentId === a)?.ca).toBeCloseTo(ca);
      expect((await getRosterWithMarks(groups[0])).rows[0].ca).toBeCloseTo(ca);
      // A new group and the next cycle follow, and a change of "out of" sticks.
      expect(await setMaxMarks({ courseId, groupId: null, itemId: quiz.id }, 8)).toEqual({ ok: true });
      const made = await createGroup({ name: "New", schedule: "", capacity: 5, courseId });
      expect((await getAssessment(made.id as string)).items.map((i) => [i.title, i.maxMarks])).toEqual([["Lab 1", 20], ["Test 1", 100], ["Test 2", 100], ["Quiz 1", 8]]);
      const next = await getAssessmentForClass(await startCycle(courseId, "x", { name: "Next", opensAt: null, closesAt: null }, { days: 0, keepStaff: false }));
      expect(next.items.map((i) => i.title)).toEqual(["Lab 1", "Test 1", "Test 2", "Quiz 1"]);
      expect(next.rule).toEqual(scheme.rule);
    });

    it("deletes marks only with what was removed, and only when that exact number was agreed", async () => {
      const { courseId, groups, students: [a, b], sheet } = await setUp();
      const [t1, t2] = sheet.tests;
      await saveAssessmentForClass([mark(t1.id, a, 60), mark(t1.id, b, null, true), mark(t2.id, a, 30)], courseId);
      const without = (order: number, n?: number, version = 0) => input({ ...sheet, schemeVersion: version, items: sheet.items.filter((i) => !(i.kind === "test" && i.order === order)) }, { deleteMarks: n, rule: oneTest });
      const before = await allMarks(courseId);
      expect(await saveScheme(courseId, without(1))).toMatchObject({ ok: false, removing: { titles: ["Test 1"], marks: 2 } });
      expect(await saveScheme(courseId, without(1, 1))).toMatchObject({ ok: false, removing: { marks: 2 } });
      expect(await allMarks(courseId)).toEqual(before);
      expect(await saveScheme(courseId, without(1, 2))).toEqual({ ok: true });
      // Test 2 is still Test 2, with its mark, also after opening the sheet again.
      const now = await getAssessmentForClass(courseId);
      expect(now.items.map((i) => [i.title, i.order])).toEqual([["Practical 1", 1], ["Test 2", 2]]);
      expect(now.marks).toEqual([{ itemId: t2.id, studentId: a, score: 30 }]);
      expect((await getAssessment(groups[1])).items).toHaveLength(2);
    });

    it("refuses an old page, a smaller maximum than a mark, a closed test and shares that don't add up", async () => {
      const { courseId, students: [a], sheet } = await setUp();
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 60)], courseId);
      const small = input(sheet);
      small.items[1] = { ...small.items[1], maxMarks: 50 };
      expect(await saveScheme(courseId, small)).toEqual({ ok: false, error: "Test 1: 1 mark is above 50. Correct it first." });
      expect(await saveScheme(courseId, input(sheet, { rule: { ...DEFAULT_RULE, parts: [{ ...DEFAULT_RULE.parts[0] }, { ...DEFAULT_RULE.parts[1], weight: 50 }] } }))).toMatchObject({ ok: false });
      try {
        await setAssessmentWindows([{ kind: "test", order: 2, startDate: null, endDate: "2020-01-01", enforced: true }]);
        expect(await saveScheme(courseId, input(sheet, { items: input(sheet).items.slice(0, 2), rule: oneTest }))).toMatchObject({ ok: false, error: expect.stringContaining("closed") });
      } finally {
        await setAssessmentWindows([]);
      }
      expect(await saveScheme(courseId, input(sheet))).toEqual({ ok: true });
      expect(await saveScheme(courseId, input(sheet))).toMatchObject({ ok: false, error: expect.stringContaining("Someone else") });
    });
  });

  describe("emails about warnings", () => {
    const outbox = () => {
      const sent: { to: string; subject: string; text?: string }[] = [];
      let fail = false;
      return {
        sent,
        breakIt: (v: boolean) => { fail = v; },
        send: async (e: { to: string; subject: string; html: string; text?: string }) => {
          if (fail) return { ok: false as const, detail: "down" };
          sent.push(e);
          return { ok: true as const };
        },
      };
    };
    const later = (courseId: number) => db.query(`UPDATE wiserfiles_sign_emails SET first_seen = first_seen - INTERVAL '61 minutes' WHERE course_id = $1`, [courseId]);

    it("sends nothing until the lecturer turns it on, then once for each warning after an hour", async () => {
      const { courseId, students: [a, b], sheet } = await setUp();
      const box = outbox();
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 30), mark(sheet.tests[0].id, b, 80)], courseId);
      expect(await emailCourse(courseId, box.send, 0)).toBe(0);
      expect((await db.query(`SELECT 1 FROM wiserfiles_sign_emails WHERE course_id = $1`, [courseId])).rows).toHaveLength(0);
      await setSignEmails(courseId, true);
      expect(await emailCourse(courseId, box.send, 0)).toBe(0);
      await later(courseId);
      // Two rounds at the same time still send one email.
      await Promise.all([emailCourse(courseId, box.send, 0), emailCourse(courseId, box.send, 0)]);
      expect(box.sent.map((e) => e.to)).toEqual([`${a}@example.com`]);
      expect(box.sent[0].text).toContain("Your average so far is 30%.");
      await later(courseId);
      expect(await emailCourse(courseId, box.send, 0)).toBe(0);
      // A new warning is a new email, about that alone.
      await saveAssessmentForClass([mark(sheet.tests[1].id, a, null, true)], courseId);
      await emailCourse(courseId, box.send, 0);
      await later(courseId);
      expect(await emailCourse(courseId, box.send, 0)).toBe(1);
      expect(box.sent[1].text).toContain("absent from Test 2");
      expect(box.sent[1].text).not.toContain("average");
    });

    it("says nothing about a mark corrected within the hour", async () => {
      const { courseId, students: [a], sheet } = await setUp();
      const box = outbox();
      await setSignEmails(courseId, true);
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 6)], courseId);
      await emailCourse(courseId, box.send, 0);
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 60)], courseId);
      await later(courseId);
      expect(await emailCourse(courseId, box.send, 0)).toBe(0);
      // Corrected, but still low: the hour starts again.
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 20)], courseId);
      await emailCourse(courseId, box.send, 0);
      await later(courseId);
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 40)], courseId);
      expect(await emailCourse(courseId, box.send, 0)).toBe(0);
    });

    it("never gives away marks that students can't see yet, or writes about a closed course", async () => {
      const { courseId, students: [a], sheet } = await setUp();
      const box = outbox();
      await setSignEmails(courseId, true);
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 30)], courseId);
      const round = async () => { await emailCourse(courseId, box.send, 0); await later(courseId); return emailCourse(courseId, box.send, 0); };
      try {
        await setStudentMarksVisibility({ ...DEFAULT_STUDENT_MARKS_VISIBILITY, hiddenSessions: [{ kind: "test", order: 1 }] });
        expect(await round()).toBe(0);
        await setStudentMarksVisibility({ ...DEFAULT_STUDENT_MARKS_VISIBILITY, hiddenCa: true });
        expect(await round()).toBe(0);
      } finally {
        await setStudentMarksVisibility(DEFAULT_STUDENT_MARKS_VISIBILITY);
      }
      await db.query(`UPDATE wiserfiles_courses SET closes_at = NOW() - INTERVAL '1 day' WHERE id = $1`, [courseId]);
      expect(await round()).toBe(0);
      await db.query(`UPDATE wiserfiles_courses SET closes_at = NULL WHERE id = $1`, [courseId]);
      expect(await round()).toBe(1);
    });

    it("tries again after a failure, gives up in the end, and forgets what waits when turned off", async () => {
      const { courseId, students: [a, b], sheet } = await setUp();
      session.noEmail = [b];
      const box = outbox();
      await setSignEmails(courseId, true);
      await saveAssessmentForClass([mark(sheet.tests[0].id, a, 30), mark(sheet.tests[0].id, b, 30)], courseId);
      await emailCourse(courseId, box.send, 0);
      await later(courseId);
      box.breakIt(true);
      expect(await emailCourse(courseId, box.send, 0)).toBe(0);
      box.breakIt(false);
      expect(await emailCourse(courseId, box.send, 0)).toBe(1);
      for (let i = 0; i < 6; i += 1) await emailCourse(courseId, box.send, 0);
      expect((await db.query(`SELECT tries, sent_at FROM wiserfiles_sign_emails WHERE course_id = $1 AND user_id = $2`, [courseId, b])).rows).toEqual([{ tries: 5, sent_at: null }]);
      await setSignEmails(courseId, false);
      expect((await db.query(`SELECT user_id FROM wiserfiles_sign_emails WHERE course_id = $1`, [courseId])).rows).toEqual([{ user_id: a }]);
      session.noEmail = [];
    });

    it("emails at most 10 students a day, those with the most warnings first, and the rest the next day", async () => {
      const { courseId, groups: [g], sheet } = await setUp();
      const many = Array.from({ length: 13 }, id);
      for (const s of many) await db.query(`INSERT INTO wiserfiles_group_members (user_id, group_id, name, surname, student_id, joined_at) VALUES ($1, $2, 'N', 'M', $1, NOW())`, [s, g]);
      const box = outbox();
      await setSignEmails(courseId, true);
      const worst = many[12];
      await saveAssessmentForClass([...many.map((s) => mark(sheet.tests[0].id, s, 30)), mark(sheet.tests[1].id, worst, null, true)], courseId);
      await emailCourse(courseId, box.send, 0);
      await later(courseId);
      await Promise.all([emailCourse(courseId, box.send, 0), emailCourse(courseId, box.send, 0)]);
      expect(box.sent).toHaveLength(10);
      expect(box.sent[0].to).toBe(`${worst}@example.com`);
      expect(await emailCourse(courseId, box.send, 0)).toBe(0);
      await db.query(`UPDATE wiserfiles_sign_emails SET sent_at = sent_at - INTERVAL '25 hours' WHERE course_id = $1`, [courseId]);
      expect(await emailCourse(courseId, box.send, 0)).toBe(3);
      expect(new Set(box.sent.map((e) => e.to)).size).toBe(13);
    });
  });
});
