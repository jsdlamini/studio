// Stamps, group progress and classmates' answers against real Postgres
// (skipped without DATABASE_URL).
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: session.userId || null }) }));
vi.mock("@/lib/user-roles", async () => {
  const { db } = await import("./db");
  return {
    isCourseTeacher: async (user: string, course: number) => (await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 AND owner_id = $2`, [course, user])).rows.length > 0,
    getEmailsForUsers: async (ids: string[]) => new Map(ids.map((i) => [i, { email: `${i}@example.com`, name: `Name of ${i}` }])),
  };
});

import { POST as paper } from "@/app/api/learn/paper/route";
import { GET as listTools, POST as tools } from "@/app/api/courses/teaching/route";
import { GET as groupOf, POST as cheer } from "@/app/api/courses/group-progress/route";
import { db, ensureMigrated } from "./db";
import { PAPER_STOPS } from "./first-paper";
import { awardSolve, getProgress, importSolves, recordAttempt } from "./learn-store";
import { awardStamps } from "./stamps";
import { seedChallenges } from "./challenges";

const id = () => randomUUID().slice(0, 12);
type Handler = (request: Request) => Promise<Response>;
async function call(user: string, handler: Handler, body: Record<string, unknown> | string) {
  session.userId = user;
  const res = await handler(typeof body === "string" ? new Request(`http://x/api?${body}`) : new Request("http://x/api", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, json: await res.json().catch(() => null) };
}
const has = async (user: string, stamp: string) => Boolean((await awardStamps(user)).stamps.find((s) => s.id === stamp)?.earnedAt);

async function classWithGroup(owner: string, students: string[], dueInHours: number) {
  const c = Number((await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', $2) RETURNING id`, [id(), owner])).rows[0].id);
  const cohort = (await db.query(`INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by) VALUES ('T', $1, $2, $3) RETURNING id`, [id(), c, owner])).rows[0].id;
  const group = id();
  await db.query(`INSERT INTO wiserfiles_groups (id, name, course_id) VALUES ($1, 'Group 1', $2)`, [group, c]);
  for (const s of students) {
    await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status) VALUES ($1, $2, 'student', 'active')`, [s, cohort]);
    await db.query(`INSERT INTO wiserfiles_group_members (user_id, group_id) VALUES ($1, $2)`, [s, group]);
  }
  const set = Number((await db.query(`INSERT INTO wiserfiles_problem_sets (title, course_id, due_at, created_by) VALUES ('Loops', $1, NOW() + $2 * INTERVAL '1 hour', $3) RETURNING id`, [c, dueInHours, owner])).rows[0].id);
  const challenge = Number((await db.query(`SELECT id FROM wiserfiles_challenges LIMIT 1`)).rows[0].id);
  await db.query(`INSERT INTO wiserfiles_problem_set_challenges (problem_set_id, challenge_id) VALUES ($1, $2)`, [set, challenge]);
  const finish = (user: string) => db.query(`INSERT INTO wiserfiles_assignment_work (problem_set_id, challenge_id, user_id, best_passed, tests_total) VALUES ($1, $2, $3, 2, 2)`, [set, challenge, user]);
  return { c, finish };
}

describe.skipIf(!process.env.DATABASE_URL)("stamps and helping", () => {
  beforeAll(async () => {
    await ensureMigrated();
    await seedChallenges();
  }, 60_000);

  it("marks the front page challenges in order, once each", async () => {
    const user = id();
    expect((await call("", paper, { stop: "print", choice: 1 })).status).toBe(401);
    expect((await call(user, paper, { stop: "loops", choice: 1 })).status).toBe(409);
    expect((await call(user, paper, { stop: "print", choice: 0 })).json).toEqual({ right: false });
    const won = await call(user, paper, { stop: "print", choice: 1 });
    expect(won.json).toMatchObject({ right: true, award: { xp: 10 } });
    // Right after a wrong answer: both stamps at once.
    expect(won.json.stamps).toEqual(["First words", "Second try"]);
    expect((await call(user, paper, { stop: "print", choice: 1 })).json).toMatchObject({ award: { xp: 0 }, stamps: [] });
    for (const s of PAPER_STOPS.slice(1)) await call(user, paper, { stop: s.id, choice: s.answer });
    expect(await has(user, "first-paper")).toBe(true);
    expect((await getProgress(user, "2026-12-27")).xp).toBe(60);
  });

  it("brings a guest's challenges into a new account, and nothing made up", async () => {
    const user = id();
    expect(await importSolves(user, ["paper:print", "paper:fake", "py-hello:0"])).toBe(2);
  });

  it("does not count doing a solved exercise again as a second try", async () => {
    const user = id();
    await recordAttempt(user, "py-hello:0");
    await awardSolve(user, "py-hello:0", "2026-12-27");
    await recordAttempt(user, "py-hello:0");
    expect(await has(user, "second-try")).toBe(false);
  });

  it("gives Full week after seven days in a row", async () => {
    const user = id();
    for (let d = 1; d <= 6; d++) await db.query(`INSERT INTO wiserfiles_learn_days VALUES ($1, $2, 10)`, [user, `2026-11-0${d}`]);
    expect(await has(user, "full-week")).toBe(false);
    await db.query(`INSERT INTO wiserfiles_learn_days VALUES ($1, '2026-11-07', 10)`, [user]);
    expect(await has(user, "full-week")).toBe(true);
    // Kept, even if the reason for it changes later.
    await db.query(`DELETE FROM wiserfiles_learn_days WHERE user_id = $1`, [user]);
    expect(await has(user, "full-week")).toBe(true);
  });

  it("shows a group only counts, and rewards it when everyone has finished", async () => {
    const [owner, a, b, outsider] = [id(), id(), id(), id()];
    const { c, finish } = await classWithGroup(owner, [a, b], 72);
    await finish(a);
    expect((await call(outsider, groupOf, `courseId=${c}`)).status).toBe(403);
    const seen = (await call(b, groupOf, `courseId=${c}`)).json.group;
    expect(seen).toMatchObject({ size: 2, done: 1, mine: false, cheers: 0 });
    expect(JSON.stringify(seen)).not.toContain(a);
    expect((await call(b, cheer, { courseId: c })).json.group).toMatchObject({ cheers: 1, cheered: true });
    expect((await call(b, cheer, { courseId: c })).json.group.cheers).toBe(1);
    expect(await has(a, "early-bird")).toBe(true);
    expect(await has(a, "full-wire")).toBe(false);
    await finish(b);
    expect(await has(a, "full-wire")).toBe(true);
    expect(await has(b, "full-wire")).toBe(true);
  });

  it("gives no Early bird on the last day", async () => {
    const [owner, a, b] = [id(), id(), id()];
    const { finish } = await classWithGroup(owner, [a, b], 5);
    await finish(a);
    expect(await has(a, "early-bird")).toBe(false);
  });

  it("lets classmates answer without a name, and only the asker or staff mark it helpful", async () => {
    const [owner, asker, helper, other] = [id(), id(), id(), id()];
    const { c } = await classWithGroup(owner, [asker, helper, other], 72);
    for (let n = 0; n < 3; n++) {
      await call(asker, tools, { courseId: c, action: "ask", body: `Q${n}` });
      const q = (await call(helper, listTools, `courseId=${c}`)).json.questions.find((x: { body: string }) => x.body === `Q${n}`);
      expect((await call(helper, tools, { courseId: c, action: "reply", id: q.id, body: "Like this" })).status).toBe(200);
      const view = (await call(other, listTools, `courseId=${c}`)).json;
      expect(JSON.stringify(view)).not.toContain(helper);
      const reply = view.questions.find((x: { id: number }) => x.id === q.id).replies[0];
      expect(reply).toMatchObject({ body: "Like this", helpful: false, mine: false, author: "" });
      for (const who of [helper, other]) expect((await call(who, tools, { courseId: c, action: "helpful", id: reply.id, helpful: true })).status).toBe(403);
      expect((await call(other, tools, { courseId: c, action: "delete-reply", id: reply.id })).status).toBe(404);
      expect(await has(helper, "helping-hand")).toBe(false);
      expect((await call(n ? asker : owner, tools, { courseId: c, action: "helpful", id: reply.id, helpful: true })).status).toBe(200);
    }
    expect(await has(helper, "helping-hand")).toBe(true);
    expect((await call(owner, listTools, `courseId=${c}`)).json.questions[0].replies[0].author).toBe(`Name of ${helper}`);
  });
});
