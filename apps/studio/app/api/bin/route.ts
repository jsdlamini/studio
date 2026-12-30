import { auth } from "@clerk/nextjs/server";
import { courseContents, deleteForGood, listBin, restoreFromBin } from "@/lib/bin";
import { ensureMigrated } from "@/lib/db";
import { isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// GET ?kind=course|project: the bin. GET ?courseId=1: what would go with a course.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const url = new URL(request.url);
  const courseId = Number(url.searchParams.get("courseId"));
  if (courseId) {
    await ensureMigrated();
    if (!(await isCourseTeacher(userId, courseId))) return jsonError("Teacher access required.", 403);
    const c = await courseContents(courseId);
    return c ? Response.json({ students: c.students, marks: c.marks, work: c.work }) : jsonError("Course not found.", 404);
  }
  const kind = url.searchParams.get("kind");
  if (kind !== "course" && kind !== "project") return jsonError("Unknown bin.", 400);
  return Response.json({ items: await listBin(userId, kind) });
}

// POST { action: "restore" | "delete-for-good", id }
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as { action?: unknown; id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return jsonError("Invalid payload.", 400);
  if (body?.action === "delete-for-good") {
    return (await deleteForGood(userId, id)) ? Response.json({ ok: true }) : jsonError("This is no longer in your bin.", 404);
  }
  if (body?.action !== "restore") return jsonError("Unknown action.", 400);
  try {
    const restored = await restoreFromBin(userId, id);
    return restored ? Response.json(restored) : jsonError("This is no longer in your bin.", 404);
  } catch (error) {
    console.error("[bin] restore:", error);
    return jsonError("It could not be put back. It is still in the bin, so nothing is lost.", 500);
  }
}
