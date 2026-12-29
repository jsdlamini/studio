import { createClerkClient } from "@clerk/backend";
import { listAllUsers, setUserRole } from "@/lib/user-roles";
import { requireDashboardAccess } from "@/lib/dashboard-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

export async function GET() {
  const access = await requireDashboardAccess();
  if (access.error) return jsonError(access.error, access.status);

  try {
    const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY || "" });

    // Paginate through every Clerk user (Clerk is the source of truth for
    // registration, including Google OAuth sign-ups).
    const clerkUsers = [];
    const pageSize = 200;
    const maxPages = 25; // safety cap: 5000 users
    let offset = 0;
    for (let i = 0; i < maxPages; i += 1) {
      const page = await client.users.getUserList({ limit: pageSize, offset });
      const list = Array.isArray(page) ? page : page?.data;
      if (!Array.isArray(list)) {
        throw new Error(`Unexpected getUserList response: ${typeof page}`);
      }
      clerkUsers.push(...list);
      if (list.length < pageSize) break;
      offset += pageSize;
    }

    // Merge with locally stored roles (admin/user) where present.
    const localUsers = await listAllUsers();
    const localByUserId = new Map(localUsers.map((u) => [u.user_id, u]));

    const users = clerkUsers
      .map((u) => ({
        user_id: u.id,
        name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.username || "",
        email: (u.primaryEmailAddress ?? u.emailAddresses[0])?.emailAddress || "",
        role: localByUserId.get(u.id)?.role || "user",
        created_at: new Date(u.createdAt).toISOString(),
        isSelf: u.id === access.userId,
      }));

    return Response.json({ users });
  } catch (error) {
    console.error("[admin-users] failed to list users:", error);
    return jsonError("The accounts could not be loaded.", 500);
  }
}

export async function POST(request: Request) {
  const access = await requireDashboardAccess();
  if (access.error) return jsonError(access.error, access.status);

  const body = (await request.json().catch(() => null)) as {
    userId?: string;
    role?: string;
  } | null;
  const { userId: targetId, role } = body || {};
  if (!targetId || !role) return jsonError("userId and role required", 400);
  if (!["admin", "assistant", "user"].includes(role)) return jsonError("Invalid role", 400);

  // Otherwise the last admin could lock everyone out of the dashboard.
  if (targetId === access.userId) return jsonError("You can't change your own role. Ask another admin.", 400);

  try {
    const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY || "" });
    const target = await client.users.getUser(targetId);
    await setUserRole(targetId, role as "admin" | "assistant" | "user", (target.primaryEmailAddress ?? target.emailAddresses[0])?.emailAddress || "");
  } catch (error) {
    console.error("[admin-users] failed to change a role:", error);
    return jsonError("The role was not changed. Try again.", 500);
  }
  return Response.json({ ok: true, userId: targetId, role });
}
