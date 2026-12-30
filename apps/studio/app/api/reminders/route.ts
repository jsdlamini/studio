import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { courseAccess } from "@/lib/course-teaching";
import { emailReady } from "@/lib/email";
import { calendarUrl, courseReminders, getPrefs, newCalendarLink, sendTest, setCourseReminders, setMyEmails } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const testLimit = createRateLimiter(10 * 60_000, 3);
const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// My calendar link and choice, and for the lecturer, the course's emails.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const courseId = Number(new URL(request.url).searchParams.get("courseId"));
  const access = await courseAccess(userId, courseId);
  if (!access) return jsonError("You are not a member of this course.", 403);
  const mine = await getPrefs(userId);
  return Response.json({
    mine: { emails: mine.emails, calendar: calendarUrl(mine.calendarToken) },
    course: access === "teacher" ? await courseReminders(courseId) : null,
  });
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as { action?: string; courseId?: number; on?: boolean } | null;
  if (body?.action === "new-link") {
    await newCalendarLink(userId);
    return Response.json({ ok: true });
  }
  if (body?.action === "my-emails" && typeof body.on === "boolean") {
    await setMyEmails(userId, body.on);
    return Response.json({ ok: true });
  }
  const courseId = Number(body?.courseId);
  if ((await courseAccess(userId, courseId)) !== "teacher") return jsonError("Teacher access required.", 403);
  if (body?.action === "course-emails" && typeof body.on === "boolean") {
    if (body.on && !emailReady()) return jsonError("Email is not set up on this server yet.", 409);
    await setCourseReminders(courseId, body.on);
    return Response.json({ ok: true });
  }
  if (body?.action === "test") {
    if (!testLimit(userId)) return jsonError("Wait a few minutes before the next test.", 429);
    const result = await sendTest(courseId, userId);
    return "error" in result ? jsonError(result.error, 502) : Response.json(result);
  }
  return jsonError("Invalid payload.", 400);
}
