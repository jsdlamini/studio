import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const caller = vi.hoisted(() => ({ userId: "", down: false }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: caller.userId }) }));
vi.mock("@/lib/user-roles", async (original) => ({ ...(await original<object>()), getEmailsForUsers: async () => new Map() }));
// "Runs" a program by printing its text.
vi.mock("@/lib/sandbox-client", () => ({
  callSandbox: async (_: string, body: { files: { content: string }[] }) => (caller.down ? { error: "down" } : { output: body.files[0].content, exitCode: 0 }),
}));
import { GET as readAssignment, POST as submit } from "@/app/api/courses/assignments/[id]/route";
import { GET, POST } from "@/app/api/courses/assignments/[id]/test/route";
import { createOwnExercise, getAssignment, getOwnWork, listAssignments, saveAssignment } from "./assignment-store";
import { db, ensureMigrated } from "./db";
import { getSittings, markWaiting } from "./timed-test-store";

const uid = () => randomUUID().slice(0, 10);
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const at = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
async function call(userId: string, id: number, body?: object) {
  caller.userId = userId;
  const url = "http://x/";
  const res = body ? await POST(new Request(url, { method: "POST", body: JSON.stringify(body) }), at(id)) : await GET(new Request(url), at(id));
  return { status: res.status, json: await res.json() };
}

async function setUp(over: { opensAt?: string | null; dueAt?: string; minutes?: number } = {}) {
  const teacher = uid();
  const courseId = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', $2) RETURNING id`, [uid(), teacher])).rows[0].id);
  const cohort = Number((await db.query(`INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by) VALUES ('T', $1, $2, $3) RETURNING id`, [uid(), courseId, teacher])).rows[0].id);
  const students = [uid(), uid()];
  for (const s of students) await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id) VALUES ($1, $2)`, [s, cohort]);
  const make = (title: string, expected: string) => createOwnExercise(courseId, { title, language: "python", statement: `Secret ${title}`, starter: "start", points: 10, tests: [{ input: "", expected }] });
  const exercises = [await make("One", "1"), await make("Two", "2")];
  const input = { title: "Test 1", opensAt: over.opensAt ?? null, dueAt: over.dueAt ?? inMinutes(60), allowLate: false, partMarks: true, timeLimitMinutes: over.minutes ?? 30, exerciseIds: exercises };
  const id = await saveAssignment(courseId, teacher, null, input);
  return { teacher, courseId, students, exercises, input, id };
}
const expire = (id: number, user: string) => db.query(`UPDATE wiserfiles_test_sittings SET ends_at = NOW() - INTERVAL '1 minute' WHERE problem_set_id = $1 AND user_id = $2`, [id, user]);
const close = (id: number) => db.query(`UPDATE wiserfiles_problem_sets SET opens_at = NULL, due_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [id]);

