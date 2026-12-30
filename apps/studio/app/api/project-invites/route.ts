import { auth } from "@clerk/nextjs/server";
import { db, ensureMigrated } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { box, button, emailPage, escapeHtml, paragraph, siteUrl, SKY } from "@/lib/email-look";
import { allows, getProjectAccess, listMembers, removeMember, revokeInvite, turnOffLinks } from "@/lib/project-access";
import { findUsersByEmails, getEmailsForUsers } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

const CAN: Record<string, string> = { admin: "read and change everything, and invite others", write: "read and change everything", read: "read everything" };

async function sendInviteEmail(to: string, projectName: string, accessLevel: string, inviterName: string, shareId: string) {
  const url = `${siteUrl()}/research-studio${shareId ? `?share=${encodeURIComponent(shareId)}` : ""}`;
  const about = `${inviterName} invited you to work together in Studio, the place to write papers and code as a team.`;
  const can = `You can ${CAN[accessLevel] ?? CAN.read}.`;
  const signIn = `Sign in with ${to} to open it.`;
  return sendEmail({
    to,
    subject: `${inviterName} invited you to collaborate on "${projectName}"`,
    html: emailPage({
      theme: SKY, title: "You’re invited to a project", under: `From ${inviterName}`, preview: about,
      content: paragraph(escapeHtml(about))
        + box(`<p style="margin:0;font-size:19px;line-height:26px;font-weight:700">${escapeHtml(projectName)}</p><p style="margin:4px 0 0">${escapeHtml(can)}</p>`, SKY)
        + button(url, "Open the project", SKY.buttons[0])
        + paragraph(escapeHtml(signIn)),
      footer: `You got this email because ${escapeHtml(inviterName)} entered your address in Studio. If you don’t know them, you can ignore it.`,
    }),
    text: [about, projectName, can, `Open the project: ${url}`, signIn].join("\n\n"),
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
  const inviter = await getEmailsForUsers([userId]).catch(() => null);
  const inviterName = inviter?.get(userId)?.name || "A collaborator";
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
