import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import { db, ensureMigrated } from "@/lib/db";
import { isCourseTeacher } from "@/lib/user-roles";
import { readJoinPolicy } from "@/lib/class-list";
import { neighbourCycles, toTiming } from "@/lib/course-period-store";
import { getMyGroupRequest } from "@/lib/groups-store";
import CourseDashboard from "@/components/course-dashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CoursePageProps = {
  params: Promise<{ courseId: string }>;
};

export default async function CoursePage({ params }: CoursePageProps) {
  const { courseId: rawId } = await params;
  const courseId = Number(rawId);
  if (!Number.isInteger(courseId) || courseId <= 0) notFound();

  const { userId } = await auth();
  if (!userId) redirect("/research-studio");
  await ensureMigrated();

  const courseResult = await db.query(
    `SELECT id, code, title, institution, period, opens_at, closes_at FROM wiserfiles_courses WHERE id = $1`,
    [courseId]
  );
  if (!courseResult.rows.length) notFound();
  const row = courseResult.rows[0];
  const course = { id: Number(row.id), code: String(row.code), title: String(row.title), institution: String(row.institution) };
  const timing = toTiming(row);

  const isTeacher = await isCourseTeacher(userId, courseId);

  const memberResult = await db.query(
    `SELECT e.role
     FROM wiserfiles_enrollments e
     JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
     WHERE c.course_id = $1 AND e.user_id = $2 AND e.status = 'active'
     ORDER BY e.joined_at DESC LIMIT 1`,
    [courseId, userId]
  );

  // Students see a course from the day it opens.
  if (!isTeacher && (!memberResult.rows.length || (timing.state === "upcoming" && memberResult.rows[0].role === "student"))) {
    redirect("/research-studio");
  }

  const cohortResult = await db.query(
    `SELECT id,
            join_code,
            join_policy,
            (SELECT COUNT(*)::int FROM wiserfiles_enrollments e
              WHERE e.cohort_id = wiserfiles_cohorts.id AND e.status = 'active') AS member_count
     FROM wiserfiles_cohorts
     WHERE course_id = $1
     ORDER BY id LIMIT 1`,
    [courseId]
  );
  const cohortRow = cohortResult.rows[0] ?? null;

  const groupResult = await db.query(
    `SELECT COUNT(*)::int AS total,
            (SELECT g2.name FROM wiserfiles_group_members m JOIN wiserfiles_groups g2 ON g2.id = m.group_id
              WHERE g2.course_id = $1 AND m.user_id = $2 LIMIT 1) AS mine
     FROM wiserfiles_groups WHERE course_id = $1`,
    [courseId, userId]
  );

  return (
    <CourseDashboard
      course={course}
      timing={timing}
      cycles={isTeacher ? await neighbourCycles(courseId) : null}
      memberCount={cohortRow ? Number(cohortRow.member_count) : 0}
      joinCode={isTeacher && cohortRow ? (cohortRow.join_code as string | null) : null}
      joinPolicy={readJoinPolicy(cohortRow?.join_policy)}
      groupCount={Number(groupResult.rows[0].total)}
      myGroup={(groupResult.rows[0].mine as string | null) ?? null}
      myRequest={isTeacher ? null : await getMyGroupRequest(userId, courseId)}
      isTeacher={isTeacher}
      role={(memberResult.rows[0]?.role as string | null) ?? null}
    />
  );
}
