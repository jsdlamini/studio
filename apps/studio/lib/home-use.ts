// What a person has used lately, from what the Studio already records.
import { LOCAL_ZONE } from "@/lib/admin-analytics";
import { db, ensureMigrated } from "@/lib/db";
import type { HomePart, HomeUse } from "@/lib/home-order";

const WINDOW_DAYS = 60;
/** After this many days a visit counts half. */
const HALF_LIFE = 14;
/** What people do inside a project. */
const PROJECT_EVENTS = [
  "project-open", "project-create", "compile", "compile-failed", "run-code", "export", "github-push", "github-import",
  "invite-send", "ai-write", "ai-review", "csv-to-table", "figure-generate", "citation-import", "citation-suggested",
];

export async function homeUse(userId: string): Promise<HomeUse> {
  await ensureMigrated();
  const { rows } = await db.query(
    `WITH today AS (SELECT (NOW() AT TIME ZONE '${LOCAL_ZONE}')::date AS d),
     used AS (
       SELECT CASE WHEN event = 'pageview' THEN 'courses' ELSE 'projects' END AS part, (created_at AT TIME ZONE '${LOCAL_ZONE}')::date AS day
       FROM wiserfiles_analytics
       WHERE user_id = $1 AND created_at > NOW() - $2::int * INTERVAL '1 day'
         AND ((event = 'pageview' AND path LIKE '/course/%') OR event = ANY($3))
       UNION SELECT 'projects', (updated_at AT TIME ZONE '${LOCAL_ZONE}')::date FROM wiserfiles_research_projects WHERE user_id = $1
       UNION SELECT 'practice', day FROM wiserfiles_learn_days WHERE user_id = $1 AND xp > 0)
     SELECT part, COUNT(*)::int AS days, SUM(POWER(0.5, GREATEST(0, today.d - day) / ${HALF_LIFE}.0))::float8 AS score
     FROM used, today WHERE day > today.d - $2::int GROUP BY part`,
    [userId, WINDOW_DAYS, PROJECT_EVENTS]
  );
  const use: HomeUse = { practice: { days: 0, score: 0 }, courses: { days: 0, score: 0 }, projects: { days: 0, score: 0 } };
  for (const r of rows) use[r.part as HomePart] = { days: r.days, score: r.score };
  return use;
}
