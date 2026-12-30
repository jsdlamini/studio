// Notes, files, quick checks, online classes, notices and questions of a course.
import { createHash } from "node:crypto";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { hideAnswers, quizzesIn, type Quiz } from "@/lib/course-notes";
import { db, ensureMigrated, VISIBLE_TO_MEMBER } from "@/lib/db";
import { emailReady } from "@/lib/email";
import { getEmailsForUsers, isCourseTeacher } from "@/lib/user-roles";

const FILES_ROOT = join(process.env.PROJECT_ASSETS_DIR || "/app/data/assets", "course-files");
export const courseFolder = (courseId: number) => join(FILES_ROOT, String(courseId));
export const materialFile = (courseId: number, id: number) => join(courseFolder(courseId), String(id));
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type CourseAccess = "teacher" | "assistant" | "student" | null;
export const isStaff = (a: CourseAccess) => a === "teacher" || a === "assistant";

export async function courseAccess(userId: string, courseId: number): Promise<CourseAccess> {
  await ensureMigrated();
  if (!Number.isInteger(courseId) || courseId <= 0) return null;
  const course = await db.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1`, [courseId]);
  if (!course.rows.length) return null;
  if (await isCourseTeacher(userId, courseId)) return "teacher";
  const member = await db.query(
    `SELECT e.role FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts c ON c.id = e.cohort_id JOIN wiserfiles_courses co ON co.id = c.course_id
     WHERE c.course_id = $1 AND e.user_id = $2 AND e.status = 'active' AND ${VISIBLE_TO_MEMBER} ORDER BY (e.role = 'assistant') DESC LIMIT 1`,
    [courseId, userId]
  );
  return member.rows.length ? (member.rows[0].role === "assistant" ? "assistant" : "student") : null;
}

export type MaterialKind = "note" | "link" | "video" | "file";
export type QuizState = { chosen: number | null; counts: number[] | null };
export type Material = {
  id: number;
  kind: MaterialKind;
  title: string;
  body: string;
  topic: string;
  isDraft: boolean;
  fileName: string;
  fileSize: number;
  updatedAt: string;
  quizzes: QuizState[];
};

const quizKey = (q: Quiz) => createHash("sha1").update(JSON.stringify([q.question, q.options])).digest("hex");

export async function listMaterials(courseId: number, userId: string, staff: boolean): Promise<Material[]> {
  const rows = (await db.query(
    `SELECT id, kind, title, body, topic, is_draft, file_name, file_size, updated_at FROM wiserfiles_course_materials
     WHERE course_id = $1 AND ($2 OR NOT is_draft) ORDER BY created_at, id`,
    [courseId, staff]
  )).rows;
  const ids = rows.map((r) => r.id);
  const mine = await db.query(`SELECT material_id, quiz_key, choice FROM wiserfiles_quiz_answers WHERE material_id = ANY($1) AND user_id = $2`, [ids, userId]);
  const chosen = new Map(mine.rows.map((r) => [`${r.material_id}:${r.quiz_key}`, Number(r.choice)]));
  // Only students count: a lecturer trying the question changes nothing.
  const totals = staff
    ? await db.query(
        `SELECT a.material_id, a.quiz_key, a.choice, COUNT(*)::int AS n FROM wiserfiles_quiz_answers a
         WHERE a.material_id = ANY($1) GROUP BY 1, 2, 3`, [ids])
    : { rows: [] };
  return rows.map((r) => {
    const body = String(r.body);
    const quizzes: QuizState[] = r.kind === "note"
      ? quizzesIn(body).map((q) => {
          const key = quizKey(q);
          return {
            chosen: chosen.get(`${r.id}:${key}`) ?? null,
            counts: staff ? q.options.map((_, i) => totals.rows.find((t) => t.material_id === r.id && t.quiz_key === key && Number(t.choice) === i)?.n ?? 0) : null,
          };
        })
      : [];
    return {
      id: Number(r.id), kind: r.kind, title: r.title,
      body: staff || r.kind !== "note" ? body : hideAnswers(body, (i) => quizzes[i]?.chosen != null),
      topic: r.topic, isDraft: r.is_draft, fileName: r.file_name, fileSize: Number(r.file_size),
      updatedAt: new Date(r.updated_at).toISOString(), quizzes,
    };
  });
}

/** Records a student's one answer to a quick check and tells them the right one. */
export async function answerQuiz(courseId: number, userId: string, materialId: number, index: number, choice: number): Promise<{ correct: number; chosen: number } | null> {
  const note = await db.query(
    `SELECT body FROM wiserfiles_course_materials WHERE id = $1 AND course_id = $2 AND kind = 'note' AND NOT is_draft`,
    [materialId, courseId]
  );
  const quiz = note.rows.length ? quizzesIn(String(note.rows[0].body))[index] : undefined;
  if (!quiz || quiz.correct === null || !Number.isInteger(choice) || choice < 0 || choice >= quiz.options.length) return null;
  const key = quizKey(quiz);
  await db.query(
    `INSERT INTO wiserfiles_quiz_answers (material_id, quiz_key, user_id, choice) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [materialId, key, userId, choice]
  );
  const kept = await db.query(`SELECT choice FROM wiserfiles_quiz_answers WHERE material_id = $1 AND quiz_key = $2 AND user_id = $3`, [materialId, key, userId]);
  return { correct: quiz.correct, chosen: Number(kept.rows[0].choice) };
}

