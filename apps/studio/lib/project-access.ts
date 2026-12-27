// Who may read or edit a shared project. Knowing a project id is not enough:
// access comes from owning the project or from a share link or invitation.
import { db, ensureMigrated } from "@/lib/db";

export type ProjectAccess = "owner" | "admin" | "write" | "read";
const RANK: Record<ProjectAccess, number> = { read: 0, write: 1, admin: 2, owner: 3 };

export function allows(access: ProjectAccess | null, needed: ProjectAccess): boolean {
  return access !== null && RANK[access] >= RANK[needed];
}

/** The caller's access. The first person to use a brand-new project id owns it. */
export async function getProjectAccess(userId: string, projectId: string): Promise<ProjectAccess | null> {
  await ensureMigrated();
  const read = () =>
    db.query(`SELECT access FROM wiserfiles_project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId]);
  const mine = await read();
  if (mine.rows.length) return mine.rows[0].access as ProjectAccess;

  // Never claim an id that already belongs to somebody else's saved project.
  const claimed = await db.query(
    `INSERT INTO wiserfiles_project_members (project_id, user_id, access)
     SELECT $1, $2, 'owner'
     WHERE NOT EXISTS (SELECT 1 FROM wiserfiles_project_members WHERE project_id = $1)
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_research_projects WHERE id = $1 AND user_id <> $2)
     ON CONFLICT DO NOTHING RETURNING access`,
    [projectId, userId]
  );
  return claimed.rows.length ? "owner" : null;
}

/** Give access through a share link or invitation. Never lowers it. */
export async function grantProjectAccess(userId: string, projectId: string, access: Exclude<ProjectAccess, "owner">) {
  await ensureMigrated();
  const current = await db.query(
    `SELECT access FROM wiserfiles_project_members WHERE project_id = $1 AND user_id = $2`,
    [projectId, userId]
  );
  const now = (current.rows[0]?.access as ProjectAccess | undefined) ?? null;
  if (now && RANK[now] >= RANK[access]) return;
  await db.query(
    `INSERT INTO wiserfiles_project_members (project_id, user_id, access) VALUES ($1, $2, $3)
     ON CONFLICT (project_id, user_id) DO UPDATE SET access = EXCLUDED.access
     WHERE wiserfiles_project_members.access <> 'owner'`,
    [projectId, userId, access]
  );
}
