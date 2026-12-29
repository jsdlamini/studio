import { auth } from "@clerk/nextjs/server";
import { getAssessmentForClass } from "@/lib/assess-store";
import { db, ensureMigrated } from "@/lib/db";
import { earlySigns } from "@/lib/early-signs";
import { isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Students who may need help. Only for the course's own lecturer.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required." }, { status: 401 });
  await ensureMigrated();
  const courseId = Number(new URL(request.url).searchParams.get("courseId"));
  if (!Number.isInteger(courseId) || courseId <= 0 || !(await isCourseTeacher(userId, courseId))) {
    return Response.json({ error: "Teacher access required." }, { status: 403 });
  }
  const sheet = await getAssessmentForClass(courseId);
  // Past its due date with nothing sent in. Someone who joined after that date
  // could not have done it.
  const overdue = await db.query(
    `SELECT p.id, p.title, array_agg(DISTINCT m.user_id) AS user_ids
     FROM wiserfiles_problem_sets p
     JOIN wiserfiles_groups g ON g.course_id = p.course_id
     JOIN wiserfiles_group_members m ON m.group_id = g.id AND m.joined_at < p.due_at
     WHERE p.course_id = $1 AND p.due_at < NOW()
       AND EXISTS (SELECT 1 FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_assignment_work w WHERE w.problem_set_id = p.id AND w.user_id = m.user_id)
     GROUP BY p.id, p.title, p.due_at ORDER BY p.due_at`,
    [courseId]
  );
  return Response.json({
    total: sheet.students.length,
    signs: earlySigns(sheet, overdue.rows.map((r) => ({ title: String(r.title), userIds: r.user_ids as string[] }))),
  });
}
