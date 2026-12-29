import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { PAPER_STOPS, paperDone, paperKey } from "@/lib/first-paper";
import { localDay } from "@/lib/learn-game";
import { awardSolve, getProgress, recordAttempt } from "@/lib/learn-store";
import { newStamps } from "@/lib/stamps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limit = createRateLimiter(60_000, 40);

// Mark one of the front page's quick challenges.
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!limit(`paper:${userId}`)) return Response.json({ error: "Too many answers at once. Wait a minute." }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { stop?: string; choice?: number; tz?: string } | null;
  const index = PAPER_STOPS.findIndex((s) => s.id === body?.stop);
  if (!body || index < 0) return Response.json({ error: "Unknown challenge." }, { status: 400 });
  const today = localDay(new Date(), body.tz);
  if (index > paperDone((await getProgress(userId, today)).solved)) return Response.json({ error: "Solve the one before it first." }, { status: 409 });
  const stop = PAPER_STOPS[index];
  await recordAttempt(userId, paperKey(stop));
  if (body.choice !== stop.answer) return Response.json({ right: false });
  const award = await awardSolve(userId, paperKey(stop), today);
  return Response.json({ right: true, award, stamps: await newStamps(userId), progress: await getProgress(userId, today, body.tz) });
}
