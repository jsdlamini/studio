// Who may read or edit a shared project. Knowing a project id is not enough:
// access comes from owning the project or from a share link or invitation.
import { db, ensureMigrated } from "@/lib/db";

export type ProjectAccess = "owner" | "admin" | "write" | "read";
const RANK: Record<ProjectAccess, number> = { read: 0, write: 1, admin: 2, owner: 3 };

export function allows(access: ProjectAccess | null, needed: ProjectAccess): boolean {
  return access !== null && RANK[access] >= RANK[needed];
}

/** The caller's access. The first person to use a brand-new project id owns it.
 *  Someone who was removed keeps a row that says so, and gets null. */
export async function getProjectAccess(userId: string, projectId: string): Promise<ProjectAccess | null> {
  await ensureMigrated();
  const mine = await db.query(`SELECT access FROM wiserfiles_project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId]);
  if (mine.rows.length) return mine.rows[0].access in RANK ? (mine.rows[0].access as ProjectAccess) : null;

  // Never claim an id that already belongs to somebody else's saved project,
  // or to one that somebody else has in the bin.
  const claimed = await db.query(
    `INSERT INTO wiserfiles_project_members (project_id, user_id, access)
     SELECT $1, $2, 'owner'
     WHERE NOT EXISTS (SELECT 1 FROM wiserfiles_project_members WHERE project_id = $1)
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_research_projects WHERE id = $1 AND user_id <> $2)
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_bin WHERE kind = 'project' AND ref_id = $1 AND owner_id <> $2)
     ON CONFLICT DO NOTHING RETURNING access`,
    [projectId, userId]
  );
  return claimed.rows.length ? "owner" : null;
}

/** Give access through a share link or invitation. Never lowers it. False when
 *  this person was removed: only a new invitation lets them back in. */
export async function grantProjectAccess(userId: string, projectId: string, access: Exclude<ProjectAccess, "owner">, shareId: string | null = null): Promise<boolean> {
  await ensureMigrated();
  const current = await db.query(
    `SELECT access FROM wiserfiles_project_members WHERE project_id = $1 AND user_id = $2`,
    [projectId, userId]
  );
  const now = current.rows[0]?.access as ProjectAccess | "removed" | undefined;
  if (now === "removed") {
    const invited = await db.query(`SELECT 1 FROM wiserfiles_project_invites WHERE project_id = $1 AND share_id = $2`, [projectId, shareId]);
    if (!invited.rows.length) return false;
  } else if (now && RANK[now] >= RANK[access]) {
    return true;
  }
  await db.query(
    `INSERT INTO wiserfiles_project_members (project_id, user_id, access, via_share) VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, user_id) DO UPDATE SET access = EXCLUDED.access, via_share = EXCLUDED.via_share
     WHERE wiserfiles_project_members.access <> 'owner'`,
    [projectId, userId, access, shareId]
  );
  return true;
}

/** Takes away these people's access, and any links the invitations sent them. */
async function remove(projectId: string, userIds: string[], shareIds: string[]): Promise<number> {
  if (shareIds.length) await db.query(`DELETE FROM wiserfiles_shared_projects WHERE project_id = $1 AND id = ANY($2)`, [projectId, shareIds]);
  const gone = await db.query(
    `UPDATE wiserfiles_project_members SET access = 'removed', via_share = NULL
     WHERE project_id = $1 AND access NOT IN ('owner', 'removed') AND (user_id = ANY($2) OR via_share = ANY($3)) RETURNING user_id`,
    [projectId, userIds, shareIds]
  );
  await db.query(`DELETE FROM wiserfiles_collab_presence WHERE project_id = $1 AND user_id = ANY($2)`, [projectId, gone.rows.map((r) => r.user_id)]);
  return gone.rows.length;
}

/** Takes back every invitation this address has for the project. `findUsers`
 *  finds the account behind an address, for people who came in before
 *  invitations remembered who used them. Returns how many people lost access. */
export async function revokeInvite(projectId: string, inviteId: number, findUsers: (emails: string[]) => Promise<Map<string, string>>): Promise<number> {
  await ensureMigrated();
  const taken = await db.query(
    `DELETE FROM wiserfiles_project_invites WHERE project_id = $1
       AND shared_with_email = (SELECT shared_with_email FROM wiserfiles_project_invites WHERE id = $2 AND project_id = $1)
     RETURNING share_id, shared_with_email`,
    [projectId, inviteId]
  );
  if (!taken.rows.length) return 0;
  const accounts = await findUsers([taken.rows[0].shared_with_email]);
  return remove(projectId, [...accounts.values()], taken.rows.flatMap((r) => (r.share_id ? [r.share_id as string] : [])));
}

/** Removes one person, whichever way they came in. */
export async function removeMember(projectId: string, userId: string, email: string): Promise<number> {
  await ensureMigrated();
  const taken = await db.query(
    `DELETE FROM wiserfiles_project_invites i WHERE project_id = $1 AND (
       ($3 <> '' AND shared_with_email = $3)
       OR share_id = (SELECT via_share FROM wiserfiles_project_members WHERE project_id = $1 AND user_id = $2)) RETURNING share_id`,
    [projectId, userId, email.toLowerCase()]
  );
  return remove(projectId, [userId], taken.rows.flatMap((r) => (r.share_id ? [r.share_id as string] : [])));
}

/** Links that anyone can open stop working. People already in stay in. */
export async function turnOffLinks(projectId: string): Promise<number> {
  await ensureMigrated();
  const r = await db.query(
    `DELETE FROM wiserfiles_shared_projects s WHERE project_id = $1
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_project_invites i WHERE i.share_id = s.id)`,
    [projectId]
  );
  return r.rowCount ?? 0;
}

export async function listMembers(projectId: string): Promise<{ userId: string; access: ProjectAccess }[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT user_id, access FROM wiserfiles_project_members WHERE project_id = $1 AND access <> 'removed' ORDER BY access = 'owner' DESC, created_at`,
    [projectId]
  );
  return r.rows.map((x) => ({ userId: x.user_id, access: x.access }));
}
