import { attention, getOverview, systemChecks } from "@/lib/admin-overview";
import { requireDashboardAccess } from "@/lib/dashboard-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const access = await requireDashboardAccess();
  if (access.error) return Response.json({ error: access.error }, { status: access.status });
  try {
    const [overview, checks] = await Promise.all([getOverview(), systemChecks()]);
    return Response.json({ ...overview, checks, attention: attention(overview, checks) });
  } catch (error) {
    console.error("[admin-overview]", error);
    return Response.json({ error: "The overview could not be loaded." }, { status: 500 });
  }
}
