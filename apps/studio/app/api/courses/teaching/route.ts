import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { webAddress } from "@/lib/course-notes";
import { answerQuiz, courseAccess, isStaff, listTeaching, mySessions } from "@/lib/course-teaching";
import { db } from "@/lib/db";
import { closedToStudents } from "@/lib/course-period-store";
import { emailReady } from "@/lib/email";
import { NOTICE_WAIT_MINUTES } from "@/lib/reminder-times";
import { newStamps } from "@/lib/stamps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const askLimit = createRateLimiter(10 * 60_000, 10);

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const time = (value: unknown) => {
  const at = new Date(String(value ?? ""));
  return value && !Number.isNaN(at.getTime()) ? at : null;
};

// With a course: its classes, notices and questions. Without: my online classes.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const params = new URL(request.url).searchParams;
  if (!params.has("courseId")) return Response.json({ sessions: await mySessions(userId) });
  const courseId = Number(params.get("courseId"));
  const access = await courseAccess(userId, courseId);
  if (!access) return jsonError("You are not a member of this course.", 403);
  return Response.json(await listTeaching(courseId, userId, isStaff(access)));
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const courseId = Number(body?.courseId);
  if (!body || !courseId) return jsonError("Invalid payload.", 400);
  const access = await courseAccess(userId, courseId);
  if (!access) return jsonError("You are not a member of this course.", 403);
  const id = Number(body.id) || 0;
  const closed = isStaff(access) ? null : await closedToStudents(courseId);
  if (closed) return jsonError(closed, 403);

  // ── Anyone in the course ──
  if (body.action === "answer-quiz") {
    if (isStaff(access)) return jsonError("Only students' answers are counted.", 403);
    const result = await answerQuiz(courseId, userId, id, Number(body.index), Number(body.choice));
    return result ? Response.json(result) : jsonError("This question has changed. Reload the page.", 409);
  }
  if (body.action === "ask") {
    const question = text(body.body, 2000);
    if (!question) return jsonError("Write your question first.", 400);
    if (!askLimit(`ask:${userId}`)) return jsonError("That is a lot of questions at once. Wait a few minutes.", 429);
    const about = Number(body.materialId) || 0;
    await db.query(
      `INSERT INTO wiserfiles_course_questions (course_id, user_id, material_id, body, code)
       VALUES ($1, $2, (SELECT id FROM wiserfiles_course_materials WHERE id = $3 AND course_id = $1 AND NOT is_draft), $4, $5)`,
      [courseId, userId, about, question, String(body.code ?? "").slice(0, 20_000)]
    );
    return Response.json({ ok: true });
  }
  if (body.action === "delete-question") {
    const gone = await db.query(
      `DELETE FROM wiserfiles_course_questions WHERE id = $1 AND course_id = $2 AND ($3 OR user_id = $4) RETURNING id`,
      [id, courseId, isStaff(access), userId]
    );
    return gone.rows.length ? Response.json({ ok: true }) : jsonError("Question not found.", 404);
  }

  // A classmate's answer. The asker's and the helper's names stay hidden from the class.
  if (body.action === "reply") {
    const reply = text(body.body, 3000);
    if (!reply) return jsonError("Write your answer first.", 400);
    if (!askLimit(`ask:${userId}`)) return jsonError("That is a lot of answers at once. Wait a few minutes.", 429);
    const added = await db.query(
      `INSERT INTO wiserfiles_question_replies (question_id, user_id, body) SELECT id, $3, $4 FROM wiserfiles_course_questions WHERE id = $1 AND course_id = $2 RETURNING id`,
      [id, courseId, userId, reply]
    );
    return added.rows.length ? Response.json({ ok: true }) : jsonError("Question not found.", 404);
  }
  if (body.action === "delete-reply") {
    const gone = await db.query(
      `DELETE FROM wiserfiles_question_replies r USING wiserfiles_course_questions q
       WHERE r.id = $1 AND q.id = r.question_id AND q.course_id = $2 AND ($3 OR r.user_id = $4) RETURNING r.id`,
      [id, courseId, isStaff(access), userId]
    );
    return gone.rows.length ? Response.json({ ok: true }) : jsonError("Answer not found.", 404);
  }
  // Only the person who asked, or staff, and never for your own answer.
  if (body.action === "helpful") {
    const marked = await db.query(
      `UPDATE wiserfiles_question_replies r SET helpful = $5 FROM wiserfiles_course_questions q
       WHERE r.id = $1 AND q.id = r.question_id AND q.course_id = $2 AND ($3 OR q.user_id = $4) AND r.user_id <> $4 RETURNING r.user_id`,
      [id, courseId, isStaff(access), userId, body.helpful === true]
    );
    if (!marked.rows.length) return jsonError("Only the person who asked can do that.", 403);
    await newStamps(String(marked.rows[0].user_id));
    return Response.json({ ok: true });
  }

  // ── Lecturers and assistants ──
  if (!isStaff(access)) return jsonError("Teacher access required.", 403);
  if (body.action === "answer") {
    const answer = text(body.answer, 5000);
    if (!answer) return jsonError("Write an answer first.", 400);
    const done = await db.query(`UPDATE wiserfiles_course_questions SET answer = $3, answered_at = NOW() WHERE id = $1 AND course_id = $2 RETURNING id`, [id, courseId, answer]);
    return done.rows.length ? Response.json({ ok: true }) : jsonError("Question not found.", 404);
  }

  // ── Lecturers ──
  if (access !== "teacher") return jsonError("Teacher access required.", 403);
  if (body.action === "add-notice") {
    const notice = text(body.body, 5000);
    if (!notice) return jsonError("Write the notice first.", 400);
    const email = body.email === true;
    if (email && !emailReady()) return jsonError("Email is not set up on this server yet. Untick the box to post it here only.", 409);
    await db.query(
      `INSERT INTO wiserfiles_course_notices (course_id, author_id, body, email_at) VALUES ($1, $2, $3, CASE WHEN $4 THEN NOW() + $5 * INTERVAL '1 minute' END)`,
      [courseId, userId, notice, email, NOTICE_WAIT_MINUTES]
    );
    return Response.json({ ok: true });
  }
  if (body.action === "delete-notice") {
    await db.query(`DELETE FROM wiserfiles_course_notices WHERE id = $1 AND course_id = $2`, [id, courseId]);
    return Response.json({ ok: true });
  }
  if (body.action === "save-session") {
    const link = webAddress(String(body.link ?? ""));
    if (!link) return jsonError("Paste the link from Zoom, Google Meet, Teams or another service.", 400);
    const startsAt = time(body.startsAt);
    if (!startsAt) return jsonError("Choose the day and time.", 400);
    const weekly = body.weekly === true;
    const until = weekly ? time(body.until) : null;
    if (until && until < startsAt) return jsonError("The last day is before the first class.", 400);
    const values = [courseId, text(body.title, 120) || "Online class", link, startsAt.toISOString(), Math.max(5, Math.min(600, Math.round(Number(body.minutes)) || 60)), weekly, until?.toISOString() ?? null];
    const saved = id
      ? await db.query(`UPDATE wiserfiles_course_sessions SET title = $2, link = $3, starts_at = $4, minutes = $5, weekly = $6, until = $7 WHERE course_id = $1 AND id = $8 RETURNING id`, [...values, id])
      : await db.query(`INSERT INTO wiserfiles_course_sessions (course_id, title, link, starts_at, minutes, weekly, until) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, values);
    return saved.rows.length ? Response.json({ ok: true }) : jsonError("Class not found.", 404);
  }
  if (body.action === "delete-session") {
    await db.query(`DELETE FROM wiserfiles_course_sessions WHERE id = $1 AND course_id = $2`, [id, courseId]);
    return Response.json({ ok: true });
  }
  return jsonError("Unknown action.", 400);
}
