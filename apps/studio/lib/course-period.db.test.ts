// New cycles of a course, against real Postgres (skipped without DATABASE_URL).
// The promise that matters: last time's students, work and marks never change.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.hoisted(() => { process.env.PROJECT_ASSETS_DIR = `${process.env.TMPDIR || "/tmp"}/studio-course-period-test`; });
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: session.userId || null }),
  currentUser: async () => null,
  clerkClient: async () => ({ users: { getUser: async (id: string) => ({ primaryEmailAddress: { emailAddress: `${id}@uneswa.ac.sz`, verification: { status: "verified" } } }) } }),
}));
vi.mock("@/lib/assignment-store", async (original) => ({ ...(await original<typeof import("./assignment-store")>()), gradeExercise: async () => ({ passed: 1, total: 1, failure: null, language: "python" }) }));

import { POST as handIn } from "@/app/api/courses/assignments/[id]/route";
import { GET as listWork, POST as assignments } from "@/app/api/courses/assignments/route";
import { GET as listNotes } from "@/app/api/courses/materials/route";
import { GET as listCourses, POST as courses } from "@/app/api/courses/route";
import { GET as listStarters } from "@/app/api/courses/starter-projects/route";
import { POST as teaching } from "@/app/api/courses/teaching/route";
import { POST as cohorts } from "@/app/api/cohorts/route";
import { GET as listGroups, POST as groups } from "@/app/api/groups/route";
import { GET as joinInfo } from "@/app/api/join/route";
import { getAssessmentForClass, saveAssessmentForClass } from "./assess-store";
import { createOwnExercise, saveChoice } from "./assignment-store";
import { readCoursePhoto, saveCoursePhoto } from "./course-photo";
import { courseFolder, materialFile } from "./course-teaching";
import { db, ensureMigrated, MIGRATIONS } from "./db";

const id = () => randomUUID().slice(0, 12);
const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();
const cycle = (name: string, from: number, to: number) => ({ name, opensAt: inDays(from), closesAt: inDays(to) });

