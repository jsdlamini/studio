// Comments and suggested changes on a project's text. Anyone who can open the
// project may comment. Only people who can edit it may accept a change.
import { db, ensureMigrated } from "@/lib/db";
import { MAX_QUOTE, type Anchor } from "@/lib/comment-anchor";

export type CommentStatus = "open" | "resolved" | "accepted" | "rejected";
export type ProjectComment = Anchor & {
  id: number;
  parentId: number | null;
  filePath: string;
  userId: string;
  author: string;
  body: string;
  /** The new words, for a suggested change. Null for a comment. */
  replacement: string | null;
  /** The words were edited after this was written. */
  changed: boolean;
  status: CommentStatus;
  closedBy: string;
  createdAt: string;
};

export const MAX_BODY = 5000;
const MAX_REPLACEMENT = 20_000;
const MAX_PER_PROJECT = 3000;

type Row = Record<string, unknown>;
const toComment = (r: Row): ProjectComment => ({
  id: Number(r.id), parentId: r.parent_id === null ? null : Number(r.parent_id), filePath: String(r.file_path), userId: String(r.user_id),
  author: String(r.author_name), body: String(r.body), replacement: r.replacement === null ? null : String(r.replacement),
  changed: r.quote !== r.first_quote, quote: String(r.quote), before: String(r.context_before), after: String(r.context_after), position: Number(r.position),
  status: r.status as CommentStatus, closedBy: String(r.closed_by), createdAt: new Date(r.created_at as string).toISOString(),
});

const text = (value: unknown, max: number) => (typeof value === "string" && value.length <= max && !value.includes("\0") ? value : null);

export function readAnchor(value: unknown): Anchor | null {
  const a = value as Partial<Anchor> | null;
  const quote = text(a?.quote, MAX_QUOTE);
  const before = text(a?.before, 200);
  const after = text(a?.after, 200);
  if (!quote || before === null || after === null) return null;
  const position = Number.isInteger(a?.position) && a!.position! >= 0 && a!.position! < 2 ** 31 ? a!.position! : 0;
  return { quote, before, after, position };
}
export const readPath = (value: unknown) => text(value, 500) || null;

export async function listComments(projectId: string): Promise<ProjectComment[]> {
  await ensureMigrated();
  const { rows } = await db.query(`SELECT * FROM wiserfiles_project_comments WHERE project_id = $1 ORDER BY id`, [projectId]);
  return rows.map(toComment);
}

export type NewComment = { parentId?: unknown; filePath?: unknown; anchor?: unknown; body?: unknown; replacement?: unknown };

/** Saves a comment, a reply or a suggested change. A string says what is wrong. */
export async function addComment(projectId: string, userId: string, author: string, input: NewComment): Promise<number | string> {
  await ensureMigrated();
  const body = text(input.body ?? "", MAX_BODY)?.trim();
  if (body === undefined) return `Keep a comment under ${MAX_BODY} characters.`;
  const count = await db.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_project_comments WHERE project_id = $1`, [projectId]);
  if (count.rows[0].n >= MAX_PER_PROJECT) return "This project has too many comments. Delete some old ones first.";

  if (input.parentId !== undefined && input.parentId !== null) {
    if (!body) return "Write a reply first.";
    const saved = await db.query(
      `INSERT INTO wiserfiles_project_comments (project_id, parent_id, file_path, user_id, author_name, body, email_at)
       SELECT project_id, id, file_path, $3, $4, $5, NOW() FROM wiserfiles_project_comments
       WHERE id = $2 AND project_id = $1 AND parent_id IS NULL RETURNING id`,
      [projectId, Number(input.parentId) || 0, userId, author, body]
    );
    return saved.rows.length ? Number(saved.rows[0].id) : "That comment has been deleted.";
  }

  const anchor = readAnchor(input.anchor);
  const filePath = readPath(input.filePath);
  if (!anchor || !filePath) return "Select some text first, up to about a page.";
  const suggested = input.replacement !== undefined && input.replacement !== null;
  const replacement = suggested ? text(input.replacement, MAX_REPLACEMENT) : null;
  if (suggested && replacement === null) return "That suggestion is too long.";
  if (suggested && replacement === anchor.quote) return "Change the words first, then send the suggestion.";
  if (!suggested && !body) return "Write a comment first.";
  const saved = await db.query(
    `INSERT INTO wiserfiles_project_comments (project_id, file_path, user_id, author_name, body, replacement, quote, first_quote, context_before, context_after, position, email_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, NOW()) RETURNING id`,
    [projectId, filePath, userId, author, body, replacement, anchor.quote, anchor.before, anchor.after, anchor.position]
  );
  return Number(saved.rows[0].id);
}

/**
 * Closes or reopens a thread. False when it is not allowed or somebody else
 * got there first, so a change can never be put in twice.
 */
export async function setCommentStatus(projectId: string, id: number, status: CommentStatus, by: { userId: string; name: string; canEdit: boolean }) {
  await ensureMigrated();
  const { rowCount } = await db.query(
    `UPDATE wiserfiles_project_comments
     SET status = $3, closed_by = CASE WHEN $3 = 'open' THEN '' ELSE $4 END
     WHERE project_id = $1 AND id = $2 AND parent_id IS NULL
       AND (CASE WHEN $3 = 'open' THEN status <> 'open' ELSE status = 'open' END)
       AND (CASE WHEN $3 IN ('accepted', 'rejected') THEN replacement IS NOT NULL ELSE $3 = 'open' OR replacement IS NULL END)
       AND ($5 OR (replacement IS NULL AND user_id = $6))`,
    [projectId, id, status, by.name, by.canEdit, by.userId]
  );
  return Boolean(rowCount);
}

export async function editComment(projectId: string, id: number, userId: string, value: unknown) {
  await ensureMigrated();
  const body = text(value, MAX_BODY)?.trim();
  if (!body) return false;
  const { rowCount } = await db.query(
    `UPDATE wiserfiles_project_comments SET body = $4 WHERE project_id = $1 AND id = $2 AND user_id = $3`, [projectId, id, userId, body]
  );
  return Boolean(rowCount);
}

/** The words a comment is about were edited or moved: remember them as they are now. */
export async function moveComments(projectId: string, moves: { id: number; filePath: string; anchor: Anchor }[]) {
  await ensureMigrated();
  for (const { id, filePath, anchor } of moves) {
    await db.query(
      `UPDATE wiserfiles_project_comments SET file_path = $3, quote = $4, context_before = $5, context_after = $6, position = $7
       WHERE project_id = $1 AND id = $2 AND parent_id IS NULL AND status = 'open'`,
      [projectId, id, filePath, anchor.quote, anchor.before, anchor.after, anchor.position]
    );
  }
}

/** People delete their own comments. An owner or admin can delete any. */
export async function deleteComment(projectId: string, id: number, userId: string, any: boolean) {
  await ensureMigrated();
  const { rowCount } = await db.query(
    `DELETE FROM wiserfiles_project_comments WHERE project_id = $1 AND id = $2 AND ($4 OR user_id = $3)`, [projectId, id, userId, any]
  );
  return Boolean(rowCount);
}
