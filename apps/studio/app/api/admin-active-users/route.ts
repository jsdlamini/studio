import { STUDIO_EVENTS } from "@/lib/admin-analytics";
import { db } from "@/lib/db";
import { requireDashboardAccess } from "@/lib/dashboard-access";
import { getEmailsForUsers } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function GET(request: Request) {
  const access = await requireDashboardAccess();
  if (access.error) return jsonError(access.error, access.status);

  const url = new URL(request.url);
  const daysParam = parseInt(url.searchParams.get("days") || "30", 10);
  const days = [30, 90, 365].includes(daysParam) ? daysParam : 30;
  const nonStudentsOnly = url.searchParams.get("students") === "0";

  const rows = (
    await db.query(
      `SELECT studio_events.user_id,
         COUNT(*)::int AS events,
         COUNT(DISTINCT DATE(studio_events.created_at))::int AS active_days,
         COUNT(*) FILTER (WHERE studio_events.event = 'pageview')::int AS pageviews,
         COUNT(*) FILTER (WHERE studio_events.event != 'pageview')::int AS actions,
         MAX(studio_events.created_at) AS last_seen,
         s.user_id IS NOT NULL AS is_student
       FROM ${STUDIO_EVENTS}
       LEFT JOIN (SELECT user_id FROM wiserfiles_group_members
                  UNION SELECT user_id FROM wiserfiles_enrollments WHERE role = 'student' AND status = 'active') s ON s.user_id = studio_events.user_id
       WHERE studio_events.user_id != 'guest' AND studio_events.created_at > NOW() - $1::int * INTERVAL '1 day'
         AND ($2::boolean OR s.user_id IS NULL)
       GROUP BY studio_events.user_id, s.user_id
       ORDER BY events DESC
       LIMIT 100`,
      [days, !nonStudentsOnly]
    )
  ).rows;
  const people = await getEmailsForUsers(rows.map((r) => r.user_id as string));

  return Response.json({
    users: rows.map((r) => ({
      user_id: r.user_id as string,
      name: people.get(r.user_id)?.name ?? "",
      email: people.get(r.user_id)?.email ?? "",
      isStudent: r.is_student as boolean,
      events: r.events as number,
      activeDays: r.active_days as number,
      pageviews: r.pageviews as number,
      actions: r.actions as number,
      lastSeen: r.last_seen,
    })),
  });
}
