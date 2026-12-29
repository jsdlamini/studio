import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { challengeTests, looksTypedIn } from "@/lib/learn-check";
import { localDay } from "@/lib/learn-game";
import { awardSolve, findExercise, getProgress, recordAttempt } from "@/lib/learn-store";
import { newStamps } from "@/lib/stamps";
import { callSandbox } from "@/lib/sandbox-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 30);
const MAX_CODE = 64 * 1024;

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

const normalize = (s: string) => s.replace(/\r/g, "").trim();

// Mark one exercise. The answer key and the award both stay on the server.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  if (!checkRateLimit(`learn-check:${userId}`)) return jsonError("Too many checks. Wait a minute and try again.", 429);

  const body = (await request.json().catch(() => null)) as { key?: string; code?: string; tz?: string } | null;
  const exercise = findExercise(String(body?.key || ""));
  if (!body || !exercise || typeof body.code !== "string") return jsonError("Unknown exercise.", 400);
  if (body.code.length > MAX_CODE) return jsonError("That program is too long.", 400);

  const { lesson, challenge } = exercise;
  const key = String(body.key);
  const path = lesson.language === "python" ? "main.py" : "main.cpp";
  let output = "";
  for (const [index, test] of challengeTests(challenge).entries()) {
    const run = await callSandbox<{ output?: string; exitCode?: number }>("/code", {
      language: lesson.language,
      files: [{ path, content: body.code }],
      mainPath: path,
      stdin: test.stdin,
    });
    if (!("exitCode" in run)) return jsonError(run.error || "The code runner is unavailable.", 503);
    output = run.output ?? "";
    if (run.exitCode !== 0) {
      await recordAttempt(userId, key);
      return Response.json({ result: "error", output, error: run.error || "Your program stopped with an error." });
    }
    if (normalize(output) !== normalize(test.expected)) {
      await recordAttempt(userId, key);
      return Response.json({ result: "wrong", output, expected: test.expected, input: test.stdin, passedBefore: index });
    }
  }
  if (looksTypedIn(body.code, challenge, lesson)) {
    return Response.json({ result: "typed", output });
  }

  await recordAttempt(userId, key);
  const today = localDay(new Date(), body.tz);
  const award = await awardSolve(userId, key, today);
  return Response.json({ result: "solved", output, award, stamps: await newStamps(userId), progress: await getProgress(userId, today, body.tz) });
}
