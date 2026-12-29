import { activityFrom, activityOn, onlineNow, RANGES, usageCsv, usageReport } from "@/lib/admin-analytics";
import { isDay } from "@/lib/course-period";
import { requireDashboardAccess } from "@/lib/dashboard-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

// The whole report, or one part of it: ?live=1, ?day=2027-01-11, ?country=Eswatini.
export async function GET(request: Request) {
  const access = await requireDashboardAccess();
  if (access.error) return jsonError(access.error, access.status);

  const q = new URL(request.url).searchParams;
  const asked = Number(q.get("days"));
  const days = RANGES.includes(asked) ? asked : RANGES[0];
  const day = q.get("day");
  const country = q.get("country");

  try {
    if (q.get("live") === "1") return Response.json({ liveUsers: await onlineNow() });
    if (day) return isDay(day) ? Response.json(await activityOn(day)) : jsonError("That date can't be read.", 400);
    if (country) return Response.json({ events: await activityFrom(country, days) });
    const report = await usageReport(days);
    if (q.get("format") !== "csv") return Response.json(report);
    return new Response(usageCsv(report), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="studio-usage-${days}-days.csv"`,
      },
    });
  } catch (error) {
    console.error("[analytics-data]", error);
    return jsonError("The usage report could not be loaded.", 500);
  }
}
