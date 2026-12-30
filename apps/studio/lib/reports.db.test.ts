// Handing in, marking and sending marks, against real Postgres (skipped
// without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.hoisted(() => { process.env.PROJECT_ASSETS_DIR = `${process.env.TMPDIR || "/tmp"}/reports-test-${process.pid}`; });
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));
vi.mock("@/lib/user-roles", async () => {
  const { db } = await import("./db");
  return {
    getUserRole: async () => "user",
    isCourseTeacher: async (user: string, course: number) => (await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND owner_id = $2`, [course, user])).rows.length > 0,
    getEmailsForUsers: async () => new Map(),
  };
});

import { GET as sendPlanRoute, POST as sendRoute } from "@/app/api/courses/assignments/[id]/send/route";
import { GET as listRoute, POST as reportsRoute } from "@/app/api/courses/reports/route";
import { POST as markRoute } from "@/app/api/courses/reports/[id]/route";
import { GET as fileRoute } from "@/app/api/courses/reports/[id]/file/route";
import { POST as assessRoute } from "@/app/api/groups/assess/route";
import { getAssessmentForClass, getRosterWithMarks, getStudentScores, saveAssessmentForClass } from "./assess-store";
import { deleteAssignment, listAssignments, saveAssignment } from "./assignment-store";
import { startCycle } from "./course-period-store";
import { db, ensureMigrated } from "./db";
import { suggestItem } from "./send-marks";
import { DEFAULT_STUDENT_MARKS_VISIBILITY, setStudentMarksVisibility } from "./student-marks-visibility";

const id = () => randomUUID().slice(0, 10).replace("-", "a");
const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR).toISOString();
const params = (n: number) => ({ params: Promise.resolve({ id: String(n) }) });
const json = (body: unknown) => new Request("http://x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function setUp(dueAt: string | null = null, allowLate = false) {
  const owner = id(), helper = id(), students = [id(), id(), id()];
  const courseId = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', $2) RETURNING id`, [id(), owner])).rows[0].id);
  const cohort = Number((await db.query(`INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by) VALUES ('T', $1, $2, 'o') RETURNING id`, [id(), courseId])).rows[0].id);
  const groups = [id(), id()];
  for (const [i, g] of groups.entries()) await db.query(`INSERT INTO wiserfiles_groups (id, name, course_id, session_count, test_count, exam_count, sort_order) VALUES ($1, $2, $3, 1, 1, 1, $4)`, [g, `Group ${i}`, courseId, i]);
  // The third student is in no group.
  for (const [i, s] of students.entries()) {
    await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, student_id) VALUES ($1, $2, $3)`, [s, cohort, `no-${s}`]);
    if (i < 2) await db.query(`INSERT INTO wiserfiles_group_members (user_id, group_id, name, surname, student_id) VALUES ($1, $2, 'N', $3, $4)`, [s, groups[i], `S${i}`, `no-${s}`]);
  }
  await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role) VALUES ($1, $2, 'assistant')`, [helper, cohort]);
  await db.query(`INSERT INTO wiserfiles_group_staff (group_id, user_id) VALUES ($1, $2)`, [groups[0], helper]);
  const input = { title: "Essay", opensAt: null, dueAt, allowLate, partMarks: true, exerciseIds: [], report: { instructions: "Write.", maxMarks: 50 } };
  const assignment = await saveAssignment(courseId, owner, null, input);
  return { owner, helper, students, courseId, groups, assignment, input };
}
const as = (user: string) => { session.userId = user; };
async function hand(user: string, assignment: number, text = "one", extra: Record<string, string> = {}) {
  as(user);
  const form = new FormData();
  form.set("assignment", String(assignment));
  form.set("file", new File([text.startsWith("!") ? text : `%PDF-1.7 ${text}`], "essay.pdf"));
  for (const [k, v] of Object.entries(extra)) form.set(k, v);
  const res = await reportsRoute(new Request("http://x", { method: "POST", body: form }));
  return { status: res.status, ...(await res.json()) };
}
const act = async (user: string, report: number, body: Record<string, unknown>) => { as(user); const res = await markRoute(json({ version: 1, ...body }), params(report)); return { status: res.status, ...(await res.json()) }; };
const view = async (user: string, assignment: number) => { as(user); const res = await listRoute(new Request(`http://x?assignment=${assignment}`)); return { status: res.status, ...(await res.json()) }; };
const giveBack = async (user: string, assignment: number, ids: number[]) => { as(user); const res = await reportsRoute(json({ assignment, returnIds: ids })); return { status: res.status, ...(await res.json()) }; };
const file = async (user: string, report: number, query = "") => { as(user); return fileRoute(new Request(`http://x${query}`), params(report)); };
const plan = async (user: string, assignment: number, item?: number) => { as(user); const res = await sendPlanRoute(new Request(`http://x${item ? `?item=${item}` : ""}`), params(assignment)); return { status: res.status, ...(await res.json()) }; };
const send = async (user: string, assignment: number, body: unknown) => { as(user); const res = await sendRoute(json(body), params(assignment)); return { status: res.status, ...(await res.json()) }; };

