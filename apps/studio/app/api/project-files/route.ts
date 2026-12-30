import { auth } from "@clerk/nextjs/server";
import { allows, getProjectAccess } from "@/lib/project-access";
import { changeFiles, okPath, readEntries, readSharedFile, sharedFiles } from "@/lib/project-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// GET ?projectId: the files of a shared project. With &path: one file.
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");
  if (!projectId) return jsonError("Missing projectId", 400);
  const access = await getProjectAccess(userId, projectId);
  if (!allows(access, "read")) return jsonError("You don't have access to this project.", 403);
  const path = url.searchParams.get("path");
  if (path !== null) {
    if (!okPath(path)) return jsonError("Invalid path.", 400);
    const content = await readSharedFile(projectId, userId, path);
    return content === null ? jsonError("This file is not in the project.", 404) : Response.json({ content });
  }
  return Response.json({ access, files: await sharedFiles(projectId) });
}

// POST { projectId, added: entries, removed: paths }
export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as { projectId?: unknown; added?: unknown; removed?: unknown } | null;
  if (typeof body?.projectId !== "string" || !body.projectId) return jsonError("Missing projectId", 400);
  if (!allows(await getProjectAccess(userId, body.projectId), "write")) return jsonError("You can't change this project.", 403);
  const removed = Array.isArray(body.removed) ? body.removed.filter(okPath) : [];
  try {
    await changeFiles(body.projectId, userId, readEntries(body.added), removed);
  } catch (error) {
    return jsonError(error instanceof Error && error.message.startsWith("Corrupt") ? error.message : "Could not share the files.", 400);
  }
  return Response.json({ files: await sharedFiles(body.projectId) });
}
