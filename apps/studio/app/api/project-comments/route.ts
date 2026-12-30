import { auth } from "@clerk/nextjs/server";
import { announceChange } from "@/lib/collab-bus";
import { markSeen, setCommentEmails, wantsCommentEmails } from "@/lib/comment-emails";
import { addComment, deleteComment, editComment, listComments, moveComments, readAnchor, readPath, setCommentStatus, type CommentStatus } from "@/lib/comment-store";
import { allows, getProjectAccess, type ProjectAccess } from "@/lib/project-access";
import { getEmailsForUsers } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const jsonError = (error: string, status: number) => Response.json({ error }, { status });

/** The caller and their access, or the answer that turns them away. */
async function caller(projectId: unknown): Promise<{ userId: string; projectId: string; access: ProjectAccess } | Response> {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in to see and write comments.", 401);
  if (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) return jsonError("Missing or invalid projectId", 400);
  const access = await getProjectAccess(userId, projectId);
  if (!access) return jsonError("You don't have access to this project.", 403);
  return { userId, projectId, access };
}

async function nameFor(userId: string): Promise<string> {
  try {
    const who = (await getEmailsForUsers([userId])).get(userId);
    return (who?.name || who?.email?.split("@")[0] || "Collaborator").slice(0, 100);
  } catch {
    return "Collaborator";
  }
}

/** Tells everyone who has the project open to fetch the comments again. */
async function announce(projectId: string) {
  try {
    await announceChange(projectId, { comments: true });
  } catch {
    // They also check now and then.
  }
}

export async function GET(request: Request) {
  const who = await caller(new URL(request.url).searchParams.get("projectId"));
  if (who instanceof Response) return who;
  const canEdit = allows(who.access, "write");
  const [comments, emails] = await Promise.all([listComments(who.projectId), canEdit ? wantsCommentEmails(who.userId) : null]);
  // Only people who can edit are emailed; null hides the choice.
  return Response.json({ comments, me: who.userId, canEdit, canDeleteAny: allows(who.access, "admin"), emails });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const who = await caller(body?.projectId);
  if (who instanceof Response) return who;
  const saved = await addComment(who.projectId, who.userId, await nameFor(who.userId), body!);
  if (typeof saved === "string") return jsonError(saved, 400);
  await announce(who.projectId);
  return Response.json({ id: saved });
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => null)) as { projectId?: unknown; id?: unknown; status?: unknown; body?: unknown; moves?: unknown; seen?: unknown; emails?: unknown } | null;
  const who = await caller(body?.projectId);
  if (who instanceof Response) return who;
  const canEdit = allows(who.access, "write");

  if (Array.isArray(body?.moves)) {
    if (!canEdit) return jsonError("You can't edit this project.", 403);
    const moves = body.moves.slice(0, 200).flatMap((m: { id?: unknown; filePath?: unknown; anchor?: unknown }) => {
      const anchor = readAnchor(m?.anchor);
      const filePath = readPath(m?.filePath);
      return anchor && filePath && Number.isInteger(m.id) ? [{ id: Number(m.id), filePath, anchor }] : [];
    });
    await moveComments(who.projectId, moves);
    return Response.json({ ok: true });
  }

  if (typeof body?.emails === "boolean") {
    await setCommentEmails(who.userId, body.emails);
    return Response.json({ ok: true });
  }
  if (body?.seen !== undefined) {
    const seen = Number(body.seen);
    if (!Number.isInteger(seen) || seen < 1 || seen >= 2 ** 31) return jsonError("Missing comment id", 400);
    if (canEdit) await markSeen(who.projectId, who.userId, seen);
    return Response.json({ ok: true });
  }

  const id = Number(body?.id);
  if (!Number.isInteger(id)) return jsonError("Missing comment id", 400);
  let done: boolean;
  if (body?.status !== undefined) {
    if (!["open", "resolved", "accepted", "rejected"].includes(String(body.status))) return jsonError("Unknown status", 400);
    done = await setCommentStatus(who.projectId, id, body.status as CommentStatus, { userId: who.userId, name: await nameFor(who.userId), canEdit });
  } else {
    done = await editComment(who.projectId, id, who.userId, body?.body);
  }
  if (!done) return jsonError("That didn't go through. Someone may have dealt with it already.", 409);
  await announce(who.projectId);
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const params = new URL(request.url).searchParams;
  const who = await caller(params.get("projectId"));
  if (who instanceof Response) return who;
  const id = Number(params.get("id"));
  if (!Number.isInteger(id) || !(await deleteComment(who.projectId, id, who.userId, allows(who.access, "admin")))) {
    return jsonError("You can only delete your own comments.", 403);
  }
  await announce(who.projectId);
  return Response.json({ ok: true });
}
