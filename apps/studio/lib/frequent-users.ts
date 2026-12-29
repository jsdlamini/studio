// The people who use the app most, for an admin to write to.
import { LOCAL_ZONE } from "@/lib/admin-analytics";
import { db, ensureMigrated } from "@/lib/db";
import { getEmailsForUsers } from "@/lib/user-roles";

export const MOST = 100;
export type FrequentUser = {
  user_id: string; name: string; email: string; isStudent: boolean;
  activeDays: number; actions: number; lastSeen: string;
  studio: boolean; pdfTools: boolean;
  /** The last email an admin sent them from here. */
  emailedAt: string | null; emailedSubject: string | null;
};

/** Those who came on the most days, then those who did the most. The PDF tools
 *  were once part of this app, and the people who used them count here too:
 *  they also need to hear news such as a new address. */
export async function frequentUsers(days: number, students: boolean): Promise<FrequentUser[]> {
  await ensureMigrated();
  const rows = (await db.query(
    `WITH used AS (
       SELECT user_id, COUNT(DISTINCT DATE(created_at AT TIME ZONE '${LOCAL_ZONE}'))::int AS active_days, COUNT(*)::int AS actions, MAX(created_at) AS last_seen,
              BOOL_OR(tool IS NULL OR tool IN ('home', 'research-studio')) AS studio,
              BOOL_OR(tool NOT IN ('home', 'research-studio')) IS TRUE AS pdf_tools
       FROM wiserfiles_analytics WHERE user_id <> 'guest' AND created_at > NOW() - $1::int * INTERVAL '1 day' GROUP BY user_id),
     students AS (
       SELECT user_id FROM wiserfiles_group_members UNION SELECT user_id FROM wiserfiles_enrollments WHERE role = 'student' AND status = 'active')
     SELECT u.*, s.user_id IS NOT NULL AS is_student, e.sent_at, e.subject
     FROM used u LEFT JOIN students s USING (user_id)
     LEFT JOIN LATERAL (SELECT sent_at, subject FROM wiserfiles_admin_emails WHERE user_id = u.user_id ORDER BY sent_at DESC LIMIT 1) e ON TRUE
     WHERE $2::boolean OR s.user_id IS NULL
     ORDER BY u.active_days DESC, u.actions DESC, u.last_seen DESC LIMIT ${2 * MOST}`,
    [days, students]
  )).rows;
  const people = await getEmailsForUsers(rows.map((r) => r.user_id as string));
  if (rows.length && !people.size) throw new Error("The names and email addresses could not be loaded.");
  // Someone who deleted their account has no address, and the next person moves up.
  return rows.filter((r) => people.get(r.user_id)?.email).slice(0, MOST).map((r) => ({
    user_id: r.user_id, name: people.get(r.user_id)!.name, email: people.get(r.user_id)!.email, isStudent: r.is_student,
    activeDays: r.active_days, actions: r.actions, lastSeen: new Date(r.last_seen).toISOString(),
    studio: r.studio, pdfTools: r.pdf_tools,
    emailedAt: r.sent_at ? new Date(r.sent_at).toISOString() : null, emailedSubject: r.subject ?? null,
  }));
}

/** Notes the email before it goes, unless this person was sent the same one in
 *  the last day. Resolves to the note's id, or null if they already have it. */
export async function noteEmail(userId: string, subject: string, sentBy: string): Promise<string | null> {
  const r = await db.query(
    `INSERT INTO wiserfiles_admin_emails (user_id, subject, sent_by)
     SELECT $1, $2, $3 WHERE NOT EXISTS (
       SELECT 1 FROM wiserfiles_admin_emails WHERE user_id = $1 AND subject = $2 AND sent_at > NOW() - INTERVAL '1 day')
     RETURNING id`,
    [userId, subject, sentBy]
  );
  return r.rows[0]?.id ?? null;
}
export const forgetEmail = (id: string) => db.query(`DELETE FROM wiserfiles_admin_emails WHERE id = $1`, [id]);
