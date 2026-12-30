// Reports: handing one in, commenting on it, marking it and giving it back.
import type { PoolClient } from "pg";
import type { Assignment } from "@/lib/assignment-store";
import { courseAccess } from "@/lib/course-teaching";
import { db, inTransaction } from "@/lib/db";
import { listAssignedStaffGroupIds } from "@/lib/groups-store";
import { markProblem } from "@/lib/mark-check";
import { removeReportFiles, writeReport } from "@/lib/report-files";
import { getEmailsForUsers } from "@/lib/user-roles";

export type Report = {
  id: number;
  userId: string;
  version: number;
  fileName: string;
  fileSize: number;
  projectName: string;
  hasSource: boolean;
  late: boolean;
  handedInAt: string;
  score: number | null;
  feedback: string;
  returnedAt: string | null;
  /** The teacher asked for a new file, also after the deadline. */
  reopened: boolean;
};
export type ReportComment = { id: number; page: number; x: number; y: number; w: number; h: number; body: string };
export type ReportRow = { userId: string; name: string; studentId: string; group: string; comments: number; report: Report | null };

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const toReport = (r: Record<string, unknown>): Report => ({
  id: Number(r.id),
  userId: String(r.user_id),
  version: Number(r.version),
  fileName: String(r.file_name),
  fileSize: Number(r.file_size),
  projectName: String(r.project_name),
  hasSource: r.has_source === true,
  late: r.late === true,
  handedInAt: iso(r.handed_in_at)!,
  score: r.score == null ? null : Number(r.score),
  feedback: String(r.feedback),
  returnedAt: iso(r.returned_at),
  reopened: r.reopened === true,
});

export class ReportProblem extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Whose reports a person may mark: everybody's for the teacher, and their own
 *  groups' for an assistant, as with marks. Null when they may mark none. */
export type Scope = "all" | Set<string>;
export async function markingScope(userId: string, courseId: number): Promise<Scope | null> {
  const access = await courseAccess(userId, courseId);
  if (access === "teacher") return "all";
  if (access !== "assistant") return null;
  const r = await db.query(
    `SELECT m.user_id FROM wiserfiles_group_members m JOIN wiserfiles_groups g ON g.id = m.group_id WHERE g.course_id = $1 AND g.id = ANY($2)`,
    [courseId, [...(await listAssignedStaffGroupIds(userId))]]
  );
  return new Set(r.rows.map((x) => String(x.user_id)));
}
export const mayMark = (scope: Scope | null, student: string) => scope === "all" || Boolean(scope?.has(student));

/** What a student may see before the report is returned: that it was handed in. */
export const forStudent = (r: Report): Report => (r.returnedAt ? r : { ...r, score: null, feedback: "" });

export async function getOwnReport(assignmentId: number, userId: string): Promise<{ report: Report | null; comments: ReportComment[]; started: boolean }> {
  const r = await db.query(`SELECT * FROM wiserfiles_reports WHERE problem_set_id = $1 AND user_id = $2`, [assignmentId, userId]);
  if (!r.rows.length) return { report: null, comments: [], started: false };
  const report = toReport(r.rows[0]);
  const comments = await listComments(report.id);
  return { report: forStudent(report), comments: report.returnedAt ? comments : [], started: !report.reopened && begun(report, comments.length) };
}

const begun = (r: Report, comments: number) => r.score != null || r.returnedAt != null || r.feedback !== "" || comments > 0;

export async function getReport(id: number): Promise<{ report: Report; assignmentId: number } | null> {
  const r = await db.query(`SELECT * FROM wiserfiles_reports WHERE id = $1`, [id]);
  return r.rows.length ? { report: toReport(r.rows[0]), assignmentId: Number(r.rows[0].problem_set_id) } : null;
}

export async function listComments(reportId: number, on: Pick<PoolClient, "query"> | typeof db = db): Promise<ReportComment[]> {
  const r = await on.query(`SELECT id, page, x, y, w, h, body FROM wiserfiles_report_comments WHERE report_id = $1 ORDER BY page, y, x, id`, [reportId]);
  return r.rows.map((c) => ({ id: Number(c.id), page: Number(c.page), x: Number(c.x), y: Number(c.y), w: Number(c.w), h: Number(c.h), body: String(c.body) }));
}

