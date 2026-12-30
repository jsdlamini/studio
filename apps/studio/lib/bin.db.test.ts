// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

process.env.PROJECT_ASSETS_DIR = await mkdtemp(join(tmpdir(), "bin-"));
const { db, ensureMigrated } = await import("./db");
const { binCourse, binProject, courseContents, deleteForGood, emptyOldBin, listBin, restoreFromBin } = await import("./bin");
const { projectAssetFolder } = await import("./asset-folder");
const { materialFile } = await import("./course-teaching");

const enabled = Boolean(process.env.DATABASE_URL);
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const count = async (table: string, where: string, params: unknown[]) => (await one(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${where}`, params)).n as number;

async function makeCourse() {
  const teacher = `t-${randomUUID()}`;
  const student = `s-${randomUUID()}`;
  const code = `BIN${randomUUID().slice(0, 6)}`;
  const course = Number((await one(`INSERT INTO wiserfiles_courses (code, title, owner_id, assessment_scheme) VALUES ($1, 'Kept course', $2, '{"version": 3}') RETURNING id`, [code, teacher])).id);
  const cohort = Number((await one(`INSERT INTO wiserfiles_cohorts (name, join_code, slug, created_by, course_id) VALUES ('c', $1, $2, $3, $4) RETURNING id`, [randomUUID(), randomUUID(), teacher, course])).id);
  await db.query(`INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, student_id) VALUES ($1, $2, 'student', '2021001')`, [student, cohort]);
  const group = randomUUID();
  await db.query(`INSERT INTO wiserfiles_groups (id, name, course_id) VALUES ($1, 'Group A', $2)`, [group, course]);
  await db.query(`INSERT INTO wiserfiles_group_members (user_id, group_id, name, student_id) VALUES ($1, $2, 'Thandi', '2021001')`, [student, group]);
  const session = Number((await one(`INSERT INTO wiserfiles_group_sessions (group_id, title, max_marks, max_set) VALUES ($1, 'P1', 20, TRUE) RETURNING id`, [group])).id);
  await db.query(`INSERT INTO wiserfiles_assessment_marks (session_id, student_id, score) VALUES ($1, '2021001', 17.25)`, [session]);
  const challenge = Number((await one(`INSERT INTO wiserfiles_challenges (slug, language, statement_md, course_id) VALUES ($1, 'python', 'x', $2) RETURNING id`, [randomUUID(), course])).id);
  const library = Number((await one(`INSERT INTO wiserfiles_challenges (slug, language, statement_md) VALUES ($1, 'python', 'x') RETURNING id`, [randomUUID()])).id);
  const set = Number((await one(`INSERT INTO wiserfiles_problem_sets (course_id, title, created_by) VALUES ($1, 'A1', $2) RETURNING id`, [course, teacher])).id);
  await db.query(`INSERT INTO wiserfiles_assignment_work (problem_set_id, challenge_id, user_id, best_code) VALUES ($1, $2, $3, 'print("é\\n")')`, [set, challenge, student]);
  const submission = Number((await one(`INSERT INTO wiserfiles_submissions (user_id, challenge_id, cohort_id, language) VALUES ($1, $2, $3, 'python') RETURNING id`, [student, library, cohort])).id);
  const project = randomUUID();
  await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path, course_id) VALUES ($1, $2, 'P', '[]', 'main.tex', $3)`, [student, project, course]);
  return { teacher, student, code, course, cohort, group, session, set, library, submission, project };
}

