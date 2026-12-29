import { auth } from "@clerk/nextjs/server";
import { callSandbox } from "@/lib/sandbox-client";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 20);
const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// Runs the Python files a paper takes its results from, in the sandbox, and
// returns the values it asked for and the files the code saved.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in to bring in results from your code.", 401);
  if (!checkRateLimit(`live-results:${userId}`)) return jsonError("Your code has run many times this minute. Wait a little and compile again.", 429);

  const body = (await request.json().catch(() => null)) as { scripts?: unknown; files?: unknown; folders?: unknown } | null;
  if (!Array.isArray(body?.scripts) || !body.scripts.length || !Array.isArray(body.files) || body.files.length > 1000) {
    return jsonError("Provide the Python files to run.", 400);
  }
  const data = await callSandbox<Record<string, unknown>>("/results", { scripts: body.scripts.slice(0, 10), files: body.files, folders: Array.isArray(body.folders) ? body.folders.slice(0, 500) : [] });
  return Response.json(data, { status: data.error ? 502 : 200 });
}
