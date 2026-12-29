// Joining a course. One rule set, used by the join link, the join code box and
// the class list, so there is a single place that decides who gets in.
import { db, ensureMigrated } from "@/lib/db";
import { closedToNewStudents, courseTiming } from "@/lib/course-period-store";
import { findUsersByEmails, getVerifiedEmail } from "@/lib/user-roles";
import type { ClassListEntry } from "@/lib/class-list";

export type JoinResult =
  | { ok: true; courseId: number; alreadyMember: boolean; pending?: boolean }
  | { ok: false; status: number; error: string; needsStudentId?: boolean };

type CourseCohort = { id: number; course_id: number; join_policy: string };

/** Enrol a signed-in user whose join code was already validated. */
export async function enrolInCourse(
  userId: string,
  cohort: CourseCohort,
  studentIdInput = ""
): Promise<JoinResult> {
  await ensureMigrated();
  const studentId = studentIdInput.trim().slice(0, 64);
  const cohortId = Number(cohort.id);
  const courseId = Number(cohort.course_id);

  const existing = await db.query(
    `SELECT status FROM wiserfiles_enrollments WHERE cohort_id = $1 AND user_id = $2`,
    [cohortId, userId]
  );
  if (existing.rows[0]?.status === "active") return { ok: true, courseId, alreadyMember: true };
  if (existing.rows[0]?.status === "removed") {
    return { ok: false, status: 403, error: "Your lecturer removed you from this course. Ask them to add you back." };
  }

  const closed = closedToNewStudents(await courseTiming(courseId));
  if (closed) return { ok: false, status: 403, error: closed };

  const email = (await getVerifiedEmail(userId)).toLowerCase();
  // A place on the class list, matched by verified email first, then number.
  const place = await db.query(
    `UPDATE wiserfiles_roster SET claimed_by = $2, claimed_at = NOW()
     WHERE ctid = (
       SELECT ctid FROM wiserfiles_roster
       WHERE cohort_id = $1 AND (claimed_by IS NULL OR claimed_by = $2)
         AND ((email <> '' AND email = $3) OR (email = '' AND student_id = $4 AND $4 <> ''))
       ORDER BY (email = $3 AND email <> '') DESC LIMIT 1
       FOR UPDATE SKIP LOCKED)
     RETURNING student_id, email`,
    [cohortId, userId, email, studentId]
  );
  const claimed = place.rows[0] as { student_id: string; email: string } | undefined;

  if (!claimed && cohort.join_policy === "list") {
    return studentId
      ? {
          ok: false,
          status: 403,
          needsStudentId: true,
          error: "That student number isn't on this class list, or someone has already used it. Check it, or ask your lecturer to add you.",
        }
      : {
          ok: false,
          status: 403,
          needsStudentId: true,
          error: "This course is for students on the class list. Enter your student number to join.",
        };
  }

  const recordedId = claimed && claimed.student_id !== claimed.email ? claimed.student_id : studentId || null;
  // Students on the class list are already approved. Anyone else waits.
  const pending = !claimed && cohort.join_policy === "approve";
  await db.query(
    `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, student_id)
     VALUES ($1, $2, 'student', $4, $3)
     ON CONFLICT (user_id, cohort_id) DO UPDATE
       SET status = EXCLUDED.status, decline_reason = '', joined_at = NOW(),
           student_id = COALESCE(EXCLUDED.student_id, wiserfiles_enrollments.student_id)
       WHERE wiserfiles_enrollments.status IN ('pending', 'declined')`,
    [userId, cohortId, recordedId, pending ? "pending" : "active"]
  );
  return { ok: true, courseId, alreadyMember: false, pending };
}

/** Students whose verified email is on a class list are enrolled as soon as
 *  they sign in: no link, no code. */
