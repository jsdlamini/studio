import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { checkAndIncrementAiQuota } from "@/lib/ai-quota";
import { challengeTests, sameOutput } from "@/lib/learn-check";
import { findExercise, recordHint } from "@/lib/learn-store";
import { acceptableHint, buildTutorMessages, codeBlocks, hintStep, type HintStep } from "@/lib/learn-tutor";
import { callSandbox } from "@/lib/sandbox-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 6);

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

type Exercise = NonNullable<ReturnType<typeof findExercise>>;

/** Run any code in the hint. If it solves the exercise, it is an answer. */
async function givesAnswer(hint: string, { lesson, challenge }: Exercise): Promise<boolean> {
  const path = lesson.language === "python" ? "main.py" : "main.cpp";
  const test = challengeTests(challenge)[0];
  for (const content of codeBlocks(hint)) {
    const run = await callSandbox<{ output?: string; exitCode?: number }>("/code", {
      language: lesson.language,
      files: [{ path, content }],
      mainPath: path,
      stdin: test.stdin,
    });
    if (!("exitCode" in run)) return true; // can't check it, so don't show it
    if (sameOutput(run.output ?? "", test.expected)) return true;
  }
  return false;
}

async function askTutor(exercise: Exercise, code: string, problem: string, step: HintStep): Promise<string | null> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return null;
  try {
    const res = await fetch(process.env.DEEPSEEK_API_URL || "https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
        temperature: 0.3,
        max_tokens: 300,
        messages: buildTutorMessages({ ...exercise, code, problem, step }),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.error("[learn-hint] tutor returned", res.status);
      return null;
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim() ?? "";
    if (!acceptableHint(text, step) || (await givesAnswer(text, exercise))) return null;
    return text;
  } catch (error) {
    console.error("[learn-hint]", error instanceof Error ? error.message : error);
    return null;
  }
}

// One hint at a time, each a little more direct. When the tutor is off, out of
// quota, or says too much, the student gets the lesson's own hint instead.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  if (!checkRateLimit(`learn-hint:${userId}`)) return jsonError("Try the last hint first. You can ask again in a minute.", 429);

  const body = (await request.json().catch(() => null)) as { key?: string; code?: string; problem?: string } | null;
  const exercise = findExercise(String(body?.key || ""));
  if (!body || !exercise) return jsonError("Unknown exercise.", 400);

  const step = hintStep(await recordHint(userId, String(body.key)));
  const quota = process.env.DEEPSEEK_API_KEY ? await checkAndIncrementAiQuota(userId, "") : { allowed: false };
  const hint = quota.allowed
    ? await askTutor(exercise, String(body.code || ""), String(body.problem || ""), step)
    : null;
  return Response.json({ hint: hint ?? exercise.challenge.hint ?? exercise.lesson.hint, step, fromTutor: hint !== null });
}