/** The class, with what each student handed in. */
export async function listReports(assignment: Assignment, scope: Scope): Promise<ReportRow[]> {
  const members = await db.query(
    `SELECT DISTINCT ON (e.user_id) e.user_id, COALESCE(NULLIF(g.student_id, ''), e.student_id, '') AS student_id, TRIM(CONCAT(g.name, ' ', g.surname)) AS name, COALESCE(g.group_name, '') AS group_name, COALESCE(g.surname, '') AS surname
     FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id
     LEFT JOIN (SELECT m.*, gr.name AS group_name, gr.course_id FROM wiserfiles_group_members m JOIN wiserfiles_groups gr ON gr.id = m.group_id) g
       ON g.user_id = e.user_id AND g.course_id = c.course_id
     WHERE c.course_id = $1 AND e.status = 'active' AND e.role = 'student' ORDER BY e.user_id, g.joined_at DESC NULLS LAST`,
    [assignment.courseId]
  );
  const mine = members.rows.filter((m) => mayMark(scope, m.user_id));
  const reports = await db.query(
    `SELECT r.*, (SELECT COUNT(*)::int FROM wiserfiles_report_comments c WHERE c.report_id = r.id) AS comments FROM wiserfiles_reports r WHERE r.problem_set_id = $1`,
    [assignment.id]
  );
  const by = new Map(reports.rows.map((r) => [String(r.user_id), r]));
  const people = await getEmailsForUsers(mine.filter((m) => !m.name).map((m) => m.user_id as string));
  return mine
    .map((m) => {
      const r = by.get(m.user_id);
      const who = people.get(m.user_id);
      return { userId: m.user_id as string, name: String(m.name || who?.name || who?.email || m.student_id || "Student"), studentId: String(m.student_id), group: String(m.group_name), surname: String(m.surname), comments: Number(r?.comments ?? 0), report: r ? toReport(r) : null };
    })
    .sort((a, b) => (a.surname || a.name).localeCompare(b.surname || b.name) || a.name.localeCompare(b.name) || a.studentId.localeCompare(b.studentId))
    .map((r) => ({ userId: r.userId, name: r.name, studentId: r.studentId, group: r.group, comments: r.comments, report: r.report }));
}

export type HandIn = { fileName: string; pdf: Uint8Array; source: Uint8Array | null; projectName: string; late: boolean; pastDeadline: boolean };

