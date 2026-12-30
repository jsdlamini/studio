import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const caller = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: caller.userId }) }));
vi.mock("@/lib/user-roles", async (original) => ({ ...(await original<object>()), getEmailsForUsers: async () => new Map() }));
vi.mock("@/lib/sandbox-client", () => ({ callSandbox: async () => ({ error: "down" }) }));
import * as list from "@/app/api/courses/assignments/route";
import * as one from "@/app/api/courses/assignments/[id]/route";
import * as test from "@/app/api/courses/assignments/[id]/test/route";
import { getOwnWork, saveAssignment } from "./assignment-store";
import { db, ensureMigrated } from "./db";
import { getSittings, markWaiting } from "./timed-test-store";

const uid = () => randomUUID().slice(0, 10);
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
type Handler = (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response>;
async function call(userId: string, handler: unknown, { id = 0, body, query = "" }: { id?: number; body?: object; query?: string } = {}) {
  caller.userId = userId;
  const res = await (handler as Handler)(new Request(`http://x/${query}`, body ? { method: "POST", body: JSON.stringify(body) } : undefined), { params: Promise.resolve({ id: String(id) }) });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) };
}
const options = (right: number[]) => ["alpha", "beta", "gamma", "delta"].map((text, i) => ({ text, right: right.includes(i) }));