describe.skipIf(!process.env.DATABASE_URL)("reports", () => {
  beforeAll(ensureMigrated, 60_000);

  it("keeps the mark and comments from the student until the report is given back", async () => {
    const { owner, students: [a], assignment, courseId } = await setUp();
    expect((await hand(a, assignment)).status).toBe(200);
    const { report } = (await view(owner, assignment)).rows.find((r: { userId: string }) => r.userId === a);
    expect((await act(owner, report.id, { action: "comment", page: 2, x: 0.2, y: 0.3, w: 0.9, h: 0.1, body: " Cite this " })).comments).toMatchObject([{ page: 2, body: "Cite this" }]);
    expect((await act(owner, report.id, { action: "mark", score: 51, feedback: "" })).status).toBe(400);
    expect((await act(owner, report.id, { action: "mark", score: 38.5, feedback: "Good" })).status).toBe(200);
    const before = await view(a, assignment);
    expect(before).toMatchObject({ comments: [], started: true, report: { score: null, feedback: "" } });
    expect(JSON.stringify(before)).not.toMatch(/38\.5|Cite|Good/);
    expect((await listAssignments([courseId], a, false))[0]).toMatchObject({ total: 1, solved: 1, score: null });
    expect(await giveBack(owner, assignment, [report.id])).toMatchObject({ returned: 1 });
    expect(await view(a, assignment)).toMatchObject({ comments: [{ body: "Cite this" }], report: { score: 38.5, feedback: "Good" } });
    expect((await listAssignments([courseId], a, false))[0].score).toBe(38.5);
    // A mark the student has seen can change, but not vanish.
    expect((await act(owner, report.id, { action: "mark", score: null, feedback: "" })).status).toBe(400);
  });

  it("lets only the right people in", async () => {
    const { owner, helper, students: [a, b], assignment } = await setUp();
    await hand(a, assignment);
    await hand(b, assignment);
    const rows = (await view(owner, assignment)).rows as { userId: string; report: { id: number } }[];
    const [ra, rb] = [a, b].map((s) => rows.find((r) => r.userId === s)!.report.id);
    // An assistant sees their own group and nobody else.
    expect((await view(helper, assignment)).rows.map((r: { userId: string }) => r.userId)).toEqual([a]);
    expect((await act(helper, ra, { action: "mark", score: 20, feedback: "" })).status).toBe(200);
    expect((await act(helper, rb, { action: "mark", score: 20, feedback: "" })).status).toBe(404);
    expect((await giveBack(helper, assignment, [ra, rb])).returned).toBe(1);
    expect((await file(helper, rb)).status).toBe(404);
    expect((await file(b, ra)).status).toBe(404);
    expect((await file(a, ra)).status).toBe(200);
    for (const who of [a, b]) {
      expect((await act(who, ra, { action: "mark", score: 50, feedback: "" })).status).toBe(404);
      expect((await giveBack(who, assignment, [ra])).status).toBe(403);
    }
    expect((await plan(helper, assignment)).status).toBe(404);
    expect((await view(id(), assignment)).status).toBe(404);
    expect((await hand(owner, assignment)).status).toBe(403);
    expect((await hand(id(), assignment)).status).toBe(404);
    as("");
    expect((await listRoute(new Request(`http://x?assignment=${assignment}`))).status).toBe(401);
  });

  it("takes a new version until marking starts, and keeps only the last file", async () => {
    const { owner, students: [a], assignment, courseId } = await setUp();
    expect((await hand(a, assignment, "!not a pdf")).status).toBe(400);
    await hand(a, assignment, "one");
    const { report } = await hand(a, assignment, "two");
    expect(report.version).toBe(2);
    expect(await (await file(a, report.id)).text()).toContain("two");
    const folder = join(process.env.PROJECT_ASSETS_DIR!, "course-files", String(courseId), "reports");
    expect(await readdir(folder)).toEqual([`${report.id}-2.pdf`]);
    // The teacher still had the first file open.
    expect((await act(owner, report.id, { action: "comment", page: 1, x: 0, y: 0, w: 0, h: 0, body: "Old" })).status).toBe(409);
    await act(owner, report.id, { version: 2, action: "comment", page: 1, x: 0, y: 0, w: 0, h: 0, body: "New" });
    expect((await hand(a, assignment, "three")).status).toBe(409);
    expect(await (await file(a, report.id)).text()).toContain("two");
    await deleteAssignment(courseId, assignment);
    expect(await readdir(folder)).toEqual([]);
  });

  it("keeps to the deadline, unless the teacher asks for a new file", async () => {
    const closed = await setUp(inHours(-1));
    expect((await hand(closed.students[0], closed.assignment)).status).toBe(403);
    const late = await setUp(inHours(-1), true);
    expect((await hand(late.students[0], late.assignment)).report).toMatchObject({ late: true });

    const { owner, students: [a], assignment } = await setUp(inHours(1));
    const { report } = await hand(a, assignment);
    await act(owner, report.id, { action: "mark", score: 10, feedback: "Wrong file" });
    await giveBack(owner, assignment, [report.id]);
    await db.query(`UPDATE wiserfiles_problem_sets SET due_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [assignment]);
    expect((await hand(a, assignment, "x")).status).toBe(403);
    await act(owner, report.id, { action: "reopen", reopened: true });
    expect((await act(owner, report.id, { action: "mark", score: 12, feedback: "" })).status).toBe(409);
    expect((await hand(a, assignment, "right")).report).toMatchObject({ version: 2, late: false, score: null, reopened: false, returnedAt: null });
    expect((await hand(a, assignment, "again")).status).toBe(403);
  });

  it("never gives two versions the same place when a student presses twice", async () => {
    const { students: [a], assignment, courseId } = await setUp();
    await Promise.all(["one", "two", "three"].map((t) => hand(a, assignment, t)));
    const { report } = await view(a, assignment);
    expect(report.version).toBe(3);
    expect(await readdir(join(process.env.PROJECT_ASSETS_DIR!, "course-files", String(courseId), "reports"))).toEqual([`${report.id}-3.pdf`]);
  });

  it("does not let an assignment change kind, or the maximum drop under a mark", async () => {
    const { owner, courseId, students: [a], assignment, input } = await setUp();
    const { report } = await hand(a, assignment);
    await act(owner, report.id, { action: "mark", score: 40, feedback: "" });
    await expect(saveAssignment(courseId, owner, assignment, { ...input, report: undefined })).rejects.toThrow(/not found/);
    await expect(saveAssignment(courseId, owner, assignment, { ...input, report: { instructions: "", maxMarks: 30 } })).rejects.toThrow(/more than 30/);
    await saveAssignment(courseId, owner, assignment, { ...input, report: { instructions: "New", maxMarks: 40 } });
  });
});

describe.skipIf(!process.env.DATABASE_URL)("sending marks to the table", () => {
  beforeAll(ensureMigrated, 60_000);

  async function marked(dueAt: string | null = null) {
    const s = await setUp(dueAt);
    const [a, b, c] = s.students;
    const ids: number[] = [];
    for (const [user, score] of [[a, 40], [b, 25], [c, 50]] as const) {
      const { report } = await hand(user, s.assignment);
      ids.push(report.id);
      await act(s.owner, report.id, { action: "mark", score, feedback: "" });
    }
    const sheet = await getAssessmentForClass(s.courseId);
    const test = sheet.items.find((i) => i.kind === "test")!.id, practical = sheet.items.find((i) => i.kind === "practical")!.id;
    const table = async () => Object.fromEntries((await getAssessmentForClass(s.courseId)).marks.map((m) => [`${m.itemId === test ? "t" : "p"}:${m.studentId}`, m.absent ? "absent" : m.score]));
    return { ...s, a, b, c, ids, test, practical, table };
  }

  it("converts marks, leaves out reports not given back, and names who has no group", async () => {
    const { owner, assignment, ids, a, b, practical, test, table } = await marked();
    await giveBack(owner, assignment, [ids[0], ids[2]]);
    const p = await plan(owner, assignment, practical);
    expect(p).toMatchObject({ outOf: 50, notReturned: 1, itemId: practical, wait: null, rows: [{ studentId: `no-${a}`, got: 40, score: 8, now: null }] });
    expect(p.noGroup).toHaveLength(1);
    expect(await table()).toEqual({});
    await giveBack(owner, assignment, ids);
    expect(await send(owner, assignment, { itemId: test, zeros: false, replace: {} })).toMatchObject({ sent: 2 });
    expect(await table()).toEqual({ [`t:no-${a}`]: 80, [`t:no-${b}`]: 50 });
    // Next time it starts at the same column.
    expect((await plan(owner, assignment)).itemId).toBe(test);
  });

  it("never changes a mark in the table without being told to", async () => {
    const { owner, assignment, courseId, ids, a, b, test, table } = await marked();
    await giveBack(owner, assignment, ids);
    await saveAssessmentForClass([{ itemId: test, studentId: `no-${a}`, score: 77 }, { itemId: test, studentId: `no-${b}`, score: null, absent: true }], courseId);
    expect(await send(owner, assignment, { itemId: test, zeros: true, replace: {} })).toMatchObject({ sent: 0 });
    // The teacher agreed to replace a 70, but it is a 77 by now.
    expect(await send(owner, assignment, { itemId: test, zeros: false, replace: { [`no-${a}`]: 70 } })).toMatchObject({ sent: 0 });
    expect(await table()).toEqual({ [`t:no-${a}`]: 77, [`t:no-${b}`]: "absent" });
    expect(await send(owner, assignment, { itemId: test, zeros: false, replace: { [`no-${a}`]: 77, [`no-${b}`]: null } })).toMatchObject({ sent: 2 });
    expect(await table()).toEqual({ [`t:no-${a}`]: 80, [`t:no-${b}`]: 50 });
  });

  it("waits for the deadline, and gives a zero only when asked", async () => {
    const early = await marked(inHours(1));
    await giveBack(early.owner, early.assignment, early.ids);
    expect((await plan(early.owner, early.assignment, early.test)).wait).toMatch(/deadline/);
    expect((await send(early.owner, early.assignment, { itemId: early.test, zeros: true, replace: {} })).status).toBe(400);
    expect(await early.table()).toEqual({});

    const s = await setUp(inHours(-1));
    const test = (await getAssessmentForClass(s.courseId)).items.find((i) => i.kind === "test")!.id;
    expect(await send(s.owner, s.assignment, { itemId: test, zeros: false, replace: {} })).toMatchObject({ sent: 0 });
    expect(await send(s.owner, s.assignment, { itemId: test, zeros: true, replace: {} })).toMatchObject({ sent: 2 });
  });

  it("waits until a timed test is marked", async () => {
    const { owner, students: [a], courseId } = await setUp();
    const exercise = Number((await db.query(`SELECT id FROM wiserfiles_challenges WHERE course_id IS NULL LIMIT 1`)).rows[0].id);
    const quiz = await saveAssignment(courseId, owner, null, { title: "Test 1", opensAt: null, dueAt: inHours(-1), allowLate: false, partMarks: true, timeLimitMinutes: 30, exerciseIds: [exercise] });
    await db.query(`INSERT INTO wiserfiles_test_sittings (problem_set_id, user_id, started_at, ends_at, handed_in_at) VALUES ($1, $2, NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour')`, [quiz, a]);
    await db.query(`INSERT INTO wiserfiles_test_answers (problem_set_id, challenge_id, user_id, code) VALUES ($1, $2, $3, 'x')`, [quiz, exercise, a]);
    expect((await plan(owner, quiz)).wait).toMatch(/still marking/);
    await db.query(`UPDATE wiserfiles_test_answers SET marked_at = NOW() WHERE problem_set_id = $1`, [quiz]);
    expect((await plan(owner, quiz)).wait).toBeNull();
  });

  it("starts at the column the assignment is named after", () => {
    const items = [[1, "practical", "Practical 1"], [2, "practical", "Practical 10"], [3, "test", "Test 1"], [4, "assignment", "Assignment 1"]].map(([i, kind, title]) => ({ id: i as number, kind: kind as "test", title: title as string }));
    expect(suggestItem("Practical 10: loops", false, items)).toBe(2);
    expect(suggestItem("PRACTICAL 1 (lists)", false, items)).toBe(1);
    expect(suggestItem("Essay", false, items)).toBe(4);
    expect(suggestItem("Quiz on loops", true, items)).toBe(3);
    expect(suggestItem("Loops", true, [...items, { id: 9, kind: "test", title: "Test 2" }])).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("final marks", () => {
  beforeAll(ensureMigrated, 60_000);

  it("are set by the teacher only, shown to students only with the exam, and follow into the next cycle", async () => {
    const { owner, helper, students: [a, b], courseId, groups } = await setUp();
    const rule = { exam: 60, pass: 50, examNeeded: 40, round: false };
    const set = async (user: string, final: unknown) => { as(user); return (await assessRoute(json({ groupId: groups[0], final }))).status; };
    expect(await set(helper, rule)).toBe(403);
    expect(await set(a, rule)).toBe(403);
    expect(await set(owner, { ...rule, exam: 140 })).toBe(400);
    const items = (await getAssessmentForClass(courseId)).items;
    const at = (kind: string) => items.find((i) => i.kind === kind)!.id;
    const marks = [a, b].flatMap((s) => [{ itemId: at("practical"), studentId: `no-${s}`, score: 5 }, { itemId: at("test"), studentId: `no-${s}`, score: 50 }]);
    await saveAssessmentForClass([...marks, { itemId: at("exam"), studentId: `no-${a}`, score: 70 }, { itemId: at("exam"), studentId: `no-${b}`, score: null, absent: true }], courseId);
    expect((await getRosterWithMarks(null, courseId)).rows[0].final).toBeUndefined();
    const before = (await getAssessmentForClass(courseId)).marks;
    expect(await set(owner, rule)).toBe(200);
    const sheet = await getAssessmentForClass(courseId);
    expect(sheet.final).toEqual(rule);
    expect(sheet.marks).toEqual(before);
    const by = Object.fromEntries((await getRosterWithMarks(null, courseId)).rows.map((r) => [r.studentId, r.final]));
    expect(by[`no-${a}`]).toEqual({ ca: 50, exam: 70, final: 62, outcome: "pass" });
    expect(by[`no-${b}`]).toMatchObject({ final: 20, outcome: "absent" });

    expect((await getStudentScores(groups[0], `no-${a}`)).final).toBeNull();
    try {
      await setStudentMarksVisibility({ ...DEFAULT_STUDENT_MARKS_VISIBILITY, hiddenExam: false });
      expect((await getStudentScores(groups[0], `no-${a}`)).final).toMatchObject({ mark: 62, result: "Pass" });
      await setStudentMarksVisibility({ ...DEFAULT_STUDENT_MARKS_VISIBILITY, hiddenExam: false, hiddenCa: true });
      expect((await getStudentScores(groups[0], `no-${a}`)).final).toBeNull();
    } finally {
      await setStudentMarksVisibility(DEFAULT_STUDENT_MARKS_VISIBILITY);
    }

    const next = await startCycle(courseId, owner, { name: "Next", opensAt: null, closesAt: null }, { days: 7, keepStaff: false });
    expect((await getAssessmentForClass(next)).final).toEqual(rule);
    expect((await listAssignments([next], owner, true))[0]).toMatchObject({ kind: "report", instructions: "Write.", maxMarks: 50 });
    expect((await db.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_reports r JOIN wiserfiles_problem_sets p ON p.id = r.problem_set_id WHERE p.course_id = $1`, [next])).rows[0].n).toBe(0);
  });
});
