// Opening and closing a course, and starting a new cycle. Everything a course
// holds hangs from its row, so a new cycle is a new row: last time's students, submissions
// and marks stay where they are, and the new class starts empty.
import { copyCoursePhoto } from "@/lib/course-photo";
import { randomBytes, randomUUID } from "node:crypto";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import type { PoolClient } from "pg";
import { courseState, type CourseState, type CourseTiming, type Period } from "@/lib/course-period";
import { copyMaterials, removeCourseFiles } from "@/lib/course-teaching";
import { db, ensureMigrated, inTransaction } from "@/lib/db";
import { newJoinCode } from "@/lib/join-code";

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export async function courseTiming(courseId: number): Promise<CourseTiming | null> {
  await ensureMigrated();
  const r = await db.query(`SELECT period, opens_at, closes_at FROM wiserfiles_courses WHERE id = $1`, [courseId]);
  return r.rows.length ? toTiming(r.rows[0]) : null;
}

export function toTiming(row: Record<string, unknown>): CourseTiming {
  const dates = { opensAt: iso(row.opens_at), closesAt: iso(row.closes_at) };
  return { name: String(row.period ?? ""), ...dates, state: courseState(dates) };
}

const CLOSED = "This course is closed. You can still read the notes and see your marks.";

/** Why a student can't take part now, or null when they can. */
export async function closedToStudents(courseId: number): Promise<string | null> {
  return (await courseTiming(courseId))?.state === "closed" ? CLOSED : null;
}

/** Why nobody can join now, or null when they can. */
export function closedToNewStudents(timing: CourseTiming | null): string | null {
  if (timing?.state === "closed") return "This course is closed, so nobody new can join.";
  if (timing?.state !== "upcoming") return null;
  // The server does not know the student's time zone; Studio's classes are in Eswatini.
  const day = new Date(timing.opensAt!).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Mbabane" });
  return `This course opens on ${day}. You can join from that day.`;
}

/** Another course with this code, institution and period name. */
export async function periodTaken(code: string, institution: string, period: string, exceptId = 0): Promise<boolean> {
  const same = await db.query(
    `SELECT 1 FROM wiserfiles_courses WHERE code = $1 AND institution = $2 AND period = $3 AND id <> $4`,
    [code, institution, period, exceptId]
  );
  return same.rows.length > 0;
}

/** The earlier cycle ends when an unopened one that follows it begins, unless
 *  its own last day comes sooner. Run before the new start is saved. */
const handOver = (client: PoolClient, courseId: number, opensAt: string | null) =>
  client.query(
    `UPDATE wiserfiles_courses old
     SET closes_at = LEAST(CASE WHEN old.closes_at = c.opens_at THEN c.previous_closes_at ELSE old.closes_at END, COALESCE($2::timestamptz, NOW()))
     FROM wiserfiles_courses c WHERE c.id = $1 AND old.id = c.previous_id AND c.opens_at > NOW()`,
    [courseId, opensAt]
  );

export async function setPeriod(courseId: number, p: Period): Promise<void> {
  await inTransaction(async (client) => {
    await handOver(client, courseId, p.opensAt);
    await client.query(`UPDATE wiserfiles_courses SET period = $2, opens_at = $3, closes_at = $4 WHERE id = $1`, [courseId, p.name, p.opensAt, p.closesAt]);
  });
}

export async function openNow(courseId: number): Promise<void> {
  await inTransaction(async (client) => {
    await handOver(client, courseId, null);
    // Reopened after its last day, it stays open until the lecturer closes it.
    await client.query(
      `UPDATE wiserfiles_courses SET opens_at = CASE WHEN opens_at > NOW() THEN NOW() ELSE opens_at END,
              closes_at = CASE WHEN closes_at <= NOW() THEN NULL ELSE closes_at END WHERE id = $1`,
      [courseId]
    );
  });
}

export async function closeNow(courseId: number): Promise<void> {
  await db.query(`UPDATE wiserfiles_courses SET closes_at = NOW() WHERE id = $1`, [courseId]);
}

/** Before a cycle that never opened is deleted: the one it would have replaced
 *  goes back to its own last day. */
export async function handBack(courseId: number, on: Pick<PoolClient, "query"> = db as unknown as PoolClient): Promise<void> {
  await on.query(
    `UPDATE wiserfiles_courses old SET closes_at = c.previous_closes_at FROM wiserfiles_courses c
     WHERE c.id = $1 AND old.id = c.previous_id AND c.opens_at > NOW() AND old.closes_at = c.opens_at`,
    [courseId]
  );
}

