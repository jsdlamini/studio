import { STUDIO_EVENTS } from "@/lib/admin-analytics";
import { db } from "@/lib/db";
import { requireDashboardAccess } from "@/lib/dashboard-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function GET(request: Request) {
  const access = await requireDashboardAccess();
  if (access.error) return jsonError(access.error, access.status);

  const url = new URL(request.url);
  const userId = url.searchParams.get("userId")?.trim();
  if (!userId) return jsonError("userId is required.", 400);

  const pool = db;

  try {
    const [
      identity,
      totalsResult,
      recent,
      lastSeen,
    ] = await Promise.all([
      // Latest known location (country/city).
      pool.query(
        `SELECT country, city FROM ${STUDIO_EVENTS}
         WHERE user_id = $1 AND (country IS NOT NULL OR city IS NOT NULL)
         ORDER BY created_at DESC LIMIT 1`,
        [userId]
      ),
      // Aggregate usage counts.
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE event = 'pageview')::int AS pageviews,
           COUNT(*)::int AS events
         FROM ${STUDIO_EVENTS} WHERE user_id = $1`,
        [userId]
      ),
      // Recent events (what the user did, when).
      pool.query(
        `SELECT event, path, detail, country, city, created_at
         FROM ${STUDIO_EVENTS}
         WHERE user_id = $1
         ORDER BY created_at DESC LIMIT 100`,
        [userId]
      ),
      // First and last activity timestamps.
      pool.query(
        `SELECT MIN(created_at) AS first_seen, MAX(created_at) AS last_seen
         FROM ${STUDIO_EVENTS} WHERE user_id = $1`,
        [userId]
      ),
    ]);

    const totals = totalsResult.rows[0] || { pageviews: 0, events: 0 };
    const seen = lastSeen.rows[0] || { first_seen: null, last_seen: null };

    const metrics = {
      userId,
      country: identity.rows[0]?.country || null,
      city: identity.rows[0]?.city || null,
      pageviews: totals.pageviews,
      totalEvents: totals.events,
      firstSeen: seen.first_seen,
      lastSeen: seen.last_seen,
      recent: recent.rows,
    };

    return Response.json({ metrics });
  } catch (error) {
    console.error("[admin-user-metrics]", error);
    return jsonError("This person's activity could not be loaded.", 500);
  }
}