/** Hands in a file, or replaces the one there was, until marking has begun. */
export async function handIn(assignment: Assignment, userId: string, h: HandIn): Promise<void> {
  const old = await inTransaction(async (tx) => {
    // Two uploads at once: the second waits here and then replaces the first.
    await tx.query(`SELECT pg_advisory_xact_lock($1, hashtext($2))`, [assignment.id, userId]);
    const before = (await tx.query(`SELECT * FROM wiserfiles_reports WHERE problem_set_id = $1 AND user_id = $2 FOR UPDATE`, [assignment.id, userId])).rows[0];
    const now = before ? toReport(before) : null;
    if (h.pastDeadline && !now?.reopened) throw new ReportProblem("The deadline has passed.", 403);
    if (now && !now.reopened && begun(now, (await listComments(now.id, tx)).length)) {
      throw new ReportProblem("Your lecturer has started marking this report, so it can't be replaced. Ask them if you need to hand it in again.", 409);
    }
    const values = [h.fileName, h.pdf.length, h.projectName, h.source !== null];
    let id: number, version = 1;
    if (now) {
      ({ id } = now);
      version = now.version + 1;
      await tx.query(`DELETE FROM wiserfiles_report_comments WHERE report_id = $1`, [id]);
      // Asked for again by the teacher: it is as late as the first one was.
      await tx.query(
        `UPDATE wiserfiles_reports SET version = $2, file_name = $3, file_size = $4, project_name = $5, has_source = $6, late = $7, handed_in_at = NOW(),
           score = NULL, feedback = '', marked_by = NULL, marked_at = NULL, returned_at = NULL, reopened = FALSE WHERE id = $1`,
        [id, version, ...values, now.reopened ? now.late : h.late]
      );
    } else {
      id = Number((await tx.query(
        `INSERT INTO wiserfiles_reports (problem_set_id, user_id, file_name, file_size, project_name, has_source, late) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [assignment.id, userId, ...values, h.late]
      )).rows[0].id);
    }
    // Before the row counts, so there is never a report without its file.
    await writeReport(assignment.courseId, id, version, h.pdf, h.source);
    return now;
  });
  if (old) await removeReportFiles(assignment.courseId, old.id, old.version);
}

/** Changes a report the teacher is looking at. `version` is the file on their
 *  screen: when the student has handed in another since, nothing is saved. */
async function change<T>(id: number, version: number, work: (tx: PoolClient, r: Report) => Promise<T>): Promise<T> {
  return inTransaction(async (tx) => {
    const r = (await tx.query(`SELECT * FROM wiserfiles_reports WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!r) throw new ReportProblem("This report is not there any more.", 404);
    if (Number(r.version) !== version) throw new ReportProblem("The student has handed in a new file. Open the report again to see it.", 409);
    if (r.reopened) throw new ReportProblem("You asked the student to hand this in again. Wait for the new file, or take that back first.", 409);
    return work(tx, toReport(r));
  });
}

const share = (n: unknown) => Math.min(1, Math.max(0, Number(n) || 0));

export function addComment(id: number, version: number, userId: string, c: Omit<ReportComment, "id">): Promise<ReportComment[]> {
  const body = c.body.trim().slice(0, 4000);
  if (!body) throw new ReportProblem("Write the comment first.");
  if (!Number.isInteger(c.page) || c.page < 1 || c.page > 5000) throw new ReportProblem("That page could not be found.");
  return change(id, version, async (tx) => {
    const n = await tx.query(`SELECT COUNT(*)::int AS n FROM wiserfiles_report_comments WHERE report_id = $1`, [id]);
    if (Number(n.rows[0].n) >= 500) throw new ReportProblem("A report can have at most 500 comments.");
    const x = share(c.x), y = share(c.y);
    await tx.query(
      `INSERT INTO wiserfiles_report_comments (report_id, author_id, page, x, y, w, h, body) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, userId, c.page, x, y, Math.min(share(c.w), 1 - x), Math.min(share(c.h), 1 - y), body]
    );
    return listComments(id, tx);
  });
}

/** An empty text deletes the comment. */
export function editComment(id: number, version: number, commentId: number, text: string): Promise<ReportComment[]> {
  const body = text.trim().slice(0, 4000);
  return change(id, version, async (tx) => {
    if (body) await tx.query(`UPDATE wiserfiles_report_comments SET body = $3 WHERE id = $1 AND report_id = $2`, [commentId, id, body]);
    else await tx.query(`DELETE FROM wiserfiles_report_comments WHERE id = $1 AND report_id = $2`, [commentId, id]);
    return listComments(id, tx);
  });
}

export function markReport(id: number, version: number, userId: string, maxMarks: number, m: { score: number | null; feedback: string }): Promise<void> {
  const wrong = m.score == null ? null : markProblem(m.score, maxMarks);
  if (wrong) throw new ReportProblem(wrong);
  return change(id, version, async (tx, r) => {
    if (r.returnedAt && m.score == null) throw new ReportProblem("The student already has this mark. Change it to another one, or ask for a new file.");
    await tx.query(
      `UPDATE wiserfiles_reports SET score = $2, feedback = $3, marked_by = $4, marked_at = NOW() WHERE id = $1`,
      [id, m.score, m.feedback.trim().slice(0, 10_000), userId]
    );
  });
}

/** Lets the student hand in another file, also after the deadline, or takes
 *  that back. The old comments and mark go when the new file arrives. */
export async function reopenReport(id: number, reopened: boolean): Promise<void> {
  await db.query(`UPDATE wiserfiles_reports SET reopened = $2 WHERE id = $1`, [id, reopened]);
}

/** Shows students their mark and comments. Only marked reports, and only the
 *  ones named, so that nobody gets back one the teacher has not seen listed. */
export async function returnReports(assignmentId: number, ids: number[], scope: Scope): Promise<number> {
  const r = await db.query(
    `UPDATE wiserfiles_reports SET returned_at = NOW()
     WHERE problem_set_id = $1 AND id = ANY($2) AND score IS NOT NULL AND returned_at IS NULL AND NOT reopened AND ($3::text[] IS NULL OR user_id = ANY($3))`,
    [assignmentId, ids, scope === "all" ? null : [...scope]]
  );
  return r.rowCount ?? 0;
}
