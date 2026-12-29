import { auth } from "@clerk/nextjs/server";
import { deleteResearchProjectForUser, getResearchProjectForUser, renameResearchProjectForUser } from "@/lib/research-project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number, code?: string) {
  return Response.json(code ? { error: message, code } : { error: message }, { status });
}

type RouteProps = {
  params: Promise<{ id: string }>;
};

function failure(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  if (message.includes("DATABASE_URL is not configured")) {
    return jsonError("Account sync storage is not available on this deployment.", 503, "ACCOUNT_SYNC_UNAVAILABLE");
  }
  return jsonError(message, 500);
}

export async function GET(_request: Request, { params }: RouteProps) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  try {
    const project = await getResearchProjectForUser(userId, (await params).id);
    return project ? Response.json({ project }) : jsonError("This project is not in your account.", 404);
  } catch (error) {
    return failure(error, "Could not load the project.");
  }
}

export async function PATCH(request: Request, { params }: RouteProps) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) return jsonError("A project name is required.", 400);

  try {
    const found = await renameResearchProjectForUser(userId, (await params).id, name);
    return found ? Response.json({ ok: true }) : jsonError("This project is not in your account.", 404);
  } catch (error) {
    return failure(error, "Could not rename the project.");
  }
}

export async function DELETE(_request: Request, { params }: RouteProps) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  const { id } = await params;
  if (!id) return jsonError("Project id is required.", 400);

  try {
    await deleteResearchProjectForUser(userId, id);
    return Response.json({ ok: true });
  } catch (error) {
    return failure(error, "Could not delete project.");
  }
}
