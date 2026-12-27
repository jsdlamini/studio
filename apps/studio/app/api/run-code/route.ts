import { auth } from "@clerk/nextjs/server";
import { callSandbox } from "@/lib/sandbox-client";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const checkRateLimit = createRateLimiter(RATE_WINDOW_MS, RATE_MAX_REQUESTS);

type ProjectFile = { path: string; content: string };
type RunCodePayload = {
  language: "python" | "cpp";
  files: ProjectFile[];
  mainPath: string;
  stdin?: string;
};

const MAX_TOTAL_SOURCE_BYTES = 4 * 1024 * 1024;
const MAX_FILE_COUNT = 500;

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

// Auth + validation stay here (policy). Execution runs in the isolated sandbox.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  if (!checkRateLimit(`run-code:${userId}`)) return jsonError("Rate limit exceeded. Try again shortly.", 429);

  let payload: RunCodePayload;
  try {
    payload = (await request.json()) as RunCodePayload;
  } catch {
    return jsonError("Invalid JSON payload.", 400);
  }

  if (!payload.language || !["python", "cpp"].includes(payload.language)) {
    return jsonError("Language must be 'python' or 'cpp'.", 400);
  }

  const files = Array.isArray(payload.files) ? payload.files : [];
  if (!files.length) return jsonError("Provide at least one source 'file'.", 400);
  if (files.length > MAX_FILE_COUNT) return jsonError(`Too many files (max ${MAX_FILE_COUNT}).`, 400);

  for (const file of files) {
    if (!file || typeof file.path !== "string" || typeof file.content !== "string") {
      return jsonError("Each file must have 'path' and 'content' strings.", 400);
    }
  }

  const totalBytes = files.reduce((sum, f) => sum + Buffer.byteLength(f.content, "utf8"), 0);
  if (totalBytes > MAX_TOTAL_SOURCE_BYTES) {
    return jsonError("Source files exceed the 4MB total limit.", 400);
  }

  // No keyword blocklist here: it rejected ordinary lessons (open(), <fstream>,
  // even the word "open" in a comment) without stopping anyone. The sandbox's
  // per-run user, limits and network separation are the security boundary.
  const data = await callSandbox<{ output?: string; exitCode?: number | string }>("/code", {
    language: payload.language,
    files,
    mainPath: payload.mainPath || files[0].path,
    stdin: typeof payload.stdin === "string" ? payload.stdin.slice(0, 100_000) : "",
  });
  if (!("exitCode" in data)) return jsonError(data.error || "The sandbox is unavailable.", 503);
  return Response.json(data);
}
