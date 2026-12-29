import { auth } from "@clerk/nextjs/server";
import { callSandbox } from "@/lib/sandbox-client";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 15);

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

// Runs a Python file with the project's other files beside it, and returns the
// first figure it draws.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  if (!checkRateLimit(`run-figure:${userId}`)) return jsonError("Too many figures. Wait a minute and try again.", 429);

  const body = (await request.json().catch(() => null)) as { code?: string; mainPath?: string; files?: unknown[] } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (!code.trim()) return jsonError("Provide Python code.", 400);

  const data = await callSandbox<{ png?: string }>("/figure", {
    code,
    mainPath: typeof body?.mainPath === "string" ? body.mainPath : "main.py",
    files: Array.isArray(body?.files) ? body.files.slice(0, 1000) : [],
  });
  if (!("png" in data) || !data.png) {
    return jsonError(data.error || "No figure was made.", 502);
  }
  return new Response(new Uint8Array(Buffer.from(data.png, "base64")), {
    status: 200,
    headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
  });
}
