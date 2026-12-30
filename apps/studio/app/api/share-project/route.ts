import { auth } from "@clerk/nextjs/server";
import { db, ensureMigrated } from "@/lib/db";
import { allows, getProjectAccess, grantProjectAccess } from "@/lib/project-access";
import { readEntries, startFileList, withLatestFiles } from "@/lib/project-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { projectData, accessLevel } = body as {
      projectData?: { id?: string; name?: string; entries?: unknown[] };
      accessLevel?: string;
    };

    if (!projectData || !projectData.name || !projectData.entries) {
      return Response.json({ error: "Invalid project data" }, { status: 400 });
    }

    const access = accessLevel === "write" || accessLevel === "admin" ? accessLevel : "read";

    // A link can only pass on access the sharer has: members may share a
    // read-only link, the owner or an admin may share editing.
    const projectId = typeof projectData.id === "string" ? projectData.id : "";
    if (projectId) {
      const mine = await getProjectAccess(userId, projectId);
      if (!allows(mine, access === "read" ? "read" : "admin")) {
        return Response.json({ error: "You can't share this project." }, { status: 403 });
      }
    }

    await ensureMigrated();

    // Full UUID: 122 bits of entropy. An 8-char slice is only 32 bits —
    // enumerable by scanning, and collides on the primary key under load.
    const shareId = crypto.randomUUID();
    await db.query(
      `INSERT INTO wiserfiles_shared_projects (id, data, granted_access, project_id) VALUES ($1, $2, $3, $4)`,
      [shareId, JSON.stringify({ ...projectData, accessLevel: access }), access, projectId]
    );
    // From here on, files that are added or deleted are kept in step.
    if (projectId) await startFileList(projectId, userId, readEntries(projectData.entries));

    return Response.json({ shareId });
  } catch {
    return Response.json({ error: "Failed to create share link" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return Response.json({ error: "Missing share id" }, { status: 400 });

  try {
    await ensureMigrated();
    const result = await db.query(
      `SELECT data, granted_access FROM wiserfiles_shared_projects WHERE id = $1`,
      [id]
    );

    if (!result.rows.length) {
      return Response.json({ error: "Shared project not found" }, { status: 404 });
    }

    // Opening the link while signed in makes you a collaborator at the level
    // the link carries. (Links made before granted_access existed store it in
    // the project data.)
    const project = result.rows[0].data as { id?: string; accessLevel?: string; entries?: unknown };
    const { userId } = await auth();
    if (userId && project.id) {
      const level = String(result.rows[0].granted_access || project.accessLevel || "read");
      const allowed = await grantProjectAccess(userId, project.id, level === "write" || level === "admin" ? level : "read", id);
      if (!allowed) return Response.json({ error: "Your access to this project was removed. Ask its owner for a new invitation." }, { status: 403 });
      // The link holds the project as it was when it was shared.
      project.entries = await withLatestFiles(project.id, readEntries(project.entries));
    }

    return Response.json({ project });
  } catch {
    return Response.json({ error: "Failed to load shared project" }, { status: 500 });
  }
}
