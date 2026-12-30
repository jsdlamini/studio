import { auth } from "@clerk/nextjs/server";
import { getAssignment } from "@/lib/assignment-store";
import { planMarks, sendMarks } from "@/lib/send-marks";
import { isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };
const jsonError = (error: string, status: number) => Response.json({ error }, { status });

/** The marks table holds the whole course, so only its teacher sends to it. */
async function open(params: Props["params"]) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const assignment = await getAssignment(Number((await params).id) || 0);
  if (!assignment || !(await isCourseTeacher(userId, assignment.courseId))) return jsonError("Assignment not found.", 404);
  return assignment;
}

// GET ?item=   what sending would do. Nothing is saved.
export async function GET(request: Request, { params }: Props) {
  const assignment = await open(params);
  if (assignment instanceof Response) return assignment;
  return Response.json(await planMarks(assignment, Number(new URL(request.url).searchParams.get("item")) || null));
}

export async function POST(request: Request, { params }: Props) {
  const assignment = await open(params);
  if (assignment instanceof Response) return assignment;
  const body = (await request.json().catch(() => null)) as { itemId?: unknown; zeros?: unknown; replace?: unknown } | null;
  const replace = body?.replace ?? {};
  if (!body || !Number.isInteger(body.itemId) || typeof replace !== "object" || Array.isArray(replace)) return jsonError("Choose where the marks go.", 400);
  const saved = await sendMarks(assignment, { itemId: body.itemId as number, zeros: body.zeros === true, replace: replace as Record<string, number | null> });
  return saved.ok ? Response.json(saved) : jsonError(saved.error, 400);
}
