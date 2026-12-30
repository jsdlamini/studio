import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { getAssignment } from "@/lib/assignment-store";
import { MAX_QUESTIONS } from "@/lib/multiple-choice";
import { closedToStudents } from "@/lib/course-period-store";
import { getTestView, giveEveryoneTime, giveTime, handIn, saveAnswers, startTest, type Answer } from "@/lib/timed-test-store";
import { isCourseMember, isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 90);

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

type Props = { params: Promise<{ id: string }> };

async function open(params: Props["params"]) {
  const { userId } = await auth();
  if (!userId) return { error: jsonError("Sign in required.", 401) };
  const test = await getAssignment(Number((await params).id) || 0);
  const isTeacher = test ? await isCourseTeacher(userId, test.courseId) : false;
  if (!test || test.timeLimitMinutes === null || (!isTeacher && !(await isCourseMember(userId, test.courseId)))) {
    return { error: jsonError("Test not found.", 404) };
  }
  return { userId, test, isTeacher };
}

export async function GET(_request: Request, { params }: Props) {
  const ctx = await open(params);
  if (ctx.error) return ctx.error;
  return Response.json(await getTestView(ctx.test, ctx.userId, ctx.isTeacher));
}

/** Postgres text can't hold a zero byte, and no program needs one. */
function readAnswers(value: unknown): Answer[] {
  return (Array.isArray(value) ? value : []).slice(0, MAX_QUESTIONS)
    .filter((x) => Number.isInteger(x?.challengeId) && typeof x?.code === "string")
    .map((x) => ({ challengeId: x.challengeId, code: x.code.replaceAll("\0", "") }));
}

export async function POST(request: Request, { params }: Props) {
  const ctx = await open(params);
  if (ctx.error) return ctx.error;
  const { userId, test, isTeacher } = ctx;
  if (!checkRateLimit(`test:${userId}`)) return jsonError("Too many tries. Wait a minute and try again.", 429);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;

  if (body?.action === "more-time") {
    if (!isTeacher) return jsonError("Teacher access required.", 403);
    const minutes = Number(body.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) return jsonError("Give between 1 and 240 minutes.", 400);
    try {
      if (body.everyone === true) return Response.json({ count: await giveEveryoneTime(test.id, minutes) });
      await giveTime(test, String(body.userId || ""), minutes);
      return Response.json({ count: 1 });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Could not give more time.", 400);
    }
  }

  // A lecturer trying the test never reaches this: nothing is saved for them.
  if (isTeacher) return jsonError("You teach this class, so nothing is saved.", 400);

  if (body?.action === "start") {
    if (!(await startTest(test.id, userId))) return jsonError((await closedToStudents(test.courseId)) ?? "This test isn't open now.", 403);
    return Response.json(await getTestView(test, userId, false));
  }
  if (body?.action === "save" || body?.action === "hand-in") {
    const answers = readAnswers(body.answers);
    if (answers.some((a) => a.code.length > 64_000)) return jsonError("One of your programs is too long to save.", 400);
    return Response.json(body.action === "save"
      ? await saveAnswers(test.id, userId, answers)
      : await handIn(test.id, userId, answers, body.atZero === true));
  }
  return jsonError("Unknown action.", 400);
}
