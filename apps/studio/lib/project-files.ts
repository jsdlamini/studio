// The files of a shared project. The text of a file is kept in step by the
// collab routes; this keeps the list in step, so that a chapter or figure
// added after sharing reaches the others, and one that was deleted goes.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { projectAssetFolder, sanitizeRelPath } from "@/lib/asset-folder";
import { db, ensureMigrated } from "@/lib/db";
import { decodeAssetContent } from "@/lib/latex-diagnostics";
import { isBinaryAssetPath } from "@/lib/project-assets";

export type Entry = { path: string; kind: "file" | "folder"; content: string };
export type SharedFile = { path: string; kind: "file" | "folder"; removed: boolean; at: string };

const MAX_TEXT = 2 * 1024 * 1024;

/** Safe to use as a path inside a project. */
export const okPath = (path: unknown): path is string =>
  typeof path === "string" && path.length > 0 && path.length <= 500 && !path.startsWith("/") && !path.includes("\\") && !path.split("/").some((p) => p === ".." || p === ".") && !path.includes("\0");

export function readEntries(value: unknown): Entry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((e): e is Entry => Boolean(e) && okPath(e.path) && (e.kind === "file" || e.kind === "folder") && typeof e.content === "string");
}

async function record(projectId: string, userId: string, entry: Pick<Entry, "path" | "kind">, removed: boolean) {
  await db.query(
    `INSERT INTO wiserfiles_project_files (project_id, path, kind, removed, by_user) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (project_id, path) DO UPDATE SET kind = EXCLUDED.kind, removed = EXCLUDED.removed, by_user = EXCLUDED.by_user, changed_at = clock_timestamp()`,
    [projectId, entry.path, entry.kind, removed, userId]
  );
}

/** Starts the list with the files the project has now. Does nothing once there is one. */
export async function startFileList(projectId: string, userId: string, entries: Entry[]): Promise<void> {
  await ensureMigrated();
  const files = entries.map((e) => ({ path: e.path, kind: e.kind }));
  await db.query(
    `INSERT INTO wiserfiles_project_files (project_id, path, kind, by_user)
     SELECT $1, e->>'path', e->>'kind', $2 FROM jsonb_array_elements($3::jsonb) e
     WHERE NOT EXISTS (SELECT 1 FROM wiserfiles_project_files WHERE project_id = $1) ON CONFLICT DO NOTHING`,
    [projectId, userId, JSON.stringify(files)]
  );
  // The text as it is now, unless someone's newer text is there already.
  const texts = entries.filter((e) => e.kind === "file" && !isBinaryAssetPath(e.path) && Buffer.byteLength(e.content) <= MAX_TEXT);
  await db.query(
    `INSERT INTO wiserfiles_collab_docs (project_id, file_path, content, revision)
     SELECT $1, e->>'path', e->>'content', 1 FROM jsonb_array_elements($2::jsonb) e ON CONFLICT DO NOTHING`,
    [projectId, JSON.stringify(texts.map((e) => ({ path: e.path, content: e.content.replace(/\0/g, "") })))]
  );
}

/** Null while the project has never been shared: then there is nothing to keep in step. */
export async function sharedFiles(projectId: string): Promise<SharedFile[] | null> {
  await ensureMigrated();
  const list = () => db.query(`SELECT path, kind, removed, changed_at FROM wiserfiles_project_files WHERE project_id = $1 ORDER BY path`, [projectId]);
  let r = await list();
  if (!r.rows.length) {
    // Shared before there was a list: start it from the owner's saved copy.
    const owner = await db.query(
      `SELECT p.user_id, p.entries FROM wiserfiles_project_members m JOIN wiserfiles_research_projects p ON p.id = m.project_id AND p.user_id = m.user_id
       WHERE m.project_id = $1 AND m.access = 'owner'
         AND (EXISTS (SELECT 1 FROM wiserfiles_shared_projects s WHERE s.project_id = $1)
           OR EXISTS (SELECT 1 FROM wiserfiles_project_members o WHERE o.project_id = $1 AND o.access <> 'owner'))`,
      [projectId]
    );
    const entries = readEntries(owner.rows[0]?.entries);
    if (!entries.length) return null;
    await startFileList(projectId, owner.rows[0].user_id, entries);
    r = await list();
  }
  return r.rows.map((x) => ({ path: x.path, kind: x.kind, removed: x.removed, at: new Date(x.changed_at).toISOString() }));
}

