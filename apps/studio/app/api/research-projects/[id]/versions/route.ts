import { auth } from "@clerk/nextjs/server";
import { db, ensureMigrated } from "@/lib/db";
import { deleteVersion, getVersion, keepVersion, listVersions, MAX_NAME, MAX_NAMED, nameCurrentVersion } from "@/lib/project-versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteProps = { params: Promise<{ id: string }> };
const jsonError = (error: string, status: number) => Response.json({ error }, { status });

// GET            the earlier versions, without their files
// GET ?version=  one version with its files
export async function GET(request: Request, { params }: RouteProps) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  await ensureMigrated();
  const { id } = await params;
  const version = new URL(request.url).searchParams.get("version");
  if (version === null) return Response.json({ versions: await listVersions(userId, id) });
  const found = Number.isSafeInteger(Number(version)) ? await getVersion(userId, id, Number(version)) : null;
  return found ? Response.json(found) : jsonError("This version is no longer here.", 404);
}

// POST { keep }  keeps the project as last saved, before going back to another
// POST { name }  keeps the project as last saved, under that name
export async function POST(request: Request, { params }: RouteProps) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  const body = (await request.json().catch(() => null)) as { name?: unknown; keep?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, MAX_NAME) : "";
  if (!name && body?.keep !== true) return jsonError("Give this version a name.", 400);
  await ensureMigrated();
  const { id } = await params;
  if (!name) {
    await keepVersion(db, userId, id, true);
    return Response.json({ ok: true });
  }
  const result = await nameCurrentVersion(userId, id, name);
  if (result === "missing") return jsonError("This project is not in your account.", 404);
  if (result === "full") return jsonError(`A project can keep ${MAX_NAMED} named versions. Delete one you no longer need.`, 409);
  return Response.json({ versions: await listVersions(userId, id) });
}

export async function DELETE(request: Request, { params }: RouteProps) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);
  await ensureMigrated();
  const { id } = await params;
  const version = Number(new URL(request.url).searchParams.get("version"));
  if (!Number.isSafeInteger(version) || !(await deleteVersion(userId, id, version))) return jsonError("This version is no longer here.", 404);
  return Response.json({ versions: await listVersions(userId, id) });
}