export async function claimClassListPlaces(userId: string): Promise<number> {
  await ensureMigrated();
  const pending = await db.query(
    `SELECT 1 FROM wiserfiles_roster WHERE email <> '' AND claimed_by IS NULL LIMIT 1`
  );
  if (!pending.rows.length) return 0;
  const email = (await getVerifiedEmail(userId)).toLowerCase();
  if (!email) return 0;
  const claimed = await db.query(
    `UPDATE wiserfiles_roster r SET claimed_by = $1, claimed_at = NOW()
     WHERE r.email = $2 AND r.claimed_by IS NULL
       AND EXISTS (SELECT 1 FROM wiserfiles_cohorts c JOIN wiserfiles_courses co ON co.id = c.course_id
                   WHERE c.id = r.cohort_id AND (co.closes_at IS NULL OR co.closes_at > NOW()))
     RETURNING cohort_id, student_id, email`,
    [userId, email]
  );
  for (const row of claimed.rows) {
    await db.query(
      `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, student_id)
       VALUES ($1, $2, 'student', 'active', $3)
       ON CONFLICT (user_id, cohort_id) DO UPDATE SET status = 'active' WHERE wiserfiles_enrollments.status IN ('pending', 'declined')`,
      [userId, row.cohort_id, row.student_id === row.email ? null : row.student_id]
    );
  }
  return claimed.rows.length;
}

export async function importClassList(cohortId: number, entries: ClassListEntry[]): Promise<number> {
  await ensureMigrated();
  let added = 0;
  for (const entry of entries) {
    const res = await db.query(
      `INSERT INTO wiserfiles_roster (cohort_id, student_id, email) VALUES ($1, $2, $3)
       ON CONFLICT (cohort_id, student_id) DO UPDATE
         SET email = CASE WHEN wiserfiles_roster.claimed_by IS NULL AND EXCLUDED.email <> ''
                          THEN EXCLUDED.email ELSE wiserfiles_roster.email END
       RETURNING (xmax = 0) AS inserted`,
      [cohortId, entry.studentId || entry.email, entry.email]
    );
    if (res.rows[0]?.inserted) added += 1;
  }
  return added;
}

/** Enrols listed students who already have an account, without them doing
 *  anything. The rest join when they first sign in, or by the link. */
export async function enrolListedAccounts(cohortId: number, emails: string[]): Promise<number> {
  const wanted = [...new Set(emails.map((e) => e.toLowerCase()).filter(Boolean))];
  if (!wanted.length) return 0;
  let enrolled = 0;
  for (const [email, userId] of await findUsersByEmails(wanted)) {
    const place = await db.query(
      `UPDATE wiserfiles_roster SET claimed_by = $2, claimed_at = NOW()
       WHERE cohort_id = $1 AND email = $3 AND claimed_by IS NULL RETURNING student_id, email`,
      [cohortId, userId, email]
    );
    if (!place.rows.length) continue;
    const { student_id: studentId } = place.rows[0];
    const added = await db.query(
      `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, student_id)
       VALUES ($1, $2, 'student', 'active', $3)
       ON CONFLICT (user_id, cohort_id) DO UPDATE SET status = 'active' WHERE wiserfiles_enrollments.status IN ('pending', 'declined')
       RETURNING user_id`,
      [userId, cohortId, studentId === email ? null : studentId]
    );
    enrolled += added.rows.length;
  }
  return enrolled;
}

/** Brings the students of one course into another taught by the same person. */
export async function copyStudents(fromCourseId: number, cohortId: number): Promise<number> {
  const added = await db.query(
    `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status, student_id)
     SELECT DISTINCT ON (e.user_id) e.user_id, $2, 'student', 'active', e.student_id
     FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
     WHERE c.course_id = $1 AND e.role = 'student' AND e.status = 'active' AND c.id <> $2
     ORDER BY e.user_id, e.joined_at
     ON CONFLICT (user_id, cohort_id) DO UPDATE SET status = 'active' WHERE wiserfiles_enrollments.status IN ('pending', 'declined')
     RETURNING user_id`,
    [fromCourseId, cohortId]
  );
  return added.rows.length;
}
