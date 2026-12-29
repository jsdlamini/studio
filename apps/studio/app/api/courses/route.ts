import { auth } from "@clerk/nextjs/server";
import { randomBytes } from "node:crypto";
import { photoAddress } from "@/lib/course-photo";
import { removeCourseFiles } from "@/lib/course-teaching";
import { db, ensureMigrated, VISIBLE_TO_MEMBER } from "@/lib/db";
import { readPeriod } from "@/lib/course-period";
import { closeNow, handBack, openNow, periodTaken, startCycle, setPeriod, toTiming } from "@/lib/course-period-store";
import { newJoinCode } from "@/lib/join-code";
import { claimClassListPlaces } from "@/lib/course-enrolment";
import { readJoinPolicy } from "@/lib/class-list";
import { createGroupSet } from "@/lib/groups-store";
import { getUserRole, isLecturerOrAdmin, isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}


function slug(): string {
  return `course-${randomBytes(4).toString("hex")}`;
}

// A course owns one cohort (its membership container). Return that cohort id.
async function courseCohortId(courseId: number): Promise<number | null> {
  const r = await db.query(
    `SELECT id FROM wiserfiles_cohorts WHERE course_id = $1 ORDER BY id LIMIT 1`,
    [courseId]
  );
  return r.rows.length ? Number(r.rows[0].id) : null;
}

