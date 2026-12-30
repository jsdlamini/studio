import { newStamps } from "@/lib/stamps";
import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { classInsight, marksCsv } from "@/lib/assignments";
import { assignmentState, getAssignment, getClassWork, getExercises, getOwnWork, gradeExercise, recordWork } from "@/lib/assignment-store";
import { closedToStudents } from "@/lib/course-period-store";
import { getSittings } from "@/lib/timed-test-store";
import { isCourseMember, isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 15);

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

// Questions and marks of a timed test only come through its own route, ./test.
const TIMED = "This is a timed test. Open it from the class page.";

type Props = { params: Promise<{ id: string }> };

/** The same answer for "no such assignment" and "not your class", so ids say
 *  nothing about other courses. */
async function open(params: Props["params"]) {
  const { userId } = await auth();
  if (!userId) return { error: jsonError("Sign in required.", 401) };
  const assignment = await getAssignment(Number((await params).id) || 0);
  const isTeacher = assignment ? await isCourseTeacher(userId, assignment.courseId) : false;
  if (!assignment || (!isTeacher && !(await isCourseMember(userId, assignment.courseId)))) {
    return { error: jsonError("Assignment not found.", 404) };
  }
  const state = assignmentState(assignment, Date.now());
  if (!isTeacher && state === "upcoming") return { error: jsonError("This assignment hasn't opened yet.", 403) };
  return { userId, assignment, isTeacher, state };
}

export async function GET(request: Request, { params }: Props) {
  const ctx = await open(params);
  if (ctx.error) return ctx.error;
  const { userId, assignment, isTeacher, state } = ctx;
  if (assignment.timeLimitMinutes !== null && !isTeacher) return jsonError(TIMED, 403);
  const exercises = await getExercises(assignment.id);

  const view = new URL(request.url).searchParams.get("view");
  if (view === "class" || view === "csv") {
    if (!isTeacher) return jsonError("Teacher access required.", 403);
    const { students, work } = await getClassWork(assignment);
    const insight = classInsight(exercises, students, work, Date.now(), assignment.partMarks);
    if (view === "csv") {
      const name = assignment.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "marks";
      return new Response(marksCsv(assignment.title, exercises, insight), {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "no-store" },
      });
    }
    return Response.json({ assignment, state, exercises: exercises.map(({ id, title, points, pick }) => ({ id, title, points, pick })), ...insight, ...(assignment.timeLimitMinutes !== null ? await getSittings(assignment.id) : {}) });
  }

  return Response.json({ assignment, state, isTeacher, exercises, work: await getOwnWork(assignment.id, userId) });
}

export async function POST(request: Request, { params }: Props) {
  const ctx = await open(params);
  if (ctx.error) return ctx.error;
  const { userId, assignment, isTeacher, state } = ctx;
  if (assignment.timeLimitMinutes !== null && !isTeacher) return jsonError(TIMED, 403);
  if (!checkRateLimit(`assignment:${userId}`)) return jsonError("Too many tries. Wait a minute and try again.", 429);
  if (!isTeacher && state === "closed") return jsonError((await closedToStudents(assignment.courseId)) ?? "The deadline has passed.", 403);

  const body = (await request.json().catch(() => null)) as { challengeId?: number; code?: string } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  const exercise = (await getExercises(assignment.id)).find((e) => e.id === Number(body?.challengeId));
  if (!exercise) return jsonError("Unknown exercise.", 400);
  if (!code.trim()) return jsonError("Write some code first.", 400);
  if (code.length > 64_000) return jsonError("That program is too long.", 400);

  let graded;
  try {
    graded = await gradeExercise(exercise.id, code);
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Marking failed. Try again.", 503);
  }
  // A lecturer trying the assignment is not a student and leaves no marks.
  // The deadline that counts is when the work was handed in, not marked.
  if (!isTeacher) {
    await recordWork({ assignmentId: assignment.id, challengeId: exercise.id, userId, code, passed: graded.passed, total: graded.total, late: state === "late" });
  }
  const stamps = !isTeacher && !graded.failure ? await newStamps(userId) : [];
  return Response.json({ ...graded, late: state === "late", stamps, work: await getOwnWork(assignment.id, userId) });
}
