import { auth } from "@clerk/nextjs/server";
import { db, ensureMigrated } from "@/lib/db";
import { escapeHtml, sendEmail } from "@/lib/email";
import { allows, getProjectAccess, listMembers, removeMember, revokeInvite, turnOffLinks } from "@/lib/project-access";
import { findUsersByEmails, getEmailsForUsers } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

async function sendInviteEmail(to: string, projectName: string, accessLevel: string, inviterName: string, shareId: string) {
  const appUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || "https://studio.spanway.si";
  const accessLabel = accessLevel === "admin" ? "Admin (full access)" : accessLevel === "write" ? "Write (can edit)" : "Read-only";
  const projectUrl = shareId
    ? `${appUrl}/research-studio?share=${encodeURIComponent(shareId)}`
    : `${appUrl}/research-studio`;

  return sendEmail({
    to,
    subject: `${inviterName} invited you to collaborate on "${projectName}"`,
    html: `
      <div style="font-family: Inter, -apple-system, sans-serif; color: #0f172a; line-height: 1.6">
        <h2 style="margin: 0 0 12px">You've been invited to collaborate</h2>
        <p><strong>${escapeHtml(inviterName)}</strong> invited you to <strong>${escapeHtml(projectName)}</strong> with <strong>${accessLabel}</strong> access.</p>
        <p>Click below to open the project:</p>
        <p style="margin: 20px 0">
          <a href="${projectUrl}" style="background:#4ade80;color:#0f172a;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600">Open ${escapeHtml(projectName)}</a>
        </p>
        <p style="color:#64748b;font-size:13px">Sign in with <strong>${escapeHtml(to)}</strong> to access the shared project.</p>
      </div>
    `,
  });
}

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");
  if (!projectId) return jsonError("Missing projectId", 400);
  const access = await getProjectAccess(userId, projectId);
  if (!allows(access, "write")) return jsonError("You can't manage sharing for this project.", 403);

  await ensureMigrated();
  const result = await db.query(
    `SELECT i.id, i.shared_with_email, i.access_level, i.created_at,
            EXISTS (SELECT 1 FROM wiserfiles_project_members m WHERE m.project_id = $1 AND m.via_share = i.share_id AND m.access <> 'removed') AS joined
     FROM wiserfiles_project_invites i WHERE i.project_id = $1 ORDER BY i.created_at DESC`,
    [projectId]
  );
  const links = await db.query(
    `SELECT COUNT(*)::int AS n FROM wiserfiles_shared_projects s WHERE project_id = $1 AND NOT EXISTS (SELECT 1 FROM wiserfiles_project_invites i WHERE i.share_id = s.id)`,
    [projectId]
  );
  const members = await listMembers(projectId);
  const who = members.length > 1 ? await getEmailsForUsers(members.map((m) => m.userId)) : new Map<string, { email: string; name: string }>();
  return Response.json({
    invites: result.rows,
    links: links.rows[0].n,
    canManage: allows(access, "admin"),
    members: members.map((m) => ({ ...m, you: m.userId === userId, name: who.get(m.userId)?.name ?? "", email: who.get(m.userId)?.email ?? "" })),
  });
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  const body = await request.json();
  const { projectId, projectName, email, accessLevel, shareId } = body as {
    projectId?: string; projectName?: string; email?: string; accessLevel?: string; shareId?: string;
  };

  if (!projectId || !email || !accessLevel) return jsonError("Missing fields", 400);
  if (!["read", "write", "admin"].includes(accessLevel)) return jsonError("Invalid access level", 400);
  if (!allows(await getProjectAccess(userId, projectId), "admin")) return jsonError("Only the project owner or an admin can invite people.", 403);

  await ensureMigrated();
  // The invitation owns its link, so that taking it back also closes the link.
  const result = await db.query(
    `INSERT INTO wiserfiles_project_invites (project_id, project_name, invited_by, shared_with_email, access_level, share_id)
     VALUES ($1, $2, $3, $4, $5, (SELECT id FROM wiserfiles_shared_projects WHERE id = $6 AND project_id = $1)) RETURNING *`,
    [projectId, projectName || "", userId, email.toLowerCase().trim(), accessLevel, shareId || ""]
  );

  // Send the invitation email via Resend (best-effort; invite is still stored on failure)
  const inviterName = "A collaborator";
  const emailResult = await sendInviteEmail(email.trim(), projectName || "Untitled project", accessLevel, inviterName, shareId || "");

  return Response.json({
    invite: result.rows[0],
    emailSent: emailResult.ok,
    emailError: emailResult.ok ? undefined : emailResult.detail,
  });
}

// DELETE ?projectId with one of: id (an invitation), userId (a person), links=1.
export async function DELETE(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  const params = new URL(request.url).searchParams;
  const projectId = params.get("projectId");
  if (!projectId) return jsonError("Missing projectId", 400);
  if (!allows(await getProjectAccess(userId, projectId), "admin")) return jsonError("Only the project owner or an admin can remove people.", 403);

  if (params.get("links")) return Response.json({ ok: true, removed: await turnOffLinks(projectId) });
  const member = params.get("userId");
  if (member) {
    const email = (await getEmailsForUsers([member])).get(member)?.email ?? "";
    return Response.json({ ok: true, removed: await removeMember(projectId, member, email) });
  }
  const inviteId = Number(params.get("id"));
  if (!Number.isInteger(inviteId) || inviteId <= 0) return jsonError("Missing invite id", 400);
  return Response.json({ ok: true, removed: await revokeInvite(projectId, inviteId, findUsersByEmails) });
}
