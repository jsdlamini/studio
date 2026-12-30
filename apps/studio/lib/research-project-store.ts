import { randomUUID } from "node:crypto";
import { db, ensureMigrated, inTransaction } from "@/lib/db";
import { LIST_LIMIT, type ProjectSummary } from "@/lib/project-list";
import { keepVersion } from "@/lib/project-versions";

type ProjectEntry = {
  path: string;
  kind: "file" | "folder";
  content: string;
};

export type StoredResearchProject = {
  id: string;
  name: string;
  entries: ProjectEntry[];
  selectedPath: string;
  lastCompileAt: string;
  updatedAt: string;
  courseId?: number | null;
};

export type StoredResearchProjectWithOwner = StoredResearchProject & { userId: string };

function getPool() {
  return db;
}

async function ensureSchema() {
  await ensureMigrated();
}

function isProjectEntry(value: unknown): value is ProjectEntry {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ProjectEntry>;
  return (
    typeof candidate.path === "string" &&
    (candidate.kind === "file" || candidate.kind === "folder") &&
    typeof candidate.content === "string"
  );
}

export function parseStoredResearchProject(value: unknown): StoredResearchProject | null {
  if (!value || typeof value !== "object") return null;

  const candidate = value as Partial<StoredResearchProject>;
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.name !== "string" ||
    !Array.isArray(candidate.entries) ||
    typeof candidate.selectedPath !== "string" ||
    typeof candidate.lastCompileAt !== "string"
  ) {
    return null;
  }

  const entries = candidate.entries.filter(isProjectEntry);
  if (!entries.length) return null;

  return {
    id: candidate.id,
    name: candidate.name.trim() || "Untitled Project",
    entries,
    selectedPath: candidate.selectedPath || "main.tex",
    lastCompileAt: candidate.lastCompileAt || "Not compiled yet",
    updatedAt:
      typeof candidate.updatedAt === "string" && candidate.updatedAt.trim()
        ? candidate.updatedAt
        : new Date().toISOString(),
    courseId: typeof candidate.courseId === "number" ? candidate.courseId : null,
  };
}

function mapRow(row: {
  id: string;
  name: string;
  entries: unknown;
  selected_path: string;
  last_compile_at: string;
  updated_at: Date | string;
  course_id?: number | null;
}): StoredResearchProject {
  return {
    id: row.id,
    name: row.name,
    entries: Array.isArray(row.entries) ? row.entries.filter(isProjectEntry) : [],
    selectedPath: row.selected_path,
    lastCompileAt: row.last_compile_at,
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : new Date(row.updated_at).toISOString(),
    courseId: row.course_id ?? null,
  };
}

export async function listResearchProjectsForUser(userId: string) {
  await ensureSchema();
  const pool = getPool();
  const result = await pool.query(
    `
      SELECT id, name, entries, selected_path, last_compile_at, updated_at, course_id
      FROM wiserfiles_research_projects
      WHERE user_id = $1
      ORDER BY updated_at DESC
      LIMIT 20
    `,
    [userId]
  );

  return result.rows.map(mapRow);
}

/** What the project cards show, without sending any of the files. */
export async function listProjectSummariesForUser(userId: string): Promise<ProjectSummary[]> {
  await ensureSchema();
  const result = await getPool().query(
    `
      SELECT p.id, p.name, p.updated_at, f.file_count, f.type, f.snippet
      FROM (
        SELECT id, name, updated_at, entries
        FROM wiserfiles_research_projects
        WHERE user_id = $1
        ORDER BY updated_at DESC
        LIMIT $2
      ) p
      CROSS JOIN LATERAL (
        SELECT
          COUNT(*)::int AS file_count,
          CASE
            WHEN bool_or(e->>'path' LIKE '%.py') THEN 'python'
            WHEN bool_or(e->>'path' LIKE '%.cpp') THEN 'cpp'
            ELSE 'latex'
          END AS type,
          (array_agg(left(e->>'content', 400) ORDER BY (e->>'path' ~ '^main\\.(tex|py|cpp)$') DESC, n))[1] AS snippet
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.entries) = 'array' THEN p.entries ELSE '[]'::jsonb END)
          WITH ORDINALITY AS t(e, n)
        WHERE e->>'kind' = 'file'
      ) f
      ORDER BY p.updated_at DESC
    `,
    [userId, LIST_LIMIT]
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    updatedAt: new Date(row.updated_at).toISOString(),
    type: row.type,
    fileCount: row.file_count,
    snippet: String(row.snippet ?? "").split("\n").slice(0, 5).join("\n"),
  }));
}