// GET: list the caller's courses (everyone sees only courses they own or
// belong to; admins see all), or fetch one course.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  await ensureMigrated();

  const url = new URL(request.url);
  const courseId = Number(url.searchParams.get("courseId"));

  // ── Single course + its join-link state ─────────────────────────
  if (courseId) {
    const course = await db.query(
      `SELECT id, code, title, institution, owner_id, created_at FROM wiserfiles_courses WHERE id = $1`,
      [courseId]
    );
    if (!course.rows.length) return jsonError("Course not found.", 404);

    const isTeacher = await isCourseTeacher(userId, courseId);
    const member = await db.query(
      `SELECT e.role, e.status, e.student_id
       FROM wiserfiles_enrollments e
       JOIN wiserfiles_cohorts c ON c.id = e.cohort_id JOIN wiserfiles_courses co ON co.id = c.course_id
       WHERE c.course_id = $1 AND e.user_id = $2 AND e.status = 'active' AND ${VISIBLE_TO_MEMBER}
       ORDER BY e.joined_at DESC LIMIT 1`,
      [courseId, userId]
    );
    if (!isTeacher && !member.rows.length) {
      return jsonError("You are not a member of this course.", 403);
    }

    const cohort = await db.query(
      `SELECT id, name, slug, join_code, join_code_expires_at, join_code_max_uses, join_code_uses,
              (SELECT COUNT(*)::int FROM wiserfiles_enrollments e WHERE e.cohort_id = wiserfiles_cohorts.id AND e.status = 'active') AS member_count
       FROM wiserfiles_cohorts WHERE course_id = $1 ORDER BY id LIMIT 1`,
      [courseId]
    );

    const raw = cohort.rows[0] ?? null;
    return Response.json({
      course: course.rows[0],
      cohort: raw
        ? {
            id: raw.id,
            name: raw.name,
            slug: raw.slug,
            member_count: raw.member_count,
            join_code: isTeacher ? raw.join_code : null,
            join_code_expires_at: isTeacher ? raw.join_code_expires_at : null,
            join_code_max_uses: isTeacher ? raw.join_code_max_uses : null,
            join_code_uses: isTeacher ? raw.join_code_uses : null,
          }
        : null,
      isTeacher,
      role: member.rows[0]?.role ?? null,
    });
  }

  // ── List ────────────────────────────────────────────────────────
  // Students on a class list are enrolled here, the first time they look.
  await claimClassListPlaces(userId).catch((error) => console.error("[courses] class list:", error));
  const isAdmin = (await getUserRole(userId)) === "admin";
  const canCreate = isAdmin || (await isLecturerOrAdmin(userId));
  const courses = await db.query(
    `SELECT c.id, c.code, c.title, c.institution, c.owner_id, c.photo_at, c.period, c.opens_at, c.closes_at,
            (SELECT id FROM wiserfiles_cohorts WHERE course_id = c.id ORDER BY id LIMIT 1) AS cohort_id,
            (SELECT join_code FROM wiserfiles_cohorts WHERE course_id = c.id ORDER BY id LIMIT 1) AS join_code,
            (SELECT role FROM wiserfiles_enrollments e
              JOIN wiserfiles_cohorts ch ON ch.id = e.cohort_id
              WHERE ch.course_id = c.id AND e.user_id = $2 AND e.status = 'active'
              ORDER BY e.joined_at DESC LIMIT 1) AS my_role,
            (SELECT COUNT(*)::int FROM wiserfiles_enrollments e2
              JOIN wiserfiles_cohorts ch2 ON ch2.id = e2.cohort_id
              WHERE ch2.course_id = c.id AND e2.status = 'active') AS member_count,
            (SELECT COUNT(*)::int FROM wiserfiles_enrollments e4
              JOIN wiserfiles_cohorts ch4 ON ch4.id = e4.cohort_id
              WHERE ch4.course_id = c.id AND e4.status = 'pending') AS waiting_count,
            (SELECT COUNT(*)::int FROM wiserfiles_group_requests r WHERE r.course_id = c.id AND r.status = 'pending') AS group_waiting
     FROM wiserfiles_courses c
     WHERE $1::boolean
        OR c.owner_id = $2
        OR EXISTS (SELECT 1 FROM wiserfiles_enrollments e3
                   JOIN wiserfiles_cohorts ch3 ON ch3.id = e3.cohort_id
                   WHERE ch3.course_id = c.id AND e3.user_id = $2 AND e3.status = 'active'
                     AND (e3.role <> 'student' OR c.opens_at IS NULL OR c.opens_at <= NOW()))
     ORDER BY (c.closes_at IS NOT NULL AND c.closes_at <= NOW()), c.id DESC`,
    [isAdmin, userId]
  );

  // Courses this student asked to join, so a request never looks lost.
  const asked = await db.query(
    `SELECT c.id, c.code, c.title, e.status, e.decline_reason AS reason, ch.join_code FROM wiserfiles_enrollments e
     JOIN wiserfiles_cohorts ch ON ch.id = e.cohort_id JOIN wiserfiles_courses c ON c.id = ch.course_id
     WHERE e.user_id = $1 AND e.status IN ('pending', 'declined') ORDER BY e.joined_at`,
    [userId]
  );

  return Response.json({
    canCreate,
    // The code goes back only to someone who already used it, to ask again.
    requests: asked.rows,
    courses: courses.rows.map((r) => {
      const canManage = isAdmin || r.owner_id === userId || r.my_role === "lecturer";
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        institution: r.institution,
        timing: toTiming(r),
        owner_id: r.owner_id,
        cohort_id: r.cohort_id,
        photo: photoAddress(Number(r.id), r.photo_at),
        member_count: r.member_count,
        waiting_count: canManage ? r.waiting_count : 0,
        group_waiting: canManage ? r.group_waiting : 0,
        my_role: r.my_role,
        is_owner: r.owner_id === userId,
        is_teacher: canManage,
        join_code: canManage ? r.join_code : null,
      };
    }),
  });
}

/** Each code can be used once per institution and period, so say how to get past that. */
async function codeInUse(code: string, institution: string, period: string, exceptId = 0): Promise<Response | null> {
  if (!(await periodTaken(code, institution, period, exceptId))) return null;
  const where = institution ? ` at ${institution}` : "";
  return jsonError(
    period
      ? `There is already a ${code}${where} for ${period}. Give this one another name.`
      : `There is already a course with the code ${code}${where}. To teach it again, open that course and choose Start a new cycle. For a separate class, add its name, like ${code} Evening.`,
    409
  );
}