export async function changeFiles(projectId: string, userId: string, added: Entry[], removed: string[]): Promise<void> {
  await ensureMigrated();
  const folder = projectAssetFolder(userId, projectId);
  for (const path of removed) await record(projectId, userId, { path, kind: path.endsWith("/") ? "folder" : "file" }, true);
  for (const entry of added) {
    if (entry.kind === "file" && isBinaryAssetPath(entry.path)) {
      if (!folder) continue;
      if (entry.content) {
        const target = join(folder, sanitizeRelPath(entry.path));
        const bytes = decodeAssetContent(entry.path, entry.content);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, bytes);
      }
    } else if (entry.kind === "file") {
      await db.query(
        `INSERT INTO wiserfiles_collab_docs (project_id, file_path, content, revision) VALUES ($1, $2, $3, 1)
         ON CONFLICT (project_id, file_path) DO UPDATE SET content = EXCLUDED.content, revision = wiserfiles_collab_docs.revision + 1, updated_at = NOW()`,
        [projectId, entry.path, entry.content.replace(/\0/g, "")]
      );
    }
    await record(projectId, userId, entry, false);
  }
}

/** One file as the project has it, or had it before it was removed. A picture
 *  is copied to the reader's own folder too, where compiling looks for it. */
export async function readSharedFile(projectId: string, userId: string, path: string): Promise<string | null> {
  await ensureMigrated();
  if (!isBinaryAssetPath(path)) {
    const r = await db.query(`SELECT content FROM wiserfiles_collab_docs WHERE project_id = $1 AND file_path = $2`, [projectId, path]);
    return r.rows.length ? (r.rows[0].content as string) : null;
  }
  const holders = await db.query(
    `SELECT m.user_id FROM wiserfiles_project_members m LEFT JOIN wiserfiles_project_files f ON f.project_id = m.project_id AND f.path = $2
     WHERE m.project_id = $1 AND (m.access IN ('owner', 'admin', 'write') OR m.user_id = f.by_user) ORDER BY m.user_id = f.by_user DESC NULLS LAST, m.access = 'owner' DESC`,
    [projectId, path]
  );
  const mine = projectAssetFolder(userId, projectId);
  for (const { user_id: holder } of holders.rows) {
    const folder = projectAssetFolder(holder, projectId);
    if (!folder) continue;
    const file = join(folder, sanitizeRelPath(path));
    const bytes = await readFile(file).catch(() => null);
    if (!bytes) continue;
    if (mine && holder !== userId) {
      const copy = join(mine, sanitizeRelPath(path));
      await mkdir(dirname(copy), { recursive: true }).then(() => copyFile(file, copy)).catch(() => undefined);
    }
    return bytes.toString("base64");
  }
  return null;
}

/** The project as it is now, for someone who opens an older link. */
export async function withLatestFiles(projectId: string, entries: Entry[]): Promise<Entry[]> {
  const list = await sharedFiles(projectId);
  if (!list) return entries;
  const now = new Map(entries.map((e) => [e.path, e]));
  const docs = await db.query(`SELECT file_path, content FROM wiserfiles_collab_docs WHERE project_id = $1`, [projectId]);
  const text = new Map(docs.rows.map((d) => [d.file_path as string, d.content as string]));
  for (const f of list) {
    if (f.removed) now.delete(f.path);
    else if (!now.has(f.path)) now.set(f.path, { path: f.path, kind: f.kind, content: text.get(f.path) ?? "" });
  }
  return [...now.values()].map((e) => (e.kind === "file" && !isBinaryAssetPath(e.path) && text.has(e.path) ? { ...e, content: text.get(e.path)! } : e));
}
