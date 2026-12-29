import { auth } from "@clerk/nextjs/server";
import {
  listProjectSummariesForUser,
  listResearchProjectsForUser,
  parseStoredResearchProject,
  upsertResearchProjectForUser,
} from "@/lib/research-project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number, code?: string) {
  return Response.json(code ? { error: message, code } : { error: message }, { status });
}

// ?view=list answers with only what the project cards show. Without it, every
// file of every project is sent, which can take minutes on a slow connection.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  try {
    const summaries = new URL(request.url).searchParams.get("view") === "list";
    const projects = summaries ? await listProjectSummariesForUser(userId) : await listResearchProjectsForUser(userId);
    return Response.json({ projects });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load projects.";
    if (message.includes("DATABASE_URL is not configured")) {
      return jsonError("Account sync storage is not available on this deployment.", 503, "ACCOUNT_SYNC_UNAVAILABLE");
    }
    return jsonError(message, 500);
  }
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return jsonError("Invalid JSON payload.", 400);
  }

  const project = parseStoredResearchProject(payload);
  if (!project) return jsonError("Invalid project payload.", 400);

  try {
    const saved = await upsertResearchProjectForUser(userId, project);
    return Response.json({ project: saved });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save project.";
    if (message.includes("DATABASE_URL is not configured")) {
      return jsonError("Account sync storage is not available on this deployment.", 503, "ACCOUNT_SYNC_UNAVAILABLE");
    }
    return jsonError(message, 500);
  }
}