// POST { action: "create" | "regenerate-join-code" | "revoke-join", ... }
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return jsonError("Invalid payload.", 400);

  await ensureMigrated();

  // ── Create a course (teacher/admin only) ────────────────────────
  if (body.action === "create") {
    if (!(await isLecturerOrAdmin(userId))) return jsonError("Teacher access required.", 403);

    const code = String(body.code || "").trim();
    const title = String(body.title || "").trim();
    if (!code || !title) return jsonError("Course code and title are required.", 400);

    const institution = String(body.institution || "").trim();
    const period = readPeriod(body.period);
    if (typeof period === "string") return jsonError(period, 400);
    const taken = await codeInUse(code, institution, period.name);
    if (taken) return taken;
    const course = await db.query(
      `INSERT INTO wiserfiles_courses (code, title, institution, owner_id, period, opens_at, closes_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, code, title, institution, owner_id, created_at`,
      [code, title, institution, userId, period.name, period.opensAt, period.closesAt]
    );

    const courseId = Number(course.rows[0].id);
    const cohort = await db.query(
      `INSERT INTO wiserfiles_cohorts (name, join_code, slug, course_id, created_by, join_policy)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, join_code, slug`,
      [title, newJoinCode(), slug(), courseId, userId, readJoinPolicy(body.policy)]
    );

    await db.query(
      `INSERT INTO wiserfiles_enrollments (user_id, cohort_id, role, status)
       VALUES ($1, $2, 'lecturer', 'active')
       ON CONFLICT (user_id, cohort_id) DO UPDATE SET role = 'lecturer', status = 'active'`,
      [userId, cohort.rows[0].id]
    );

    const groupCount = Math.max(0, Math.min(26, Math.round(Number(body.groupCount)) || 0));
    if (groupCount) await createGroupSet(courseId, groupCount, Number(body.groupSize) || 50);

    return Response.json({ course: course.rows[0], cohort: cohort.rows[0] });
  }

  // ── Rotate a course join link (teacher/admin only) ──────────────
  if (body.action === "regenerate-join-code") {
    const courseId = Number(body.courseId);
    if (!courseId) return jsonError("courseId is required.", 400);

    const cohortId = await courseCohortId(courseId);
    if (!cohortId) return jsonError("Course not found.", 404);

    if (!(await isCourseTeacher(userId, courseId))) {
      return jsonError("Teacher access required.", 403);
    }

    const maxUses = body.joinCodeMaxUses ? Math.max(1, Number(body.joinCodeMaxUses)) : null;
    const expiresInDays = body.joinCodeExpiresInDays ? Number(body.joinCodeExpiresInDays) : null;
    const updated = await db.query(
      `UPDATE wiserfiles_cohorts
       SET join_code = $2, join_code_uses = 0, join_code_max_uses = $3, join_code_expires_at = $4
       WHERE course_id = $1
       RETURNING join_code`,
      [
        courseId,
        newJoinCode(),
        maxUses,
        expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000).toISOString() : null,
      ]
    );
    return Response.json({ joinCode: updated.rows[0].join_code });
  }

  // ── Revoke a course join link (teacher/admin only) ──────────────
  if (body.action === "revoke-join") {
    const courseId = Number(body.courseId);
    if (!courseId) return jsonError("courseId is required.", 400);

    const cohortId = await courseCohortId(courseId);
    if (!cohortId) return jsonError("Course not found.", 404);

    if (!(await isCourseTeacher(userId, courseId))) {
      return jsonError("Teacher access required.", 403);
    }

    await db.query(`UPDATE wiserfiles_cohorts SET join_code = NULL WHERE course_id = $1`, [courseId]);
    return Response.json({ ok: true });
  }

  // ── Update a course (teacher/admin of that course only) ─────────
  if (body.action === "update") {
    const courseId = Number(body.courseId);
    if (!courseId) return jsonError("courseId is required.", 400);

    const code = String(body.code || "").trim();
    const title = String(body.title || "").trim();
    if (!code || !title) return jsonError("Course code and title are required.", 400);

    const existing = await db.query(`SELECT id, period FROM wiserfiles_courses WHERE id = $1`, [courseId]);
    if (!existing.rows.length) return jsonError("Course not found.", 404);

    if (!(await isCourseTeacher(userId, courseId))) {
      return jsonError("Teacher access required.", 403);
    }

    const institution = String(body.institution || "").trim();
    const taken = await codeInUse(code, institution, String(existing.rows[0].period ?? ""), courseId);
    if (taken) return taken;
    const updated = await db.query(
      `UPDATE wiserfiles_courses SET code = $2, title = $3, institution = $4 WHERE id = $1
       RETURNING id, code, title, institution, owner_id, created_at`,
      [courseId, code, title, institution]
    );
    return Response.json({ course: updated.rows[0] });
  }

  // ── When a course runs, and starting a new cycle ─────────────────────
  if (body.action === "open-now" || body.action === "close-now" || body.action === "set-period" || body.action === "new-cycle") {
    const courseId = Number(body.courseId);
    if (!courseId) return jsonError("courseId is required.", 400);
    const course = (await db.query(`SELECT code, institution, opens_at, closes_at FROM wiserfiles_courses WHERE id = $1`, [courseId])).rows[0];
    if (!course) return jsonError("Course not found.", 404);
    if (!(await isCourseTeacher(userId, courseId))) return jsonError("Teacher access required.", 403);
    if (body.action === "open-now" || body.action === "close-now") {
      await (body.action === "open-now" ? openNow : closeNow)(courseId);
      return Response.json({ ok: true });
    }
    const period = readPeriod(body.period);
    if (typeof period === "string") return jsonError(period, 400);
    const again = body.action === "new-cycle";
    if (again && toTiming(course).state === "upcoming") return jsonError("This course has not opened yet, so there is nothing to repeat yet.", 400);
    if (again && period.closesAt && Date.parse(period.closesAt) <= Date.now()) return jsonError("The last day has already passed. Choose a later one.", 400);
    const taken = await codeInUse(course.code, course.institution, period.name, again ? 0 : courseId);
    if (taken) return again && !period.name ? jsonError("Give this cycle a name, like 2027 class, so students can tell it from the last one.", 409) : taken;
    if (!again) {
      await setPeriod(courseId, period);
      return Response.json({ ok: true });
    }
    const days = Math.round(Number(body.days) || 0);
    if (Math.abs(days) > 3660) return jsonError("That moves the due dates too far.", 400);
    return Response.json({ courseId: await startCycle(courseId, userId, period, { days, keepStaff: body.keepStaff !== false }) });
  }

  // ── Delete a course + its cohort/enrollments/group-staff (cascade) ──
  // teacher/admin of that course only, with a server-side confirmation flag.
  if (body.action === "delete") {
    const courseId = Number(body.courseId);
    if (!courseId) return jsonError("courseId is required.", 400);
    if (body.confirm !== true) return jsonError("Confirmation required.", 400);

    const existing = await db.query(`SELECT id FROM wiserfiles_courses WHERE id = $1`, [courseId]);
    if (!existing.rows.length) return jsonError("Course not found.", 404);

    if (!(await isCourseTeacher(userId, courseId))) {
      return jsonError("Teacher access required.", 403);
    }

    // Delete the course's cohorts first: cohorts.course_id is ON DELETE SET
    // NULL (not CASCADE), so an explicit delete is what removes enrollments
    // (and roster/leaderboard/submission rows that cascade from the cohort).
    // The course delete then cascades to groups → group_staff and problem sets.
    await handBack(courseId);
    await db.query(`DELETE FROM wiserfiles_cohorts WHERE course_id = $1`, [courseId]);
    await db.query(`DELETE FROM wiserfiles_courses WHERE id = $1`, [courseId]);
    await removeCourseFiles(courseId).catch((error) => console.error("[courses] files:", error));
    return Response.json({ ok: true });
  }

  return jsonError("Unknown action.", 400);
}
