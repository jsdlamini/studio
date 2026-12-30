import { auth } from "@clerk/nextjs/server";
import { getAssignment } from "@/lib/assignment-store";
import { addComment, editComment, getReport, listComments, markingScope, markReport, mayMark, reopenReport, ReportProblem } from "@/lib/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };
const jsonError = (error: string, status: number) => Response.json({ error }, { status });

/** For whoever marks this student. Students read theirs through the assignment. */
async function open(params: Props["params"]) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const found = await getReport(Number((await params).id) || 0);
  const assignment = found && (await getAssignment(found.assignmentId));
  if (!found || !assignment || !mayMark(await markingScope(userId, assignment.courseId), found.report.userId)) return jsonError("Report not found.", 404);
  return { userId, report: found.report, assignment };
}

export async function GET(_request: Request, { params }: Props) {
  const ctx = await open(params);
  if (ctx instanceof Response) return ctx;
  return Response.json({ report: ctx.report, comments: await listComments(ctx.report.id) });
}

export async function POST(request: Request, { params }: Props) {
  const ctx = await open(params);
  if (ctx instanceof Response) return ctx;
  const { userId, report, assignment } = ctx;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const version = Number(body?.version);
  if (!body || !Number.isInteger(version)) return jsonError("Invalid payload.", 400);
  try {
    if (body.action === "comment") {
      return Response.json({ comments: await addComment(report.id, version, userId, { page: Number(body.page), x: Number(body.x), y: Number(body.y), w: Number(body.w), h: Number(body.h), body: String(body.body ?? "") }) });
    }
    if (body.action === "edit-comment") {
      return Response.json({ comments: await editComment(report.id, version, Number(body.commentId) || 0, String(body.body ?? "")) });
    }
    if (body.action === "mark") {
      if (body.score !== null && typeof body.score !== "number") return jsonError("Type a number.", 400);
      await markReport(report.id, version, userId, assignment.maxMarks ?? 100, { score: body.score, feedback: String(body.feedback ?? "") });
      return Response.json({ ok: true });
    }
    if (body.action === "reopen") {
      await reopenReport(report.id, body.reopened === true);
      return Response.json({ ok: true });
    }
  } catch (error) {
    if (error instanceof ReportProblem) return jsonError(error.message, error.status);
    throw error;
  }
  return jsonError("Unknown action.", 400);
}
