import { auth } from "@clerk/nextjs/server";
import { GOALS, localDay } from "@/lib/learn-game";
import { getProgress, importSolves, setGoal } from "@/lib/learn-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const tz = new URL(request.url).searchParams.get("tz");
  return Response.json(await getProgress(userId, localDay(new Date(), tz), tz));
}

// POST { goal } or { importSolved: string[] }
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as { goal?: number; importSolved?: unknown; tz?: string } | null;
  if (!body) return jsonError("Invalid payload.", 400);
  if (body.goal !== undefined) {
    if (!(GOALS as readonly number[]).includes(body.goal)) return jsonError("Choose one of the listed goals.", 400);
    await setGoal(userId, body.goal);
  }
  if (body.importSolved !== undefined) await importSolves(userId, body.importSolved);
  return Response.json(await getProgress(userId, localDay(new Date(), body.tz), body.tz));
}