/** Copies every note, link and file into another course: as drafts, unless the
 *  whole course is copied and each keeps its own setting. */
export async function copyMaterials(
  fromCourseId: number, toCourseId: number, userId: string,
  { client = db, keepDrafts = false }: { client?: { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, any>[] }> }; keepDrafts?: boolean } = {} // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<number> {
  const rows = (await client.query(
    `SELECT id, kind, title, body, topic, is_draft, file_name, file_size FROM wiserfiles_course_materials WHERE course_id = $1 ORDER BY created_at, id`,
    [fromCourseId]
  )).rows;
  let copied = 0;
  for (const r of rows) {
    const made = await client.query(
      `INSERT INTO wiserfiles_course_materials (course_id, author_id, kind, title, body, topic, is_draft, file_name, file_size, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $9, $7, $8, clock_timestamp()) RETURNING id`,
      [toCourseId, userId, r.kind, r.title, r.body, r.topic, r.file_name, r.file_size, !keepDrafts || r.is_draft]
    );
    if (r.kind === "file") {
      await mkdir(courseFolder(toCourseId), { recursive: true });
      const done = await copyFile(materialFile(fromCourseId, r.id), materialFile(toCourseId, made.rows[0].id)).then(() => true, () => false);
      if (!done) {
        await client.query(`DELETE FROM wiserfiles_course_materials WHERE id = $1`, [made.rows[0].id]);
        continue;
      }
    }
    copied += 1;
  }
  return copied;
}

export const removeCourseFiles = (courseId: number) => rm(courseFolder(courseId), { recursive: true, force: true });

export type Session = { id: number; title: string; link: string; startsAt: string; minutes: number; weekly: boolean; until: string | null };
export type Notice = {
  id: number; body: string; createdAt: string;
  /** Staff only: how many students have had it by email, and whether it is still waiting to go. Null when it is not emailed. */
  email: { sent: number; waiting: boolean } | null;
};
export type Reply = { id: number; body: string; helpful: boolean; mine: boolean; /** Staff only. */ author: string };
export type Question = {
  id: number;
  body: string;
  code: string;
  about: string;
  answer: string;
  createdAt: string;
  mine: boolean;
  /** Who asked. Staff only; classmates see the question without a name. */
  asker: string;
  replies: Reply[];
};

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const toSession = (r: Record<string, unknown>): Session => ({
  id: Number(r.id), title: String(r.title), link: String(r.link), startsAt: iso(r.starts_at)!, minutes: Number(r.minutes), weekly: r.weekly === true, until: iso(r.until),
});

