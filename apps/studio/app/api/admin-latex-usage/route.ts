import { latexUsers } from "@/lib/admin-analytics";
import { requireDashboardAccess } from "@/lib/dashboard-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const access = await requireDashboardAccess();
  if (access.error) return Response.json({ error: access.error }, { status: access.status });
  return Response.json({ users: await latexUsers() });
}
