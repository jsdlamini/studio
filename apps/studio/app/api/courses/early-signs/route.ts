import { auth } from "@clerk/nextjs/server";
import { emailReady } from "@/lib/email";
import { getSigns, setSignEmails } from "@/lib/sign-emails";
import { isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function refuse(courseId: number): Promise<Response | null> {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in required." }, { status: 401 });
  if (!Number.isInteger(courseId) || courseId <= 0 || !(await isCourseTeacher(userId, courseId))) {
    return Response.json({ error: "Teacher access required." }, { status: 403 });
  }
  return null;
}

// Students who may need help. Only for the course's own lecturer.
export async function GET(request: Request) {
  const courseId = Number(new URL(request.url).searchParams.get("courseId"));
  return (await refuse(courseId)) ?? Response.json(await getSigns(courseId));
}

// Turns the emails to students on or off.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { courseId?: number; emails?: boolean } | null;
  const courseId = Number(body?.courseId);
  const refused = await refuse(courseId);
  if (refused) return refused;
  if (typeof body?.emails !== "boolean") return Response.json({ error: "Invalid payload." }, { status: 400 });
  if (body.emails && !emailReady()) return Response.json({ error: "Email is not set up on this server yet." }, { status: 409 });
  await setSignEmails(courseId, body.emails);
  return Response.json({ ok: true });
}