export type Cycle = { id: number; name: string; state: CourseState };

/** The cycles just before and after this one. */
export async function neighbourCycles(courseId: number): Promise<{ earlier: Cycle | null; later: Cycle[] }> {
  const r = await db.query(
    `SELECT o.id, o.period, o.opens_at, o.closes_at, (o.id = c.previous_id) AS earlier FROM wiserfiles_courses c
     JOIN wiserfiles_courses o ON o.id = c.previous_id OR o.previous_id = c.id WHERE c.id = $1 ORDER BY o.id`,
    [courseId]
  );
  const run = (x: Record<string, unknown>): Cycle => { const t = toTiming(x); return { id: Number(x.id), name: t.name, state: t.state }; };
  const earlier = r.rows.find((x) => x.earlier);
  return { earlier: earlier ? run(earlier) : null, later: r.rows.filter((x) => !x.earlier).map(run) };
}

/** Makes the next cycle of a course: the same notes, files, assignments,
 *  exercises, starter projects and empty groups, for a new class. */
export async function startCycle(fromId: number, userId: string, p: Period, options: { days: number; keepStaff: boolean }): Promise<number> {
  await ensureMigrated();
  let newId = 0;
  try {
    await inTransaction(async (client) => {
      const made = await client.query(
        `INSERT INTO wiserfiles_courses (code, title, institution, owner_id, group_policy, period, opens_at, closes_at, previous_id, previous_closes_at, assessment_scheme, final_rule)
         SELECT code, title, institution, CASE WHEN owner_id = 'system' OR NOT $6 THEN $2 ELSE owner_id END, group_policy, $3, $4, $5, id, closes_at, assessment_scheme, final_rule
         FROM wiserfiles_courses WHERE id = $1 RETURNING id, title`,
        [fromId, userId, p.name, p.opensAt, p.closesAt, options.keepStaff]
      );
      newId = Number(made.rows[0].id);
      const cohort = await client.query(
        `INSERT INTO wiserfiles_cohorts (name, join_code, slug, course_id, created_by, join_policy)
         VALUES ($1, $2, $3, $4, $5, COALESCE((SELECT join_policy FROM wiserfiles_cohorts WHERE course_id = $6 ORDER BY id LIMIT 1), 'open')) RETURNING id`,
        [made.rows[0].title, newJoinCode(), `course-${randomBytes(4).toString("hex")}`, newId, userId, fromId]
      );
      if (options.keepStaff) {
        await client.query(
          `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status)
           SELECT DISTINCT ON (e.user_id) e.user_id, $2, e.role, 'active' FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
           WHERE c.course_id = $1 AND e.status = 'active' AND e.role IN ('lecturer', 'assistant') ORDER BY e.user_id, (e.role = 'lecturer') DESC`,
          [fromId, cohort.rows[0].id]
        );
      }
      await client.query(
        `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status) VALUES ($1, $2, 'lecturer', 'active')
         ON CONFLICT (user_id, cohort_id) DO UPDATE SET role = 'lecturer', status = 'active'`,
        [userId, cohort.rows[0].id]
      );
      await copyGroups(client, fromId, newId, options.keepStaff);
      await copyAssignments(client, fromId, newId, userId, options.days);
      await copyStarters(client, fromId, newId, userId);
      await copyMaterials(fromId, newId, userId, { client, keepDrafts: true });
      // The earlier cycle ends when this one begins, unless it ends sooner.
      await client.query(
        `UPDATE wiserfiles_courses SET closes_at = LEAST(closes_at, COALESCE($2::timestamptz, NOW())) WHERE id = $1`,
        [fromId, p.opensAt]
      );
    });
  } catch (error) {
    if (newId) await removeCourseFiles(newId).catch(() => undefined);
    throw error;
  }
  // Once the cycle is saved: a photo that can't be copied never costs the cycle.
  await copyCoursePhoto(fromId, newId).catch(() => false);
  return newId;
}

