import { requireDashboardAccess } from "@/lib/dashboard-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lightweight admin check for the site header, so admins see a Dashboard link
// without typing the path. Reuses the canonical role check + email bootstrap.
export async function GET() {
  const access = await requireDashboardAccess();
  // A failure on our side is not the same as "not an admin".
  if (access.status === 500) return Response.json({ error: "Your account could not be checked." }, { status: 500 });
  return Response.json({ isAdmin: !access.error });
}