describe.skipIf(!process.env.DATABASE_URL)("timed tests", () => {
  beforeAll(ensureMigrated, 60_000);
  afterEach(() => { caller.down = false; });

  it("shows no question before the clock starts, on any route", async () => {
    const t = await setUp();
    const [s] = t.students;
    const before = await call(s, t.id);
    expect(before.json).toMatchObject({ phase: "ready", exercises: [], test: { questions: 2, marks: 20, minutes: 30 } });
    expect(JSON.stringify(before.json)).not.toContain("Secret");
    caller.userId = s;
    expect((await readAssignment(new Request("http://x/"), at(t.id))).status).toBe(403);
    expect((await submit(new Request("http://x/", { method: "POST", body: JSON.stringify({ challengeId: t.exercises[0], code: "1" }) }), at(t.id))).status).toBe(403);
    const started = await call(s, t.id, { action: "start" });
    expect(started.json).toMatchObject({ phase: "writing" });
    expect(started.json.exercises).toHaveLength(2);
    expect(JSON.stringify(started.json)).not.toContain("expected");
    expect(started.json.remainingMs).toBeGreaterThan(29.9 * 60_000);
    expect((await call(uid(), t.id)).status).toBe(404);
  });

  it("does not restart the clock, and stops at the closing time", async () => {
    const t = await setUp({ dueAt: inMinutes(10) });
    const first = (await call(t.students[0], t.id, { action: "start" })).json;
    expect(first.remainingMs).toBeLessThanOrEqual(10 * 60_000);
    const again = (await call(t.students[0], t.id, { action: "start" })).json;
    expect(again.startedAt).toBe(first.startedAt);
    expect(again.remainingMs).toBeLessThanOrEqual(first.remainingMs);
  });

  it("can't be started before it opens or after it closes, but its time is listed", async () => {
    const early = await setUp({ opensAt: inMinutes(5) });
    const [s] = early.students;
    expect((await call(s, early.id, { action: "start" })).status).toBe(403);
    expect((await call(s, early.id)).json).toMatchObject({ phase: "upcoming", exercises: [] });
    expect((await listAssignments([early.courseId], s, false))[0]).toMatchObject({ state: "upcoming", sitting: "none", timeLimitMinutes: 30 });
    await close(early.id);
    expect((await call(s, early.id, { action: "start" })).status).toBe(403);
    expect((await call(s, early.id)).json).toMatchObject({ phase: "missed", exercises: [] });
  });

  it("hands in and marks what was saved when the student's computer is gone", async () => {
    const t = await setUp();
    const [s] = t.students;
    const [one, two] = t.exercises;
    await call(s, t.id, { action: "start" });
    await call(s, t.id, { action: "save", answers: [{ challengeId: one, code: "1" }, { challengeId: two, code: "start" }] });
    await expire(t.id, s);
    // Too late to change anything.
    expect((await call(s, t.id, { action: "save", answers: [{ challengeId: two, code: "2" }] })).json).toEqual({ writing: false, remainingMs: 0 });
    await markWaiting();
    expect(await getOwnWork(t.id, s)).toEqual([expect.objectContaining({ challengeId: one, bestPassed: 1, testsTotal: 1, bestCode: "1" })]);
    expect(await getSittings(t.id)).toMatchObject({ waiting: 0, sittings: { [s]: { status: "done", ranOut: true } } });
  });

  it("keeps marks from the student until the test closes", async () => {
    const t = await setUp();
    const [s] = t.students;
    await call(s, t.id, { action: "start" });
    expect((await call(s, t.id, { action: "hand-in", answers: t.exercises.map((challengeId, i) => ({ challengeId, code: String(i + 1) })) })).json.writing).toBe(false);
    await vi.waitFor(async () => expect((await getSittings(t.id)).waiting).toBe(0));
    const before = await call(s, t.id);
    expect(before.json).toMatchObject({ phase: "finished", ranOut: false, results: null, answers: [], exercises: [] });
    expect((await listAssignments([t.courseId], s, false))[0]).toMatchObject({ solved: 0, sitting: "done" });
    await close(t.id);
    expect((await call(s, t.id)).json.results).toHaveLength(2);
    expect((await listAssignments([t.courseId], s, false))[0]).toMatchObject({ solved: 2 });
  });

  it("marks later when the code runner is down", async () => {
    const t = await setUp();
    const [s] = t.students;
    await call(s, t.id, { action: "start" });
    caller.down = true;
    await call(s, t.id, { action: "hand-in", answers: [{ challengeId: t.exercises[0], code: "1" }] });
    await vi.waitFor(async () => expect(Number((await db.query(`SELECT tries FROM wiserfiles_test_answers WHERE problem_set_id = $1`, [t.id])).rows[0].tries)).toBeGreaterThan(0));
    await close(t.id);
    expect((await call(s, t.id)).json).toMatchObject({ marking: true, results: null });
    caller.down = false;
    await vi.waitFor(async () => { await markWaiting(); expect((await call(s, t.id)).json.results).toHaveLength(1); });
  });

  it("gives extra time before, during and after", async () => {
    const t = await setUp({ dueAt: inMinutes(35) });
    const [a, b] = t.students;
    const more = (body: object, as = t.teacher) => call(as, t.id, { action: "more-time", ...body });
    expect((await more({ userId: a, minutes: 10 }, a)).status).toBe(403);
    expect((await more({ userId: uid(), minutes: 10 })).status).toBe(400);
    expect((await more({ userId: a, minutes: 0 })).status).toBe(400);
    await more({ userId: a, minutes: 10 });
    // Extra time also goes past the closing time.
    expect((await call(a, t.id, { action: "start" })).json.remainingMs).toBeGreaterThan(39.9 * 60_000);
    await call(b, t.id, { action: "start" });
    expect((await more({ everyone: true, minutes: 5 })).json.count).toBe(2);
    expect((await call(b, t.id)).json.remainingMs).toBeGreaterThan(34.9 * 60_000);
    // The browser's clock reached zero, but there is more time now.
    expect((await call(b, t.id, { action: "hand-in", atZero: true, answers: [] })).json.writing).toBe(true);
    await call(b, t.id, { action: "hand-in", answers: [{ challengeId: t.exercises[0], code: "1" }] });
    await vi.waitFor(async () => expect((await getSittings(t.id)).waiting).toBe(0));
    await more({ userId: b, minutes: 5 });
    const back = (await call(b, t.id)).json;
    expect(back).toMatchObject({ phase: "writing", answers: [{ challengeId: t.exercises[0], code: "1" }] });
    // The last answer counts, even a worse one.
    await call(b, t.id, { action: "hand-in", answers: [{ challengeId: t.exercises[0], code: "9" }] });
    await vi.waitFor(async () => { await markWaiting(); expect((await getOwnWork(t.id, b))[0]).toMatchObject({ bestPassed: 0, attempts: 1 }); });
    await close(t.id);
    await db.query(`DELETE FROM wiserfiles_test_sittings WHERE problem_set_id = $1 AND user_id = $2`, [t.id, a]);
    expect((await more({ userId: a, minutes: 5 })).json.error).toMatch(/later closing time/);
  });

  it("keeps the questions as they are once someone has started", async () => {
    const t = await setUp();
    await call(t.students[0], t.id, { action: "start" });
    await expect(saveAssignment(t.courseId, t.teacher, t.id, { ...t.input, exerciseIds: [t.exercises[0]] })).rejects.toThrow(/already started/);
    await expect(saveAssignment(t.courseId, t.teacher, t.id, { ...t.input, timeLimitMinutes: null })).rejects.toThrow(/already started/);
    await saveAssignment(t.courseId, t.teacher, t.id, { ...t.input, title: "Renamed", exerciseIds: [...t.exercises].reverse() });
    expect((await getAssignment(t.id))?.title).toBe("Renamed");
  });

  it("saves nothing for a lecturer trying it", async () => {
    const t = await setUp();
    expect((await call(t.teacher, t.id)).json).toMatchObject({ phase: "ready", isTeacher: true, exercises: [{}, {}] });
    expect((await call(t.teacher, t.id, { action: "start" })).status).toBe(400);
    expect((await getSittings(t.id)).sittings).toEqual({});
  });
});