async function copyGroups(client: PoolClient, fromId: number, toId: number, keepStaff: boolean) {
  const groups = await client.query(`SELECT id, name FROM wiserfiles_groups WHERE course_id = $1 ORDER BY sort_order, id`, [fromId]);
  for (const g of groups.rows) {
    const id = `group-${String(g.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "group"}-${randomBytes(4).toString("hex")}`;
    await client.query(
      `INSERT INTO wiserfiles_groups (id, name, schedule, capacity, session_count, test_count, exam_count, sort_order, course_id)
       SELECT $2, name, schedule, capacity, session_count, test_count, exam_count, sort_order, $3 FROM wiserfiles_groups WHERE id = $1`,
      [g.id, id, toId]
    );
    // The practicals and tests to mark, with their totals. No marks.
    await client.query(
      `INSERT INTO wiserfiles_group_sessions (group_id, kind, title, max_marks, max_set, sort_order)
       SELECT $2, kind, title, max_marks, max_set, sort_order FROM wiserfiles_group_sessions WHERE group_id = $1 ORDER BY id`,
      [g.id, id]
    );
    if (keepStaff) await client.query(`INSERT INTO wiserfiles_group_staff (group_id, user_id, role) SELECT $2, user_id, role FROM wiserfiles_group_staff WHERE group_id = $1`, [g.id, id]);
  }
}

async function copyAssignments(client: PoolClient, fromId: number, toId: number, userId: string, days: number) {
  // The lecturer's own exercises belong to one course, so they are copied too.
  const own = await client.query(`SELECT id FROM wiserfiles_challenges WHERE course_id = $1 ORDER BY id`, [fromId]);
  const copyOf = new Map<number, number>();
  for (const { id } of own.rows) {
    const made = await client.query(
      `INSERT INTO wiserfiles_challenges (slug, title, language, difficulty, statement_md, starter_code, hidden_tests, time_limit_ms, points, test_mode, sample_input, hints, hint_cost, choices, course_id)
       SELECT $2, title, language, difficulty, statement_md, starter_code, hidden_tests, time_limit_ms, points, test_mode, sample_input, hints, hint_cost, choices, $3
       FROM wiserfiles_challenges WHERE id = $1 RETURNING id`,
      [id, `course-${toId}-${randomBytes(6).toString("hex")}`, toId]
    );
    copyOf.set(Number(id), Number(made.rows[0].id));
  }
  const sets = await client.query(`SELECT id FROM wiserfiles_problem_sets WHERE course_id = $1 ORDER BY id`, [fromId]);
  for (const { id } of sets.rows) {
    const made = await client.query(
      `INSERT INTO wiserfiles_problem_sets (course_id, created_by, title, opens_at, due_at, allow_late, part_marks, time_limit_minutes, kind, instructions, max_marks, mark_item)
       SELECT $2, $3, title, opens_at + make_interval(days => $4), due_at + make_interval(days => $4), allow_late, part_marks, time_limit_minutes, kind, instructions, max_marks, mark_item
       FROM wiserfiles_problem_sets WHERE id = $1 RETURNING id`,
      [id, toId, userId, days]
    );
    const exercises = await client.query(`SELECT challenge_id, position FROM wiserfiles_problem_set_challenges WHERE problem_set_id = $1`, [id]);
    for (const x of exercises.rows) {
      await client.query(
        `INSERT INTO wiserfiles_problem_set_challenges (problem_set_id, challenge_id, position) VALUES ($1, $2, $3)`,
        [made.rows[0].id, copyOf.get(Number(x.challenge_id)) ?? x.challenge_id, x.position]
      );
    }
  }
}

/** Starter projects are projects of a lecturer that carry the course's id.
 *  Students' copies carry it as well and are left behind. */
async function copyStarters(client: PoolClient, fromId: number, toId: number, userId: string) {
  const root = process.env.PROJECT_ASSETS_DIR || "/app/data/assets";
  const starters = await client.query(
    `SELECT p.user_id, p.id FROM wiserfiles_research_projects p JOIN wiserfiles_courses c ON c.id = p.course_id
     WHERE c.id = $1 AND (p.user_id = c.owner_id OR p.user_id = $2 OR EXISTS (
       SELECT 1 FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts ch ON ch.id = e.cohort_id
       WHERE ch.course_id = c.id AND e.user_id = p.user_id AND e.role = 'lecturer' AND e.status = 'active'))`,
    [fromId, userId]
  );
  for (const s of starters.rows) {
    const id = randomUUID();
    // The old date keeps copies from pushing newer work out of the project list.
    await client.query(
      `INSERT INTO wiserfiles_research_projects (user_id, id, name, entries, selected_path, updated_at, course_id)
       SELECT $3, $4, name, entries, selected_path, updated_at, $5 FROM wiserfiles_research_projects WHERE user_id = $1 AND id = $2`,
      [s.user_id, s.id, userId, id, toId]
    );
    // Pictures live beside the project. Many projects have none.
    const folder = String(s.id).split(/[\\/]/).filter((part) => part && part !== "." && part !== "..").join("/");
    if (folder) await cp(join(root, s.user_id, folder), join(root, userId, id), { recursive: true }).catch(() => undefined);
  }
}