type Handler = (request: Request) => Promise<Response>;
async function call(user: string, handler: Handler, body: Record<string, unknown> | string) {
  session.userId = user;
  const res = await handler(typeof body === "string" ? new Request(`http://x/api?${body}`) : new Request("http://x/api", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, json: await res.json().catch(() => null) };
}
const one = async (sql: string, params: unknown[]) => (await db.query(sql, params)).rows[0];
const codeOf = async (course: number) => (await one(`SELECT join_code FROM wiserfiles_cohorts WHERE course_id = $1`, [course])).join_code as string;
const join = async (user: string, course: number) => call(user, cohorts, { action: "join", joinCode: await codeOf(course) });
const submit = (user: string, set: number, challengeId: number) => call(user, (r) => handIn(r, { params: Promise.resolve({ id: String(set) }) }), { challengeId, code: "print('hello there, class')" });
const mine = async (user: string) => (await call(user, listCourses, "")).json.courses as { id: number; timing: { state: string } }[];
const stateOf = async (user: string, course: number) => (await mine(user)).find((c) => c.id === course)?.timing.state;

/** A course that has been taught: a student with work, a mark, a file and a question. */
async function taught(period?: Record<string, unknown>) {
  const [teacher, assistant, student] = [id(), id(), id()];
  const code = id();
  const made = await call(teacher, courses, { action: "create", code, title: "Programming", institution: "UNESWA", groupCount: 2, groupSize: 30, period });
  const course = Number(made.json.course.id);
  const cohort = Number(made.json.cohort.id);
  await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role) VALUES ($1, $2, 'assistant')`, [assistant, cohort]);
  expect((await join(student, course)).status).toBe(200);
  const exercise = await createOwnExercise(course, { title: "Hello", language: "python", statement: "Say hello", starter: "", points: 5, tests: [{ input: "", expected: "hello" }] });
  await saveChoice(course, null, { statement: "1 + 1?", options: ["1", "2"], right: [1], points: 1 });
  const set = Number((await call(teacher, assignments, { action: "save", courseId: course, title: "Sheet 1", dueAt: inDays(3), exerciseIds: [exercise] })).json.id);
  expect((await submit(student, set, exercise)).status).toBe(200);
  await call(teacher, groups, { action: "set-policy", courseId: course, policy: "open" });
  const group = (await call(teacher, listGroups, `courseId=${course}`)).json.groups[0].id as string;
  const studentId = String(Math.floor(1e8 + Math.random() * 8e8));
  expect((await call(student, groups, { action: "join", courseId: course, groupId: group, name: "A", surname: "B", programme: "BSc IT", studentId })).status).toBe(200);
  const sheet = await getAssessmentForClass(course);
  await saveAssessmentForClass([{ itemId: sheet.items[0].id, studentId, score: 7 }], course);
  await db.query(`INSERT INTO wiserfiles_course_materials (course_id, author_id, kind, title, body, is_draft) VALUES ($1, $2, 'note', 'Week 1', 'Hi', FALSE), ($1, $2, 'note', 'Not ready', 'x', TRUE)`, [course, teacher]);
  const file = (await one(`INSERT INTO wiserfiles_course_materials (course_id, author_id, kind, title, file_name) VALUES ($1, $2, 'file', 'Slides', 'a.pdf') RETURNING id`, [course, teacher])).id;
  await mkdir(courseFolder(course), { recursive: true });
  await writeFile(materialFile(course, file), "slides");
  for (const owner of [teacher, student]) await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path, course_id) VALUES ($1, $2, $3, '[{"path":"main.py","kind":"file","content":"1"}]', 'main.py', $4)`, [owner, id(), `By ${owner === teacher ? "teacher" : "student"}`, course]);
  await call(student, teaching, { action: "ask", courseId: course, body: "Why?" });
  await call(teacher, teaching, { action: "add-notice", courseId: course, body: "Welcome" });
  return { teacher, assistant, student, code, course, set, exercise, group, studentId };
}

/** Everything students left in a course, to compare before and after. */
async function record(course: number) {
  const q = async (sql: string) => (await db.query(sql, [course])).rows;
  return {
    people: await q(`SELECT e.* FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id WHERE c.course_id = $1 ORDER BY user_id`),
    sets: await q(`SELECT * FROM wiserfiles_problem_sets WHERE course_id = $1 ORDER BY id`),
    work: await q(`SELECT w.* FROM wiserfiles_assignment_work w JOIN wiserfiles_problem_sets p ON p.id = w.problem_set_id WHERE p.course_id = $1`),
    groups: await q(`SELECT m.* FROM wiserfiles_group_members m JOIN wiserfiles_groups g ON g.id = m.group_id WHERE g.course_id = $1`),
    marks: await q(`SELECT k.* FROM wiserfiles_assessment_marks k JOIN wiserfiles_group_sessions s ON s.id = k.session_id JOIN wiserfiles_groups g ON g.id = s.group_id WHERE g.course_id = $1`),
    notes: await q(`SELECT * FROM wiserfiles_course_materials WHERE course_id = $1 ORDER BY id`),
    questions: await q(`SELECT * FROM wiserfiles_course_questions WHERE course_id = $1`),
  };
}

