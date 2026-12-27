import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/user-roles", () => ({ getEmailsForUsers: async () => new Map() }));
import { createOwnExercise, getAssignment, getClassWork, getExercises, getOwnWork, listAssignments, listAvailableExercises, recordWork, saveAssignment } from "./assignment-store";
import { db, ensureMigrated } from "./db";

const id = () => randomUUID().slice(0, 10);
async function course() {
  const c = await db.query(`INSERT INTO wiserfiles_courses (code, title, institution, owner_id) VALUES ($1, 'T', 'test', 'o') RETURNING id`, [id()]);
  const courseId = Number(c.rows[0].id);
  const h = await db.query(`INSERT INTO wiserfiles_cohorts (name, slug, course_id, created_by) VALUES ('T', $1, $2, 'o') RETURNING id`, [id(), courseId]);
  return { courseId, cohortId: Number(h.rows[0].id) };
}
const own = (courseId: number) =>
  createOwnExercise(courseId, { title: "Mine", language: "python", statement: "Q", starter: "", points: 10, tests: [{ input: "", expected: "1" }] });

describe.skipIf(!process.env.DATABASE_URL)("assignments in the database", () => {
  beforeAll(ensureMigrated, 60_000);

  it("keeps a lecturer's own exercises inside their course", async () => {
    const a = await course();
    const b = await course();
    const mine = await own(a.courseId);
    expect((await listAvailableExercises(a.courseId)).some((e) => e.id === mine)).toBe(true);
    expect((await listAvailableExercises(b.courseId)).some((e) => e.id === mine)).toBe(false);
    const input = { title: "A", opensAt: null, dueAt: null, allowLate: false, partMarks: true, exerciseIds: [mine] };
    await expect(saveAssignment(b.courseId, "o", null, input)).rejects.toThrow(/not available/);
    const saved = await saveAssignment(a.courseId, "o", null, input);
    await expect(saveAssignment(b.courseId, "o", saved, { ...input, exerciseIds: [] })).rejects.toThrow(/not found/);
    expect((await getExercises(saved))[0]).toMatchObject({ title: "Mine", own: true });
    expect(JSON.stringify(await getExercises(saved))).not.toContain("expected");
  });

  it("hides an assignment from students until it opens", async () => {
    const { courseId } = await course();
    const e = await own(courseId);
    const later = new Date(Date.now() + 3_600_000).toISOString();
    await saveAssignment(courseId, "o", null, { title: "Later", opensAt: later, dueAt: null, allowLate: false, partMarks: true, exerciseIds: [e] });
    expect(await listAssignments([courseId], "s", false)).toHaveLength(0);
    expect(await listAssignments([courseId], "s", true)).toHaveLength(1);
  });

  it("keeps the best result, and marks it late only if the late try was better", async () => {
    const { courseId, cohortId } = await course();
    const e = await own(courseId);
    const assignmentId = await saveAssignment(courseId, "o", null, { title: "A", opensAt: null, dueAt: null, allowLate: true, partMarks: true, exerciseIds: [e] });
    const s = id();
    await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id) VALUES ($1, $2)`, [s, cohortId]);
    const hand = (code: string, passed: number, late: boolean) => recordWork({ assignmentId, challengeId: e, userId: s, code, passed, total: 4, late });
    await hand("half", 2, false);
    await hand("worse", 1, true);
    expect((await getOwnWork(assignmentId, s))[0]).toMatchObject({ bestCode: "half", bestPassed: 2, late: false, attempts: 2 });
    await hand("full", 4, true);
    await hand("same again", 4, false);
    expect((await getOwnWork(assignmentId, s))[0]).toMatchObject({ bestCode: "full", bestPassed: 4, late: true, attempts: 4 });
    const cls = await getClassWork((await getAssignment(assignmentId))!);
    expect(cls.students).toHaveLength(1);
    expect(cls.work[0]).toMatchObject({ userId: s, bestPassed: 4, codeHash: null });
    await db.query(`UPDATE wiserfiles_enrollments SET status = 'removed' WHERE user_id = $1`, [s]);
    expect((await getClassWork((await getAssignment(assignmentId))!)).students).toHaveLength(0);
  });
});
