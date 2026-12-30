import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { db, ensureMigrated, VISIBLE_TO_MEMBER } from "@/lib/db";
import { createOwnExercise, deleteAssignment, listAssignments, listAvailableExercises, saveAssignment, saveChoice } from "@/lib/assignment-store";
import { MAX_EXERCISES, MAX_QUESTIONS, readChoice } from "@/lib/multiple-choice";
import { callSandbox } from "@/lib/sandbox-client";
import { markWaiting } from "@/lib/timed-test-store";
import { isCourseMember, isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRunLimit = createRateLimiter(60_000, 10);
const MAX_TESTS = 10;

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

// GET ?courseId=   a course's assignments
// GET ?library=    exercises a lecturer can use in that course
// GET (nothing)    open work across all the caller's courses
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  await ensureMigrated();
  const params = new URL(request.url).searchParams;

  if (params.has("library")) {
    const courseId = Number(params.get("library"));
    if (!courseId || !(await isCourseTeacher(userId, courseId))) return jsonError("Teacher access required.", 403);
    return Response.json({ exercises: await listAvailableExercises(courseId) });
  }

  if (params.has("courseId")) {
    const courseId = Number(params.get("courseId"));
    if (!courseId) return jsonError("courseId is required.", 400);
    const isTeacher = await isCourseTeacher(userId, courseId);
    if (!isTeacher && !(await isCourseMember(userId, courseId))) return jsonError("You are not a member of this course.", 403);
    return Response.json({ isTeacher, assignments: await listAssignments([courseId], userId, isTeacher) });
  }

  const mine = await db.query(
    `SELECT DISTINCT c.course_id, co.code FROM wiserfiles_enrollments e
     JOIN wiserfiles_cohorts c ON c.id = e.cohort_id JOIN wiserfiles_courses co ON co.id = c.course_id
     WHERE e.user_id = $1 AND e.status = 'active' AND e.role = 'student' AND ${VISIBLE_TO_MEMBER}`,
    [userId]
  );
  const code = new Map(mine.rows.map((r) => [Number(r.course_id), String(r.code)]));
  const all = await listAssignments([...code.keys()], userId, false);
  const due = all
    .filter((a) => a.timeLimitMinutes !== null
      ? a.sitting === "writing" || (a.state === "open" && a.sitting === "none")
      : (a.state === "open" || a.state === "late") && a.solved < a.total)
    .sort((a, b) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"))
    .slice(0, 5);
  return Response.json({ assignments: due.map((a) => ({ ...a, courseCode: code.get(a.courseId) })) });
}

function readDate(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  const time = Date.parse(String(value));
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const courseId = Number(body?.courseId);
  if (!body || !courseId) return jsonError("Invalid payload.", 400);
  await ensureMigrated();
  if (!(await isCourseTeacher(userId, courseId))) return jsonError("Teacher access required.", 403);

  if (body.action === "save") {
    const title = String(body.title || "").trim().slice(0, 120);
    const exerciseIds = [...new Set((Array.isArray(body.exerciseIds) ? body.exerciseIds : []).map(Number))].filter(Number.isInteger);
    const opensAt = readDate(body.opensAt);
    const dueAt = readDate(body.dueAt);
    if (!title) return jsonError("Give the assignment a name.", 400);
    const isReport = body.kind === "report";
    const maxMarks = Number(body.maxMarks);
    if (isReport && (!Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > 1000)) return jsonError("Mark the report out of a whole number from 1 to 1000.", 400);
    const report = isReport ? { instructions: String(body.instructions || "").trim().slice(0, 10_000), maxMarks } : undefined;
    if (isReport) exerciseIds.length = 0;
    else {
      const most = body.timeLimitMinutes == null ? MAX_EXERCISES : MAX_QUESTIONS;
      if (!exerciseIds.length || exerciseIds.length > most) return jsonError(`Choose between 1 and ${most} exercises.`, 400);
    }
    if (opensAt === undefined || dueAt === undefined) return jsonError("One of the dates can't be read.", 400);
    if (opensAt && dueAt && opensAt >= dueAt) return jsonError("The deadline must be after the opening time.", 400);
    const timeLimitMinutes = isReport || body.timeLimitMinutes == null ? null : Number(body.timeLimitMinutes);
    if (timeLimitMinutes !== null) {
      if (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > 600) return jsonError("Set the time limit in whole minutes, up to 600.", 400);
      if (!dueAt) return jsonError("A timed test needs a closing time. Marks are shown after it.", 400);
      if (opensAt && Date.parse(dueAt) - Date.parse(opensAt) < timeLimitMinutes * 60_000) return jsonError(`The test closes less than ${timeLimitMinutes} minutes after it opens, so nobody would get the full time.`, 400);
    }
    try {
      const id = await saveAssignment(courseId, userId, Number(body.id) || null, { title, opensAt, dueAt, allowLate: body.allowLate === true && timeLimitMinutes === null, partMarks: body.partMarks !== false, timeLimitMinutes, exerciseIds, report });
      return Response.json({ id });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Could not save the assignment.", 400);
    }
  }

  if (body.action === "delete") {
    await deleteAssignment(courseId, Number(body.id));
    return Response.json({ ok: true });
  }

  if (body.action === "save-choice") {
    const question = readChoice(body);
    if (typeof question === "string") return jsonError(question, 400);
    try {
      const saved = await saveChoice(courseId, Number(body.id) || null, question);
      if (saved.remarked) void markWaiting();
      return Response.json({ ...question, ...saved, language: "python", pick: question.right.length > 1 ? "many" : "one", own: true, difficulty: "medium" });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Could not save the question.", 400);
    }
  }

  // The lecturer's own solution works out the expected outputs, so they can't
  // be mistyped. The solution is run once and never stored.
  if (body.action === "create-exercise") {
    const title = String(body.title || "").trim().slice(0, 80);
    const statement = String(body.statement || "").trim().slice(0, 8000);
    const solution = String(body.solution || "").slice(0, 64_000);
    const language = body.language === "cpp" ? "cpp" : "python";
    const points = Math.min(100, Math.max(1, Math.round(Number(body.points) || 10)));
    const inputs = (Array.isArray(body.inputs) ? body.inputs : []).slice(0, MAX_TESTS).map((x) => String(x).slice(0, 10_000));
    if (!title || !statement || !solution.trim()) return jsonError("Add a name, the question and your solution.", 400);
    if (!inputs.length) inputs.push("");
    if (!checkRunLimit(`own-exercise:${userId}`)) return jsonError("Too many tries. Wait a minute and try again.", 429);

    const path = language === "cpp" ? "main.cpp" : "main.py";
    const tests: { input: string; expected: string }[] = [];
    for (const [i, raw] of inputs.entries()) {
      const input = raw && !raw.endsWith("\n") ? `${raw}\n` : raw;
      const run = await callSandbox<{ output?: string; exitCode?: number }>("/code", { language, files: [{ path, content: solution }], mainPath: path, stdin: input });
      if (!("exitCode" in run)) return jsonError(run.error || "The code runner is unavailable.", 503);
      if (run.exitCode !== 0) return Response.json({ error: `Your solution stopped with an error on input ${i + 1}.`, detail: run.error || "" }, { status: 400 });
      if (!run.output?.trim()) return jsonError(`Your solution printed nothing for input ${i + 1}.`, 400);
      tests.push({ input, expected: run.output.trim() });
    }
    const id = await createOwnExercise(courseId, { title, language, statement, starter: String(body.starter || "").slice(0, 20_000), points, tests });
    return Response.json({ id, title, language, points, own: true, difficulty: "medium", statement, outputs: tests.map((t) => t.expected) });
  }

  return jsonError("Unknown action.", 400);
}