describe.skipIf(!process.env.DATABASE_URL)("when a course runs", () => {
  beforeAll(async () => { await ensureMigrated(); for (const sql of MIGRATIONS) await db.query(sql); }, 60_000);

  it("carries the course's own photo into the new cycle, as a separate copy", async () => {
    const t = await taught(cycle("One", -30, 5));
    const photo = new Uint8Array([0xff, 0xd8, 0xff, 1]);
    await saveCoursePhoto(t.course, photo);
    const made = await call(t.teacher, courses, { action: "new-cycle", courseId: t.course, period: cycle("Two", 10, 40), days: 40 });
    expect(made.status).toBe(200);
    const next = Number(made.json.courseId);
    expect((await one(`SELECT photo_at FROM wiserfiles_courses WHERE id = $1`, [next])).photo_at).not.toBeNull();
    await saveCoursePhoto(t.course, new Uint8Array([0xff, 0xd8, 0xff, 2]));
    expect(new Uint8Array((await readCoursePhoto(next))!)).toEqual(photo);
  });

  it("lets students in only while it is open, and keeps a closed course readable", async () => {
    const t = await taught();
    const late = id();
    expect(await stateOf(t.student, t.course)).toBe("open");
    expect((await call(t.teacher, courses, { action: "close-now", courseId: t.course })).status).toBe(200);
    expect(await stateOf(t.student, t.course)).toBe("closed");
    expect(await join(late, t.course)).toMatchObject({ status: 403, json: { error: expect.stringMatching(/closed/) } });
    expect((await call(late, joinInfo, `code=${await codeOf(t.course)}`)).json).toMatchObject({ wrongTime: true });
    expect((await call(t.student, joinInfo, `code=${await codeOf(t.course)}`)).json).toMatchObject({ alreadyMember: true });
    expect((await submit(t.student, t.set, t.exercise)).json.error).toMatch(/closed/);
    expect((await call(t.student, teaching, { action: "ask", courseId: t.course, body: "?" })).status).toBe(403);
    const other = (await call(t.student, listGroups, `courseId=${t.course}`)).json.groups[1].id;
    expect((await call(t.student, groups, { action: "switch", courseId: t.course, groupId: t.group, toGroupId: other })).status).toBe(403);
    expect((await call(t.student, listWork, "")).json.assignments).toEqual([]);
    // Reading still works, and staff carry on.
    expect((await call(t.student, listNotes, `courseId=${t.course}`)).json.materials.map((m: { title: string }) => m.title)).toEqual(["Week 1", "Slides"]);
    expect((await call(t.student, listWork, `courseId=${t.course}`)).json.assignments[0]).toMatchObject({ solved: 1, state: "closed" });
    expect((await call(t.teacher, teaching, { action: "add-notice", courseId: t.course, body: "Marks are out" })).status).toBe(200);
    // Reopened, it is as before.
    await call(t.teacher, courses, { action: "open-now", courseId: t.course });
    expect((await submit(t.student, t.set, t.exercise)).status).toBe(200);
    expect((await join(late, t.course)).status).toBe(200);
  });

  it("opens and closes by its dates", async () => {
    const t = await taught(cycle("Y1", -10, 30));
    const student = id();
    await call(t.teacher, courses, { action: "set-period", courseId: t.course, period: cycle("Y1", 5, 30) });
    expect(await stateOf(t.teacher, t.course)).toBe("upcoming");
    expect(await stateOf(t.student, t.course)).toBeUndefined();
    expect((await call(t.student, listNotes, `courseId=${t.course}`)).status).toBe(403);
    expect((await call(t.student, listWork, `courseId=${t.course}`)).status).toBe(403);
    expect((await join(student, t.course)).json.error).toMatch(/opens on/);
    expect((await call(t.assistant, listNotes, `courseId=${t.course}`)).status).toBe(200);
    await call(t.teacher, courses, { action: "set-period", courseId: t.course, period: cycle("Y1", -30, -1) });
    expect(await stateOf(t.student, t.course)).toBe("closed");
  });

  it("starts a new class with the same content, and leaves the last one alone", async () => {
    const t = await taught(cycle("2026/27", -200, 60));
    const before = await record(t.course);
    const made = await call(t.teacher, courses, { action: "new-cycle", courseId: t.course, period: cycle("2027/28", 164, 460), days: 364 });
    expect(made.status).toBe(200);
    const next = Number(made.json.courseId);
    expect(await record(t.course)).toEqual(before);

    const after = await record(next);
    expect(after.people.map((p) => [p.user_id, p.role]).sort()).toEqual([[t.teacher, "lecturer"], [t.assistant, "assistant"]].sort());
    expect([after.work, after.groups, after.marks, after.questions]).toEqual([[], [], [], []]);
    expect(after.notes.map((n) => [n.title, n.is_draft])).toEqual([["Week 1", false], ["Not ready", true], ["Slides", false]]);
    expect(await readFile(materialFile(next, after.notes[2].id), "utf8")).toBe("slides");
    expect(after.sets).toHaveLength(1);
    expect(after.sets[0].due_at.getTime() - before.sets[0].due_at.getTime()).toBe(364 * DAY);
    const copied = await one(`SELECT c.* FROM wiserfiles_problem_set_challenges x JOIN wiserfiles_challenges c ON c.id = x.challenge_id WHERE x.problem_set_id = $1`, [after.sets[0].id]);
    expect(copied).toMatchObject({ title: "Hello", course_id: next, hidden_tests: [{ input: "", expected: "hello" }] });
    expect(copied.id).not.toBe(t.exercise);
    const sheet = await getAssessmentForClass(next);
    expect(sheet.students).toEqual([]);
    expect(sheet.items.filter((i) => i.kind === "practical")).toHaveLength(4);
    expect((await call(t.teacher, listStarters, `courseId=${next}`)).json.starterProjects.map((s: { name: string }) => s.name)).toEqual(["By teacher"]);
    expect(await codeOf(next)).not.toBe(await codeOf(t.course));

    const question = await one(`SELECT choices, hidden_tests, test_mode FROM wiserfiles_challenges WHERE course_id = $1 AND test_mode = 'choice'`, [next]);
    expect(question).toEqual({ choices: ["1", "2"], hidden_tests: { right: [1] }, test_mode: "choice" });

    // Not open yet: last year goes on, and its students see nothing new.
    expect(await stateOf(t.student, t.course)).toBe("open");
    expect(await stateOf(t.student, next)).toBeUndefined();
    await call(t.teacher, courses, { action: "open-now", courseId: next });

    // A student who repeats joins afresh, with the same number, and starts at nothing.
    expect((await join(t.student, next)).status).toBe(200);
    const group = (await call(t.student, listGroups, `courseId=${next}`)).json.groups[0].id;
    expect((await call(t.student, groups, { action: "join", courseId: next, groupId: group, name: "A", surname: "B", programme: "BSc IT", studentId: t.studentId })).status).toBe(200);
    expect((await call(t.student, listWork, `courseId=${next}`)).json.assignments[0]).toMatchObject({ solved: 0 });
    expect((await submit(t.student, after.sets[0].id, copied.id)).status).toBe(200);
    expect(await record(t.course)).toEqual(before);

    // Deleting last year does not touch this one.
    await call(t.teacher, courses, { action: "delete", courseId: t.course, confirm: true });
    expect((await record(next)).work).toHaveLength(1);
  });

  it("hands over on the first day, and undoes that if the new cycle is deleted", async () => {
    const t = await taught();
    const closes = async () => (await one(`SELECT closes_at FROM wiserfiles_courses WHERE id = $1`, [t.course])).closes_at?.toISOString() ?? null;
    const period = cycle("2027", 30, 200);
    const next = Number((await call(t.teacher, courses, { action: "new-cycle", courseId: t.course, period, days: 0 })).json.courseId);
    expect(await closes()).toBe(period.opensAt);
    const moved = cycle("2027", 40, 200);
    await call(t.teacher, courses, { action: "set-period", courseId: next, period: moved });
    expect(await closes()).toBe(moved.opensAt);
    await call(t.teacher, courses, { action: "delete", courseId: next, confirm: true });
    expect(await closes()).toBeNull();
    const again = Number((await call(t.teacher, courses, { action: "new-cycle", courseId: t.course, period, days: 0 })).json.courseId);
    await call(t.teacher, courses, { action: "open-now", courseId: again });
    expect(await stateOf(t.teacher, t.course)).toBe("closed");
    expect(await stateOf(t.teacher, again)).toBe("open");
    // The next cycle comes from this one, and so on.
    expect((await call(t.teacher, courses, { action: "new-cycle", courseId: again, period: cycle("2028", 300, 500), days: 364 })).status).toBe(200);
  });

  it("refuses a second cycle with the same name, bad dates, and anyone who does not teach it", async () => {
    const t = await taught(cycle("2026/27", -10, 60));
    const run = (user: string, period: unknown) => call(user, courses, { action: "new-cycle", courseId: t.course, period, days: 364 });
    expect((await run(t.teacher, cycle("2026/27", 100, 200))).status).toBe(409);
    expect((await run(t.teacher, cycle("Old", -100, -50))).status).toBe(400);
    expect((await run(t.teacher, cycle("Backwards", 100, 50))).status).toBe(400);
    for (const user of [t.student, t.assistant, id()]) {
      expect((await run(user, cycle("2027/28", 100, 200))).status).toBe(403);
      for (const action of ["open-now", "close-now", "set-period"]) expect((await call(user, courses, { action, courseId: t.course, period: cycle("x", 1, 2) })).status).toBe(403);
    }
    expect((await one(`SELECT COUNT(*)::int AS n FROM wiserfiles_courses WHERE code = $1`, [t.code])).n).toBe(1);
  });

  it("closes the earlier cycle when the next opens ahead of plan, even one with its own last day", async () => {
    const t = await taught(cycle("First", -100, 30));
    const closes = async () => (await one(`SELECT closes_at FROM wiserfiles_courses WHERE id = $1`, [t.course])).closes_at.getTime();
    const planned = await closes();
    const next = Number((await call(t.teacher, courses, { action: "new-cycle", courseId: t.course, period: cycle("Second", 200, 400), days: 300 })).json.courseId);
    expect(await closes()).toBe(planned);
    // Brought forward and put back again: the first cycle keeps its own last day.
    await call(t.teacher, courses, { action: "set-period", courseId: next, period: cycle("Second", 10, 400) });
    expect(await closes()).toBeLessThan(planned);
    await call(t.teacher, courses, { action: "set-period", courseId: next, period: cycle("Second", 200, 400) });
    expect(await closes()).toBe(planned);
    await call(t.teacher, courses, { action: "open-now", courseId: next });
    expect(await stateOf(t.teacher, t.course)).toBe("closed");
  });

  it("runs a course every week", async () => {
    const t = await taught(cycle("Week 1", -6, 1));
    const second = Number((await call(t.teacher, courses, { action: "new-cycle", courseId: t.course, period: cycle("Week 2", 1, 8), days: 7 })).json.courseId);
    const due = async (course: number) => (await one(`SELECT due_at FROM wiserfiles_problem_sets WHERE course_id = $1`, [course])).due_at.getTime();
    expect((await due(second)) - (await due(t.course))).toBe(7 * DAY);
    expect(await stateOf(t.teacher, second)).toBe("upcoming");
  });

  it("can repeat a course that never closes, under a name of its own", async () => {
    const t = await taught();
    const forever = (name: string) => call(t.teacher, courses, { action: "new-cycle", courseId: t.course, period: { name, opensAt: null, closesAt: null }, days: 0 });
    expect((await forever("")).json.error).toMatch(/name/);
    const next = await forever("Second class");
    expect(await stateOf(t.teacher, next.json.courseId)).toBe("open");
    expect(await stateOf(t.teacher, t.course)).toBe("closed");
  });

  it("does not put students of other courses into CSC111 on every start", async () => {
    const t = await taught();
    for (const sql of MIGRATIONS) await db.query(sql);
    expect(await one(`SELECT 1 AS x FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id WHERE c.slug = 'csc111' AND e.user_id = $1`, [t.student])).toBeUndefined();
  });
});
