// Earlier versions of a project. One is kept by itself about every ten minutes
// of work, and any time the person names one ("Sent to supervisor").
import { db, inTransaction } from "@/lib/db";

export type VersionEntry = { path: string; kind: "file" | "folder"; content: string };
/** Without the files, for the list. An empty name: kept by itself. */
export type ProjectVersion = { id: number; name: string; savedAt: string; fileCount: number };

export const KEEP_EVERY_MINUTES = 10;
/** The newest ones are all kept, then the last of each day. */
export const KEEP_RECENT = 30;
export const KEEP_DAYS = 60;
export const MAX_NAMED = 50;
export const MAX_NAME = 80;

type Query = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }> };

/** Keeps the project as it is stored now, before a save replaces it, unless
 *  one was kept a moment ago. `always` skips that check. */
export async function keepVersion(client: Query, userId: string, projectId: string, always = false): Promise<void> {
  const kept = await client.query(
    `INSERT INTO wiserfiles_project_versions (user_id, project_id, entries, selected_path, saved_at)
     SELECT p.user_id, p.id, p.entries, p.selected_path, p.updated_at FROM wiserfiles_research_projects p
     WHERE p.user_id = $1 AND p.id = $2 AND jsonb_array_length(p.entries) > 0
       AND NOT EXISTS (SELECT 1 FROM wiserfiles_project_versions v WHERE v.user_id = $1 AND v.project_id = $2
         AND ((NOT $4 AND v.created_at > NOW() - $3 * INTERVAL '1 minute') OR (v.name = '' AND v.entries = p.entries)))`,
    [userId, projectId, KEEP_EVERY_MINUTES, always]
  );
  if (!kept.rowCount) return;
  await client.query(
    `DELETE FROM wiserfiles_project_versions d USING (
       SELECT id, saved_at,
              ROW_NUMBER() OVER (ORDER BY saved_at DESC, id DESC) AS place,
              ROW_NUMBER() OVER (PARTITION BY saved_at::date ORDER BY saved_at DESC, id DESC) AS of_day
       FROM wiserfiles_project_versions WHERE user_id = $1 AND project_id = $2 AND name = ''
     ) v WHERE d.id = v.id AND v.place > $3 AND (v.of_day > 1 OR v.saved_at < NOW() - $4 * INTERVAL '1 day')`,
    [userId, projectId, KEEP_RECENT, KEEP_DAYS]
  );
}

export async function listVersions(userId: string, projectId: string): Promise<ProjectVersion[]> {
  const r = await db.query(
    `SELECT id, name, saved_at, (SELECT COUNT(*)::int FROM jsonb_array_elements(entries) e WHERE e->>'kind' = 'file') AS files
     FROM wiserfiles_project_versions WHERE user_id = $1 AND project_id = $2 ORDER BY saved_at DESC, id DESC`,
    [userId, projectId]
  );
  return r.rows.map((v) => ({ id: Number(v.id), name: String(v.name), savedAt: new Date(v.saved_at as string).toISOString(), fileCount: Number(v.files) }));
}

export async function getVersion(userId: string, projectId: string, id: number): Promise<{ entries: VersionEntry[]; selectedPath: string } | null> {
  const r = await db.query(
    `SELECT entries, selected_path FROM wiserfiles_project_versions WHERE user_id = $1 AND project_id = $2 AND id = $3`,
    [userId, projectId, id]
  );
  return r.rows.length ? { entries: r.rows[0].entries as VersionEntry[], selectedPath: String(r.rows[0].selected_path) } : null;
}

/** Keeps the project as it is stored now, under a name. */
export async function nameCurrentVersion(userId: string, projectId: string, name: string): Promise<"ok" | "full" | "missing"> {
  return inTransaction(async (tx) => {
    const project = await tx.query(`SELECT 1 FROM wiserfiles_research_projects WHERE user_id = $1 AND id = $2 FOR UPDATE`, [userId, projectId]);
    if (!project.rows.length) return "missing";
    const named = await tx.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_project_versions WHERE user_id = $1 AND project_id = $2 AND name <> ''`, [userId, projectId]);
    if (Number(named.rows[0].n) >= MAX_NAMED) return "full";
    await tx.query(
      `INSERT INTO wiserfiles_project_versions (user_id, project_id, name, entries, selected_path, saved_at)
       SELECT user_id, id, $3, entries, selected_path, updated_at FROM wiserfiles_research_projects WHERE user_id = $1 AND id = $2`,
      [userId, projectId, name]
    );
    return "ok";
  });
}

export async function deleteVersion(userId: string, projectId: string, id: number): Promise<boolean> {
  const r = await db.query(`DELETE FROM wiserfiles_project_versions WHERE user_id = $1 AND project_id = $2 AND id = $3`, [userId, projectId, id]);
  return Boolean(r.rowCount);
}