export async function listTeaching(courseId: number, userId: string, staff: boolean): Promise<{ sessions: Session[]; notices: Notice[]; questions: Question[]; /** Staff only. */ noticeEmails: { ready: boolean; on: boolean } | null }> {
  const [sessions, notices, questions, course] = await Promise.all([
    db.query(`SELECT * FROM wiserfiles_course_sessions WHERE course_id = $1 ORDER BY starts_at`, [courseId]),
    db.query(
      `SELECT n.id, n.body, n.created_at, n.email_at, n.email_at > NOW() AS waiting,
              (SELECT COUNT(*)::int FROM wiserfiles_reminder_emails r WHERE r.kind = 'notice' AND r.item_id = n.id AND r.sent_at IS NOT NULL) AS sent
       FROM wiserfiles_course_notices n WHERE n.course_id = $1 ORDER BY n.created_at DESC LIMIT 30`, [courseId]),
    db.query(
      `SELECT q.*, COALESCE(m.title, '') AS about FROM wiserfiles_course_questions q
       LEFT JOIN wiserfiles_course_materials m ON m.id = q.material_id
       WHERE q.course_id = $1 ORDER BY (q.answer <> ''), q.created_at DESC LIMIT 100`,
      [courseId]
    ),
    // A course that is not running has nobody to email.
    db.query(`SELECT reminder_emails, (opens_at IS NULL OR opens_at <= NOW()) AND (closes_at IS NULL OR closes_at > NOW()) AS running FROM wiserfiles_courses WHERE id = $1`, [courseId]),
  ]);
  const replies = (await db.query(
    `SELECT id, question_id, user_id, body, helpful FROM wiserfiles_question_replies WHERE question_id = ANY($1) ORDER BY helpful DESC, created_at`,
    [questions.rows.map((q) => q.id)]
  )).rows;
  const names = staff && questions.rows.length ? await getEmailsForUsers([...new Set([...questions.rows, ...replies].map((q) => String(q.user_id)))]) : null;
  const nameOf = (id: unknown) => { const who = names?.get(String(id)); return names ? who?.name || who?.email || "Student" : ""; };
  return {
    noticeEmails: staff ? { ready: emailReady() && course.rows[0]?.running === true, on: course.rows[0]?.reminder_emails === true } : null,
    sessions: sessions.rows.map(toSession),
    notices: notices.rows.map((n) => ({ id: Number(n.id), body: n.body, createdAt: iso(n.created_at)!, email: staff && n.email_at ? { sent: Number(n.sent), waiting: n.waiting === true } : null })),
    questions: questions.rows.map((q) => {
      return {
        id: Number(q.id), body: q.body, code: q.code, about: q.about, answer: q.answer, createdAt: iso(q.created_at)!,
        mine: q.user_id === userId, asker: nameOf(q.user_id),
        replies: replies.filter((r) => r.question_id === q.id).map((r) => ({ id: Number(r.id), body: String(r.body), helpful: r.helpful === true, mine: r.user_id === userId, author: nameOf(r.user_id) })),
      };
    }),
  };
}

/** Every online class of the courses this person is in, for the front page. */
export async function mySessions(userId: string): Promise<(Session & { courseId: number; courseCode: string })[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT s.*, c.code FROM wiserfiles_course_sessions s JOIN wiserfiles_courses c ON c.id = s.course_id
     WHERE (c.closes_at IS NULL OR c.closes_at > NOW()) AND (c.opens_at IS NULL OR c.opens_at <= NOW())
       AND (c.owner_id = $1 OR EXISTS (SELECT 1 FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts ch ON ch.id = e.cohort_id
         WHERE ch.course_id = c.id AND e.user_id = $1 AND e.status = 'active'))`,
    [userId]
  );
  return r.rows.map((x) => ({ ...toSession(x), courseId: Number(x.course_id), courseCode: String(x.code) }));
}
