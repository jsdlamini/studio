import { auth } from "@clerk/nextjs/server";
import { getAssignment } from "@/lib/assignment-store";
import { courseAccess } from "@/lib/course-teaching";
import { readReport } from "@/lib/report-files";
import { getReport, markingScope, mayMark } from "@/lib/report-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// The PDF, or with ?source=1 the project behind it. For the student who handed
// it in and whoever marks them. Everyone else gets the same "not found".
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const found = await getReport(Number((await params).id) || 0);
  const assignment = found && (await getAssignment(found.assignmentId));
  if (!found || !assignment) return jsonError("Report not found.", 404);
  const { report } = found;
  const own = report.userId === userId && (await courseAccess(userId, assignment.courseId)) !== null;
  if (!own && !mayMark(await markingScope(userId, assignment.courseId), report.userId)) return jsonError("Report not found.", 404);
  const source = new URL(request.url).searchParams.has("source");
  const bytes = source && !report.hasSource ? null : await readReport(assignment.courseId, report.id, report.version, source ? "zip" : "pdf");
  if (!bytes) return jsonError("Report not found.", 404);
  const name = source ? `${report.projectName || "project"}.zip` : report.fileName;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": source ? "application/zip" : "application/pdf",
      "Content-Disposition": `${source ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