describe.skipIf(!enabled)("the bin", () => {
  beforeAll(ensureMigrated, 60_000);

  it("brings back reports, timed tests, reminders and the final mark rule", async () => {
    const c = await makeCourse();
    await db.query(`UPDATE wiserfiles_courses SET final_rule = '{"exam": 60}', reminder_emails = TRUE WHERE id = $1`, [c.course]);
    await db.query(`UPDATE wiserfiles_problem_sets SET time_limit_minutes = 30 WHERE id = $1`, [c.set]);
    const report = Number((await one(`INSERT INTO wiserfiles_reports (problem_set_id, user_id, file_name, file_size, score) VALUES ($1, $2, 'a.pdf', 9, 71.5) RETURNING id`, [c.set, c.student])).id);
    await db.query(`INSERT INTO wiserfiles_report_comments (report_id, author_id, page, x, y, body) VALUES ($1, $2, 1, 0.25, 0.5, 'Why?')`, [report, c.teacher]);
    await db.query(`INSERT INTO wiserfiles_test_sittings (problem_set_id, user_id, started_at, ends_at) VALUES ($1, $2, NOW(), NOW())`, [c.set, c.student]);
    await db.query(`INSERT INTO wiserfiles_test_answers (problem_set_id, challenge_id, user_id, code) VALUES ($1, $2, $3, 'x = 1')`, [c.set, c.library, c.student]);
    await db.query(`INSERT INTO wiserfiles_reminder_emails (kind, item_id, user_id, course_id) VALUES ('deadline', $1, $2, $3)`, [c.set, c.student, c.course]);
    expect(await courseContents(c.course)).toMatchObject({ work: 2 });
    const rows = () => one(
      `SELECT (SELECT to_jsonb(x) FROM wiserfiles_courses x WHERE id = $1) AS course, (SELECT to_jsonb(x) FROM wiserfiles_problem_sets x WHERE id = $2) AS set,
         (SELECT to_jsonb(x) FROM wiserfiles_reports x WHERE problem_set_id = $2) AS report, (SELECT to_jsonb(x) FROM wiserfiles_report_comments x WHERE report_id = $3) AS comment,
         (SELECT to_jsonb(x) FROM wiserfiles_test_sittings x WHERE problem_set_id = $2) AS sitting, (SELECT to_jsonb(x) FROM wiserfiles_test_answers x WHERE problem_set_id = $2) AS answer,
         (SELECT to_jsonb(x) FROM wiserfiles_reminder_emails x WHERE course_id = $1) AS email`, [c.course, c.set, report]);
    const before = await rows();
    expect(Object.values(before).every(Boolean)).toBe(true);
    expect(await binCourse(c.course, c.teacher)).toBe(true);
    expect(Object.values(await rows()).some(Boolean)).toBe(false);
    const [item] = await listBin(c.teacher, "course");
    await restoreFromBin(c.teacher, item.id);
    expect(await rows()).toEqual(before);
  });

  it("brings a course back with its marks, groups and handed-in work", async () => {
    const c = await makeCourse();
    expect(await courseContents(c.course)).toMatchObject({ students: 1, marks: 1, work: 1 });
    const before = await one(`SELECT to_jsonb(c) AS r FROM wiserfiles_courses c WHERE id = $1`, [c.course]);
    const work = await one(`SELECT to_jsonb(w) AS r FROM wiserfiles_assignment_work w WHERE problem_set_id = $1`, [c.set]);

    expect(await binCourse(c.course, c.teacher)).toBe(true);
    expect(await binCourse(c.course, c.teacher)).toBe(false);
    for (const [t, w, v] of [["courses", "id = $1", c.course], ["cohorts", "id = $1", c.cohort], ["enrollments", "cohort_id = $1", c.cohort], ["groups", "id = $1", c.group], ["group_members", "group_id = $1", c.group], ["assessment_marks", "session_id = $1", c.session], ["assignment_work", "problem_set_id = $1", c.set]] as const) {
      expect(await count(`wiserfiles_${t}`, w, [v]), t).toBe(0);
    }
    // The student keeps their own project and their library practice.
    expect(await one(`SELECT course_id FROM wiserfiles_research_projects WHERE id = $1`, [c.project])).toEqual({ course_id: null });

    const [item] = await listBin(c.teacher, "course");
    expect(item).toMatchObject({ name: "Kept course", detail: { marks: 1, students: 1 } });
    expect(await listBin(c.student, "course")).toEqual([]);
    expect(await restoreFromBin(c.student, item.id)).toBeNull();

    expect(await restoreFromBin(c.teacher, item.id)).toMatchObject({ kind: "course", id: String(c.course) });
    expect(await one(`SELECT to_jsonb(c) AS r FROM wiserfiles_courses c WHERE id = $1`, [c.course])).toEqual(before);
    expect(await one(`SELECT to_jsonb(w) AS r FROM wiserfiles_assignment_work w WHERE problem_set_id = $1`, [c.set])).toEqual(work);
    expect(await one(`SELECT score::text FROM wiserfiles_assessment_marks WHERE session_id = $1`, [c.session])).toEqual({ score: "17.25" });
    expect(await count("wiserfiles_group_members", "group_id = $1", [c.group])).toBe(1);
    expect(await count("wiserfiles_enrollments", "cohort_id = $1 AND student_id = '2021001'", [c.cohort])).toBe(1);
    expect(await one(`SELECT course_id FROM wiserfiles_research_projects WHERE id = $1`, [c.project])).toEqual({ course_id: c.course });
    expect(await one(`SELECT cohort_id FROM wiserfiles_submissions WHERE id = $1`, [c.submission])).toEqual({ cohort_id: c.cohort });
    expect(await listBin(c.teacher, "course")).toEqual([]);
    expect(await count("wiserfiles_bin_rows", "bin_id = $1", [item.id])).toBe(0);
  });

  it("brings a course back when its code is in use again and what it used is gone", async () => {
    const c = await makeCourse();
    await db.query(`INSERT INTO wiserfiles_problem_set_challenges (problem_set_id, challenge_id) VALUES ($1, $2)`, [c.set, c.library]);
    await binCourse(c.course, c.teacher);
    await db.query(`DELETE FROM wiserfiles_challenges WHERE id = $1`, [c.library]);
    await db.query(`INSERT INTO wiserfiles_courses (code, title, owner_id) VALUES ($1, 'New one', $2)`, [c.code, c.teacher]);
    const [item] = await listBin(c.teacher, "course");
    expect(await restoreFromBin(c.teacher, item.id)).toMatchObject({ id: String(c.course) });
    expect((await one(`SELECT period FROM wiserfiles_courses WHERE id = $1`, [c.course])).period).toMatch(/from the bin/);
    expect(await count("wiserfiles_assessment_marks", "session_id = $1", [c.session])).toBe(1);
  });

  it("keeps files for 30 days, then removes them", async () => {
    const c = await makeCourse();
    const file = materialFile(c.course, 1);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "notes");
    await binCourse(c.course, c.teacher);
    const [item] = await listBin(c.teacher, "course");
    await db.query(`UPDATE wiserfiles_bin SET deleted_at = NOW() - INTERVAL '29 days' WHERE id = $1`, [item.id]);
    await emptyOldBin();
    expect(await readFile(file, "utf8")).toBe("notes");
    await db.query(`UPDATE wiserfiles_bin SET deleted_at = NOW() - INTERVAL '31 days' WHERE id = $1`, [item.id]);
    expect(await restoreFromBin(c.teacher, item.id)).toBeNull();
    await emptyOldBin();
    await expect(stat(file)).rejects.toThrow();
    expect(await count("wiserfiles_bin", "id = $1", [item.id])).toBe(0);
  });

  it("brings a project back, beside a copy saved after it was deleted", async () => {
    const user = `u-${randomUUID()}`;
    const id = randomUUID();
    const save = () => db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ($1, $2, 'Thesis', '[{"path":"main.tex","kind":"file","content":"hi"}]', 'main.tex')`, [user, id]);
    await save();
    const picture = join(projectAssetFolder(user, id)!, "a.png");
    await mkdir(dirname(picture), { recursive: true });
    await writeFile(picture, "png");
    expect(await binProject("someone", id)).toBe(false);
    expect(await binProject(user, id)).toBe(true);
    const [first] = await listBin(user, "project");
    expect(await restoreFromBin(user, first.id)).toMatchObject({ id, name: "Thesis" });

    await binProject(user, id);
    await save();
    const [second] = await listBin(user, "project");
    const back = await restoreFromBin(user, second.id);
    expect(back).toMatchObject({ name: "Thesis (from the bin)" });
    expect(back!.id).not.toBe(id);
    expect(await count("wiserfiles_research_projects", "user_id = $1", [user])).toBe(2);
    expect(await readFile(join(projectAssetFolder(user, back!.id)!, "a.png"), "utf8")).toBe("png");
  });

  it("deletes a project for good without touching a partner's shared copy", async () => {
    const [ann, ben, id] = [`a-${randomUUID()}`, `b-${randomUUID()}`, randomUUID()];
    for (const user of [ann, ben]) await db.query(`INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path) VALUES ($1, $2, 'Shared', '[]', 'main.tex')`, [user, id]);
    await db.query(`INSERT INTO wiserfiles_collab_docs (project_id, file_path, content) VALUES ($1, 'main.tex', 'x')`, [id]);
    await binProject(ann, id);
    const [item] = await listBin(ann, "project");
    expect(await deleteForGood(ben, item.id)).toBe(false);
    expect(await deleteForGood(ann, item.id)).toBe(true);
    expect(await count("wiserfiles_collab_docs", "project_id = $1", [id])).toBe(1);
    await binProject(ben, id);
    await deleteForGood(ben, (await listBin(ben, "project"))[0].id);
    expect(await count("wiserfiles_collab_docs", "project_id = $1", [id])).toBe(0);
  });
});
