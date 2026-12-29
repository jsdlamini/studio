// Saving marks, "out of" and early signs against real Postgres (skipped
// without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));
vi.mock("@/lib/user-roles", async () => {
  const { db } = await import("./db");
  return {
    getUserRole: async () => "user",
    isCourseTeacher: async (user: string, course: number) => (await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND owner_id = $2`, [course, user])).rows.length > 0,
  };
});

import { GET as signsRoute } from "@/app/api/courses/early-signs/route";
import { POST as assessRoute } from "@/app/api/groups/assess/route";
import { getAssessment, getAssessmentForClass, getRosterWithMarks, getStudentScores, saveAssessment, saveAssessmentForClass, setMaxMarks } from "./assess-store";
import { setAssessmentWindows } from "./assessment-windows";
import { db, ensureMigrated, MIGRATIONS } from "./db";
import { switchGroup } from "./groups-store";

const id = () => randomUUID().slice(0, 12);

async function setUp() {
  const owner = id();
  const courseId = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', $2) RETURNING id`, [id(), owner])).rows[0].id);
  const groups = [id(), id()];
  for (const [i, g] of groups.entries()) await db.query(`INSERT INTO wiserfiles_groups (id, name, course_id, session_count, test_count, exam_count, sort_order) VALUES ($1, $2, $3, 1, 2, 0, $4)`, [g, `Group ${i}`, courseId, i]);
  const students = [id(), id()];
  for (const [i, s] of students.entries()) await db.query(`INSERT INTO wiserfiles_group_members (user_id, group_id, name, surname, student_id, joined_at) VALUES ($1, $2, 'N', $3, $1, NOW() - INTERVAL '30 days')`, [s, groups[i], `S${i}`]);
  const sheet = await getAssessmentForClass(courseId);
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
    const mine = (await getAssessment(g0)).tests[0].id;
    const theirs = (await getAssessment(g1)).tests[0].id;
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
    await saveAssessmentForClass([mark(t1.id, a, 30), mark(t2.id, a, 80), mark(p1.id, a, 50)], courseId);
    const ca = async () => (await getStudentScores(groups[0], a)).ca;
    expect(await ca()).toBeCloseTo(0.6 * 55 + 0.4 * 50);
    expect(await setMaxMarks({ courseId, groupId: null, itemId: t1.id }, 25)).toEqual({ ok: false, error: "1 mark is above 25. Correct it first." });
    expect((await setMaxMarks({ courseId, groupId: null, itemId: t1.id }, 0)).ok).toBe(false);
    expect(await setMaxMarks({ courseId, groupId: null, itemId: t1.id }, 40)).toEqual({ ok: true });
    expect(await ca()).toBeCloseTo(0.6 * 77.5 + 0.4 * 50);
    expect((await getRosterWithMarks(null, courseId)).rows.find((r) => r.studentId === a)?.ca).toBeCloseTo(66.5);
    for (const g of groups) expect((await getAssessment(g)).tests.map((t) => t.maxMarks)).toEqual([40, 100]);
    // A group made later follows.
    const late = id();
    await db.query(`INSERT INTO wiserfiles_groups (id, name, course_id, session_count, test_count, exam_count) VALUES ($1, 'Late', $2, 1, 2, 0)`, [late, courseId]);
    expect((await getAssessment(late)).tests.map((t) => t.maxMarks)).toEqual([40, 100]);
  });

  it("keeps every CA as it was when the old rows are updated, and leaves a chosen 10 alone", async () => {
    const { courseId, groups, students: [a], sheet } = await setUp();
    await saveAssessmentForClass([mark(sheet.tests[0].id, a, 80), mark(sheet.tests[1].id, a, 7)], courseId);
    await setMaxMarks({ courseId, groupId: null, itemId: sheet.tests[1].id }, 10);
    await db.query(`UPDATE wiserfiles_group_sessions SET max_marks = 10 WHERE group_id = $1 AND NOT max_set`, [groups[0]]);
    for (const sql of MIGRATIONS.filter((s) => s.includes("max_set") || s.includes("max_marks SET DEFAULT"))) await db.query(sql);
    expect((await getAssessment(groups[0])).tests.map((t) => t.maxMarks)).toEqual([100, 10]);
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
    expect(json.signs.map((s: { student: { studentId: string }; reasons: string[] }) => [s.student.studentId, s.reasons])).toEqual([[a, ["Average 30% so far", "Not handed in: Past"]]]);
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
});
