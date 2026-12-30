import { auth } from "@clerk/nextjs/server";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";
import { assignmentState, getAssignment } from "@/lib/assignment-store";
import { closedToStudents } from "@/lib/course-period-store";
import { courseAccess } from "@/lib/course-teaching";
import { isPdf, MAX_REPORT_BYTES, zipProject } from "@/lib/report-files";
import { getOwnReport, handIn, listReports, markingScope, ReportProblem, returnReports } from "@/lib/report-store";
import { getResearchProjectForUser } from "@/lib/research-project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 10);
const jsonError = (error: string, status: number) => Response.json({ error }, { status });

/** The same answer for "no such report" and "not your class". */
async function open(id: unknown) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const assignment = await getAssignment(Number(id) || 0);
  const access = assignment ? await courseAccess(userId, assignment.courseId) : null;
  if (!assignment || assignment.kind !== "report" || !access) return jsonError("Assignment not found.", 404);
  const state = assignmentState(assignment, Date.now());
  if (access === "student" && state === "upcoming") return jsonError("This assignment hasn't opened yet.", 403);
  return { userId, assignment, access, state };
}

// GET ?assignment=   for staff the class, for a student their own report
export async function GET(request: Request) {
  const ctx = await open(new URL(request.url).searchParams.get("assignment"));
  if (ctx instanceof Response) return ctx;
  const { userId, assignment, access, state } = ctx;
  if (access === "student") return Response.json({ assignment, state, ...(await getOwnReport(assignment.id, userId)) });
  const scope = await markingScope(userId, assignment.courseId);
  return Response.json({ assignment, state, isTeacher: access === "teacher", rows: scope ? await listReports(assignment, scope) : [] });
}

export async function POST(request: Request) {
  // Giving reports back.
  if (request.headers.get("content-type")?.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as { assignment?: unknown; returnIds?: unknown } | null;
    const ctx = await open(body?.assignment);
    if (ctx instanceof Response) return ctx;
    const scope = await markingScope(ctx.userId, ctx.assignment.courseId);
    if (!scope) return jsonError("Only the people who mark this can give it back.", 403);
    const ids = Array.isArray(body?.returnIds) ? body.returnIds.filter(Number.isInteger) : [];
    return Response.json({ returned: await returnReports(ctx.assignment.id, ids, scope) });
  }

  // Handing one in.
  if (Number(request.headers.get("content-length")) > MAX_REPORT_BYTES + 100_000) return jsonError("Reports can be up to 25 MB.", 413);
  const form = await request.formData().catch(() => null);
  const ctx = await open(form?.get("assignment"));
  if (ctx instanceof Response) return ctx;
  const { userId, assignment, access, state } = ctx;
  if (access !== "student") return jsonError("Only students hand in reports.", 403);
  if (!checkRateLimit(`report:${userId}`)) return jsonError("Too many tries. Wait a minute and try again.", 429);
  const closed = await closedToStudents(assignment.courseId);
  if (closed) return jsonError(closed, 403);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return jsonError("Choose a PDF.", 400);
  if (file.size > MAX_REPORT_BYTES) return jsonError("Reports can be up to 25 MB.", 413);
  const pdf = new Uint8Array(await file.arrayBuffer());
  if (!isPdf(pdf)) return jsonError("That file is not a PDF. In Word, use Save as and choose PDF.", 400);

  const projectId = String(form?.get("projectId") || "");
  const project = projectId ? await getResearchProjectForUser(userId, projectId) : null;
  if (projectId && !project) return jsonError("That project is not in your account.", 404);
  try {
    await handIn(assignment, userId, {
      pdf,
      fileName: file.name.replace(/[/\\\u0000-\u001f]/g, "").slice(-180) || "report.pdf",
      projectName: project?.name.slice(0, 200) ?? "",
      source: project ? await zipProject(userId, project) : null,
      late: state === "late",
      pastDeadline: state === "closed",
    });
  } catch (error) {
    if (error instanceof ReportProblem) return jsonError(error.message, error.status);
    console.error("[reports] hand in:", error);
    return jsonError("Your report was not saved. Try again.", 500);
  }
  return Response.json(await getOwnReport(assignment.id, userId));
}