async function setUp() {
  const teacher = uid();
  const courseId = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', $2) RETURNING id`, [uid(), teacher])).rows[0].id);
  const cohort = Number((await db.query(`INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by) VALUES ('T', $1, $2, $3) RETURNING id`, [uid(), courseId, teacher])).rows[0].id);
  const students = [uid(), uid()];
  for (const s of students) await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id) VALUES ($1, $2)`, [s, cohort]);
  const write = (body: object, as = teacher) => call(as, list.POST, { body: { action: "save-choice", courseId, points: 2, ...body } });
  const single = (await write({ statement: "Pick beta", options: options([1]) })).json;
  const several = (await write({ statement: "Pick two", options: options([0, 2]) })).json;
  const input = { title: "Quiz", opensAt: null, dueAt: inMinutes(60), allowLate: false, partMarks: true, timeLimitMinutes: 30, exerciseIds: [single.id, several.id] as number[] };
  const id = await saveAssignment(courseId, teacher, null, input);
  return { teacher, courseId, students, write, single, several, input, id };
}
const close = (id: number) => db.query(`UPDATE wiserfiles_problem_sets SET due_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [id]);
const marked = (id: number) => vi.waitFor(async () => { await markWaiting(); expect((await getSittings(id)).waiting).toBe(0); });
/** Any sign of which answers are right, whatever it is called. */
const givesAway = (text: string) => /"right"|hidden_tests|bestPassed|"passed"|"key":\{/.test(text);

describe.skipIf(!process.env.DATABASE_URL)("multiple choice in timed tests", () => {
  beforeAll(ensureMigrated, 60_000);

  it("is written by the lecturer only, and only for a timed test", async () => {
    const t = await setUp();
    expect(t.single).toMatchObject({ pick: "one", right: [1], title: "Pick beta" });
    expect(t.several).toMatchObject({ pick: "many" });
    expect((await t.write({ statement: "x", options: options([1]) }, t.students[0])).status).toBe(403);
    expect((await t.write({ statement: "x", options: options([]) })).status).toBe(400);
    expect((await call(t.students[0], list.GET, { query: `?library=${t.courseId}` })).status).toBe(403);
    expect((await call(t.teacher, list.GET, { query: `?library=${t.courseId}` })).json.exercises).toEqual(expect.arrayContaining([expect.objectContaining({ id: t.single.id, right: [1] })]));
    await expect(saveAssignment(t.courseId, t.teacher, t.id, { ...t.input, timeLimitMinutes: null })).rejects.toThrow(/timed test/);
    // Another course can neither use nor change it.
    const other = await setUp();
    await expect(saveAssignment(other.courseId, other.teacher, null, t.input)).rejects.toThrow(/not available/);
    expect((await other.write({ id: t.single.id, statement: "Stolen", options: options([0]) })).json.error).toMatch(/not found/);
  });

  it("sends nothing that gives the answers away until everyone has finished", async () => {
    const t = await setUp();
    const [a, b] = t.students;
    const seen: string[] = [];
    const see = async (user: string, handler: unknown, o: Parameters<typeof call>[2] = {}) => { const r = await call(user, handler, o); seen.push(r.text); return r; };
    const everywhere = async (user: string) => {
      await see(user, test.GET, { id: t.id });
      await see(user, one.GET, { id: t.id });
      await see(user, one.GET, { id: t.id, query: "?view=class" });
      await see(user, one.POST, { id: t.id, body: { challengeId: t.single.id, code: "1" } });
      expect((await see(user, list.GET, { query: `?courseId=${t.courseId}` })).json.assignments[0].solved).toBe(0);
      await see(user, list.GET);
    };
    await everywhere(a);
    const started = await see(a, test.POST, { id: t.id, body: { action: "start" } });
    expect(started.json.exercises.find((e: { id: number }) => e.id === t.single.id)).toMatchObject({ options: ["alpha", "beta", "gamma", "delta"], pick: "one" });
    await see(b, test.POST, { id: t.id, body: { action: "start" } });
    await see(a, test.POST, { id: t.id, body: { action: "save", answers: [{ challengeId: t.single.id, code: "1" }] } });
    await everywhere(a);
    await see(a, test.POST, { id: t.id, body: { action: "hand-in", answers: [{ challengeId: t.several.id, code: "0,2" }] } });
    await marked(t.id);
    await everywhere(a);
    // Closed for the rest, but b still has time.
    await close(t.id);
    await everywhere(a);
    expect((await see(a, test.GET, { id: t.id })).json).toMatchObject({ othersWriting: true, results: null, key: null, exercises: [], answers: [] });
    // b's clock has just run out, but a last save would still be taken.
    await db.query(`UPDATE wiserfiles_test_sittings SET ends_at = NOW() - INTERVAL '3 seconds' WHERE problem_set_id = $1 AND user_id = $2`, [t.id, b]);
    await everywhere(b);
    expect(seen.filter(givesAway)).toEqual([]);

    await db.query(`UPDATE wiserfiles_test_sittings SET ends_at = NOW() - INTERVAL '1 minute' WHERE problem_set_id = $1 AND user_id = $2`, [t.id, b]);
    const after = (await call(a, test.GET, { id: t.id })).json;
    expect(after).toMatchObject({ othersWriting: false, key: { [t.single.id]: [1], [t.several.id]: [0, 2] } });
    expect(after.results).toHaveLength(2);
    expect((await call(a, list.GET, { query: `?courseId=${t.courseId}` })).json.assignments[0]).toMatchObject({ solved: 2, marksHidden: false });
  });

  it("marks answers without the code runner, and leaves an empty one out", async () => {
    const t = await setUp();
    const [a, b] = t.students;
    for (const s of [a, b]) await call(s, test.POST, { id: t.id, body: { action: "start" } });
    await call(a, test.POST, { id: t.id, body: { action: "hand-in", answers: [{ challengeId: t.single.id, code: "3" }, { challengeId: t.several.id, code: "0" }] } });
    await call(b, test.POST, { id: t.id, body: { action: "hand-in", answers: [{ challengeId: t.single.id, code: "" }, { challengeId: t.several.id, code: "0,1,2,3" }] } });
    await marked(t.id);
    const cls = (await call(t.teacher, one.GET, { id: t.id, query: "?view=class" })).json;
    const of = (u: string) => cls.marks.find((m: { userId: string }) => m.userId === u);
    expect(cls).toMatchObject({ maxMark: 4 });
    expect(of(a)).toMatchObject({ mark: 1, cells: ["trying", "trying"] });
    expect(of(b)).toMatchObject({ mark: 0, cells: ["none", "trying"] });
  });

  it("marks again when the lecturer corrects the right answer", async () => {
    const t = await setUp();
    const [s] = t.students;
    await call(s, test.POST, { id: t.id, body: { action: "start" } });
    await call(s, test.POST, { id: t.id, body: { action: "hand-in", answers: [{ challengeId: t.single.id, code: "3" }] } });
    await marked(t.id);
    expect((await getOwnWork(t.id, s))[0].bestPassed).toBe(0);
    const change = (body: object) => t.write({ id: t.single.id, statement: "Pick beta", options: options([3]), ...body });
    expect((await change({ statement: "Pick delta" })).json.error).toMatch(/already started/);
    expect((await change({ points: 5 })).json.error).toMatch(/already started/);
    expect((await change({ options: options([1, 3]) })).json.error).toMatch(/only one/);
    expect((await change({})).json).toMatchObject({ remarked: true, right: [3] });
    await marked(t.id);
    expect((await getOwnWork(t.id, s))[0].bestPassed).toBe(1);
  });
});
