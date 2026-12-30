import { auth } from "@clerk/nextjs/server";
import { homeUse } from "@/lib/home-use";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET: how much the signed-in person uses each part of the front page.
export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required." }, { status: 401 });
  return Response.json(await homeUse(userId));
}
