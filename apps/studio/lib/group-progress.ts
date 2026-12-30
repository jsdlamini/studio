// How a practical group is getting on with the course's current assignment.
// Only counts leave the server: nobody sees who has not finished.
import { db, ensureMigrated } from "@/lib/db";

export type GroupProgress = {
  groupId: string;
  groupName: string;
  assignmentId: number;
  title: string;
  size: number;
  done: number;
  mine: boolean;
  cheers: number;
  cheered: boolean;
};

export async function getGroupProgress(userId: string, courseId: number): Promise<GroupProgress | null> {
  await ensureMigrated();
  const group = (await db.query(
    `SELECT g.id, g.name FROM wiserfiles_groups g JOIN wiserfiles_group_members m ON m.group_id = g.id
     WHERE g.course_id = $1 AND m.user_id = $2 ORDER BY m.joined_at LIMIT 1`, [courseId, userId])).rows[0];
  if (!group) return null;
  // The next one due; without one, the last one, for a week after its deadline.
  const task = (await db.query(
    `SELECT id, title FROM wiserfiles_problem_sets
     WHERE course_id = $1 AND time_limit_minutes IS NULL AND (opens_at IS NULL OR opens_at <= NOW()) AND (due_at IS NULL OR due_at > NOW() - INTERVAL '7 days')
     AND EXISTS (SELECT 1 FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = wiserfiles_problem_sets.id)
     ORDER BY (due_at IS NOT NULL AND due_at < NOW()), due_at NULLS LAST, id DESC LIMIT 1`, [courseId])).rows[0];
  if (!task) return null;
  const members = await db.query(
    `SELECT m.user_id,
       (SELECT COUNT(*) FROM wiserfiles_assignment_work w JOIN wiserfiles_problem_set_challenges x ON x.problem_set_id = w.problem_set_id AND x.challenge_id = w.challenge_id
        WHERE w.problem_set_id = $2 AND w.user_id = m.user_id AND w.tests_total > 0 AND w.best_passed = w.tests_total)
       = (SELECT COUNT(*) FROM wiserfiles_problem_set_challenges x WHERE x.problem_set_id = $2) AS done
     FROM wiserfiles_group_members m WHERE m.group_id = $1`, [group.id, task.id]);
  if (members.rows.length < 2) return null;
  const cheers = await db.query(`SELECT user_id FROM wiserfiles_group_cheers WHERE group_id = $1 AND problem_set_id = $2`, [group.id, task.id]);
  return {
    groupId: String(group.id), groupName: String(group.name), assignmentId: Number(task.id), title: String(task.title),
    size: members.rows.length,
    done: members.rows.filter((m) => m.done).length,
    mine: members.rows.some((m) => m.user_id === userId && m.done),
    cheers: cheers.rows.length,
    cheered: cheers.rows.some((c) => c.user_id === userId),
  };
}

export async function cheerGroup(userId: string, courseId: number): Promise<GroupProgress | null> {
  const now = await getGroupProgress(userId, courseId);
  if (!now) return null;
  await db.query(`INSERT INTO wiserfiles_group_cheers (group_id, problem_set_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [now.groupId, now.assignmentId, userId]);
  return getGroupProgress(userId, courseId);
}
