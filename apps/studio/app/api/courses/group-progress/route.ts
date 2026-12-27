import { auth } from "@clerk/nextjs/server";
import { courseAccess } from "@/lib/course-teaching";
import { cheerGroup, getGroupProgress } from "@/lib/group-progress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(courseId: number, act: typeof getGroupProgress) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!(await courseAccess(userId, courseId))) return Response.json({ error: "You are not a member of this course." }, { status: 403 });
  return Response.json({ group: await act(userId, courseId) });
}

export async function GET(request: Request) {
  return handle(Number(new URL(request.url).searchParams.get("courseId")), getGroupProgress);
}

// Say well done to the group. Once for each assignment.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { courseId?: number } | null;
  return handle(Number(body?.courseId), cheerGroup);
}