export async function getResearchProjectForUser(userId: string, projectId: string): Promise<StoredResearchProject | null> {
  await ensureSchema();
  const result = await getPool().query(
    `
      SELECT id, name, entries, selected_path, last_compile_at, updated_at, course_id
      FROM wiserfiles_research_projects
      WHERE user_id = $1 AND id = $2
    `,
    [userId, projectId]
  );
  return result.rows.length ? mapRow(result.rows[0]) : null;
}

/** False when the project is not in this account. */
export async function renameResearchProjectForUser(userId: string, projectId: string, name: string): Promise<boolean> {
  await ensureSchema();
  const result = await getPool().query(
    `UPDATE wiserfiles_research_projects SET name = $3, updated_at = NOW() WHERE user_id = $1 AND id = $2`,
    [userId, projectId, name]
  );
  return Boolean(result.rowCount);
}

export async function upsertResearchProjectForUser(userId: string, project: StoredResearchProject) {
  await ensureSchema();
  const normalized = parseStoredResearchProject(project);
  if (!normalized) {
    throw new Error("Invalid project payload.");
  }

  return inTransaction(async (tx) => {
    // One save at a time, so that the version kept is the one being replaced.
    const existing = await tx.query(
      `SELECT entries = $3::jsonb AS same, length(entries::text) AS size FROM wiserfiles_research_projects WHERE user_id = $1 AND id = $2 FOR UPDATE`,
      [userId, normalized.id, JSON.stringify(normalized.entries)]
    );
    if (existing.rows.length && !existing.rows[0].same) {
      // A save that drops much of the text may be a mistake: always keep that.
      const next = JSON.stringify(normalized.entries).length;
      await keepVersion(tx, userId, normalized.id, Number(existing.rows[0].size) > 400 && next < Number(existing.rows[0].size) * 0.7);
    }

    const result = await tx.query(
      `
        INSERT INTO wiserfiles_research_projects (
          user_id, id, name, entries, selected_path, last_compile_at, updated_at, course_id
        )
        VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::timestamptz, $8)
        ON CONFLICT (user_id, id)
        DO UPDATE SET
          name = EXCLUDED.name,
          entries = EXCLUDED.entries,
          selected_path = EXCLUDED.selected_path,
          last_compile_at = EXCLUDED.last_compile_at,
          updated_at = EXCLUDED.updated_at,
          course_id = EXCLUDED.course_id
        RETURNING id, name, entries, selected_path, last_compile_at, updated_at, course_id
      `,
      [
        userId,
        normalized.id,
        normalized.name,
        JSON.stringify(normalized.entries),
        normalized.selectedPath,
        normalized.lastCompileAt,
        normalized.updatedAt,
        normalized.courseId ?? null,
      ]
    );
    return mapRow(result.rows[0]);
  });
}

// List every project tagged to a course (teacher-owned starters AND student
// forks). Callers filter down to teacher-owned starters using the owner id.
export async function listResearchProjectsForCourse(courseId: number): Promise<StoredResearchProjectWithOwner[]> {
  await ensureSchema();
  const pool = getPool();
  const result = await pool.query(
    `
      SELECT id, name, entries, selected_path, last_compile_at, updated_at, course_id, user_id
      FROM wiserfiles_research_projects
      WHERE course_id = $1
      ORDER BY updated_at DESC
      LIMIT 100
    `,
    [courseId]
  );

  return result.rows.map((row) => ({ ...mapRow(row), userId: row.user_id as string }));
}

// Duplicate a starter project into a student's (or teacher's) own workspace.
// The copy gets a fresh id + owner, a "(copy)" suffix on the name, and keeps
// the source entries/selected path/course so it opens as an independent,
// editable project. The owner's earlier versions are not copied.
export async function forkResearchProjectForUser(
  userId: string,
  source: StoredResearchProject
): Promise<StoredResearchProject> {
  await ensureSchema();
  const pool = getPool();
  const id = randomUUID();
  const now = new Date().toISOString();
  const name = `${source.name} (copy)`;

  const result = await pool.query(
    `
      INSERT INTO wiserfiles_research_projects (
        user_id, id, name, entries, selected_path, last_compile_at, updated_at, course_id
      )
      VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::timestamptz, $8)
      RETURNING id, name, entries, selected_path, last_compile_at, updated_at, course_id
    `,
    [
      userId,
      id,
      name,
      JSON.stringify(source.entries),
      source.selectedPath,
      source.lastCompileAt,
      now,
      source.courseId ?? null,
    ]
  );

  return mapRow(result.rows[0]);
}

export async function deleteResearchProjectForUser(userId: string, projectId: string) {
  await ensureSchema();
  const pool = getPool();
  await pool.query(
    `
      DELETE FROM wiserfiles_research_projects
      WHERE user_id = $1 AND id = $2
    `,
    [userId, projectId]
  );
}
